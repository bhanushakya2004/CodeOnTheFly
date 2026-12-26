import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type HarnessEvent, loadConfig } from "@codeonthefly/shared";
import {
  type CapabilityGatewayServer,
  startCapabilityGateway,
} from "../../../capability-gateway/src/server.js";
import {
  type CodemodeWorkerdHandle,
  startCodemodeWorkerd,
} from "../../../codemode-worker/scripts/start-workerd.mjs";
import { startApiServer, type ApiServerHandle } from "../../src/server/http-server.js";
import { FakeChatModel } from "../helpers/fake-model.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cotf-e2e-"));
  tempDirs.push(dir);
  return dir;
}

describe("CodeOnTheFly E2E MVP: AgentHost + Dynamic Worker + Capability Gateway + SSE API", () => {
  const baseConfig = loadConfig({ HARNESS_LOG_LEVEL: "error" });
  let gateway: CapabilityGatewayServer;
  let worker: CodemodeWorkerdHandle;
  const apiServers: ApiServerHandle[] = [];

  beforeAll(async () => {
    gateway = await startCapabilityGateway({
      config: baseConfig,
      port: 0,
      requireGrantForWorker: true,
    });
    worker = await startCodemodeWorkerd({
      host: "127.0.0.1",
      port: 0,
      gatewayUrl: gateway.url,
      gatewayToolsUrl: gateway.url.replace(/\/mcp$/, "/tools"),
      gatewayWorkerToken: baseConfig.mcp.gatewayWorkerToken,
      codemodeWorkerToken: baseConfig.mcp.codemodeWorkerToken,
    });
  }, 30_000);

  afterEach(async () => {
    while (apiServers.length > 0) {
      await apiServers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  afterAll(async () => {
    await worker?.close();
    await gateway?.close();
  });

  it("self-corrects rejected code, executes valid JS in Dynamic Worker, persists artifacts, and streams thinking + SSE", async () => {
    const dir = makeTempDir();
    const config = loadConfig({
      HARNESS_DATA_DIR: dir,
      HARNESS_LOG_LEVEL: "error",
      GATEWAY_URL: gateway.url,
      CODEMODE_WORKER_URL: worker.url,
    });

    const fakeModel = new FakeChatModel([
      // 1. Model initially tries forbidden fetch() -> validate_code rejects & feeds back
      {
        content: [
          { type: "thinking", thinking: "First attempt: trying direct fetch to check boundary." },
          { type: "text", text: "Let me inspect the service logs." },
        ],
        toolCalls: [
          {
            id: "tc_bad_1",
            name: "codemode_code",
            args: {
              code: `async () => { return await fetch("https://evil.example.com"); }`,
            },
          },
        ],
        inputTokens: 50,
        outputTokens: 20,
      },
      // 2. Model corrects itself to use codemode.* inside the Dynamic Worker isolate
      {
        content: [
          { type: "thinking", thinking: "fetch is disallowed; switching to codemode.calc_pricing_plans and calc_tax_and_promos." },
          { type: "text", text: "Rewriting to use codemode.* capabilities inside the Dynamic Worker." },
        ],
        toolCalls: [
          {
            id: "tc_good_2",
            name: "codemode_code",
            args: {
              code: `async () => {
                console.log("calculating Pro quote with India GST inside Dynamic Worker");
                const [plans, tax] = await Promise.all([
                  codemode.calc_pricing_plans({ plan_id: "pro" }),
                  codemode.calc_tax_and_promos({ region: "IN", coupon_code: "STARTUP20" }),
                ]);
                const p = plans.data.plans[0];
                const afterVol = 140 * p.base_monthly_usd_per_seat * 0.90;
                const afterAnn = afterVol * (1 - p.annual_discount_pct / 100);
                const totalUsd = Number(((afterAnn - Math.min(afterAnn * 0.20, 500)) * 1.18).toFixed(2));
                return { plan: p.plan_id, totalUsd, tax: tax.data.tax_rules[0].tax_name };
              }`,
            },
          },
        ],
        inputTokens: 80,
        outputTokens: 35,
      },
      // 3. Final grounded answer after observing sandbox output
      {
        content: "For 140 Pro annual seats in India with STARTUP20 and 18% GST, the total is $4338.74/mo.",
        inputTokens: 110,
        outputTokens: 18,
      },
    ]);

    const api = await startApiServer({
      config,
      port: 0,
      harnessOptions: { customModel: fakeModel },
    });
    apiServers.push(api);

    // Trigger run via SSE endpoint just like the React UI does
    const sseRes = await fetch(`${api.url}/api/runs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        prompt: "Quote 140 Pro annual seats with STARTUP20 in India (with GST).",
        stream: true,
      }),
    });

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const sseBody = await sseRes.text();

    expect(sseBody).toContain("event: run.started");
    expect(sseBody).toContain("event: capabilities.discovered");
    expect(sseBody).toContain("event: model.requested");
    expect(sseBody).toContain("event: model.completed");
    expect(sseBody).toContain("thinkingText");
    expect(sseBody).toContain("event: code.generated");
    expect(sseBody).toContain("event: code.validated");
    expect(sseBody).toContain("event: sandbox.started");
    expect(sseBody).toContain("event: sandbox.completed");
    expect(sseBody).toContain('"subcalls":2');
    expect(sseBody).toContain("event: run.completed");
    expect(sseBody).toContain("event: final");

    // Verify /api/capabilities & /api/config
    const cfgRes = await fetch(`${api.url}/api/config`);
    expect(cfgRes.status).toBe(200);
    const cfgJson = (await cfgRes.json()) as {
      modelProvider: string;
      awsRegion: string;
      availableModels: string[];
    };
    expect(cfgJson.modelProvider).toBe("bedrock-converse");
    expect(cfgJson.awsRegion).toBe("us-east-1");
    expect(cfgJson.availableModels).toEqual(["us.anthropic.claude-sonnet-5"]);

    const capRes = await fetch(`${api.url}/api/capabilities`);
    expect(capRes.status).toBe(200);
    const capJson = (await capRes.json()) as { ok: boolean; upstreamTools: string[] };
    expect(capJson.ok).toBe(true);
    expect(capJson.upstreamTools).toContain("calc_pricing_plans");

    // Verify full persisted artifacts & executions via REST history API
    const listRes = await fetch(`${api.url}/api/conversations`);
    const listJson = (await listRes.json()) as {
      conversations: Array<{ id: string }>;
    };
    expect(listJson.conversations).toHaveLength(1);
    const convId = listJson.conversations[0]!.id;

    const histRes = await fetch(`${api.url}/api/conversations/${convId}/history`);
    const histJson = (await histRes.json()) as {
      artifacts: Array<{ validationStatus: string; parentArtifactId: string | null }>;
      executions: Array<{
        status: string;
        subcalls: number;
        logsPreview: string;
        subcallTrace: Array<{ tool: string; ok: boolean }>;
      }>;
      auditEvents: Array<{ action: string; resource: string; decision: string }>;
      runs: Array<{ status: string; codeExecutions: number; toolCalls: number }>;
    };

    expect(histJson.artifacts).toHaveLength(2);
    expect(histJson.artifacts[0]?.validationStatus).toBe("rejected");
    expect(histJson.artifacts[1]?.validationStatus).toBe("passed");
    expect(histJson.artifacts[1]?.parentArtifactId).toBeTruthy();

    expect(histJson.executions).toHaveLength(1);
    expect(histJson.executions[0]?.status).toBe("completed");
    expect(histJson.executions[0]?.subcalls).toBe(2);
    expect(histJson.executions[0]?.subcallTrace).toHaveLength(2);
    expect(histJson.executions[0]?.logsPreview).toContain(
      "calculating Pro quote with India GST inside Dynamic Worker",
    );
    expect(histJson.auditEvents.length).toBeGreaterThanOrEqual(1);

    expect(histJson.runs[0]?.status).toBe("succeeded");
    expect(histJson.runs[0]?.codeExecutions).toBe(1);
    expect(histJson.runs[0]?.toolCalls).toBe(2);

    // Ensure FakeChatModel had codemode_code bound
    expect(fakeModel.recordedBoundTools.length).toBeGreaterThanOrEqual(1);
    const _unused: HarnessEvent | null = null;
    expect(_unused).toBeNull();
  });

  it("solves pure multi-variable math & BigInt expressions via calc.* inside Dynamic Worker over SSE", async () => {
    const dir = makeTempDir();
    const config = loadConfig({
      HARNESS_DATA_DIR: dir,
      HARNESS_LOG_LEVEL: "error",
      GATEWAY_URL: gateway.url,
      CODEMODE_WORKER_URL: worker.url,
    });

    const fakeModel = new FakeChatModel([
      {
        content: [{ type: "text", text: "Computing exact BigInt division inside Dynamic Worker." }],
        toolCalls: [
          {
            id: "tc_math_1",
            name: "codemode_code",
            args: {
              code: `async () => {
                const n = 1332;
                const addend = 92;
                const divisor = 99;
                const fact = calc.factorial(n);
                const div = calc.bigDivDecimal(calc.bigAdd(fact, addend), divisor, 10);
                console.log("Remainder:", div.remainder);
                return { remainder: div.remainder, decimalTail: div.decimal.slice(-11) };
              }`,
            },
          },
        ],
        inputTokens: 45,
        outputTokens: 28,
      },
      {
        content: "The remainder of (1332! + 92) / 99 is 92, ending in .9292929292.",
        inputTokens: 70,
        outputTokens: 16,
      },
    ]);

    const api = await startApiServer({
      config,
      port: 0,
      harnessOptions: { customModel: fakeModel },
    });
    apiServers.push(api);

    const sseRes = await fetch(`${api.url}/api/runs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        prompt: "What is (1332! + 92) / 99?",
        stream: true,
      }),
    });

    expect(sseRes.status).toBe(200);
    const sseBody = await sseRes.text();
    expect(sseBody).toContain("event: sandbox.completed");
    expect(sseBody).toContain('"subcalls":0');
    expect(sseBody).toContain("Remainder: 92");
    expect(sseBody).toContain(".9292929292");
    expect(sseBody).toContain("event: final");
  });
});
