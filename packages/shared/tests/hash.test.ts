import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  computeAuditEventHash,
  constantTimeTokenEqual,
  sha256Hex,
} from "../src/crypto/hash.js";

describe("crypto & hash utilities", () => {
  it("produces deterministic canonical JSON regardless of key order", () => {
    const a = canonicalJson({ b: 2, a: { y: 1, x: 0 }, ignore: undefined });
    const b = canonicalJson({ a: { x: 0, y: 1 }, b: 2 });
    expect(a).toBe(b);
    expect(sha256Hex(a)).toBe(sha256Hex(b));
  });

  it("compares tokens in constant time and rejects empty inputs", () => {
    expect(constantTimeTokenEqual("secret-token-123", "secret-token-123")).toBe(true);
    expect(constantTimeTokenEqual("secret-token-123", "secret-token-124")).toBe(false);
    expect(constantTimeTokenEqual("short", "much-longer-token")).toBe(false);
    expect(constantTimeTokenEqual("", "")).toBe(false);
  });

  it("computes tamper-evident audit hashes linked to prev_hash", () => {
    const base = {
      seq: 1,
      id: "01JDRUN0000000000000000001",
      ts: "2026-12-19T10:00:00.000Z",
      actor: "agent",
      action: "run.completed",
      resource: "run:1",
      decision: "allow",
      reason: "ok",
      runId: "01JDRUN0000000000000000001",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    };

    const h1 = computeAuditEventHash(null, base);
    const h2 = computeAuditEventHash(h1, { ...base, seq: 2, id: "01JDRUN0000000000000000002" });
    const tampered = computeAuditEventHash("0".repeat(64), {
      ...base,
      seq: 2,
      id: "01JDRUN0000000000000000002",
    });

    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h2).not.toBe(h1);
    expect(h2).not.toBe(tampered);
  });
});
