import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import {
  type HarnessConfig,
  type HarnessEvent,
  loadConfig,
  StructuredLogger,
  VariantSchema,
} from "@codeonthefly/shared";
import { z } from "zod";
import { loadDotEnvIfPresent } from "../cli/dotenv.js";
import { type AgentHarness, type AgentHarnessOptions, createAgentHarness } from "../graph/harness.js";

export interface ApiServerHandle {
  readonly port: number;
  readonly url: string;
  readonly harness: AgentHarness;
  close(): Promise<void>;
}

class HttpRequestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
    this.name = "HttpRequestError";
  }
}

function setCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: readonly string[],
): void {
  const origin = req.headers["origin"];
  if (origin && (allowedOrigins.includes("*") || allowedOrigins.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 128 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpRequestError(413, `Request exceeds ${maxBytes} byte limit`);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    throw new HttpRequestError(400, "Empty JSON request body");
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new HttpRequestError(400, "Invalid JSON payload");
  }
}

/**
 * Thin HTTP + SSE API server exposing the decoupled AgentHarness to the visual React UI
 * and REST clients while enforcing CORS, body-size limits, and Zod request validation.
 */
export async function startApiServer(options?: {
  config?: HarnessConfig;
  harnessOptions?: Omit<AgentHarnessOptions, "config">;
  port?: number;
  host?: string;
}): Promise<ApiServerHandle> {
  const config = options?.config ?? loadConfig();
  const host = options?.host ?? process.env.API_BIND_HOST ?? "127.0.0.1";
  const requestedPort = options?.port ?? config.api.port;
  const logger =
    options?.harnessOptions?.logger ??
    new StructuredLogger({
      service: "agent-host-api",
      env: config.runtime.env,
      level: config.runtime.logLevel,
    });

  const harness = createAgentHarness({
    config,
    ...options?.harnessOptions,
    logger,
  });

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    setCorsHeaders(req, res, config.api.corsOrigins);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      const url = new URL(req.url ?? "/", `http://${host}`);

      if (req.method === "GET" && url.pathname === "/healthz") {
        sendJson(res, 200, { ok: true, service: "agent-host-api" });
        return;
      }

const RunRequestBodySchema = z.object({
  prompt: z.string().trim().min(1).max(16_000),
  conversationId: z.string().trim().min(1).optional(),
  modelId: z.string().trim().min(1).optional(),
  variant: VariantSchema.optional(),
  stream: z.boolean().optional(),
});

      if (req.method === "GET" && url.pathname === "/api/config") {
        sendJson(res, 200, {
          modelProvider: config.model.provider,
          modelId: config.model.modelId,
          awsRegion: config.model.awsRegion,
          defaultVariant: config.runtime.defaultVariant,
          codemodeWorkerUrl: config.mcp.codemodeWorkerUrl,
          availableModels: [config.model.modelId],
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/capabilities") {
        try {
          const discovered = await harness.discoverCapabilities(
            url.searchParams.get("refresh") === "true",
          );
          sendJson(res, 200, {
            ok: true,
            sandboxRuntime: "cloudflare-workerd-v8-isolate",
            networkEgress: "blocked (globalOutbound: null)",
            name: discovered.name,
            declarationHash: discovered.declarationHash,
            upstreamTools: discovered.upstreamTools,
            description: discovered.description,
          });
        } catch (capErr) {
          sendJson(res, 503, {
            ok: false,
            sandboxRuntime: "cloudflare-workerd-v8-isolate",
            error: capErr instanceof Error ? capErr.message : String(capErr),
          });
        }
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/conversations") {
        const conversations = harness.listConversations(50);
        sendJson(res, 200, { conversations });
        return;
      }

      const historyMatch = /^\/api\/conversations\/([^/]+)\/history$/.exec(
        url.pathname,
      );
      if (req.method === "GET" && historyMatch?.[1]) {
        const convId = decodeURIComponent(historyMatch[1]);
        const history = await harness.getConversationHistory(convId);
        if (history.conversation === null) {
          sendJson(res, 404, { error: "not_found", message: "Conversation not found" });
          return;
        }
        sendJson(res, 200, history);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/audit/verify") {
        sendJson(res, 200, harness.verifyAuditChain());
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/runs") {
        const rawBody = await readJsonBody(req);
        const parsed = RunRequestBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          sendJson(res, 400, {
            error: "validation_error",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; "),
          });
          return;
        }

        const wantsSse =
          parsed.data.stream !== false &&
          (req.headers["accept"]?.includes("text/event-stream") ||
            parsed.data.stream === true);

        if (wantsSse) {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          });

          const writeSse = (event: HarnessEvent): void => {
            if (!res.writableEnded) {
              res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
            }
          };

          const result = await harness.run({
            prompt: parsed.data.prompt,
            ...(parsed.data.conversationId !== undefined
              ? { conversationId: parsed.data.conversationId }
              : {}),
            ...(parsed.data.modelId !== undefined
              ? { modelIdOverride: parsed.data.modelId }
              : {}),
            ...(parsed.data.variant !== undefined
              ? { variant: parsed.data.variant }
              : {}),
            onEvent: writeSse,
          });

          if (!res.writableEnded) {
            res.write(`event: final\ndata: ${JSON.stringify(result)}\n\n`);
            res.end();
          }
          return;
        }

        const result = await harness.run({
          prompt: parsed.data.prompt,
          ...(parsed.data.conversationId !== undefined
            ? { conversationId: parsed.data.conversationId }
            : {}),
          ...(parsed.data.modelId !== undefined
            ? { modelIdOverride: parsed.data.modelId }
            : {}),
          ...(parsed.data.variant !== undefined
            ? { variant: parsed.data.variant }
            : {}),
        });
        sendJson(res, result.ok ? 200 : 500, result);
        return;
      }

      sendJson(res, 404, { error: "not_found", message: "Route not found" });
    } catch (err) {
      if (err instanceof HttpRequestError) {
        sendJson(res, err.statusCode, { error: "bad_request", message: err.message });
        return;
      }
      logger.error("api.unhandled_error", {
        message: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        sendJson(res, 500, { error: "internal_error", message: "Internal server error" });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort =
    typeof address === "object" && address !== null ? address.port : requestedPort;

  logger.info("api.listening", { host, port: actualPort });

  return {
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    harness,
    close(): Promise<void> {
      return new Promise((resolve, reject) => {
        server.close((err) => {
          harness.close();
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  loadDotEnvIfPresent();
  void startApiServer().catch((err) => {
    process.stderr.write(`API server failed to start: ${String(err)}\n`);
    process.exitCode = 1;
  });
}
