import { z } from "zod";

export const ERROR_CLASSES = [
  "model_transient",
  "model_refusal",
  "model_truncated",
  "model_malformed",
  "code_rejected",
  "sandbox_runtime",
  "sandbox_limit",
  "connector_denied",
  "connector_limit",
  "connector_transient",
  "protocol",
  "result_invalid",
  "budget_exhausted",
  "config_error",
  "persistence_error",
  "internal_error",
] as const;

export const ErrorClassSchema = z.enum(ERROR_CLASSES);
export type ErrorClass = z.infer<typeof ErrorClassSchema>;

export interface ClassifiedError {
  readonly errorClass: ErrorClass;
  readonly retryable: boolean;
  readonly message: string;
  readonly hint?: string;
  readonly retryAfterMs?: number;
  readonly causeName?: string;
}

/** Structured application error carrying a harness ErrorClass classification. */
export class HarnessError extends Error {
  readonly errorClass: ErrorClass;
  readonly retryable: boolean;
  readonly hint?: string;

  constructor(
    errorClass: ErrorClass,
    message: string,
    options?: { retryable?: boolean; hint?: string; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "HarnessError";
    this.errorClass = errorClass;
    this.retryable = options?.retryable ?? false;
    if (options?.hint !== undefined) {
      this.hint = options.hint;
    }
  }
}
