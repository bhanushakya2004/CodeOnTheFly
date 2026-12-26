import * as acorn from "acorn";
import { type CodeValidationFinding } from "@codeonthefly/shared";

export const MAX_CODE_BYTES = 32 * 1024;
export const MAX_STATIC_SUBCALL_ESTIMATE = 20;

export interface CodeValidationResult {
  readonly passed: boolean;
  readonly normalizedCode: string;
  readonly findings: readonly CodeValidationFinding[];
  readonly toolsReferenced: readonly string[];
  readonly estimatedSubcalls: number;
}

const DISALLOWED_PATTERNS: ReadonlyArray<{
  readonly ruleId: string;
  readonly pattern: RegExp;
  readonly message: string;
}> = [
  {
    ruleId: "no-network-fetch",
    pattern: /\bfetch\s*\(/,
    message:
      "Direct fetch() is blocked in the isolated Dynamic Worker; call codemode.* capabilities instead.",
  },
  {
    ruleId: "no-dynamic-eval",
    pattern: /\b(?:eval|Function)\s*\(/,
    message: "Dynamic code evaluation (eval / Function) is disallowed.",
  },
  {
    ruleId: "no-dynamic-import",
    pattern: /\bimport\s*\(/,
    message: "Dynamic import() is disallowed inside sandbox functions.",
  },
  {
    ruleId: "no-node-globals",
    pattern: /\b(?:process|require|child_process)\b/,
    message: "Node.js globals (process/require) do not exist in the Dynamic Worker isolate.",
  },
  {
    ruleId: "no-websocket",
    pattern: /\b(?:WebSocket|XMLHttpRequest)\b/,
    message: "Outbound socket APIs are disabled in the isolated Dynamic Worker.",
  },
];

/** Strips optional Markdown code fences so model output parses cleanly as JS. */
export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:js|javascript|ts|typescript)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(
    trimmed,
  );
  if (fenceMatch?.[1] !== undefined) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

/**
 * Pure static validator for LLM-generated Code Mode JavaScript.
 * Advisory safety & fast feedback layer; real isolation is enforced by Cloudflare Dynamic Workers.
 */
export function validateGeneratedCode(
  rawCode: string,
  allowedToolNames: readonly string[],
): CodeValidationResult {
  const findings: CodeValidationFinding[] = [];
  const normalizedCode = stripCodeFences(rawCode);
  const sizeBytes = Buffer.byteLength(normalizedCode, "utf8");

  if (!normalizedCode) {
    return {
      passed: false,
      normalizedCode,
      findings: [
        {
          ruleId: "non-empty",
          severity: "error",
          message: "Generated code must not be empty.",
        },
      ],
      toolsReferenced: [],
      estimatedSubcalls: 0,
    };
  }

  if (sizeBytes > MAX_CODE_BYTES) {
    findings.push({
      ruleId: "max-size-bytes",
      severity: "error",
      message: `Code size (${sizeBytes} bytes) exceeds ${MAX_CODE_BYTES} byte limit.`,
    });
  }

  // Parse as an expression (async () => { ... }) or program
  let parsedOk = false;
  try {
    acorn.parse(`(${normalizedCode})`, {
      ecmaVersion: "latest",
      sourceType: "script",
    });
    parsedOk = true;
  } catch {
    try {
      const program = acorn.parse(normalizedCode, {
        ecmaVersion: "latest",
        sourceType: "script",
      });
      parsedOk = program.body.length > 0;
    } catch (parseErr) {
      findings.push({
        ruleId: "js-syntax",
        severity: "error",
        message: `JavaScript syntax error: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
      });
    }
  }

  if (parsedOk && !/^(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>|^async\s+function\b/.test(normalizedCode)) {
    findings.push({
      ruleId: "async-arrow-shape",
      severity: "warn",
      message:
        "Code should be written as an async arrow function (e.g. `async () => { ... }`).",
    });
  }

  for (const rule of DISALLOWED_PATTERNS) {
    if (rule.pattern.test(normalizedCode)) {
      findings.push({
        ruleId: rule.ruleId,
        severity: "error",
        message: rule.message,
      });
    }
  }

  const toolMatches = [...normalizedCode.matchAll(/\bcodemode\.([a-zA-Z_$][\w$]*)\s*\(/g)];
  const toolsReferenced = [...new Set(toolMatches.map((m) => m[1]!))];
  const estimatedSubcalls = toolMatches.length;

  if (toolsReferenced.length > 0) {
    const allowedSet = new Set(allowedToolNames);
    for (const tool of toolsReferenced) {
      if (!allowedSet.has(tool)) {
        const availableHint =
          allowedToolNames.length > 0
            ? `Allowed tools: ${allowedToolNames.join(", ")}`
            : "No codemode.* gateway tools are available in this run; use plain JS and calc.* math helpers instead.";
        findings.push({
          ruleId: "unknown-codemode-tool",
          severity: "error",
          message: `Unknown capability 'codemode.${tool}'. ${availableHint}`,
        });
      }
    }
  }

  if (estimatedSubcalls > MAX_STATIC_SUBCALL_ESTIMATE) {
    findings.push({
      ruleId: "subcall-estimate-limit",
      severity: "error",
      message: `Code contains ${estimatedSubcalls} static codemode.* call sites, exceeding cap of ${MAX_STATIC_SUBCALL_ESTIMATE}.`,
    });
  }

  const hasErrors = findings.some((f) => f.severity === "error");
  return {
    passed: !hasErrors,
    normalizedCode,
    findings,
    toolsReferenced,
    estimatedSubcalls,
  };
}
