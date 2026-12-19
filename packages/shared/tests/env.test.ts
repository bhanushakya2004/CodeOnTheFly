import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { HarnessError } from "../src/contracts/errors.js";

describe("loadConfig", () => {
  it("loads safe defaults for LiteLLM, Gateway, Code Mode Worker, and API", () => {
    const cfg = loadConfig({});
    expect(cfg.model.provider).toBe("litellm");
    expect(cfg.model.baseUrl).toBe("http://127.0.0.1:4000/v1");
    expect(cfg.model.modelId).toBe("codeonthefly-default");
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

  it("parses LiteLLM overrides, boolean flags, and CORS origins accurately", () => {
    const cfg = loadConfig({
      LITELLM_BASE_URL: "http://litellm:4000/v1",
      LITELLM_API_KEY: "sk-custom-key",
      LITELLM_MODEL: "bedrock/anthropic.claude-sonnet-5-5",
      MODEL_EFFORT: "high",
      MODEL_MAX_TOKENS: "8192",
      ALLOW_FABLE_MODELS: "false",
      RUN_LIVE_LITELLM_TESTS: "1",
      API_CORS_ORIGINS: "http://localhost:5173, http://localhost:3000",
    });

    expect(cfg.model.baseUrl).toBe("http://litellm:4000/v1");
    expect(cfg.model.apiKey).toBe("sk-custom-key");
    expect(cfg.model.modelId).toBe("bedrock/anthropic.claude-sonnet-5-5");
    expect(cfg.model.effort).toBe("high");
    expect(cfg.model.maxTokens).toBe(8192);
    expect(cfg.model.allowFableModels).toBe(false);
    expect(cfg.runtime.runLiveLitellmTests).toBe(true);
    expect(cfg.api.corsOrigins).toEqual([
      "http://localhost:5173",
      "http://localhost:3000",
    ]);
  });

  it("fails closed on invalid URLs, enums, or production dev tokens", () => {
    expect(() => loadConfig({ LITELLM_BASE_URL: "not-a-url" })).toThrowError(
      HarnessError,
    );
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
