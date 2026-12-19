import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "@codeonthefly/shared";
import { loadDotEnvIfPresent } from "../../src/cli/dotenv.js";
import { createAgentHarness } from "../../src/graph/harness.js";

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  if (process.env.RUN_LIVE_LITELLM_TESTS !== "true") {
    console.error(
      "Set RUN_LIVE_LITELLM_TESTS=true with a running LiteLLM gateway and provider keys to run the live smoke test.",
    );
    process.exitCode = 1;
    return;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cotf-litellm-smoke-"));
  const config = loadConfig({
    ...process.env,
    HARNESS_DATA_DIR: dir,
  });

  const harness = createAgentHarness({ config });
  try {
    const res = await harness.run({
      prompt: "Reply with exactly: LITELLM_OK",
    });

    assert.equal(res.ok, true, `Expected run to succeed, got ${res.answer}`);
    assert.equal(res.status, "succeeded");
    assert.ok(res.usage.inputTokens > 0, "Expected inputTokens > 0");
    assert.ok(res.usage.outputTokens > 0, "Expected outputTokens > 0");
    assert.ok(res.answer.length > 0, "Expected non-empty answer");

    console.log(
      JSON.stringify(
        {
          ok: true,
          modelId: res.modelId,
          usage: res.usage,
          answer: res.answer,
        },
        null,
        2,
      ),
    );
  } finally {
    harness.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

void main();
