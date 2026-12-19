import { HarnessError } from "@codeonthefly/shared";

const FABLE_MODEL_PATTERN = /\bfable\b/i;

export interface FableEvaluation {
  readonly isFable: boolean;
  readonly allowed: boolean;
  readonly warningMessage?: string;
}

/** Returns true when a Bedrock/Anthropic model ID refers to a Fable-tier model. */
export function isFableModelId(modelId: string): boolean {
  return FABLE_MODEL_PATTERN.test(modelId);
}

/**
 * Evaluates organization Fable-tier policy.
 * Always emits a warning message when a Fable model is selected, and blocks execution
 * when allowFableModels is explicitly disabled.
 */
export function evaluateFablePolicy(
  modelId: string,
  allowFableModels: boolean,
): FableEvaluation {
  if (!isFableModelId(modelId)) {
    return { isFable: false, allowed: true };
  }

  const warningMessage = `Fable-tier model selected (${modelId}): costs exceed Opus and require explicit governance visibility.`;

  if (!allowFableModels) {
    return {
      isFable: true,
      allowed: false,
      warningMessage,
    };
  }

  return {
    isFable: true,
    allowed: true,
    warningMessage,
  };
}

/** Throws a fail-closed HarnessError if Fable model execution is disallowed by config. */
export function assertFablePolicyAllowed(
  modelId: string,
  allowFableModels: boolean,
): FableEvaluation {
  const result = evaluateFablePolicy(modelId, allowFableModels);
  if (result.isFable && !result.allowed) {
    throw new HarnessError(
      "config_error",
      `${result.warningMessage} Set ALLOW_FABLE_MODELS=true to acknowledge and proceed.`,
      {
        retryable: false,
        hint: "Use Claude Sonnet 5.5 (default) or set ALLOW_FABLE_MODELS=true.",
      },
    );
  }
  return result;
}
