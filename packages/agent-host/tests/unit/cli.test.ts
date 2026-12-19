import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/cli/commands.js";
import { loadDotEnvIfPresent } from "../../src/cli/dotenv.js";
import { runCli } from "../../src/cli/index.js";
import { FakeChatModel } from "../helpers/fake-model.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cotf-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI argument parser and commands", () => {
  it("parses ask, history, list, verify-audit, and help flags", () => {
    expect(parseCliArgs([])).toEqual({ kind: "help" });
    expect(parseCliArgs(["--help"])).toEqual({ kind: "help" });
    expect(
      parseCliArgs([
        "ask",
        "--thread",
        "01JDCONV",
        "--model",
        "anthropic.claude-opus-5-5",
        "--json",
        "--verbose",
        "How",
        "are",
        "you?",
      ]),
    ).toEqual({
      kind: "ask",
      threadId: "01JDCONV",
      modelId: "anthropic.claude-opus-5-5",
      json: true,
      verbose: true,
      prompt: "How are you?",
    });

    expect(parseCliArgs(["history", "--thread", "01JDCONV", "--json"])).toEqual({
      kind: "history",
      threadId: "01JDCONV",
      json: true,
    });
    expect(parseCliArgs(["list", "--limit", "10"])).toEqual({
      kind: "list",
      limit: 10,
      json: false,
    });
    expect(parseCliArgs(["verify-audit", "--json"])).toEqual({
      kind: "verify-audit",
      json: true,
    });
  });

  it("rejects invalid CLI commands and missing flag arguments", () => {
    expect(() => parseCliArgs(["unknown"])).toThrow();
    expect(() => parseCliArgs(["ask"])).toThrow();
    expect(() => parseCliArgs(["ask", "--unknown", "hi"])).toThrow();
    expect(() => parseCliArgs(["history"])).toThrow();
    expect(() => parseCliArgs(["list", "--limit", "0"])).toThrow();
  });

  it("runs ask, list, history, and verify-audit end-to-end via runCli", async () => {
    const dir = makeTempDir();
    const env = {
      HARNESS_DATA_DIR: dir,
      HARNESS_LOG_LEVEL: "error",
    };

    const fakeModel = new FakeChatModel([
      { content: "Hello from CLI test!", inputTokens: 30, outputTokens: 10 },
    ]);

    const askOut: string[] = [];
    const askErr: string[] = [];
    const code1 = await runCli({
      argv: ["ask", "--json", "Say hello"],
      env,
      customModel: fakeModel,
      streams: {
        stdout: (t) => askOut.push(t),
        stderr: (t) => askErr.push(t),
      },
    });
    expect(code1).toBe(0);
    const parsedAsk = JSON.parse(askOut.join("")) as {
      ok: boolean;
      conversationId: string;
      answer: string;
    };
    expect(parsedAsk.ok).toBe(true);
    expect(parsedAsk.answer).toBe("Hello from CLI test!");

    const listOut: string[] = [];
    const code2 = await runCli({
      argv: ["list", "--json"],
      env,
      customModel: fakeModel,
      streams: { stdout: (t) => listOut.push(t), stderr: () => undefined },
    });
    expect(code2).toBe(0);
    const listed = JSON.parse(listOut.join("")) as Array<{ id: string }>;
    expect(listed.some((c) => c.id === parsedAsk.conversationId)).toBe(true);

    const histOut: string[] = [];
    const code3 = await runCli({
      argv: ["history", "--thread", parsedAsk.conversationId, "--json"],
      env,
      customModel: fakeModel,
      streams: { stdout: (t) => histOut.push(t), stderr: () => undefined },
    });
    expect(code3).toBe(0);
    const hist = JSON.parse(histOut.join("")) as {
      messages: Array<{ role: string; content: string }>;
      checkpoints: unknown[];
    };
    expect(hist.messages).toHaveLength(2);
    expect(hist.checkpoints.length).toBeGreaterThanOrEqual(5);

    const auditOut: string[] = [];
    const code4 = await runCli({
      argv: ["verify-audit", "--json"],
      env,
      customModel: fakeModel,
      streams: { stdout: (t) => auditOut.push(t), stderr: () => undefined },
    });
    expect(code4).toBe(0);
    expect(JSON.parse(auditOut.join(""))).toMatchObject({
      valid: true,
    });
  });

  it("prints visible Fable warning to stderr when a Fable model is requested", async () => {
    const dir = makeTempDir();
    const out: string[] = [];
    const err: string[] = [];
    const fakeModel = new FakeChatModel([{ content: "Fable answer" }]);

    const code = await runCli({
      argv: ["ask", "--model", "anthropic.claude-fable-5-2", "Explain"],
      env: { HARNESS_DATA_DIR: dir, HARNESS_LOG_LEVEL: "error" },
      customModel: fakeModel,
      streams: { stdout: (t) => out.push(t), stderr: (t) => err.push(t) },
    });

    expect(code).toBe(0);
    expect(err.join("")).toContain("[WARNING]");
    expect(err.join("")).toContain("anthropic.claude-fable-5-2");
    expect(out.join("")).toContain("Fable answer");
  });

  it("renders human-readable output for verbose ask, list, history, verify-audit, and --help", async () => {
    const dir = makeTempDir();
    const env = { HARNESS_DATA_DIR: dir, HARNESS_LOG_LEVEL: "error" };
    const fakeModel = new FakeChatModel([{ content: "Verbose human output" }]);

    const helpOut: string[] = [];
    expect(
      await runCli({
        argv: ["--help"],
        env,
        streams: { stdout: (t) => helpOut.push(t), stderr: () => undefined },
      }),
    ).toBe(0);
    expect(helpOut.join("")).toContain("CodeOnTheFly CLI");

    const askOut: string[] = [];
    const askErr: string[] = [];
    expect(
      await runCli({
        argv: ["ask", "--verbose", "Explain cleanly"],
        env,
        customModel: fakeModel,
        streams: { stdout: (t) => askOut.push(t), stderr: (t) => askErr.push(t) },
      }),
    ).toBe(0);
    expect(askOut.join("")).toContain("Verbose human output");
    expect(askErr.join("")).toContain("[step 1] -> intake");
    expect(askErr.join("")).toContain("conversation_id=");

    const listOut: string[] = [];
    expect(
      await runCli({
        argv: ["list"],
        env,
        customModel: fakeModel,
        streams: { stdout: (t) => listOut.push(t), stderr: () => undefined },
      }),
    ).toBe(0);
    const firstLine = listOut.join("").trim().split("\n")[0] ?? "";
    const convId = firstLine.split(" | ")[0] ?? "";
    expect(convId.length).toBe(26);

    const histOut: string[] = [];
    expect(
      await runCli({
        argv: ["history", "--thread", convId],
        env,
        customModel: fakeModel,
        streams: { stdout: (t) => histOut.push(t), stderr: () => undefined },
      }),
    ).toBe(0);
    expect(histOut.join("")).toContain(`Conversation: ${convId}`);
    expect(histOut.join("")).toContain("ASSISTANT: Verbose human output");

    const auditOut: string[] = [];
    expect(
      await runCli({
        argv: ["verify-audit"],
        env,
        customModel: fakeModel,
        streams: { stdout: (t) => auditOut.push(t), stderr: () => undefined },
      }),
    ).toBe(0);
    expect(auditOut.join("")).toContain("Audit chain OK");

    expect(
      await runCli({
        argv: ["unknown-cmd"],
        env,
        streams: { stdout: () => undefined, stderr: () => undefined },
      }),
    ).toBe(2);
  });

  it("loads .env variables without overriding existing process.env values", () => {
    const dir = makeTempDir();
    const envPath = path.join(dir, ".env");
    fs.writeFileSync(
      envPath,
      [
        "# comment line",
        "COTF_TEST_A=alpha",
        'COTF_TEST_B="quoted value"',
        "COTF_TEST_C='single quoted'",
      ].join("\n"),
      "utf8",
    );

    const prevA = process.env.COTF_TEST_A;
    const prevB = process.env.COTF_TEST_B;
    const prevC = process.env.COTF_TEST_C;
    process.env.COTF_TEST_A = "preset";
    delete process.env.COTF_TEST_B;
    delete process.env.COTF_TEST_C;

    try {
      loadDotEnvIfPresent(envPath);
      expect(process.env.COTF_TEST_A).toBe("preset");
      expect(process.env.COTF_TEST_B).toBe("quoted value");
      expect(process.env.COTF_TEST_C).toBe("single quoted");
    } finally {
      if (prevA === undefined) delete process.env.COTF_TEST_A;
      else process.env.COTF_TEST_A = prevA;
      if (prevB === undefined) delete process.env.COTF_TEST_B;
      else process.env.COTF_TEST_B = prevB;
      if (prevC === undefined) delete process.env.COTF_TEST_C;
      else process.env.COTF_TEST_C = prevC;
    }
  });
});
