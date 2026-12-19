import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, signRunGrantToken } from "@codeonthefly/shared";
import { startCapabilityGateway, type CapabilityGatewayServer } from "../src/server.js";

const servers: CapabilityGatewayServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

describe("Capability Gateway MCP server & security middleware", () => {
  it("enforces Origin check, Bearer auth, grant verification, and tool allow-list", async () => {
    const config = loadConfig({ HARNESS_LOG_LEVEL: "error" });
    const gw = await startCapabilityGateway({
      config,
      port: 0,
      requireGrantForWorker: true,
    });
    servers.push(gw);

    // 1. Forbidden Origin -> 403
    const badOrigin = await fetch(gw.url, {
      method: "POST",
      headers: {
        Origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(badOrigin.status).toBe(403);

    // 2. Missing Bearer token -> 401
    const noAuth = await fetch(gw.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(noAuth.status).toBe(401);

    // 3. Worker token without required x-grant -> 403
    const missingGrant = await fetch(gw.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mcp.gatewayWorkerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(missingGrant.status).toBe(403);

    // 4. Valid worker token + valid grant -> 200 and executes sample_logs_stats
    const grant = signRunGrantToken(config.mcp.gatewayGrantSecret, {
      runId: "01JDRUN",
      variant: "C_codemode",
      allowedTools: ["sample_logs_stats", "sample_region_metrics"],
      exp: Date.now() + 60_000,
    });

    const statsRes = await fetch(gw.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mcp.gatewayWorkerToken}`,
        "x-grant": grant,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "sample_logs_stats",
          arguments: { group_by: ["service"], filter: { level: "error" } },
        },
      }),
    });
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as {
      result: { structuredContent: { ok: boolean; data: Array<{ key: { service: string }; count: number }> } };
    };
    expect(statsJson.result.structuredContent.ok).toBe(true);
    expect(statsJson.result.structuredContent.data.length).toBeGreaterThan(0);

    // 5. Grant excludes sample_logs_query -> 403
    const deniedTool = await fetch(gw.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mcp.gatewayWorkerToken}`,
        "x-grant": grant,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "sample_logs_query",
          arguments: { limit: 5 },
        },
      }),
    });
    expect(deniedTool.status).toBe(403);
  });

  it("caps host direct calls at 200 rows and supports cursor pagination", async () => {
    const config = loadConfig({ HARNESS_LOG_LEVEL: "error" });
    const gw = await startCapabilityGateway({ config, port: 0 });
    servers.push(gw);

    const res = await fetch(gw.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mcp.gatewayHostToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "sample_logs_query",
          arguments: { limit: 500 },
        },
      }),
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      result: {
        structuredContent: {
          ok: boolean;
          row_count: number;
          truncated: boolean;
          truncation_reason?: string;
          next_cursor: string | null;
        };
      };
    };
    expect(payload.result.structuredContent.ok).toBe(true);
    expect(payload.result.structuredContent.row_count).toBeGreaterThan(0);
    expect(payload.result.structuredContent.row_count).toBeLessThanOrEqual(200);
    expect(payload.result.structuredContent.truncated).toBe(true);
    expect(["row_cap", "byte_cap"]).toContain(
      payload.result.structuredContent.truncation_reason,
    );
    expect(Number(payload.result.structuredContent.next_cursor)).toBe(
      payload.result.structuredContent.row_count,
    );
  });
});
