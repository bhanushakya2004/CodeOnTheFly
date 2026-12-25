import { describe, expect, it } from "vitest";
import { EnvelopeSchema } from "../src/contracts/domain.js";
import { ERROR_CLASSES, HarnessError } from "../src/contracts/errors.js";
import { deriveThreadId, newId, newTraceId, UlidSchema } from "../src/contracts/ids.js";

describe("domain contracts and IDs", () => {
  it("generates valid ULIDs, W3C trace IDs, and deterministic thread IDs", () => {
    const id = newId();
    expect(UlidSchema.safeParse(id).success).toBe(true);
    expect(newTraceId()).toMatch(/^[0-9a-f]{32}$/);
    expect(deriveThreadId(id)).toBe(`conv_${id}`);
  });

  it("validates uniform Gateway Envelope payloads", () => {
    const parsed = EnvelopeSchema.parse({
      ok: true,
      data: [{ plan_id: "pro", base_monthly_usd_per_seat: 39 }],
      row_count: 1,
      truncated: false,
      next_cursor: null,
      audit_ref: "aud_01JD",
      error: null,
    });
    expect(parsed.ok).toBe(true);
    expect(parsed.row_count).toBe(1);
  });

  it("preserves errorClass and retryability on HarnessError", () => {
    const err = new HarnessError("model_transient", "Throttled", {
      retryable: true,
      hint: "Retry with backoff",
    });
    expect(ERROR_CLASSES).toContain(err.errorClass);
    expect(err.retryable).toBe(true);
    expect(err.hint).toBe("Retry with backoff");
  });
});
