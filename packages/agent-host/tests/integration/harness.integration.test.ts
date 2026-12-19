import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type HarnessEvent, loadConfig, StructuredLogger } from "@codeonthefly/shared";
import { createAgentHarness } from "../../src/graph/harness.js";
import { FakeChatModel } from "../helpers/fake-model.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cotf-integ-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("AgentHarness integration lifecycle", () => {
  it("resumes multi-turn conversation across simulated process restart via SqliteSaver", async () => {
    const dir = makeTempDir();
    const config = loadConfig({
      HARNESS_DATA_DIR: dir,
      HARNESS_LOG_LEVEL: "error",
    });

    // Process 1: Turn 1
    const modelTurn1 = new FakeChatModel([
      {
        content: "My favorite database is PostgreSQL.",
        inputTokens: 40,
        outputTokens: 15,
        cacheReadTokens: 10,
      },
    ]);
    const harness1 = createAgentHarness({ config, customModel: modelTurn1 });
    const res1 = await harness1.run({ prompt: "Remember PostgreSQL for this thread." });
    expect(res1.ok).toBe(true);
    expect(res1.usage.inputTokens).toBe(40);
    harness1.close();

    // Process 2: Brand-new harness instance reading the same SQLite files
    const modelTurn2 = new FakeChatModel([
      {
        content: "You asked me to remember PostgreSQL earlier.",
        inputTokens: 65,
        outputTokens: 20,
        cacheReadTokens: 35,
      },
    ]);
    const harness2 = createAgentHarness({ config, customModel: modelTurn2 });
    try {
      const res2 = await harness2.run({
        conversationId: res1.conversationId,
        prompt: "Which database did I ask you to remember?",
      });

      expect(res2.ok).toBe(true);
      expect(res2.conversationId).toBe(res1.conversationId);
      // Verify Turn 2 received System + Turn1 Human + Turn1 AI + Turn2 Human
      expect(modelTurn2.recordedCalls[0]).toHaveLength(4);
      // Verify Overwrite reset per-run token usage rather than accumulating Turn 1
      expect(res2.usage).toEqual({
        inputTokens: 65,
        outputTokens: 20,
        totalTokens: 85,
        cacheReadTokens: 35,
        cacheWriteTokens: 0,
      });

      const history = await harness2.getConversationHistory(res1.conversationId);
      expect(history.messages).toHaveLength(4);
      expect(history.runs).toHaveLength(2);
      expect(history.checkpoints.length).toBeGreaterThanOrEqual(10);
      expect(harness2.verifyAuditChain()).toEqual({ valid: true, checkedCount: 4 });
    } finally {
      harness2.close();
    }
  });

  it("records Fable model warning in events, logs, runs table, and audit_events", async () => {
    const dir = makeTempDir();
    const logLines: string[] = [];
    const logger = new StructuredLogger({
      service: "agent-host",
      env: "test",
      level: "info",
      sink: (line) => logLines.push(line),
    });

    const config = loadConfig({ HARNESS_DATA_DIR: dir });
    const fakeModel = new FakeChatModel([{ content: "Fable test reply" }]);
    const harness = createAgentHarness({ config, customModel: fakeModel, logger });
    const events: HarnessEvent[] = [];

    try {
      const res = await harness.run({
        prompt: "Test Fable governance",
        modelIdOverride: "anthropic.claude-fable-5-2",
        onEvent: (ev) => events.push(ev),
      });

      expect(res.ok).toBe(true);
      expect(res.modelIsFable).toBe(true);
      expect(res.fableWarning).toContain("costs exceed Opus");
      expect(events.some((e) => e.type === "model.fable_warning")).toBe(true);

      const auditEvents = harness.getAuditEventsForRun(res.runId);
      expect(auditEvents.some((a) => a.action === "model.fable_warning")).toBe(true);

      const history = await harness.getConversationHistory(res.conversationId);
      expect(history.runs[0]?.modelIsFable).toBe(true);

      expect(logLines.some((line) => line.includes('"event":"model.fable_selected"'))).toBe(
        true,
      );
    } finally {
      harness.close();
    }
  });

  it("retries transient throttling errors via LangGraph RetryPolicy and succeeds", async () => {
    const dir = makeTempDir();
    const config = loadConfig({ HARNESS_DATA_DIR: dir, HARNESS_LOG_LEVEL: "error" });
    const throttled = Object.assign(new Error("Bedrock throttled"), {
      name: "ThrottlingException",
      $metadata: { httpStatusCode: 429 },
    });

    const fakeModel = new FakeChatModel([
      { error: throttled },
      { error: throttled },
      { content: "Recovered after backoff!" },
    ]);

    const harness = createAgentHarness({
      config,
      customModel: fakeModel,
      retryInitialIntervalMs: 5,
      retryMaxAttempts: 3,
    });

    try {
      const res = await harness.run({ prompt: "Trigger transient retry" });
      expect(res.ok).toBe(true);
      expect(res.status).toBe("succeeded");
      expect(res.answer).toBe("Recovered after backoff!");
      expect(fakeModel.recordedCalls).toHaveLength(3);
    } finally {
      harness.close();
    }
  });

  it("fails cleanly without retrying when model returns stop_reason=refusal", async () => {
    const dir = makeTempDir();
    const config = loadConfig({ HARNESS_DATA_DIR: dir, HARNESS_LOG_LEVEL: "error" });
    const fakeModel = new FakeChatModel([
      { content: "", stopReason: "refusal", inputTokens: 20, outputTokens: 5 },
    ]);

    const harness = createAgentHarness({ config, customModel: fakeModel });
    try {
      const res = await harness.run({ prompt: "Refusal scenario" });
      expect(res.ok).toBe(false);
      expect(res.status).toBe("failed");
      expect(res.error?.errorClass).toBe("model_refusal");
      expect(fakeModel.recordedCalls).toHaveLength(1);

      const history = await harness.getConversationHistory(res.conversationId);
      expect(history.runs[0]?.status).toBe("failed");
      expect(history.runs[0]?.errorClass).toBe("model_refusal");
    } finally {
      harness.close();
    }
  });

  it("exhausts gracefully when retryable failures exceed maxAttempts", async () => {
    const dir = makeTempDir();
    const config = loadConfig({ HARNESS_DATA_DIR: dir, HARNESS_LOG_LEVEL: "error" });
    const throttled = Object.assign(new Error("Still throttled"), {
      name: "ThrottlingException",
      $metadata: { httpStatusCode: 429 },
    });

    const fakeModel = new FakeChatModel([
      { error: throttled },
      { error: throttled },
    ]);

    const harness = createAgentHarness({
      config,
      customModel: fakeModel,
      retryInitialIntervalMs: 5,
      retryMaxAttempts: 2,
    });

    try {
      const res = await harness.run({ prompt: "Exceed retries" });
      expect(res.ok).toBe(false);
      expect(res.status).toBe("failed");
      expect(res.error?.errorClass).toBe("model_transient");

      const history = await harness.getConversationHistory(res.conversationId);
      expect(history.runs[0]?.status).toBe("failed");
      expect(history.runs[0]?.errorClass).toBe("model_transient");
      expect(harness.verifyAuditChain().valid).toBe(true);
    } finally {
      harness.close();
    }
  });
});
