import {
  DynamicWorkerExecutor,
  generateTypesFromJsonSchema,
  type JsonSchemaToolDescriptors,
  truncateResult,
} from "@cloudflare/codemode";

export interface Env {
  LOADER: WorkerLoader;
  ENVIRONMENT?: string;
  GATEWAY_URL?: string;
  GATEWAY_TOOLS_URL?: string;
  GATEWAY_WORKER_TOKEN?: string;
  CODEMODE_WORKER_TOKEN?: string;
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
const MAX_EXECUTION_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_CHARS = 24_000;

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
  const res = await fetch(gatewayToolsUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${gatewayToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Capability Gateway /tools returned HTTP ${res.status}`);
  }
  const payload = await res.json<{ tools?: GatewayToolDescriptor[] }>();
  return payload.tools ?? [];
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
      const types = generateTypesFromJsonSchema(descriptors);
      const description = [
        "Execute an async JavaScript arrow function inside an isolated Cloudflare Dynamic Worker (V8 isolate with no network and no secrets).",
        "",
        "Available capabilities under `codemode.*`:",
        types,
        "",
        "Rules:",
        "- Write plain JavaScript only (no TypeScript annotations) and do deterministic arithmetic inside the worker.",
        "- Always return a compact JSON summary object (check `res.ok` before reading `res.data`).",
        "- Example: async () => { const p = await codemode.calc_pricing_plans({ plan_id: 'pro' }); return p.data; }",
      ].join("\n");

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
      const fns: Record<string, (input?: unknown) => Promise<unknown>> = {};

      for (const tool of tools) {
        fns[tool.name] = async (input: unknown = {}) => {
          subcalls += 1;
          if (subcalls > MAX_SANDBOX_SUBCALLS) {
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

          const gwRes = await fetch(tokens.gatewayUrl, {
            method: "POST",
            headers: gwHeaders,
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: subcalls,
              method: "tools/call",
              params: {
                name: tool.name,
                arguments: input ?? {},
              },
            }),
          });

          const payload = await gwRes.json<Parameters<typeof unwrapMcpPayload>[0]>();
          return unwrapMcpPayload(payload);
        };
      }

      // Instantiate isolated Dynamic Worker with globalOutbound: null and zero secrets in env
      const executor = new DynamicWorkerExecutor({
        loader: env.LOADER,
        timeout: MAX_EXECUTION_TIMEOUT_MS,
        globalOutbound: null,
      });

      const startedAt = Date.now();
      const execResult = await executor.execute(code, [{ name: "codemode", fns }]);
      const durationMs = Date.now() - startedAt;

      const rawLogs = (execResult.logs ?? []).join("\n");
      const truncatedLogs =
        rawLogs.length > 4000 ? `${rawLogs.slice(0, 4000)}\n...[truncated]` : rawLogs;

      if (execResult.error) {
        const structuredError = {
          ok: false,
          error: execResult.error,
          logs: truncatedLogs,
          subcalls,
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

      const rawJson = JSON.stringify(execResult.result) ?? "null";
      const truncatedResult = truncateResult(execResult.result, {
        maxChars: MAX_RESPONSE_CHARS,
      });
      const boundedJson = JSON.stringify(truncatedResult, null, 2) ?? "null";
      const wasTruncated = rawJson.length > MAX_RESPONSE_CHARS;

      const structuredOk = {
        ok: true,
        result: truncatedResult,
        logs: truncatedLogs,
        subcalls,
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
