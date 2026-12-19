import { HarnessError } from "@codeonthefly/shared";

export type CliCommand =
  | { readonly kind: "help" }
  | {
      readonly kind: "ask";
      readonly prompt: string;
      readonly threadId?: string;
      readonly modelId?: string;
      readonly json: boolean;
      readonly verbose: boolean;
    }
  | {
      readonly kind: "history";
      readonly threadId: string;
      readonly json: boolean;
    }
  | {
      readonly kind: "list";
      readonly limit: number;
      readonly json: boolean;
    }
  | {
      readonly kind: "verify-audit";
      readonly json: boolean;
    };

export const CLI_HELP_TEXT = `CodeOnTheFly CLI — Dynamic Agent Harness

Usage:
  codeonthefly ask [--thread <conversation_id>] [--model <model_id>] [--json] [--verbose] "<prompt>"
  codeonthefly history --thread <conversation_id> [--json]
  codeonthefly list [--limit <n>] [--json]
  codeonthefly verify-audit [--json]
  codeonthefly --help

Options:
  --thread, -t   Existing conversation ID to continue or inspect
  --model, -m    Override configured Bedrock model ID for this run
  --limit, -l    Maximum conversations to list (default: 20)
  --json         Emit machine-readable JSON output
  --verbose, -v  Print LangGraph node lifecycle transitions
  --help, -h     Show this help message
`;

/** Parses CLI argv fail-closed into a typed CliCommand. */
export function parseCliArgs(argv: readonly string[]): CliCommand {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    return { kind: "help" };
  }

  const [command, ...rest] = argv;

  if (command === "ask") {
    let threadId: string | undefined;
    let modelId: string | undefined;
    let json = false;
    let verbose = false;
    const promptParts: string[] = [];

    for (let i = 0; i < rest.length; i++) {
      const token = rest[i]!;
      if (token === "--") {
        promptParts.push(...rest.slice(i + 1));
        break;
      }
      if (token === "--json") {
        json = true;
      } else if (token === "--verbose" || token === "-v") {
        verbose = true;
      } else if (token === "--thread" || token === "-t") {
        const next = rest[++i];
        if (!next || next.startsWith("-")) {
          throw new HarnessError("config_error", `Flag ${token} requires a value`);
        }
        threadId = next;
      } else if (token === "--model" || token === "-m") {
        const next = rest[++i];
        if (!next || next.startsWith("-")) {
          throw new HarnessError("config_error", `Flag ${token} requires a value`);
        }
        modelId = next;
      } else if (token.startsWith("-")) {
        throw new HarnessError("config_error", `Unknown flag for ask: ${token}`);
      } else {
        promptParts.push(token);
      }
    }

    const prompt = promptParts.join(" ").trim();
    if (!prompt) {
      throw new HarnessError("config_error", "Command 'ask' requires a non-empty prompt");
    }

    return {
      kind: "ask",
      prompt,
      ...(threadId !== undefined ? { threadId } : {}),
      ...(modelId !== undefined ? { modelId } : {}),
      json,
      verbose,
    };
  }

  if (command === "history") {
    let threadId: string | undefined;
    let json = false;

    for (let i = 0; i < rest.length; i++) {
      const token = rest[i]!;
      if (token === "--json") {
        json = true;
      } else if (token === "--thread" || token === "-t") {
        const next = rest[++i];
        if (!next || next.startsWith("-")) {
          throw new HarnessError("config_error", `Flag ${token} requires a value`);
        }
        threadId = next;
      } else {
        throw new HarnessError("config_error", `Unknown argument for history: ${token}`);
      }
    }

    if (!threadId) {
      throw new HarnessError(
        "config_error",
        "Command 'history' requires --thread <conversation_id>",
      );
    }

    return { kind: "history", threadId, json };
  }

  if (command === "list") {
    let limit = 20;
    let json = false;

    for (let i = 0; i < rest.length; i++) {
      const token = rest[i]!;
      if (token === "--json") {
        json = true;
      } else if (token === "--limit" || token === "-l") {
        const raw = rest[++i];
        const parsed = raw !== undefined ? Number.parseInt(raw, 10) : Number.NaN;
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
          throw new HarnessError(
            "config_error",
            "Flag --limit must be an integer between 1 and 500",
          );
        }
        limit = parsed;
      } else {
        throw new HarnessError("config_error", `Unknown argument for list: ${token}`);
      }
    }

    return { kind: "list", limit, json };
  }

  if (command === "verify-audit") {
    let json = false;
    for (const token of rest) {
      if (token === "--json") {
        json = true;
      } else {
        throw new HarnessError(
          "config_error",
          `Unknown argument for verify-audit: ${token}`,
        );
      }
    }
    return { kind: "verify-audit", json };
  }

  throw new HarnessError(
    "config_error",
    `Unknown command: ${command}. Run with --help for usage.`,
  );
}
