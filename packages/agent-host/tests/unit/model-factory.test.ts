import { ChatBedrockConverse } from "@langchain/aws";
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

describe("Bedrock Model Factory, Fable Policy & Error Classifier", () => {
  it("constructs ChatBedrockConverse pointed at Amazon Bedrock with tool_choice auto", () => {
    const config = loadConfig({
      MODEL_ID: "us.anthropic.claude-sonnet-5",
      AWS_REGION: "us-east-1",
      MODEL_MAX_TOKENS: "4096",
    });
    const created = createChatModel({ modelConfig: config.model });

    expect(created.model).toBeInstanceOf(ChatBedrockConverse);
    expect(created.metadata.provider).toBe("bedrock-converse");
    expect(created.metadata.modelId).toBe("us.anthropic.claude-sonnet-5");
    expect(created.metadata.awsRegion).toBe("us-east-1");
    expect(created.metadata.isFable).toBe(false);

    const bedrock = created.model as ChatBedrockConverse;
    expect(bedrock.model).toBe("us.anthropic.claude-sonnet-5");
    expect(bedrock.maxTokens).toBe(4096);
    expect(bedrock.supportsToolChoiceValues).toEqual(["auto"]);
  });

  it("supports custom BaseChatModel injection while preserving metadata", () => {
    const config = loadConfig({});
    const fake = new FakeChatModel([{ content: "ok" }]);
    const created = createChatModel({
      modelConfig: config.model,
      modelIdOverride: "us.openai.gpt-5.6-luna",
      customModel: fake,
    });

    expect(created.model).toBe(fake);
    expect(created.metadata.modelId).toBe("us.openai.gpt-5.6-luna");
    expect(created.metadata.isFable).toBe(false);
  });

  it("detects Fable models, emits mandatory warning, and blocks when disallowed", () => {
    expect(isFableModelId("anthropic.claude-fable-5-2")).toBe(true);
    expect(isFableModelId("us.anthropic.claude-sonnet-5")).toBe(false);

    const allowedEval = evaluateFablePolicy("anthropic.claude-fable-5-2", true);
    expect(allowedEval.isFable).toBe(true);
    expect(allowedEval.allowed).toBe(true);
    expect(allowedEval.warningMessage).toContain("costs exceed Opus");

    expect(() =>
      assertFablePolicyAllowed("anthropic.claude-fable-5-2", false),
    ).toThrowError(HarnessError);
  });

  it("classifies stop reasons and Bedrock provider exceptions accurately", () => {
    expect(classifyStopReason("stop")).toBeNull();
    expect(classifyStopReason("content_filter")?.errorClass).toBe("model_refusal");
    expect(classifyStopReason("refusal")?.errorClass).toBe("model_refusal");
    expect(classifyStopReason("length")?.errorClass).toBe("model_truncated");
    expect(classifyStopReason("max_tokens")?.errorClass).toBe("model_truncated");

    const throttled = Object.assign(new Error("Rate limit reached"), {
      name: "ThrottlingException",
      $metadata: { httpStatusCode: 429 },
    });
    expect(classifyModelError(throttled)).toMatchObject({
      errorClass: "model_transient",
      retryable: true,
    });

    const accessDenied = Object.assign(
      new Error("User is not authorized to perform bedrock:InvokeModel with Bearer sk-secret"),
      {
        name: "AccessDeniedException",
        $metadata: { httpStatusCode: 403 },
      },
    );
    const classifiedAuth = classifyModelError(accessDenied);
    expect(classifiedAuth.errorClass).toBe("config_error");
    expect(classifiedAuth.retryable).toBe(false);
    expect(classifiedAuth.message).not.toContain("sk-secret");

    const badReq = Object.assign(new Error("The provided model identifier is invalid."), {
      name: "ValidationException",
      $metadata: { httpStatusCode: 400 },
    });
    expect(classifyModelError(badReq).errorClass).toBe("model_malformed");

    const connRefused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), {
      code: "ECONNREFUSED",
    });
    expect(classifyModelError(connRefused)).toMatchObject({
      errorClass: "model_transient",
      retryable: true,
    });
  });
});
