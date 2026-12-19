import {
  MessagesValue,
  ReducedValue,
  StateSchema,
  UntrackedValue,
} from "@langchain/langgraph";
import { z } from "zod";
import {
  type ClassifiedError,
  ErrorClassSchema,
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
  transientRetries: z.number().int().nonnegative(),
});
export type AttemptsState = z.infer<typeof AttemptsStateSchema>;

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
 * Explicit LangGraph StateSchema for the Agent Host.
 * `telemetry` uses UntrackedValue so transient runtime timing handles are never checkpointed.
 */
export const HarnessStateSchema = new StateSchema({
  messages: MessagesValue,
  request: RunRequestSchema.nullable().default(null),
  contextSummary: z.string().default(""),
  attempts: AttemptsStateSchema.default(() => ({
    modelCalls: 0,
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
