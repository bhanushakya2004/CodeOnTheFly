import { z } from "zod";

export const VariantSchema = z.enum([
  "A_traditional",
  "B_filtering",
  "C_codemode",
  "hybrid",
]);
export type Variant = z.infer<typeof VariantSchema>;

export const RunStatusSchema = z.enum([
  "running",
  "interrupted",
  "succeeded",
  "failed",
  "budget_exhausted",
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const ConversationStatusSchema = z.enum([
  "active",
  "archived",
  "deleted",
]);
export type ConversationStatus = z.infer<typeof ConversationStatusSchema>;

export const MessageRoleSchema = z.enum(["user", "assistant", "system_note"]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const ModelProviderSchema = z.enum(["litellm", "openai-compatible"]);
export type ModelProvider = z.infer<typeof ModelProviderSchema>;

export const ModelEffortSchema = z.enum(["low", "medium", "high"]);
export type ModelEffort = z.infer<typeof ModelEffortSchema>;

export const CodeValidationStatusSchema = z.enum([
  "pending",
  "passed",
  "rejected",
]);
export type CodeValidationStatus = z.infer<typeof CodeValidationStatusSchema>;

export const ExecutionStatusSchema = z.enum([
  "completed",
  "error",
  "timeout",
  "limit_exceeded",
]);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const CodeValidationFindingSchema = z.object({
  ruleId: z.string().min(1),
  severity: z.enum(["error", "warn"]),
  message: z.string().min(1),
});
export type CodeValidationFinding = z.infer<typeof CodeValidationFindingSchema>;

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

export const TruncationReasonSchema = z.enum([
  "row_cap",
  "byte_cap",
  "time_range_cap",
  "token_cap",
]);
export type TruncationReason = z.infer<typeof TruncationReasonSchema>;

/** Uniform MCP Gateway result envelope contract shared across host, worker, and tools. */
export const EnvelopeErrorSchema = z.object({
  class: z.string().min(1),
  message: z.string(),
  hint: z.string().optional(),
});

export const EnvelopeSchema = z.object({
  ok: z.boolean(),
  data: z.unknown(),
  columns: z
    .array(
      z.object({
        name: z.string().min(1),
        type: z.string().min(1),
      }),
    )
    .optional(),
  row_count: z.number().int().nonnegative(),
  truncated: z.boolean(),
  truncation_reason: TruncationReasonSchema.optional(),
  next_cursor: z.string().nullable(),
  source_stats: z
    .object({
      duration_ms: z.number().nonnegative().optional(),
      scanned_bytes: z.number().nonnegative().optional(),
    })
    .optional(),
  audit_ref: z.string().min(1),
  error: EnvelopeErrorSchema.nullable(),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

export const AuditDecisionSchema = z.enum(["allow", "deny", "n/a"]);
export type AuditDecision = z.infer<typeof AuditDecisionSchema>;
