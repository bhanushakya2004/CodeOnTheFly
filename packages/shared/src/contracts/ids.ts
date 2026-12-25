import { randomBytes } from "node:crypto";
import { monotonicFactory } from "ulid";
import { z } from "zod";

const generateMonotonicUlid = monotonicFactory();

export const NonEmptyStringSchema = z.string().trim().min(1);

export const UlidSchema = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "Expected a valid 26-character ULID");

/** Generates a strictly monotonic ULID for conversations, runs, messages, and audit entries. */
export function newId(): string {
  return generateMonotonicUlid();
}

/** Generates a 32-hex-character W3C-compatible trace ID. */
export function newTraceId(): string {
  return randomBytes(16).toString("hex");
}

/** Derives a deterministic LangGraph thread_id from a conversation ID. */
export function deriveThreadId(conversationId: string): string {
  const validated = NonEmptyStringSchema.parse(conversationId);
  return `conv_${validated}`;
}
