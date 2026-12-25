import {
  type ClassifiedError,
  HarnessError,
  redactText,
} from "@codeonthefly/shared";

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  $metadata?: { httpStatusCode?: unknown };
  status?: unknown;
  statusCode?: unknown;
}

const TRANSIENT_ERROR_NAMES = new Set([
  "RateLimitError",
  "APIConnectionError",
  "APIConnectionTimeoutError",
  "InternalServerError",
  "ThrottlingException",
  "TooManyRequestsException",
  "ServiceUnavailableException",
  "InternalServerException",
  "ModelTimeoutException",
  "TimeoutError",
  "AbortError",
]);

const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const CONFIG_ERROR_NAMES = new Set([
  "AuthenticationError",
  "PermissionDeniedError",
  "AccessDeniedException",
  "UnrecognizedClientException",
  "ExpiredTokenException",
  "CredentialsProviderError",
  "InvalidSignatureException",
]);

/** Maps model finish/stop reasons across LiteLLM/OpenAI/Anthropic/Bedrock to harness classes. */
export function classifyStopReason(
  stopReason: string | undefined,
): ClassifiedError | null {
  if (!stopReason) {
    return null;
  }

  const normalized = stopReason.toLowerCase();
  if (normalized === "refusal" || normalized === "content_filter" || normalized === "content_filtered") {
    return {
      errorClass: "model_refusal",
      retryable: false,
      message: `Model declined request with stop_reason=${stopReason}`,
      hint: "Do not retry the identical prompt; clarify intent or review safety boundaries.",
    };
  }

  if (normalized === "max_tokens" || normalized === "length") {
    return {
      errorClass: "model_truncated",
      retryable: true,
      message: `Model output truncated (stop_reason=${stopReason})`,
      hint: "Increase MODEL_MAX_TOKENS or request a more concise output.",
    };
  }

  return null;
}

/** Classifies exceptions thrown during LiteLLM/provider invocation into the canonical taxonomy. */
export function classifyModelError(error: unknown): ClassifiedError {
  if (error instanceof HarnessError) {
    return {
      errorClass: error.errorClass,
      retryable: error.retryable,
      message: redactText(error.message).text,
      ...(error.hint !== undefined ? { hint: error.hint } : {}),
      causeName: error.name,
    };
  }

  const errObj = (typeof error === "object" && error !== null ? error : {}) as ErrorLike;
  const name = typeof errObj.name === "string" ? errObj.name : "Error";
  const code = typeof errObj.code === "string" ? errObj.code : undefined;
  const rawMessage =
    typeof errObj.message === "string"
      ? errObj.message
      : error instanceof Error
        ? error.message
        : String(error);
  const safeMessage = redactText(rawMessage).text;

  const statusCode =
    typeof errObj.$metadata?.httpStatusCode === "number"
      ? errObj.$metadata.httpStatusCode
      : typeof errObj.statusCode === "number"
        ? errObj.statusCode
        : typeof errObj.status === "number"
          ? errObj.status
          : undefined;

  if (
    TRANSIENT_ERROR_NAMES.has(name) ||
    (code !== undefined && TRANSIENT_NETWORK_CODES.has(code)) ||
    statusCode === 429 ||
    (statusCode !== undefined && statusCode >= 500) ||
    /throttl|rate\s*limit|too many requests|timed?\s*out|econnrefused|connection error/i.test(
      safeMessage,
    )
  ) {
    return {
      errorClass: "model_transient",
      retryable: true,
      message: safeMessage,
      hint: "Transient Amazon Bedrock/network error; safe for bounded exponential backoff retry.",
      retryAfterMs: 1000,
      causeName: name,
    };
  }

  if (
    CONFIG_ERROR_NAMES.has(name) ||
    statusCode === 401 ||
    statusCode === 403 ||
    /invalid api key|incorrect api key|unauthorized|expired token|access denied|not authorized|could not load credentials/i.test(
      safeMessage,
    )
  ) {
    return {
      errorClass: "config_error",
      retryable: false,
      message: safeMessage,
      hint: "Verify AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, MODEL_ID, and IAM bedrock:InvokeModel permissions.",
      causeName: name,
    };
  }

  if (
    name === "BadRequestError" ||
    name === "ValidationException" ||
    statusCode === 400 ||
    /validation|tool_choice|malformed|unknown model|model identifier is invalid/i.test(safeMessage)
  ) {
    return {
      errorClass: "model_malformed",
      retryable: false,
      message: safeMessage,
      hint: "Verify MODEL_ID (or inference profile ID) and AWS_REGION support for this Bedrock model.",
      causeName: name,
    };
  }

  return {
    errorClass: "internal_error",
    retryable: false,
    message: safeMessage,
    causeName: name,
  };
}
