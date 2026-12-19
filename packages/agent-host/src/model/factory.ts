import { ChatBedrockConverse } from "@langchain/aws";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { HarnessConfig, ModelEffort, ModelProvider } from "@codeonthefly/shared";
import { assertFablePolicyAllowed, type FableEvaluation } from "./fable-policy.js";

export interface ModelMetadata {
  readonly provider: ModelProvider;
  readonly modelId: string;
  readonly effort: ModelEffort;
  readonly maxTokens: number;
  readonly isFable: boolean;
  readonly fableWarning?: string;
}

export interface CreatedChatModel {
  readonly model: BaseChatModel;
  readonly metadata: ModelMetadata;
}

export interface CreateChatModelOptions {
  readonly modelConfig: HarnessConfig["model"];
  /** Optional model ID override (e.g. from CLI flag --model). */
  readonly modelIdOverride?: string;
  /** Optional injected BaseChatModel test double or custom provider instance. */
  readonly customModel?: BaseChatModel;
}

/**
 * Provider-neutral Model Factory returning a LangChain BaseChatModel.
 * Defaults to Amazon Bedrock Converse without sampling parameters (rejected on Claude 5.5)
 * and restricts tool_choice to "auto".
 */
export function createChatModel(options: CreateChatModelOptions): CreatedChatModel {
  const effectiveModelId = options.modelIdOverride?.trim() || options.modelConfig.modelId;
  const fableEval: FableEvaluation = assertFablePolicyAllowed(
    effectiveModelId,
    options.modelConfig.allowFableModels,
  );

  const metadata: ModelMetadata = {
    provider: options.modelConfig.provider,
    modelId: effectiveModelId,
    effort: options.modelConfig.effort,
    maxTokens: options.modelConfig.maxTokens,
    isFable: fableEval.isFable,
    ...(fableEval.warningMessage !== undefined
      ? { fableWarning: fableEval.warningMessage }
      : {}),
  };

  if (options.customModel !== undefined) {
    return {
      model: options.customModel,
      metadata,
    };
  }

  // Note: Sampling params (temperature, topP) are intentionally omitted for Claude 5.x compatibility,
  // and maxRetries is set to 0 so LangGraph node retryPolicy handles and observes transient retries.
  const bedrockModel = new ChatBedrockConverse({
    model: effectiveModelId,
    region: options.modelConfig.awsRegion,
    maxTokens: options.modelConfig.maxTokens,
    maxRetries: 0,
    clientOptions: { maxAttempts: 1 },
    supportsToolChoiceValues: ["auto"],
  });

  return {
    model: bedrockModel,
    metadata,
  };
}
