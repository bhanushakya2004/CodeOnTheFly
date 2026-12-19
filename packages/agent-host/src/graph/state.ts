import {
  MessagesValue,
  ReducedValue,
  StateSchema,
  UntrackedValue,
} from "@langchain/langgraph";
import { z } from "zod";
import {
  type ClassifiedError,
  CodeValidationFindingSchema,
  ErrorClassSchema,
  ExecutionStatusSchema,
  RunStatusSchema,
  TokenUsageSchema,
  VariantSchema,
} from "@codeonthefly/shared";
import { addTokenUsage, ZERO_TOKEN_USAGE } from "../model/usage.js";

export const RunRequestSchema = z.object({
  text: z.string().min(1),
  conversationId: z.string().min(1),
  runId: z.string().min(1),
  threadId: z.string().min(1),
  traceId: z.string().min(1),
  userId: z.string().min(1),
  variant: VariantSchema,
  now: z.string().min(1),
  deadlineMs: z.number().int().positive(),
});
export type RunRequestState = z.infer<typeof RunRequestSchema>;

export const AttemptsStateSchema = z.object({
  modelCalls: z.number().int().nonnegative(),
  codeExecutions: z.number().int().nonnegative(),
  corrections: z.number().int().nonnegative(),
  transientRetries: z.number().int().nonnegative(),
});
export type AttemptsState = z.infer<typeof AttemptsStateSchema>;

export const CapabilitiesStateSchema = z.object({
  codeToolDescription: z.string().nullable(),
  upstreamTools: z.array(z.string()),
  declarationHash: z.string().nullable(),
});
export type CapabilitiesState = z.infer<typeof CapabilitiesStateSchema>;

export const PendingCodeStateSchema = z.object({
  artifactId: z.string().min(1),
  toolCallId: z.string().min(1),
  rawCode: z.string(),
  normalizedCode: z.string(),
  sha256: z.string(),
  passed: z.boolean(),
  findings: z.array(CodeValidationFindingSchema),
});
export type PendingCodeState = z.infer<typeof PendingCodeStateSchema>;

export const LastExecutionStateSchema = z.object({
  executionId: z.string().min(1),
  artifactId: z.string().min(1),
  status: ExecutionStatusSchema,
  outputText: z.string(),
  errorMessage: z.string().optional(),
});
export type LastExecutionState = z.infer<typeof LastExecutionStateSchema>;

export const ClassifiedErrorStateSchema = z.object({
  errorClass: ErrorClassSchema,
  retryable: z.boolean(),
  message: z.string(),
  hint: z.string().optional(),
  retryAfterMs: z.number().int().nonnegative().optional(),
  causeName: z.string().optional(),
});

export const FinalOutcomeSchema = z.object({
  status: RunStatusSchema,
  answer: z.string(),
  errorClass: ErrorClassSchema.nullable(),
});
export type FinalOutcome = z.infer<typeof FinalOutcomeSchema>;

export interface TransientTelemetry {
  readonly startedAtMs: number;
  readonly stepCount: number;
}

/**
 * Explicit LangGraph StateSchema for the CodeOnTheFly Agent Host.
 * `telemetry` uses UntrackedValue so transient runtime timing handles are never checkpointed.
 */
export const HarnessStateSchema = new StateSchema({
  messages: MessagesValue,
  request: RunRequestSchema.nullable().default(null),
  contextSummary: z.string().default(""),
  capabilities: CapabilitiesStateSchema.nullable().default(null),
  pendingCode: PendingCodeStateSchema.nullable().default(null),
  lastExecution: LastExecutionStateSchema.nullable().default(null),
  attempts: AttemptsStateSchema.default(() => ({
    modelCalls: 0,
    codeExecutions: 0,
    corrections: 0,
    transientRetries: 0,
  })),
  usage: new ReducedValue(
    TokenUsageSchema.default(() => ({ ...ZERO_TOKEN_USAGE })),
    {
      inputSchema: TokenUsageSchema,
      reducer: (current, next) => addTokenUsage(current, next),
    },
  ),
  errors: new ReducedValue(
    z.array(ClassifiedErrorStateSchema).default(() => []),
    {
      inputSchema: ClassifiedErrorStateSchema,
      reducer: (current, next: ClassifiedError) => [...current, next],
    },
  ),
  final: FinalOutcomeSchema.nullable().default(null),
  telemetry: new UntrackedValue<TransientTelemetry>(undefined, { guard: false }),
});

export type HarnessGraphState = typeof HarnessStateSchema.State;
export type HarnessGraphUpdate = typeof HarnessStateSchema.Update;
