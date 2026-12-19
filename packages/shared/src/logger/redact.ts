const SENSITIVE_KEY_PATTERN =
  /^(authorization|x-api-key|x-grant|aws_secret_access_key|aws_session_token|aws_bearer_token_bedrock|password|secret|token|api_key|credential|connection_string)$/i;

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]"],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, "[REDACTED_AWS_KEY_ID]"],
  [/\bpostgres(?:ql)?:\/\/[^\s"'`]+/gi, "postgresql://[REDACTED]"],
  [
    /((?:aws_secret_access_key|aws_session_token|password|token|secret)\s*[=:]\s*)([^\s,;]+)/gi,
    "$1[REDACTED]",
  ],
];

export const MAX_SAFE_ERROR_BYTES = 1024;

/** Scrubs known credential patterns from arbitrary text and enforces an optional length cap. */
export function redactText(
  input: string,
  maxBytes: number = MAX_SAFE_ERROR_BYTES,
): { readonly text: string; readonly redacted: boolean } {
  let output = input;
  let redacted = false;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    const updated = output.replace(pattern, replacement);
    if (updated !== output) {
      redacted = true;
      output = updated;
    }
  }
  if (Buffer.byteLength(output, "utf8") > maxBytes) {
    output = truncateUtf8(output, maxBytes);
  }
  return { text: output, redacted };
}

function truncateUtf8(value: string, maxBytes: number): string {
  const suffix = "...[truncated]";
  const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
  let end = value.length;
  while (end > 0 && Buffer.byteLength(value.slice(0, end), "utf8") > budget) {
    end -= Math.max(1, Math.floor((end - 1) / 4));
  }
  return `${value.slice(0, end)}${suffix}`;
}

/** Recursively redacts sensitive keys and secret-like string values inside structured log attrs. */
export function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return "[TRUNCATED_DEPTH]";
  }
  if (typeof value === "string") {
    return redactText(value, 2048).text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactObject(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}
