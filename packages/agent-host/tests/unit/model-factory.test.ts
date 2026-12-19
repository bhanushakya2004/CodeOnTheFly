import { ChatOpenAI } from "@langchain/openai";
import { describe, expect, it } from "vitest";
import { HarnessError, loadConfig } from "@codeonthefly/shared";
import { classifyModelError, classifyStopReason } from "../../src/model/error-classifier.js";
import {
  assertFablePolicyAllowed,
  evaluateFablePolicy,
  isFableModelId,
} from "../../src/model/fable-policy.js";
import { createChatModel } from "../../src/model/factory.js";
import { FakeChatModel } from "../helpers/fake-model.js";

describe("LiteLLM Model Factory, Fable Policy & Error Classifier", () => {
  it("constructs ChatOpenAI pointed at LiteLLM proxy with Chat Completions mode", () => {
    const config = loadConfig({
      LITELLM_BASE_URL: "http://litellm:4000/v1",
      LITELLM_API_KEY: "sk-test-litellm",
      LITELLM_MODEL: "bedrock/anthropic.claude-sonnet-5-5",
      MODEL_MAX_TOKENS: "4096",
    });
    const created = createChatModel({ modelConfig: config.model });

    expect(created.model).toBeInstanceOf(ChatOpenAI);
    expect(created.metadata.provider).toBe("litellm");
    expect(created.metadata.modelId).toBe("bedrock/anthropic.claude-sonnet-5-5");
    expect(created.metadata.baseUrl).toBe("http://litellm:4000/v1");
    expect(created.metadata.isFable).toBe(false);

    const openai = created.model as ChatOpenAI;
    expect(openai.model).toBe("bedrock/anthropic.claude-sonnet-5-5");
    expect(openai.maxTokens).toBe(4096);
    expect(openai.clientConfig?.baseURL).toBe("http://litellm:4000/v1");
  });

  it("supports custom BaseChatModel injection while preserving metadata", () => {
    const config = loadConfig({});
    const fake = new FakeChatModel([{ content: "ok" }]);
    const created = createChatModel({
      modelConfig: config.model,
      modelIdOverride: "openai-gpt4o",
      customModel: fake,
    });

    expect(created.model).toBe(fake);
    expect(created.metadata.modelId).toBe("openai-gpt4o");
    expect(created.metadata.isFable).toBe(false);
  });

  it("detects Fable models, emits mandatory warning, and blocks when disallowed", () => {
    expect(isFableModelId("anthropic.claude-fable-5-2")).toBe(true);
    expect(isFableModelId("codeonthefly-default")).toBe(false);

    const allowedEval = evaluateFablePolicy("bedrock/anthropic.claude-fable-5-2", true);
    expect(allowedEval.isFable).toBe(true);
    expect(allowedEval.allowed).toBe(true);
    expect(allowedEval.warningMessage).toContain("costs exceed Opus");

    expect(() =>
      assertFablePolicyAllowed("anthropic.claude-fable-5-2", false),
    ).toThrowError(HarnessError);
  });

  it("classifies stop reasons and LiteLLM/OpenAI/Bedrock provider exceptions accurately", () => {
    expect(classifyStopReason("stop")).toBeNull();
    expect(classifyStopReason("content_filter")?.errorClass).toBe("model_refusal");
    expect(classifyStopReason("refusal")?.errorClass).toBe("model_refusal");
    expect(classifyStopReason("length")?.errorClass).toBe("model_truncated");
    expect(classifyStopReason("max_tokens")?.errorClass).toBe("model_truncated");

    const rateLimit = Object.assign(new Error("Rate limit reached"), {
      name: "RateLimitError",
      status: 429,
    });
    expect(classifyModelError(rateLimit)).toMatchObject({
      errorClass: "model_transient",
      retryable: true,
    });

    const authErr = Object.assign(new Error("Invalid API key Bearer sk-secret"), {
      name: "AuthenticationError",
      status: 401,
    });
    const classifiedAuth = classifyModelError(authErr);
    expect(classifiedAuth.errorClass).toBe("config_error");
    expect(classifiedAuth.retryable).toBe(false);
    expect(classifiedAuth.message).not.toContain("sk-secret");

    const badReq = Object.assign(new Error("Unknown model alias"), {
      name: "BadRequestError",
      status: 400,
    });
    expect(classifyModelError(badReq).errorClass).toBe("model_malformed");

    const connRefused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:4000"), {
      code: "ECONNREFUSED",
    });
    expect(classifyModelError(connRefused)).toMatchObject({
      errorClass: "model_transient",
      retryable: true,
    });
  });
});
