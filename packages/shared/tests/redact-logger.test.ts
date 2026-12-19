import { describe, expect, it } from "vitest";
import { StructuredLogger } from "../src/logger/logger.js";
import { redactObject, redactText } from "../src/logger/redact.js";

describe("redaction & structured logger", () => {
  it("redacts Bearer tokens, AWS keys, and Postgres URLs from text", () => {
    const raw =
      "Failed with Bearer super-secret.jwt.token and AKIAIOSFODNN7EXAMPLE on postgresql://user:pass@localhost:5432/db";
    const result = redactText(raw);
    expect(result.redacted).toBe(true);
    expect(result.text).not.toContain("super-secret.jwt.token");
    expect(result.text).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(result.text).not.toContain("user:pass");
  });

  it("caps overly long error messages to maxBytes", () => {
    const longText = "x".repeat(4000);
    const result = redactText(longText, 256);
    expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(256);
    expect(result.text.endsWith("...[truncated]")).toBe(true);
  });

  it("masks sensitive keys inside objects recursively", () => {
    const scrubbed = redactObject({
      authorization: "Bearer abc",
      nested: {
        aws_secret_access_key: "top-secret",
        safeField: "ok",
      },
    }) as Record<string, unknown>;

    expect(scrubbed.authorization).toBe("[REDACTED]");
    expect((scrubbed.nested as Record<string, unknown>).aws_secret_access_key).toBe(
      "[REDACTED]",
    );
    expect((scrubbed.nested as Record<string, unknown>).safeField).toBe("ok");
  });

  it("emits JSON lines respecting level filters and allow-listed context fields", () => {
    const lines: string[] = [];
    const logger = new StructuredLogger({
      service: "agent-host",
      env: "test",
      level: "info",
      sink: (line) => lines.push(line),
    }).child({
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
      run_id: "01JDTEST",
    });

    logger.debug("ignored.debug", { foo: "bar" });
    logger.info("request.received", {
      input_chars: 42,
      token: "must-hide",
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(parsed.event).toBe("request.received");
    expect(parsed.service).toBe("agent-host");
    expect(parsed.trace_id).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(parsed.run_id).toBe("01JDTEST");
    expect((parsed.attrs as Record<string, unknown>).token).toBe("[REDACTED]");
  });
});
