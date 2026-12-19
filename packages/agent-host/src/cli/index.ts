#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { HarnessError, loadConfig } from "@codeonthefly/shared";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { createAgentHarness } from "../graph/harness.js";
import { CLI_HELP_TEXT, parseCliArgs } from "./commands.js";
import { loadDotEnvIfPresent } from "./dotenv.js";
import {
  type CliStreams,
  createEventRenderer,
  renderAuditVerification,
  renderConversationList,
  renderHistory,
  renderRunResult,
} from "./renderer.js";

export interface RunCliOptions {
  readonly argv?: readonly string[];
  readonly env?: Record<string, string | undefined>;
  readonly streams?: CliStreams;
  readonly customModel?: BaseChatModel;
}

/** Executes the CLI command and returns a POSIX process exit code (0=ok, 1=run error, 2=usage/config error). */
export async function runCli(options: RunCliOptions = {}): Promise<number> {
  const streams: CliStreams = options.streams ?? {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  };

  let command;
  try {
    command = parseCliArgs(options.argv ?? process.argv.slice(2));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    streams.stderr(`Error: ${message}\n\n${CLI_HELP_TEXT}`);
    return 2;
  }

  if (command.kind === "help") {
    streams.stdout(CLI_HELP_TEXT);
    return 0;
  }

  let config;
  try {
    config = loadConfig(options.env ?? process.env);
  } catch (err) {
    const message =
      err instanceof HarnessError ? err.message : `Configuration error: ${String(err)}`;
    streams.stderr(`${message}\n`);
    return 2;
  }

  const harness = createAgentHarness({
    config,
    ...(options.customModel !== undefined ? { customModel: options.customModel } : {}),
  });

  try {
    if (command.kind === "ask") {
      const result = await harness.run({
        prompt: command.prompt,
        ...(command.threadId !== undefined
          ? { conversationId: command.threadId }
          : {}),
        ...(command.modelId !== undefined
          ? { modelIdOverride: command.modelId }
          : {}),
        onEvent: createEventRenderer(streams, {
          json: command.json,
          verbose: command.verbose,
        }),
      });
      renderRunResult(streams, result, command.json);
      return result.ok ? 0 : 1;
    }

    if (command.kind === "history") {
      const history = await harness.getConversationHistory(command.threadId);
      renderHistory(streams, command.threadId, history, command.json);
      return history.conversation === null ? 1 : 0;
    }

    if (command.kind === "list") {
      const conversations = harness.listConversations(command.limit);
      renderConversationList(streams, conversations, command.json);
      return 0;
    }

    const verification = harness.verifyAuditChain();
    renderAuditVerification(streams, verification, command.json);
    return verification.valid ? 0 : 1;
  } finally {
    harness.close();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  loadDotEnvIfPresent();
  void runCli().then((exitCode) => {
    process.exitCode = exitCode;
  });
}
