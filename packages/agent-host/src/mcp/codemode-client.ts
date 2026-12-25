import { sha256Hex, type SubcallTraceEntry } from "@codeonthefly/shared";

export interface DiscoveredCodeTool {
  readonly name: string;
  readonly description: string;
  readonly upstreamTools: readonly string[];
  readonly declarationHash: string;
}

export interface CodeExecutionRequest {
  readonly code: string;
  readonly runId: string;
  readonly executionId: string;
  readonly grantToken: string;
  readonly traceparent?: string;
}

export interface CodeExecutionOutcome {
  readonly ok: boolean;
  readonly result: unknown;
  readonly logs: string;
  readonly subcalls: number;
  readonly subcallTrace?: readonly SubcallTraceEntry[];
  readonly durationMs: number;
  readonly truncated: boolean;
  readonly error?: string;
}

export interface CodeModeExecutorClient {
  discoverCodeTool(forceRefresh?: boolean): Promise<DiscoveredCodeTool>;
  executeCode(input: CodeExecutionRequest): Promise<CodeExecutionOutcome>;
}

interface JsonRpcDiscoveryResponse {
  result?: {
    tools?: Array<{ name?: string; description?: string }>;
    upstreamTools?: string[];
  };
  error?: { message?: string };
}

interface JsonRpcCallResponse {
  result?: {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: {
      ok?: boolean;
      result?: unknown;
      logs?: string;
      subcalls?: number;
      subcallTrace?: SubcallTraceEntry[];
      durationMs?: number;
      truncated?: boolean;
      error?: string;
    };
  };
  error?: { message?: string };
}

/**
 * MCP Streamable HTTP JSON-RPC client for the Cloudflare Code Mode Worker (/mcp).
 * Caches tool discovery with TTL and forwards per-run correlation and grant headers.
 */
export class HttpCodeModeClient implements CodeModeExecutorClient {
  private cached: { expiresAt: number; value: DiscoveredCodeTool } | null = null;
  private readonly cacheTtlMs: number;

  constructor(
    private readonly workerUrl: string,
    private readonly bearerToken: string,
    cacheTtlMs = 30_000,
  ) {
    this.cacheTtlMs = cacheTtlMs;
  }

  async discoverCodeTool(forceRefresh = false): Promise<DiscoveredCodeTool> {
    if (!forceRefresh && this.cached && Date.now() < this.cached.expiresAt) {
      return this.cached.value;
    }

    const res = await fetch(this.workerUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.bearerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "server/discover",
      }),
    });

    if (!res.ok) {
      throw new Error(`Code Mode Worker discovery failed with HTTP ${res.status}`);
    }

    const payload = (await res.json()) as JsonRpcDiscoveryResponse;
    if (payload.error) {
      throw new Error(payload.error.message ?? "Code Mode Worker discovery RPC error");
    }

    const codeTool = payload.result?.tools?.find((t) => t.name === "code");
    if (!codeTool?.description) {
      throw new Error("Code Mode Worker did not advertise the 'code' tool");
    }

    const upstreamTools = payload.result?.upstreamTools ?? [];
    const discovered: DiscoveredCodeTool = {
      name: "code",
      description: codeTool.description,
      upstreamTools,
      declarationHash: sha256Hex(codeTool.description),
    };

    this.cached = {
      expiresAt: Date.now() + this.cacheTtlMs,
      value: discovered,
    };

    return discovered;
  }

  async executeCode(input: CodeExecutionRequest): Promise<CodeExecutionOutcome> {
    const started = Date.now();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.bearerToken}`,
      "Content-Type": "application/json",
      "x-run-id": input.runId,
      "x-execution-id": input.executionId,
      "x-grant": input.grantToken,
    };
    if (input.traceparent) {
      headers["traceparent"] = input.traceparent;
    }

    const res = await fetch(this.workerUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "code",
          arguments: { code: input.code },
        },
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        result: null,
        logs: "",
        subcalls: 0,
        durationMs: Date.now() - started,
        truncated: false,
        error: `Code Mode Worker returned HTTP ${res.status}`,
      };
    }

    const payload = (await res.json()) as JsonRpcCallResponse;
    if (payload.error) {
      return {
        ok: false,
        result: null,
        logs: "",
        subcalls: 0,
        durationMs: Date.now() - started,
        truncated: false,
        error: payload.error.message ?? "Code Mode Worker JSON-RPC error",
      };
    }

    const sc = payload.result?.structuredContent;
    if (sc) {
      return {
        ok: sc.ok === true && !payload.result?.isError,
        result: sc.result ?? null,
        logs: sc.logs ?? "",
        subcalls: sc.subcalls ?? 0,
        ...(Array.isArray(sc.subcallTrace) ? { subcallTrace: sc.subcallTrace } : {}),
        durationMs: sc.durationMs ?? Date.now() - started,
        truncated: sc.truncated ?? false,
        ...(sc.error !== undefined ? { error: sc.error } : {}),
      };
    }

    const text =
      payload.result?.content
        ?.map((c) => c.text ?? "")
        .join("\n")
        .trim() ?? "";

    return {
      ok: !payload.result?.isError,
      result: text,
      logs: "",
      subcalls: 0,
      durationMs: Date.now() - started,
      truncated: false,
      ...(payload.result?.isError ? { error: text || "Sandbox execution failed" } : {}),
    };
  }
}
