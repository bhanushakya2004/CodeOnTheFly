import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { HarnessError } from "../src/contracts/errors.js";

describe("loadConfig", () => {
  it("loads safe defaults when environment is empty", () => {
    const cfg = loadConfig({});
    expect(cfg.model.provider).toBe("bedrock-converse");
    expect(cfg.model.modelId).toBe("anthropic.claude-sonnet-5-5");
    expect(cfg.model.effort).toBe("medium");
    expect(cfg.model.maxTokens).toBe(16_000);
    expect(cfg.model.allowFableModels).toBe(true);
    expect(cfg.model.awsRegion).toBe("us-east-1");
    expect(cfg.persistence.harnessDbPath).toBe(
      path.join(cfg.persistence.dataDir, "harness.db"),
    );
    expect(cfg.persistence.checkpointsDbPath).toBe(
      path.join(cfg.persistence.dataDir, "checkpoints.db"),
    );
    expect(cfg.runtime.maxModelCalls).toBe(12);
    expect(cfg.runtime.maxWallTimeMs).toBe(180_000);
    expect(cfg.runtime.recursionLimit).toBe(40);
  });

  it("parses boolean strings and numeric overrides accurately", () => {
    const cfg = loadConfig({
      MODEL_ID: "global.anthropic.claude-opus-5-5",
      MODEL_EFFORT: "high",
      MODEL_MAX_TOKENS: "8192",
      ALLOW_FABLE_MODELS: "true",
      RUN_LIVE_BEDROCK_TESTS: "1",
      HARNESS_MAX_MODEL_CALLS: "5",
      HARNESS_MAX_WALL_TIME_MS: "30000",
    });

    expect(cfg.model.modelId).toBe("global.anthropic.claude-opus-5-5");
    expect(cfg.model.effort).toBe("high");
    expect(cfg.model.maxTokens).toBe(8192);
    expect(cfg.model.allowFableModels).toBe(true);
    expect(cfg.runtime.runLiveBedrockTests).toBe(true);
    expect(cfg.runtime.maxModelCalls).toBe(5);
    expect(cfg.runtime.maxWallTimeMs).toBe(30_000);
  });

  it("fails closed on invalid enum or out-of-range values", () => {
    expect(() => loadConfig({ MODEL_EFFORT: "extreme" })).toThrowError(HarnessError);
    expect(() => loadConfig({ MODEL_MAX_TOKENS: "0" })).toThrowError(HarnessError);
    expect(() => loadConfig({ MODEL_ID: "   " })).toThrowError(HarnessError);
    expect(() => loadConfig({ HARNESS_MAX_WALL_TIME_MS: "100" })).toThrowError(
      HarnessError,
    );
  });

  it("rejects identical file paths for harness.db and checkpoints.db", () => {
    expect(() =>
      loadConfig({
        HARNESS_DB_PATH: "./data/shared.db",
        CHECKPOINTS_DB_PATH: "./data/shared.db",
      }),
    ).toThrowError(/separate SQLite database files/i);
  });

  it("allows :memory: for both databases in isolated unit tests", () => {
    const cfg = loadConfig({
      HARNESS_DB_PATH: ":memory:",
      CHECKPOINTS_DB_PATH: ":memory:",
    });
    expect(cfg.persistence.harnessDbPath).toBe(":memory:");
    expect(cfg.persistence.checkpointsDbPath).toBe(":memory:");
  });
});
