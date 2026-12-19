import { ChatBedrockConverse } from "@langchain/aws";
import { describe, expect, it } from "vitest";
import { HarnessError, loadConfig } from "@codeonthefly/shared";
import { classifyModelError, classifyStopReason } from "../../src/model/error-classifier.js";
import { assertFablePolicyAllowed, evaluateFablePolicy, isFableModelId } from "../../src/model/fable-policy.js";
import { createChatModel } from "../../src/model/factory.js";
import { FakeChatModel } from "../helpers/fake-model.js";

describe("Model Factory, Fable Policy & Error Classifier", () => {
  it("constructs ChatBedrockConverse without sampling parameters and with auto tool choice", () => {
    const config = loadConfig({ AWS_REGION: "us-west-2" });
    const created = createChatModel({ modelConfig: config.model });

    expect(created.model).toBeInstanceOf(ChatBedrockConverse);
    expect(created.metadata.modelId).toBe("anthropic.claude-sonnet-5-5");
    expect(created.metadata.isFable).toBe(false);

    const bedrock = created.model as ChatBedrockConverse;
    expect(bedrock.model).toBe("anthropic.claude-sonnet-5-5");
    expect(bedrock.region).toBe("us-west-2");
    expect(bedrock.temperature).toBeUndefined();
    expect(bedrock.topP).toBeUndefined();
    expect(bedrock.supportsToolChoiceValues).toEqual(["auto"]);
    expect(bedrock.caller.maxRetries).toBe(0);
    expect(bedrock.clientOptions?.maxAttempts).toBe(1);
  });

  it("supports custom BaseChatModel injection while preserving metadata", () => {
    const config = loadConfig({});
    const fake = new FakeChatModel([{ content: "ok" }]);
    const created = createChatModel({
      modelConfig: config.model,
      modelIdOverride: "anthropic.claude-opus-5-5",
      customModel: fake,
    });

    expect(created.model).toBe(fake);
    expect(created.metadata.modelId).toBe("anthropic.claude-opus-5-5");
    expect(created.metadata.isFable).toBe(false);
  });

  it("detects Fable models, emits mandatory warning, and blocks when disallowed", () => {
    expect(isFableModelId("anthropic.claude-fable-5-2")).toBe(true);
    expect(isFableModelId("anthropic.claude-sonnet-5-5")).toBe(false);

    const allowedEval = evaluateFablePolicy("anthropic.claude-fable-5-2", true);
    expect(allowedEval.isFable).toBe(true);
    expect(allowedEval.allowed).toBe(true);
    expect(allowedEval.warningMessage).toContain("costs exceed Opus");

    expect(() =>
      assertFablePolicyAllowed("anthropic.claude-fable-5-2", false),
    ).toThrowError(HarnessError);
  });

  it("classifies Bedrock stop reasons and provider exceptions accurately", () => {
    expect(classifyStopReason("end_turn")).toBeNull();
    expect(classifyStopReason("refusal")?.errorClass).toBe("model_refusal");
    expect(classifyStopReason("refusal")?.retryable).toBe(false);
    expect(classifyStopReason("max_tokens")?.errorClass).toBe("model_truncated");
    expect(classifyStopReason("max_tokens")?.retryable).toBe(true);

    const throttled = Object.assign(new Error("Rate exceeded"), {
      name: "ThrottlingException",
      $metadata: { httpStatusCode: 429 },
    });
    expect(classifyModelError(throttled)).toMatchObject({
      errorClass: "model_transient",
      retryable: true,
    });

    const denied = Object.assign(new Error("Access denied with Bearer tok_secret"), {
      name: "AccessDeniedException",
      $metadata: { httpStatusCode: 403 },
    });
    const classifiedDenied = classifyModelError(denied);
    expect(classifiedDenied.errorClass).toBe("config_error");
    expect(classifiedDenied.retryable).toBe(false);
    expect(classifiedDenied.message).not.toContain("tok_secret");

    const validation = Object.assign(new Error("Invalid tool_choice"), {
      name: "ValidationException",
      $metadata: { httpStatusCode: 400 },
    });
    expect(classifyModelError(validation).errorClass).toBe("model_malformed");

    const timeout = Object.assign(new Error("connect ETIMEDOUT"), {
      code: "ETIMEDOUT",
    });
    expect(classifyModelError(timeout)).toMatchObject({
      errorClass: "model_transient",
      retryable: true,
    });
  });
});
