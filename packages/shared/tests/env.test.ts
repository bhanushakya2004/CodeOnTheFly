import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { HarnessError } from "../src/contracts/errors.js";

describe("loadConfig", () => {
  it("loads safe defaults for Amazon Bedrock, Gateway, Code Mode Worker, and API", () => {
    const cfg = loadConfig({});
    expect(cfg.model.provider).toBe("bedrock-converse");
    expect(cfg.model.modelId).toBe("us.anthropic.claude-sonnet-5");
    expect(cfg.model.awsRegion).toBe("us-east-1");
    expect(cfg.model.effort).toBe("medium");
    expect(cfg.model.maxTokens).toBe(16_000);
    expect(cfg.model.allowFableModels).toBe(true);
    expect(cfg.persistence.harnessDbPath).toBe(
      path.join(cfg.persistence.dataDir, "harness.db"),
    );
    expect(cfg.persistence.checkpointsDbPath).toBe(
      path.join(cfg.persistence.dataDir, "checkpoints.db"),
    );
    expect(cfg.runtime.defaultVariant).toBe("C_codemode");
    expect(cfg.runtime.maxModelCalls).toBe(12);
    expect(cfg.runtime.maxCodeExecutions).toBe(6);
    expect(cfg.runtime.maxCorrections).toBe(2);
    expect(cfg.mcp.gatewayPort).toBe(7100);
    expect(cfg.api.port).toBe(3001);
  });

  it("parses Bedrock overrides, boolean flags, and CORS origins accurately", () => {
    const cfg = loadConfig({
      MODEL_ID: "us.openai.gpt-5.6-luna",
      AWS_REGION: "us-east-2",
      MODEL_EFFORT: "high",
      MODEL_MAX_TOKENS: "8192",
      ALLOW_FABLE_MODELS: "false",
      RUN_LIVE_BEDROCK_TESTS: "1",
      API_CORS_ORIGINS: "http://localhost:5173, http://localhost:3000",
    });

    expect(cfg.model.modelId).toBe("us.openai.gpt-5.6-luna");
    expect(loadConfig({ BEDROCK_MODEL_ID: "openai.gpt-oss-120b-1:0" }).model.modelId).toBe(
      "openai.gpt-oss-120b-1:0",
    );
    expect(cfg.model.awsRegion).toBe("us-east-2");
    expect(cfg.model.effort).toBe("high");
    expect(cfg.model.maxTokens).toBe(8192);
    expect(cfg.model.allowFableModels).toBe(false);
    expect(cfg.runtime.runLiveBedrockTests).toBe(true);
    expect(cfg.api.corsOrigins).toEqual([
      "http://localhost:5173",
      "http://localhost:3000",
    ]);
  });

  it("fails closed on invalid URLs, enums, or production dev tokens", () => {
    expect(() => loadConfig({ GATEWAY_URL: "not-a-url" })).toThrowError(HarnessError);
    expect(() => loadConfig({ MODEL_EFFORT: "extreme" })).toThrowError(HarnessError);
    expect(() => loadConfig({ MODEL_MAX_TOKENS: "0" })).toThrowError(HarnessError);
    expect(() =>
      loadConfig({ HARNESS_ENV: "production" }),
    ).toThrowError(/Production environment requires overriding dev defaults/i);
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
