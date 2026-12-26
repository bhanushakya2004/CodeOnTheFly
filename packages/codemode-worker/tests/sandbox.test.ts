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

  it("computes arbitrary-precision BigInt math, financial formulas, and unit conversions via calc.*", async () => {
    const mathPayload = await callCodeTool(`
      async () => {
        const fact1332 = calc.factorial(1332);
        const div = calc.bigDivDecimal(calc.bigAdd(fact1332, 92), 99, 12);
        const loan = calc.emi(2500000, 8.65, 240);
        const comp = calc.compound(100000, 12, 12, 5);
        const cashflows = [-1000, 400, 450, 500];
        const npv = calc.npv(0.10, cashflows);
        const irr = calc.irr(cashflows);
        const cagr = calc.cagr(100, 200, 5);
        const miles = calc.convertUnits(500, "km", "miles");
        return {
          factDigits: fact1332.length,
          remainder: div.remainder,
          decimalTail: div.decimal.slice(-13),
          scientific: div.scientific,
          rounded: calc.round(1.005, 2),
          kahanSum: calc.sum([0.1, 0.2]),
          monthlyEmi: loan.monthlyEmi,
          compFinal: comp.finalAmount,
          npv,
          irr,
          cagr,
          miles,
        };
      }
    `);

    expect(mathPayload.result.isError).toBeUndefined();
    expect(mathPayload.result.structuredContent.ok).toBe(true);
    expect(mathPayload.result.structuredContent.subcalls).toBe(0);
    expect(mathPayload.result.structuredContent.result).toMatchObject({
      factDigits: 3586,
      // 1332! is divisible by 99 (9 * 11), so (1332! + 92) % 99 === 92, and 92/99 = 0.929292...
      remainder: "92",
      decimalTail: ".929292929292",
      rounded: 1.01,
      monthlyEmi: 21933.51,
      compFinal: 181669.67,
    });
    const out = mathPayload.result.structuredContent.result as {
      scientific: string;
      kahanSum: number;
      npv: number;
      irr: number;
      cagr: number;
      miles: number;
    };
    expect(out.scientific).toBe("2.114032242367976e+3583");
    expect(out.kahanSum).toBeCloseTo(0.3, 12);
    expect(out.npv).toBeGreaterThan(100);
    expect(out.irr).toBeGreaterThan(0.15);
    expect(out.cagr).toBeCloseTo(0.14869835, 6);
    expect(out.miles).toBeCloseTo(310.68559612, 5);
  });

  it("serializes raw BigInt, non-finite numbers, Date, and Set cleanly without JSON crashes", async () => {
    const payload = await callCodeTool(`
      async () => {
        return {
          big: 123456789012345678901234567890n,
          inf: 1 / 0,
          notANum: Number("abc"),
          tags: new Set(["v8", "deterministic"]),
          when: new Date("2026-12-26T00:00:00.000Z"),
        };
      }
    `);

    expect(payload.result.isError).toBeUndefined();
    expect(payload.result.structuredContent.ok).toBe(true);
    expect(payload.result.structuredContent.result).toEqual({
      big: "123456789012345678901234567890",
      inf: "Infinity",
      notANum: "NaN",
      tags: ["v8", "deterministic"],
      when: "2026-12-26T00:00:00.000Z",
    });
  });

  it("still discovers and executes pure calc.* math when Capability Gateway is unreachable", async () => {
    const standaloneWorker = await startCodemodeWorkerd({
      host: "127.0.0.1",
      port: 0,
      gatewayUrl: "http://127.0.0.1:59999/mcp",
      gatewayToolsUrl: "http://127.0.0.1:59999/tools",
      gatewayWorkerToken: config.mcp.gatewayWorkerToken,
      codemodeWorkerToken: config.mcp.codemodeWorkerToken,
    });
    try {
      const discRes = await fetch(standaloneWorker.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.mcp.codemodeWorkerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover" }),
      });
      expect(discRes.status).toBe(200);
      const discJson = (await discRes.json()) as {
        result: { upstreamTools: string[]; tools: Array<{ name: string; description: string }> };
      };
      expect(discJson.result.upstreamTools).toEqual([]);
      expect(discJson.result.tools[0]?.name).toBe("code");
      expect(discJson.result.tools[0]?.description).toContain("calc.factorial");

      const execRes = await fetch(standaloneWorker.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.mcp.codemodeWorkerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "code",
            arguments: {
              code: `async () => {
                const distanceKm = 500;
                const mileage = 20;
                const fuelConsumedL = distanceKm / mileage;
                return { fuelConsumedL, totalCost: calc.round(2000 + 650, 2) };
              }`,
            },
          },
        }),
      });
      expect(execRes.status).toBe(200);
      const execJson = (await execRes.json()) as {
        result: { structuredContent: { ok: boolean; result: unknown } };
      };
      expect(execJson.result.structuredContent.ok).toBe(true);
      expect(execJson.result.structuredContent.result).toEqual({
        fuelConsumedL: 25,
        totalCost: 2650,
      });
    } finally {
      await standaloneWorker.close();
    }
  }, 15_000);
});
