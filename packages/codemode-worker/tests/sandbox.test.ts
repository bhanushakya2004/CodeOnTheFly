import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, signRunGrantToken } from "@codeonthefly/shared";
import {
  type CapabilityGatewayServer,
  startCapabilityGateway,
} from "../../capability-gateway/src/server.js";
import {
  type CodemodeWorkerdHandle,
  startCodemodeWorkerd,
} from "../scripts/start-workerd.mjs";

describe("Cloudflare Dynamic Worker Sandbox (workerd + LOADER)", () => {
  const config = loadConfig({ HARNESS_LOG_LEVEL: "error" });
  let gateway: CapabilityGatewayServer;
  let worker: CodemodeWorkerdHandle;

  beforeAll(async () => {
    gateway = await startCapabilityGateway({
      config,
      port: 0,
      requireGrantForWorker: true,
    });
    worker = await startCodemodeWorkerd({
      host: "127.0.0.1",
      port: 0,
      gatewayUrl: gateway.url,
      gatewayToolsUrl: gateway.url.replace(/\/mcp$/, "/tools"),
      gatewayWorkerToken: config.mcp.gatewayWorkerToken,
      codemodeWorkerToken: config.mcp.codemodeWorkerToken,
    });
  }, 30_000);

  afterAll(async () => {
    await worker?.close();
    await gateway?.close();
  });

  async function callCodeTool(
    code: string,
    allowedTools = ["calc_pricing_plans", "calc_tax_and_promos", "calc_fx_rates"],
  ) {
    const grant = signRunGrantToken(config.mcp.gatewayGrantSecret, {
      runId: "01JDSBXRUN",
      variant: "C_codemode",
      allowedTools,
      exp: Date.now() + 60_000,
    });

    const res = await fetch(worker.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mcp.codemodeWorkerToken}`,
        "x-run-id": "01JDSBXRUN",
        "x-execution-id": "01JDEXEC",
        "x-grant": grant,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "code",
          arguments: { code },
        },
      }),
    });

    return (await res.json()) as {
      result: {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: {
          ok: boolean;
          result?: unknown;
          logs: string;
          subcalls: number;
          subcallTrace?: Array<{ index: number; tool: string; durationMs: number; ok: boolean; rows?: number }>;
          durationMs: number;
          truncated: boolean;
          error?: string;
        };
      };
    };
  }

  it("discovers a single `code` tool with generated codemode.* TypeScript declarations", async () => {
    const res = await fetch(worker.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mcp.codemodeWorkerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { tools: Array<{ name: string; description: string }> };
    };
    expect(body.result.tools).toHaveLength(1);
    expect(body.result.tools[0]?.name).toBe("code");
    expect(body.result.tools[0]?.description).toContain("calc_pricing_plans");
  });

  it("executes LLM-generated deterministic math JS inside Dynamic Worker and captures console.log", async () => {
    const payload = await callCodeTool(`
      async () => {
        console.log("computing Pro annual quote with GST & FX inside Dynamic Worker");
        const [planRes, taxRes, fxRes] = await Promise.all([
          codemode.calc_pricing_plans({ plan_id: "pro" }),
          codemode.calc_tax_and_promos({ region: "IN", coupon_code: "STARTUP20" }),
          codemode.calc_fx_rates({ target: "INR" }),
        ]);
        if (!planRes.ok || !taxRes.ok || !fxRes.ok) return { ok: false };
        const plan = planRes.data.plans[0];
        const seats = 140;
        const rawMonthly = seats * plan.base_monthly_usd_per_seat;
        const afterVolume = rawMonthly * (1 - 0.10); // 10% volume slab (50-199 seats)
        const afterAnnual = afterVolume * (1 - plan.annual_discount_pct / 100);
        const promoCap = Math.min(afterAnnual * 0.20, 500);
        const discountedUsd = afterAnnual - promoCap;
        const totalUsd = Number((discountedUsd * 1.18).toFixed(2));
        const totalInr = Number((totalUsd * fxRes.data.rates.INR).toFixed(2));
        return { plan: plan.plan_id, totalUsd, totalInr };
      }
    `);

    expect(payload.result.isError).toBeUndefined();
    expect(payload.result.structuredContent.ok).toBe(true);
    expect(payload.result.structuredContent.subcalls).toBe(3);
    expect(payload.result.structuredContent.subcallTrace).toHaveLength(3);
    expect(payload.result.structuredContent.subcallTrace?.every((s) => s.ok)).toBe(true);
    expect(payload.result.structuredContent.logs).toContain(
      "computing Pro annual quote with GST & FX inside Dynamic Worker",
    );
    expect(payload.result.structuredContent.result).toMatchObject({
      plan: "pro",
      totalUsd: 4338.74,
      totalInr: 370962.27,
    });
  });

  it("S-01 / S-02 / S-03: blocks network egress (fetch/WebSocket) and exposes zero secrets or Node globals", async () => {
    const fetchAttempt = await callCodeTool(`
      async () => {
        await fetch("https://example.com");
        return "unreachable";
      }
    `);
    expect(fetchAttempt.result.structuredContent.ok).toBe(false);
    expect(fetchAttempt.result.structuredContent.error).toBeTruthy();

    const envInspection = await callCodeTool(`
      async () => {
        return {
          processEnvKeys: typeof process !== "undefined" && process.env ? Object.keys(process.env) : [],
          hasRequire: typeof require !== "undefined",
          globalKeys: Object.keys(globalThis).filter((k) => /token|secret|gateway/i.test(k)),
        };
      }
    `);
    expect(envInspection.result.structuredContent.ok).toBe(true);
    expect(envInspection.result.structuredContent.result).toEqual({
      processEnvKeys: [],
      hasRequire: false,
      globalKeys: [],
    });
  });

  it("S-06 / S-07: caps subcalls at 20 and truncates oversized return values", async () => {
    const subcallFlood = await callCodeTool(`
      async () => {
        for (let i = 0; i < 25; i++) {
          await codemode.calc_fx_rates({});
        }
        return "done";
      }
    `);
    expect(subcallFlood.result.structuredContent.ok).toBe(false);
    expect(subcallFlood.result.structuredContent.error).toContain("Subcall limit exceeded");

    const hugeOutput = await callCodeTool(`
      async () => {
        return "x".repeat(40000);
      }
    `);
    expect(hugeOutput.result.structuredContent.ok).toBe(true);
    expect(hugeOutput.result.structuredContent.truncated).toBe(true);
    expect(String(hugeOutput.result.structuredContent.result).length).toBeLessThan(30000);
  });
});
