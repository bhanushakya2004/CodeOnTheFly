import {
  type Envelope,
  newId,
  redactObject,
  type TruncationReason,
} from "@codeonthefly/shared";

export function buildSuccessEnvelope<T>(options: {
  data: T;
  rowCount: number;
  truncated?: boolean;
  truncationReason?: TruncationReason;
  nextCursor?: string | null;
  durationMs?: number;
  auditRef?: string;
}): {
  readonly envelope: Envelope;
  readonly mcpResult: {
    content: Array<{ type: "text"; text: string }>;
    structuredContent: Record<string, unknown>;
  };
} {
  const safeData = redactObject(options.data);
  const envelope: Envelope = {
    ok: true,
    data: safeData,
    row_count: options.rowCount,
    truncated: options.truncated ?? false,
    ...(options.truncationReason !== undefined
      ? { truncation_reason: options.truncationReason }
      : {}),
    next_cursor: options.nextCursor ?? null,
    ...(options.durationMs !== undefined
      ? { source_stats: { duration_ms: options.durationMs } }
      : {}),
    audit_ref: options.auditRef ?? `aud_${newId()}`,
    error: null,
  };

  return {
    envelope,
    mcpResult: {
      content: [{ type: "text", text: JSON.stringify(envelope) }],
      structuredContent: { ...envelope },
    },
  };
}

export function buildErrorEnvelope(options: {
  errorClass: string;
  message: string;
  hint?: string;
  auditRef?: string;
}): {
  readonly envelope: Envelope;
  readonly mcpResult: {
    isError: true;
    content: Array<{ type: "text"; text: string }>;
    structuredContent: Record<string, unknown>;
  };
} {
  const envelope: Envelope = {
    ok: false,
    data: null,
    row_count: 0,
    truncated: false,
    next_cursor: null,
    audit_ref: options.auditRef ?? `aud_${newId()}`,
    error: {
      class: options.errorClass,
      message: options.message,
      ...(options.hint !== undefined ? { hint: options.hint } : {}),
    },
  };

  return {
    envelope,
    mcpResult: {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(envelope) }],
      structuredContent: { ...envelope },
    },
  };
}
