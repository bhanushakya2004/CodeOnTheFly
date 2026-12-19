import type { IncomingMessage } from "node:http";
import {
  constantTimeTokenEqual,
  HarnessError,
  type RunGrantPayload,
  verifyRunGrantToken,
} from "@codeonthefly/shared";

export type GatewayCallerKind = "host" | "codemode-worker";

export interface AuthenticatedCaller {
  readonly kind: GatewayCallerKind;
  readonly maxRows: number;
  readonly maxBytes: number;
  readonly grant: RunGrantPayload | null;
}

export const GATEWAY_TOOL_ALLOWLIST = new Set([
  "sample_logs_list_services",
  "sample_logs_stats",
  "sample_logs_query",
  "sample_region_metrics",
]);

export class GatewayHttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly errorClass: string,
    message: string,
  ) {
    super(message);
    this.name = "GatewayHttpError";
  }
}

/** Mandatory MCP Streamable HTTP Origin guard to prevent DNS-rebinding attacks from browsers. */
export function assertAllowedOrigin(
  originHeader: string | undefined,
  allowedOrigins: readonly string[],
): void {
  if (!originHeader) {
    return;
  }
  if (!allowedOrigins.includes(originHeader)) {
    throw new GatewayHttpError(
      403,
      "connector_denied",
      `Forbidden Origin header: ${originHeader}`,
    );
  }
}

/** Enforces byte limit while streaming the request body before JSON.parse. */
export async function readJsonWithByteCap(
  req: IncomingMessage,
  maxBytes = 256 * 1024,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > maxBytes) {
      throw new GatewayHttpError(
        413,
        "connector_limit",
        `Request body exceeds ${maxBytes} byte limit`,
      );
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    throw new GatewayHttpError(400, "model_malformed", "Empty JSON request body");
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new GatewayHttpError(400, "model_malformed", "Invalid JSON payload");
  }
}

/** Constant-time bearer authentication and optional per-run HMAC grant verification. */
export function authenticateGatewayCaller(options: {
  authorizationHeader: string | undefined;
  grantHeader: string | undefined;
  hostToken: string;
  workerToken: string;
  grantSecret: string;
  requireGrantForWorker?: boolean;
}): AuthenticatedCaller {
  const auth = options.authorizationHeader ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (!match?.[1]) {
    throw new GatewayHttpError(401, "connector_denied", "Missing Bearer token");
  }

  const token = match[1].trim();
  if (constantTimeTokenEqual(token, options.hostToken)) {
    return {
      kind: "host",
      maxRows: 200,
      maxBytes: 32 * 1024,
      grant: null,
    };
  }

  if (constantTimeTokenEqual(token, options.workerToken)) {
    let grant: RunGrantPayload | null = null;
    if (options.grantHeader) {
      const verified = verifyRunGrantToken(options.grantSecret, options.grantHeader);
      if (!verified.ok) {
        throw new GatewayHttpError(
          403,
          "connector_denied",
          `Invalid x-grant token: ${verified.reason}`,
        );
      }
      grant = verified.payload;
    } else if (options.requireGrantForWorker) {
      throw new GatewayHttpError(
        403,
        "connector_denied",
        "Missing x-grant token for codemode-worker call",
      );
    }

    return {
      kind: "codemode-worker",
      maxRows: 5000,
      maxBytes: 2 * 1024 * 1024,
      grant,
    };
  }

  throw new GatewayHttpError(401, "connector_denied", "Invalid Bearer token");
}

/** Checks tool authorization against both Gateway allow-list and per-run grant scope. */
export function assertToolAuthorized(
  caller: AuthenticatedCaller,
  toolName: string,
): void {
  if (!GATEWAY_TOOL_ALLOWLIST.has(toolName)) {
    throw new HarnessError("connector_denied", `Tool '${toolName}' is not allow-listed`);
  }
  if (caller.grant && !caller.grant.allowedTools.includes(toolName)) {
    throw new HarnessError(
      "connector_denied",
      `Tool '${toolName}' is not permitted by run grant ${caller.grant.runId}`,
    );
  }
}
