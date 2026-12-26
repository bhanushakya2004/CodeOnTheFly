import { describe, expect, it } from "vitest";
import { stripCodeFences, validateGeneratedCode } from "../../src/code/validator.js";

describe("validateGeneratedCode", () => {
  const allowed = ["calc_pricing_plans", "calc_tax_and_promos", "calc_fx_rates", "calc_customer_accounts"];

  it("strips Markdown fences and accepts valid Code Mode async arrow functions", () => {
    const raw = [
      "```javascript",
      "async () => {",
      '  const plans = await codemode.calc_pricing_plans({ plan_id: "pro" });',
      "  return plans;",
      "}",
      "```",
    ].join("\n");

    expect(stripCodeFences(raw)).toMatch(/^async \(\) =>/);
    const result = validateGeneratedCode(raw, allowed);
    expect(result.passed).toBe(true);
    expect(result.toolsReferenced).toEqual(["calc_pricing_plans"]);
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
    const manyCalls = `async () => {\n${"  await codemode.calc_pricing_plans({});\n".repeat(25)}}`;
    const res = validateGeneratedCode(manyCalls, allowed);
    expect(res.passed).toBe(false);
    expect(res.findings.some((f) => f.ruleId === "subcall-estimate-limit")).toBe(true);

    const oversized = `async () => "${"a".repeat(33 * 1024)}"`;
    const sizeRes = validateGeneratedCode(oversized, allowed);
    expect(sizeRes.passed).toBe(false);
    expect(sizeRes.findings.some((f) => f.ruleId === "max-size-bytes")).toBe(true);
  });

  it("allows pure JS and calc.* math when allowedToolNames is empty, while still blocking codemode.* calls", () => {
    const pureMath = validateGeneratedCode(
      `async () => {
        const f = calc.factorial(1332);
        return calc.bigDivDecimal(calc.bigAdd(f, 92), 99, 10);
      }`,
      [],
    );
    expect(pureMath.passed).toBe(true);
    expect(pureMath.toolsReferenced).toEqual([]);
    expect(pureMath.estimatedSubcalls).toBe(0);

    const unauthorizedRpc = validateGeneratedCode(
      `async () => await codemode.calc_fx_rates({})`,
      [],
    );
    expect(unauthorizedRpc.passed).toBe(false);
    expect(unauthorizedRpc.findings.some((f) => f.ruleId === "unknown-codemode-tool")).toBe(true);
  });
});
