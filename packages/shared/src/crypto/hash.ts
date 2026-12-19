import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Returns lowercase hexadecimal SHA-256 digest of a UTF-8 string or Buffer. */
export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Recursively canonicalizes JSON objects with sorted keys for deterministic hashing. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = sortValue(v);
    }
    return sorted;
  }
  return value;
}

/**
 * Constant-time token comparison by hashing both inputs to fixed-length SHA-256 digests
 * before invoking crypto.timingSafeEqual, avoiding length-oracle timing leaks.
 */
export function constantTimeTokenEqual(actual: string, expected: string): boolean {
  if (actual.length === 0 || expected.length === 0) {
    return false;
  }
  const actualDigest = createHash("sha256").update(actual, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

export interface AuditHashPayload {
  readonly seq: number;
  readonly id: string;
  readonly ts: string;
  readonly actor: string;
  readonly action: string;
  readonly resource: string;
  readonly decision: string;
  readonly reason: string;
  readonly runId: string | null;
  readonly traceId: string | null;
}

/** Computes the tamper-evident SHA-256 chain hash linking an audit record to its predecessor. */
export function computeAuditEventHash(
  prevHash: string | null,
  payload: AuditHashPayload,
): string {
  const canonical = canonicalJson({
    prevHash: prevHash ?? "GENESIS",
    ...payload,
  });
  return sha256Hex(canonical);
}

const RunGrantPayloadSchema = z.object({
  runId: z.string().min(1),
  variant: z.string().min(1),
  allowedTools: z.array(z.string().min(1)),
  exp: z.number().int().positive(),
});
export type RunGrantPayload = z.infer<typeof RunGrantPayloadSchema>;

/** Signs a short-lived per-run capability grant token with HMAC-SHA256. */
export function signRunGrantToken(secret: string, payload: RunGrantPayload): string {
  const body = Buffer.from(canonicalJson(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

/** Verifies an HMAC-SHA256 per-run grant token and enforces expiry. */
export function verifyRunGrantToken(
  secret: string,
  token: string,
  nowMs: number = Date.now(),
): { readonly ok: true; readonly payload: RunGrantPayload } | { readonly ok: false; readonly reason: string } {
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { ok: false, reason: "Malformed grant token" };
  }
  const [body, sig] = parts as [string, string];
  if (!body || !sig) {
    return { ok: false, reason: "Empty grant token segment" };
  }

  const expectedSig = createHmac("sha256", secret).update(body).digest("base64url");
  if (!constantTimeTokenEqual(sig, expectedSig)) {
    return { ok: false, reason: "Invalid grant signature" };
  }

  try {
    const raw = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as unknown;
    const parsed = RunGrantPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      return { ok: false, reason: "Invalid grant payload schema" };
    }
    if (nowMs > parsed.data.exp) {
      return { ok: false, reason: "Grant token expired" };
    }
    return { ok: true, payload: parsed.data };
  } catch {
    return { ok: false, reason: "Unparseable grant payload" };
  }
}
