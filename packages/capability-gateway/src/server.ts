import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import {
  type HarnessConfig,
  loadConfig,
  newId,
  StructuredLogger,
} from "@codeonthefly/shared";
import { buildErrorEnvelope } from "./policy/envelope.js";
import {
  assertAllowedOrigin,
  assertToolAuthorized,
  authenticateGatewayCaller,
  GatewayHttpError,
  readJsonWithByteCap,
} from "./policy/guards.js";
import { GATEWAY_TOOL_CATALOG } from "./tools/catalog.js";
import { executeGatewayTool } from "./tools/sample-tools.js";

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

export interface CapabilityGatewayServer {
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

function writeJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
  });
  res.end(payload);
}

/**
 * Starts the Capability Gateway HTTP/MCP server enforcing ordered security middleware:
 * Origin check -> Byte Cap -> AuthN (timingSafeEqual) -> Grant/Tool AuthZ -> Tool Execution -> Envelope.
 */
export async function startCapabilityGateway(options?: {
  config?: HarnessConfig;
  port?: number;
  host?: string;
  requireGrantForWorker?: boolean;
  logger?: StructuredLogger;
}): Promise<CapabilityGatewayServer> {
  const config = options?.config ?? loadConfig();
  const host = options?.host ?? "127.0.0.1";
  const requestedPort = options?.port ?? config.mcp.gatewayPort;
  const logger =
    options?.logger ??
    new StructuredLogger({
      service: "capability-gateway",
      env: config.runtime.env,
      level: config.runtime.logLevel,
    });

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const started = performance.now();
    const traceHeader = req.headers["traceparent"];
    const runIdHeader = req.headers["x-run-id"];
    const runId = typeof runIdHeader === "string" ? runIdHeader : undefined;

    try {
      const url = new URL(req.url ?? "/", `http://${host}`);

      if (req.method === "GET" && url.pathname === "/healthz") {
        writeJson(res, 200, { ok: true, service: "capability-gateway" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/tools") {
        assertAllowedOrigin(req.headers["origin"], config.api.corsOrigins);
        authenticateGatewayCaller({
          authorizationHeader: req.headers["authorization"],
          grantHeader:
            typeof req.headers["x-grant"] === "string"
              ? req.headers["x-grant"]
              : undefined,
          hostToken: config.mcp.gatewayHostToken,
          workerToken: config.mcp.gatewayWorkerToken,
          grantSecret: config.mcp.gatewayGrantSecret,
          requireGrantForWorker: false,
        });
        writeJson(res, 200, { tools: GATEWAY_TOOL_CATALOG });
        return;
      }

      if (req.method === "POST" && url.pathname === "/mcp") {
        // 1. Origin guard (mandatory per MCP Streamable HTTP spec)
        assertAllowedOrigin(req.headers["origin"], config.api.corsOrigins);

        // 2. Size-bounded JSON body read BEFORE parsing/auth
        const rawBody = await readJsonWithByteCap(req, 256 * 1024);
        const rpc = (
          typeof rawBody === "object" && rawBody !== null ? rawBody : {}
        ) as JsonRpcRequest;

        // 3. Authentication (constant-time Bearer check + optional HMAC grant verification)
        const caller = authenticateGatewayCaller({
          authorizationHeader: req.headers["authorization"],
          grantHeader:
            typeof req.headers["x-grant"] === "string"
              ? req.headers["x-grant"]
              : undefined,
          hostToken: config.mcp.gatewayHostToken,
          workerToken: config.mcp.gatewayWorkerToken,
          grantSecret: config.mcp.gatewayGrantSecret,
          requireGrantForWorker: options?.requireGrantForWorker ?? false,
        });

        const rpcId = rpc.id ?? null;
        const method = typeof rpc.method === "string" ? rpc.method : "";

        if (method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }

        if (method === "initialize") {
          writeJson(res, 200, {
            jsonrpc: "2.0",
            id: rpcId,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: { tools: {} },
              serverInfo: {
                name: "codeonthefly-capability-gateway",
                version: "0.1.0",
              },
            },
          });
          return;
        }

        if (method === "server/discover" || method === "tools/list") {
          const allowedTools = GATEWAY_TOOL_CATALOG.filter(
            (t) => !caller.grant || caller.grant.allowedTools.includes(t.name),
          );
          writeJson(res, 200, {
            jsonrpc: "2.0",
            id: rpcId,
            result:
              method === "server/discover"
                ? {
                    protocolVersion: "2026-07-28",
                    capabilities: { tools: {} },
                    tools: allowedTools,
                  }
                : { tools: allowedTools },
          });
          return;
        }

        if (method === "tools/call") {
          const toolName =
            typeof rpc.params?.name === "string" ? rpc.params.name : "";
          if (!toolName) {
            throw new GatewayHttpError(400, "model_malformed", "Missing params.name");
          }

          // 4. Tool & grant authorization
          try {
            assertToolAuthorized(caller, toolName);
          } catch (authErr) {
            const auditRef = `aud_${newId()}`;
            logger.warn(
              "gateway.decision",
              {
                tool: toolName,
                caller: caller.kind,
                decision: "deny",
                audit_ref: auditRef,
              },
              runId !== undefined ? { run_id: runId } : {},
            );
            const denied = buildErrorEnvelope({
              errorClass: "connector_denied",
              message:
                authErr instanceof Error ? authErr.message : "Tool access denied",
              auditRef,
            });
            writeJson(res, 403, {
              jsonrpc: "2.0",
              id: rpcId,
              result: denied.mcpResult,
            });
            return;
          }

          // 5. Execute bounded tool & enforce response byte cap on the uniform envelope
          const result = executeGatewayTool(toolName, rpc.params?.arguments, caller);
          const envelopeBytes = Buffer.byteLength(
            JSON.stringify(result.envelope),
            "utf8",
          );
          if (envelopeBytes > caller.maxBytes) {
            const capped = buildErrorEnvelope({
              errorClass: "connector_limit",
              message: `Result exceeds ${caller.maxBytes} byte caller limit`,
              hint: "Narrow filter criteria or reduce limit/group_by.",
            });
            writeJson(res, 200, {
              jsonrpc: "2.0",
              id: rpcId,
              result: capped.mcpResult,
            });
            return;
          }

          logger.info(
            "gateway.decision",
            {
              tool: toolName,
              caller: caller.kind,
              decision: result.envelope.ok ? "allow" : "deny",
              rows: result.envelope.row_count,
              truncated: result.envelope.truncated,
              audit_ref: result.envelope.audit_ref,
              has_traceparent: typeof traceHeader === "string",
            },
            runId !== undefined ? { run_id: runId } : {},
          );

          writeJson(res, 200, {
            jsonrpc: "2.0",
            id: rpcId,
            result: result.mcpResult,
          });
          return;
        }

        writeJson(res, 400, {
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32601, message: `Unsupported method: ${method}` },
        });
        return;
      }

      writeJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof GatewayHttpError) {
        writeJson(res, err.statusCode, {
          error: err.errorClass,
          message: err.message,
        });
        return;
      }
      logger.error("gateway.unhandled_error", {
        message: err instanceof Error ? err.message : String(err),
        duration_ms: Math.round(performance.now() - started),
      });
      writeJson(res, 500, {
        error: "internal_error",
        message: "Internal gateway error",
      });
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

  logger.info("gateway.listening", { host, port: actualPort });

  return {
    port: actualPort,
    url: `http://${host}:${actualPort}/mcp`,
    close(): Promise<void> {
      return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const host = process.env.GATEWAY_BIND_HOST ?? "127.0.0.1";
  void startCapabilityGateway({ host }).catch((err) => {
    process.stderr.write(`Capability Gateway failed to start: ${String(err)}\n`);
    process.exitCode = 1;
  });
}
