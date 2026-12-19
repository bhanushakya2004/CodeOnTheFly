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
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const CONFIG_ERROR_NAMES = new Set([
  "AccessDeniedException",
  "UnrecognizedClientException",
  "ExpiredTokenException",
  "CredentialsProviderError",
  "InvalidSignatureException",
]);

/** Maps model finish/stop reasons to harness error classifications when abnormal. */
export function classifyStopReason(
  stopReason: string | undefined,
): ClassifiedError | null {
  if (!stopReason) {
    return null;
  }

  const normalized = stopReason.toLowerCase();
  if (normalized === "refusal" || normalized === "content_filtered") {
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
      hint: "Increase MODEL_MAX_TOKENS or ask for a more concise answer.",
    };
  }

  return null;
}

/** Classifies exceptions thrown during model invocation into the canonical harness taxonomy. */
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
    /throttl|rate\s*limit|too many requests|timed?\s*out/i.test(safeMessage)
  ) {
    return {
      errorClass: "model_transient",
      retryable: true,
      message: safeMessage,
      hint: "Transient Bedrock/network error; safe for bounded exponential backoff retry.",
      retryAfterMs: 1000,
      causeName: name,
    };
  }

  if (
    CONFIG_ERROR_NAMES.has(name) ||
    statusCode === 401 ||
    statusCode === 403 ||
    /could not load credentials|expired token|not authorized|access denied/i.test(
      safeMessage,
    )
  ) {
    return {
      errorClass: "config_error",
      retryable: false,
      message: safeMessage,
      hint: "Check AWS credentials, AWS_REGION, and Bedrock model access permissions.",
      causeName: name,
    };
  }

  if (
    name === "ValidationException" ||
    statusCode === 400 ||
    /validation|tool_choice|malformed/i.test(safeMessage)
  ) {
    return {
      errorClass: "model_malformed",
      retryable: false,
      message: safeMessage,
      hint: "Verify MODEL_ID format and Bedrock Converse request parameters.",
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
