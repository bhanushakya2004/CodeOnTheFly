import {
  DynamicWorkerExecutor,
  generateTypesFromJsonSchema,
  type JsonSchemaToolDescriptors,
  truncateResult,
} from "@cloudflare/codemode";
import { CALC_PRELUDE, CALC_TYPES_DECLARATION } from "./math-prelude.js";

export interface Env {
  LOADER: WorkerLoader;
  ENVIRONMENT?: string;
  GATEWAY_URL?: string;
  GATEWAY_TOOLS_URL?: string;
  GATEWAY_WORKER_TOKEN?: string;
  CODEMODE_WORKER_TOKEN?: string;
  SANDBOX_TIMEOUT_MS?: string;
}

interface GatewayToolDescriptor {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

const MAX_SANDBOX_SUBCALLS = 20;
const DEFAULT_EXECUTION_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_CHARS = 24_000;

function resolveTimeoutMs(env: Env): number {
  if (!env.SANDBOX_TIMEOUT_MS) return DEFAULT_EXECUTION_TIMEOUT_MS;
  const parsed = Number.parseInt(env.SANDBOX_TIMEOUT_MS, 10);
  if (!Number.isFinite(parsed) || parsed < 1_000 || parsed > 60_000) {
    return DEFAULT_EXECUTION_TIMEOUT_MS;
  }
  return parsed;
}

/**
 * Normalizes non-JSON sandbox values (BigInt, Infinity/NaN, Date, Map, Set, circular refs)
 * into clean JSON-safe primitives before truncation and serialization.
 */
function normalizeSandboxResult(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return "[Function]";

  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    if (value instanceof Date) return value.toISOString();

    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map((item) => normalizeSandboxResult(item, seen));
      }
      if (value instanceof Set) {
        return Array.from(value, (item) => normalizeSandboxResult(item, seen));
      }
      if (value instanceof Map) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of value.entries()) {
          out[String(k)] = normalizeSandboxResult(v, seen);
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (v !== undefined) {
          out[k] = normalizeSandboxResult(v, seen);
        }
      }
      return out;
    } finally {
      seen.delete(value);
    }
  }

  return "[Unsupported]";
}

interface SubcallTraceEntry {
  readonly index: number;
  readonly tool: string;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly rows?: number;
  readonly error?: string;
}

function logWorkerEvent(
  event: string,
  fields: Record<string, unknown>,
  level: "info" | "error" = "info",
): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: "codemode-worker",
      level,
      event,
      ...fields,
    }),
  );
}

const DEV_HOST_WORKER_TOKEN = "dev-host-worker-token";
const DEV_WORKER_GATEWAY_TOKEN = "dev-worker-gateway-token";

async function constantTimeBearerMatch(
  authHeader: string | null,
  expectedToken: string,
): Promise<boolean> {
  if (!authHeader || !expectedToken) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match?.[1]) {
    return false;
  }

  const encoder = new TextEncoder();
  const [actualDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(match[1].trim())),
    crypto.subtle.digest("SHA-256", encoder.encode(expectedToken)),
  ]);

  const a = new Uint8Array(actualDigest);
  const b = new Uint8Array(expectedDigest);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function resolveTokens(env: Env): {
  inboundToken: string;
  gatewayToken: string;
  gatewayUrl: string;
  gatewayToolsUrl: string;
} {
  const isProd = env.ENVIRONMENT === "production";
  const inboundToken = env.CODEMODE_WORKER_TOKEN ?? (isProd ? "" : DEV_HOST_WORKER_TOKEN);
  const gatewayToken = env.GATEWAY_WORKER_TOKEN ?? (isProd ? "" : DEV_WORKER_GATEWAY_TOKEN);
  if (!inboundToken || !gatewayToken) {
    throw new Error("Missing required CODEMODE_WORKER_TOKEN or GATEWAY_WORKER_TOKEN");
  }
  return {
    inboundToken,
    gatewayToken,
    gatewayUrl: env.GATEWAY_URL ?? "http://127.0.0.1:7100/mcp",
    gatewayToolsUrl: env.GATEWAY_TOOLS_URL ?? "http://127.0.0.1:7100/tools",
  };
}

async function fetchGatewayTools(
  gatewayToolsUrl: string,
  gatewayToken: string,
): Promise<GatewayToolDescriptor[]> {
  try {
    const res = await fetch(gatewayToolsUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${gatewayToken}`,
      },
    });
    if (!res.ok) {
      logWorkerEvent(
        "codemode_worker.gateway_unavailable",
        { status: res.status, gateway_tools_url: gatewayToolsUrl },
        "error",
      );
      return [];
    }
    const payload = await res.json<{ tools?: GatewayToolDescriptor[] }>();
    return payload.tools ?? [];
  } catch (err) {
    logWorkerEvent(
      "codemode_worker.gateway_unavailable",
      {
        message: err instanceof Error ? err.message : String(err),
        gateway_tools_url: gatewayToolsUrl,
      },
      "error",
    );
    return [];
  }
}

function unwrapMcpPayload(rpcResponse: {
  result?: {
    isError?: boolean;
    structuredContent?: unknown;
    content?: Array<{ type?: string; text?: string }>;
  };
  error?: { message?: string } | string;
  message?: string;
}): unknown {
  if (rpcResponse.error) {
    const errMsg =
      typeof rpcResponse.error === "string"
        ? rpcResponse.message ?? rpcResponse.error
        : rpcResponse.error.message ?? rpcResponse.message;
    throw new Error(errMsg ?? "Gateway JSON-RPC error");
  }
  const result = rpcResponse.result;
  if (!result) {
    return null;
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  if (result.content && result.content.length > 0) {
    const text = result.content.map((c) => c.text ?? "").join("\n");
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  return result;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/healthz") {
      return jsonResponse({ ok: true, service: "codemode-worker" });
    }

    if (request.method !== "POST" || url.pathname !== "/mcp") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    let tokens;
    try {
      tokens = resolveTokens(env);
    } catch (err) {
      return jsonResponse(
        { error: "config_error", message: err instanceof Error ? err.message : String(err) },
        500,
      );
    }

    const authorized = await constantTimeBearerMatch(
      request.headers.get("authorization"),
      tokens.inboundToken,
    );
    if (!authorized) {
      return jsonResponse({ error: "unauthorized", message: "Invalid Bearer token" }, 401);
    }

    let rpc: JsonRpcRequest;
    try {
      rpc = await request.json<JsonRpcRequest>();
    } catch {
      return jsonResponse({ error: "bad_request", message: "Invalid JSON body" }, 400);
    }

    const rpcId = rpc.id ?? null;
    const method = typeof rpc.method === "string" ? rpc.method : "";

    if (method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }

    if (method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "codeonthefly-codemode-worker", version: "0.1.0" },
        },
      });
    }

    const tools = await fetchGatewayTools(tokens.gatewayToolsUrl, tokens.gatewayToken);

    if (method === "server/discover" || method === "tools/list") {
      const descriptors: JsonSchemaToolDescriptors = {};
      for (const t of tools) {
        descriptors[t.name] = {
          ...(t.description !== undefined ? { description: t.description } : {}),
          inputSchema: t.inputSchema,
        };
      }
      const codemodeTypes =
        tools.length > 0 ? generateTypesFromJsonSchema(descriptors) : null;

      const descriptionSections = [
        "Execute an async JavaScript arrow function inside an isolated Cloudflare Dynamic Worker (V8 isolate with no network and no host secrets).",
        "",
        "Built-in deterministic math & financial toolkit (`calc.*`, synchronous, zero RPC):",
        CALC_TYPES_DECLARATION,
      ];

      if (codemodeTypes) {
        descriptionSections.push(
          "",
          "Authorized backend capabilities (`codemode.*`, async RPC):",
          codemodeTypes,
        );
      }

      descriptionSections.push(
        "",
        "Rules:",
        "- Write plain JavaScript only (no TypeScript annotations) and compute ALL math/financial/unit logic inside this worker instead of doing mental arithmetic.",
        "- Define extracted input variables clearly at the top of the function so users can verify them.",
        "- Use `calc.factorial` / `calc.bigDivDecimal` / `BigInt` for large integers (e.g. `1332!`), and `calc.round` / `calc.sum` / `calc.emi` / `calc.compound` for financial precision.",
        "- Return a compact JSON summary object (if calling `codemode.*`, check `res.ok` before reading `res.data`).",
        "- Pure math example: async () => { const f = calc.factorial(1332); return calc.bigDivDecimal(calc.bigAdd(f, 92), 99, 16); }",
      );

      const description = descriptionSections.join("\n");

      const codeTool = {
        name: "code",
        title: "Execute JavaScript in Dynamic Worker Sandbox",
        description,
        inputSchema: {
          type: "object",
          properties: {
            code: {
              type: "string",
              description: "JavaScript async arrow function (`async () => { ... }`)",
            },
          },
          required: ["code"],
        },
      };

      return jsonResponse({
        jsonrpc: "2.0",
        id: rpcId,
        result:
          method === "server/discover"
            ? {
                protocolVersion: "2026-07-28",
                capabilities: { tools: {} },
                tools: [codeTool],
                upstreamTools: tools.map((t) => t.name),
              }
            : { tools: [codeTool] },
      });
    }

    if (method === "tools/call") {
      const toolName = typeof rpc.params?.name === "string" ? rpc.params.name : "";
      if (toolName !== "code") {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: rpcId,
            result: {
              isError: true,
              content: [{ type: "text", text: `Unknown Code Mode tool: ${toolName}` }],
            },
          },
          400,
        );
      }

      const args = (rpc.params?.arguments ?? {}) as { code?: unknown };
      const code = typeof args.code === "string" ? args.code : "";
      if (!code.trim()) {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: rpcId,
            result: {
              isError: true,
              content: [{ type: "text", text: "Missing non-empty 'code' string" }],
            },
          },
          400,
        );
      }

      const runId = request.headers.get("x-run-id") ?? "";
      const executionId = request.headers.get("x-execution-id") ?? "";
      const grantToken = request.headers.get("x-grant") ?? "";
      const traceparent = request.headers.get("traceparent") ?? "";

      let subcalls = 0;
      const subcallTrace: SubcallTraceEntry[] = [];
      const fns: Record<string, (input?: unknown) => Promise<unknown>> = {};

      for (const tool of tools) {
        fns[tool.name] = async (input: unknown = {}) => {
          subcalls += 1;
          const callIndex = subcalls;
          if (callIndex > MAX_SANDBOX_SUBCALLS) {
            throw new Error(
              `Subcall limit exceeded: maximum ${MAX_SANDBOX_SUBCALLS} codemode.* calls allowed per execution`,
            );
          }

          const gwHeaders: Record<string, string> = {
            Authorization: `Bearer ${tokens.gatewayToken}`,
            "Content-Type": "application/json",
          };
          if (grantToken) gwHeaders["x-grant"] = grantToken;
          if (runId) gwHeaders["x-run-id"] = runId;
          if (executionId) gwHeaders["x-execution-id"] = executionId;
          if (traceparent) gwHeaders["traceparent"] = traceparent;

          const rpcStart = Date.now();
          try {
            const gwRes = await fetch(tokens.gatewayUrl, {
              method: "POST",
              headers: gwHeaders,
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: callIndex,
                method: "tools/call",
                params: {
                  name: tool.name,
                  arguments: input ?? {},
                },
              }),
            });

            const payload = await gwRes.json<Parameters<typeof unwrapMcpPayload>[0]>();
            const unwrapped = unwrapMcpPayload(payload);
            const rpcDurationMs = Date.now() - rpcStart;
            const envObj =
              typeof unwrapped === "object" && unwrapped !== null
                ? (unwrapped as {
                    ok?: unknown;
                    row_count?: unknown;
                    error?: { message?: unknown };
                  })
                : null;
            const rpcOk = envObj && typeof envObj.ok === "boolean" ? envObj.ok : gwRes.ok;
            const rows =
              envObj && typeof envObj.row_count === "number" ? envObj.row_count : undefined;
            const rpcErrMsg =
              !rpcOk && envObj?.error && typeof envObj.error.message === "string"
                ? envObj.error.message
                : undefined;

            subcallTrace.push({
              index: callIndex,
              tool: tool.name,
              durationMs: rpcDurationMs,
              ok: rpcOk,
              ...(rows !== undefined ? { rows } : {}),
              ...(rpcErrMsg !== undefined ? { error: rpcErrMsg } : {}),
            });

            logWorkerEvent("codemode_worker.rpc", {
              run_id: runId || undefined,
              execution_id: executionId || undefined,
              subcall: callIndex,
              tool: tool.name,
              duration_ms: rpcDurationMs,
              ok: rpcOk,
              ...(rows !== undefined ? { rows } : {}),
              ...(rpcErrMsg !== undefined ? { error: rpcErrMsg } : {}),
            });

            return unwrapped;
          } catch (rpcErr) {
            const rpcDurationMs = Date.now() - rpcStart;
            const message = rpcErr instanceof Error ? rpcErr.message : String(rpcErr);
            subcallTrace.push({
              index: callIndex,
              tool: tool.name,
              durationMs: rpcDurationMs,
              ok: false,
              error: message,
            });
            logWorkerEvent(
              "codemode_worker.rpc",
              {
                run_id: runId || undefined,
                execution_id: executionId || undefined,
                subcall: callIndex,
                tool: tool.name,
                duration_ms: rpcDurationMs,
                ok: false,
                error: message,
              },
              "error",
            );
            throw rpcErr;
          }
        };
      }

      // Instantiate isolated Dynamic Worker with globalOutbound: null and zero secrets in env
      const executor = new DynamicWorkerExecutor({
        loader: env.LOADER,
        timeout: resolveTimeoutMs(env),
        globalOutbound: null,
      });

      logWorkerEvent("codemode_worker.isolate.started", {
        run_id: runId || undefined,
        execution_id: executionId || undefined,
        code_bytes: code.length,
        tools_bound: tools.length,
      });

      const startedAt = Date.now();
      const execResult = await executor.execute(code, [
        { name: "codemode", fns },
        { name: "calc", fns: {}, prelude: CALC_PRELUDE },
      ]);
      const durationMs = Date.now() - startedAt;

      const rawLogs = (execResult.logs ?? []).join("\n");
      const truncatedLogs =
        rawLogs.length > 4000 ? `${rawLogs.slice(0, 4000)}\n...[truncated]` : rawLogs;

      if (execResult.error) {
        logWorkerEvent(
          "codemode_worker.isolate.failed",
          {
            run_id: runId || undefined,
            execution_id: executionId || undefined,
            duration_ms: durationMs,
            subcalls,
            logs_bytes: truncatedLogs.length,
            error: execResult.error,
          },
          "error",
        );

        const structuredError = {
          ok: false,
          error: execResult.error,
          logs: truncatedLogs,
          subcalls,
          subcallTrace,
          durationMs,
          truncated: false,
        };
        return jsonResponse({
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: `Error: ${execResult.error}${truncatedLogs ? `\nConsole logs:\n${truncatedLogs}` : ""}`,
              },
            ],
            structuredContent: structuredError,
          },
        });
      }

      const safeResult = normalizeSandboxResult(execResult.result);
      const rawJson = JSON.stringify(safeResult) ?? "null";
      const truncatedResult = truncateResult(safeResult, {
        maxChars: MAX_RESPONSE_CHARS,
      });
      const boundedJson = JSON.stringify(truncatedResult, null, 2) ?? "null";
      const wasTruncated = rawJson.length > MAX_RESPONSE_CHARS;

      logWorkerEvent("codemode_worker.isolate.completed", {
        run_id: runId || undefined,
        execution_id: executionId || undefined,
        duration_ms: durationMs,
        subcalls,
        logs_bytes: truncatedLogs.length,
        result_bytes: boundedJson.length,
        truncated: wasTruncated,
      });

      const structuredOk = {
        ok: true,
        result: truncatedResult,
        logs: truncatedLogs,
        subcalls,
        subcallTrace,
        durationMs,
        truncated: wasTruncated,
      };

      return jsonResponse({
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          content: [{ type: "text", text: boundedJson }],
          structuredContent: structuredOk,
        },
      });
    }

    return jsonResponse(
      {
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32601, message: `Unsupported method: ${method}` },
      },
      400,
    );
  },
};
