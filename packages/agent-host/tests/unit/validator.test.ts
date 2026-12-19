import { describe, expect, it } from "vitest";
import { stripCodeFences, validateGeneratedCode } from "../../src/code/validator.js";

describe("validateGeneratedCode", () => {
  const allowed = ["sample_logs_stats", "sample_logs_query", "sample_region_metrics"];

  it("strips Markdown fences and accepts valid Code Mode async arrow functions", () => {
    const raw = [
      "```javascript",
      "async () => {",
      '  const stats = await codemode.sample_logs_stats({ group_by: ["service"] });',
      "  return stats;",
      "}",
      "```",
    ].join("\n");

    expect(stripCodeFences(raw)).toMatch(/^async \(\) =>/);
    const result = validateGeneratedCode(raw, allowed);
    expect(result.passed).toBe(true);
    expect(result.toolsReferenced).toEqual(["sample_logs_stats"]);
    expect(result.estimatedSubcalls).toBe(1);
    expect(result.findings).toHaveLength(0);
  });

  it("rejects syntax errors, fetch(), eval(), process access, and unknown codemode tools", () => {
    const badFetch = validateGeneratedCode(
      `async () => { return await fetch("https://evil.com"); }`,
      allowed,
    );
    expect(badFetch.passed).toBe(false);
    expect(badFetch.findings.some((f) => f.ruleId === "no-network-fetch")).toBe(true);

    const badEval = validateGeneratedCode(`async () => eval("1+1")`, allowed);
    expect(badEval.passed).toBe(false);
    expect(badEval.findings.some((f) => f.ruleId === "no-dynamic-eval")).toBe(true);

    const badTool = validateGeneratedCode(
      `async () => await codemode.drop_table({})`,
      allowed,
    );
    expect(badTool.passed).toBe(false);
    expect(badTool.findings.some((f) => f.ruleId === "unknown-codemode-tool")).toBe(true);

    const badSyntax = validateGeneratedCode(`async () => {`, allowed);
    expect(badSyntax.passed).toBe(false);
    expect(badSyntax.findings.some((f) => f.ruleId === "js-syntax")).toBe(true);
  });

  it("rejects code exceeding MAX_STATIC_SUBCALL_ESTIMATE or 32KB size cap", () => {
    const manyCalls = `async () => {\n${"  await codemode.sample_logs_stats({});\n".repeat(25)}}`;
    const res = validateGeneratedCode(manyCalls, allowed);
    expect(res.passed).toBe(false);
    expect(res.findings.some((f) => f.ruleId === "subcall-estimate-limit")).toBe(true);

    const oversized = `async () => "${"a".repeat(33 * 1024)}"`;
    const sizeRes = validateGeneratedCode(oversized, allowed);
    expect(sizeRes.passed).toBe(false);
    expect(sizeRes.findings.some((f) => f.ruleId === "max-size-bytes")).toBe(true);
  });
});
