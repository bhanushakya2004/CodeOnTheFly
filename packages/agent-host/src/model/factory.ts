import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatOpenAI } from "@langchain/openai";
import type { HarnessConfig, ModelEffort, ModelProvider } from "@codeonthefly/shared";
import { assertFablePolicyAllowed, type FableEvaluation } from "./fable-policy.js";

export interface ModelMetadata {
  readonly provider: ModelProvider;
  readonly modelId: string;
  readonly baseUrl: string;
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
  /** Optional model alias override (e.g. from CLI --model or UI selector). */
  readonly modelIdOverride?: string;
  /** Optional injected BaseChatModel test double. */
  readonly customModel?: BaseChatModel;
  /** Optional run correlation metadata sent to LiteLLM for centralized token/spend tracking. */
  readonly litellmMetadata?: {
    readonly runId?: string;
    readonly traceId?: string;
    readonly conversationId?: string;
    readonly tags?: readonly string[];
  };
}

/**
 * Provider-neutral Model Factory returning a LangChain BaseChatModel routed through
 * the LiteLLM OpenAI-compatible central proxy gateway.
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
    baseUrl: options.modelConfig.baseUrl,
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

  // Force Chat Completions (/v1/chat/completions) instead of Responses API so LiteLLM can
  // transparently route to Bedrock, Anthropic, OpenAI, or Ollama backends.
  const litellmModel = new ChatOpenAI({
    model: effectiveModelId,
    apiKey: options.modelConfig.apiKey,
    maxTokens: options.modelConfig.maxTokens,
    maxRetries: 0,
    useResponsesApi: false,
    configuration: {
      baseURL: options.modelConfig.baseUrl,
      maxRetries: 0,
    },
    ...(options.litellmMetadata
      ? {
          modelKwargs: {
            metadata: {
              ...(options.litellmMetadata.runId
                ? { run_id: options.litellmMetadata.runId }
                : {}),
              ...(options.litellmMetadata.traceId
                ? { trace_id: options.litellmMetadata.traceId }
                : {}),
              ...(options.litellmMetadata.conversationId
                ? { conversation_id: options.litellmMetadata.conversationId }
                : {}),
              ...(options.litellmMetadata.tags
                ? { tags: options.litellmMetadata.tags }
                : {}),
            },
          },
        }
      : {}),
  });

  return {
    model: litellmModel,
    metadata,
  };
}
