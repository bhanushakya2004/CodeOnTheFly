import type { TokenUsage } from "@codeonthefly/shared";

export const ZERO_TOKEN_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

interface UsageMetadataLike {
  input_tokens?: unknown;
  output_tokens?: unknown;
  total_tokens?: unknown;
  input_token_details?: {
    cache_read?: unknown;
    cache_creation?: unknown;
  };
}

interface ResponseMetadataLike {
  usage?: {
    inputTokens?: unknown;
    outputTokens?: unknown;
    totalTokens?: unknown;
    cacheReadInputTokens?: unknown;
    cacheWriteInputTokens?: unknown;
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
    prompt_tokens_details?: {
      cached_tokens?: unknown;
    };
  };
  tokenUsage?: {
    promptTokens?: unknown;
    completionTokens?: unknown;
    totalTokens?: unknown;
  };
  stopReason?: unknown;
  stop_reason?: unknown;
  finish_reason?: unknown;
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return 0;
}

/**
 * Extracts normalized token usage from LangChain AIMessage.usage_metadata
 * with fallback to LiteLLM / OpenAI / Bedrock response_metadata shapes.
 */
export function extractTokenUsage(
  usageMetadata: unknown,
  responseMetadata?: unknown,
): TokenUsage {
  const um = (
    typeof usageMetadata === "object" && usageMetadata !== null ? usageMetadata : {}
  ) as UsageMetadataLike;
  const rm = (
    typeof responseMetadata === "object" && responseMetadata !== null
      ? responseMetadata
      : {}
  ) as ResponseMetadataLike;

  const inputTokens =
    toNonNegativeInt(um.input_tokens) ||
    toNonNegativeInt(rm.usage?.inputTokens) ||
    toNonNegativeInt(rm.usage?.prompt_tokens) ||
    toNonNegativeInt(rm.tokenUsage?.promptTokens);
  const outputTokens =
    toNonNegativeInt(um.output_tokens) ||
    toNonNegativeInt(rm.usage?.outputTokens) ||
    toNonNegativeInt(rm.usage?.completion_tokens) ||
    toNonNegativeInt(rm.tokenUsage?.completionTokens);
  const totalTokens =
    toNonNegativeInt(um.total_tokens) ||
    toNonNegativeInt(rm.usage?.totalTokens) ||
    toNonNegativeInt(rm.usage?.total_tokens) ||
    toNonNegativeInt(rm.tokenUsage?.totalTokens) ||
    inputTokens + outputTokens;

  const cacheReadTokens =
    toNonNegativeInt(um.input_token_details?.cache_read) ||
    toNonNegativeInt(rm.usage?.cacheReadInputTokens) ||
    toNonNegativeInt(rm.usage?.prompt_tokens_details?.cached_tokens);
  const cacheWriteTokens =
    toNonNegativeInt(um.input_token_details?.cache_creation) ||
    toNonNegativeInt(rm.usage?.cacheWriteInputTokens);

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
  };
}

/** Extracts finish/stop reason across LangChain, OpenAI/LiteLLM, and Bedrock metadata shapes. */
export function extractStopReason(responseMetadata: unknown): string | undefined {
  if (typeof responseMetadata !== "object" || responseMetadata === null) {
    return undefined;
  }
  const rm = responseMetadata as ResponseMetadataLike;
  if (typeof rm.stopReason === "string" && rm.stopReason.length > 0) {
    return rm.stopReason;
  }
  if (typeof rm.stop_reason === "string" && rm.stop_reason.length > 0) {
    return rm.stop_reason;
  }
  if (typeof rm.finish_reason === "string" && rm.finish_reason.length > 0) {
    return rm.finish_reason;
  }
  return undefined;
}

/** Accumulates token usage across multiple model invocations in a run. */
export function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}
