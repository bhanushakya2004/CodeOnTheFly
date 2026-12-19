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

  it("self-corrects rejected code, executes valid JS in Dynamic Worker, persists artifacts, and streams SSE", async () => {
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
        toolCalls: [
          {
            id: "tc_good_2",
            name: "codemode_code",
            args: {
              code: `async () => {
                console.log("analyzing sample services inside Dynamic Worker");
                const stats = await codemode.sample_logs_stats({ group_by: ["service"], filter: { level: "error" } });
                const regions = await codemode.sample_region_metrics({});
                return { topErrorService: stats.data[0]?.key?.service, errorCount: stats.data[0]?.count, regions: regions.data.length };
              }`,
            },
          },
        ],
        inputTokens: 80,
        outputTokens: 35,
      },
      // 3. Final grounded answer after observing sandbox output
      {
        content: "orders-api has the highest error count across 3 monitored regions.",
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
        prompt: "Which service has the most errors across our regions?",
        stream: true,
      }),
    });

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const sseBody = await sseRes.text();

    expect(sseBody).toContain("event: run.started");
    expect(sseBody).toContain("event: code.generated");
    expect(sseBody).toContain("event: code.validated");
    expect(sseBody).toContain("event: sandbox.started");
    expect(sseBody).toContain("event: sandbox.completed");
    expect(sseBody).toContain("event: run.completed");
    expect(sseBody).toContain("event: final");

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
      executions: Array<{ status: string; subcalls: number }>;
      runs: Array<{ status: string; codeExecutions: number; toolCalls: number }>;
    };

    expect(histJson.artifacts).toHaveLength(2);
    expect(histJson.artifacts[0]?.validationStatus).toBe("rejected");
    expect(histJson.artifacts[1]?.validationStatus).toBe("passed");
    expect(histJson.artifacts[1]?.parentArtifactId).toBeTruthy();

    expect(histJson.executions).toHaveLength(1);
    expect(histJson.executions[0]?.status).toBe("completed");
    expect(histJson.executions[0]?.subcalls).toBe(2);

    expect(histJson.runs[0]?.status).toBe("succeeded");
    expect(histJson.runs[0]?.codeExecutions).toBe(1);
    expect(histJson.runs[0]?.toolCalls).toBe(2);

    // Ensure FakeChatModel had codemode_code bound
    expect(fakeModel.recordedBoundTools.length).toBeGreaterThanOrEqual(1);
    // Keep unused import type check clean
    const _unused: HarnessEvent | null = null;
    expect(_unused).toBeNull();
  });
});
