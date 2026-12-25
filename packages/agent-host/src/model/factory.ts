import { ChatBedrockConverse } from "@langchain/aws";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { HarnessConfig, ModelEffort, ModelProvider } from "@codeonthefly/shared";
import { assertFablePolicyAllowed, type FableEvaluation } from "./fable-policy.js";

export interface ModelMetadata {
  readonly provider: ModelProvider;
  readonly modelId: string;
  readonly awsRegion: string;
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
  /** Optional model ID override (e.g. from CLI --model or UI selector). */
  readonly modelIdOverride?: string;
  /** Optional injected BaseChatModel test double. */
  readonly customModel?: BaseChatModel;
}

/**
 * Provider-neutral Model Factory returning a LangChain BaseChatModel
 * backed directly by Amazon Bedrock Converse (@langchain/aws).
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
    awsRegion: options.modelConfig.awsRegion,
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

  // Prevent empty-string env vars (e.g. from container overrides) from triggering empty bearer-token signing.
  if (process.env.AWS_BEARER_TOKEN_BEDROCK !== undefined && !process.env.AWS_BEARER_TOKEN_BEDROCK.trim()) {
    delete process.env.AWS_BEARER_TOKEN_BEDROCK;
  }
  if (process.env.AWS_SESSION_TOKEN !== undefined && !process.env.AWS_SESSION_TOKEN.trim()) {
    delete process.env.AWS_SESSION_TOKEN;
  }

  const bearerToken = process.env.AWS_BEARER_TOKEN_BEDROCK?.trim();
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  const sessionToken = process.env.AWS_SESSION_TOKEN?.trim();

  // Sampling params are omitted for Claude 5.x compatibility and maxRetries is 0
  // so LangGraph's RetryPolicy governs transient retries deterministically.
  const bedrockModel = new ChatBedrockConverse({
    model: effectiveModelId,
    region: options.modelConfig.awsRegion,
    maxTokens: options.modelConfig.maxTokens,
    maxRetries: 0,
    clientOptions: { maxAttempts: 1 },
    supportsToolChoiceValues: ["auto"],
    ...(!bearerToken && accessKeyId && secretAccessKey
      ? {
          credentials: {
            accessKeyId,
            secretAccessKey,
            ...(sessionToken ? { sessionToken } : {}),
          },
        }
      : {}),
  });

  return {
    model: bedrockModel,
    metadata,
  };
}
