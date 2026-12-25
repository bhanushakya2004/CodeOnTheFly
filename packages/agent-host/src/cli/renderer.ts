import type { HarnessEvent } from "@codeonthefly/shared";
import type {
  ConversationHistoryView,
  HarnessRunResult,
} from "../graph/harness.js";
import type { AuditVerificationResult, ConversationRecord } from "../persistence/index.js";

export interface CliStreams {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export function createEventRenderer(
  streams: CliStreams,
  options: { readonly json: boolean; readonly verbose: boolean },
) {
  return (event: HarnessEvent): void => {
    if (options.json) {
      return;
    }

    if (event.type === "model.fable_warning") {
      streams.stderr(`[WARNING] ${event.message}\n`);
      return;
    }

    if (!options.verbose) {
      return;
    }

    if (event.type === "node.started") {
      streams.stderr(`[step ${event.step}] -> ${event.node}\n`);
    } else if (event.type === "node.completed") {
      streams.stderr(`[step ${event.step}] <- ${event.node} (${event.durationMs}ms)\n`);
    } else if (event.type === "model.requested") {
      streams.stderr(
        `[bedrock] calling ${event.modelId} (${event.awsRegion}, tools=${event.toolsCount})\n`,
      );
    } else if (event.type === "model.completed") {
      if (event.thinkingText) {
        streams.stderr(`[bedrock:thinking]\n${event.thinkingText}\n`);
      }
      if (event.assistantText) {
        streams.stderr(`[bedrock:thought] ${event.assistantText}\n`);
      }
    } else if (event.type === "code.generated") {
      streams.stderr(
        `\n--- Generated JS (${event.artifactId}, ${event.sizeBytes} bytes, tools=[${event.toolsReferenced.join(", ")}]) ---\n${event.code}\n---\n`,
      );
    } else if (event.type === "code.validated") {
      streams.stderr(
        `[validate] artifact=${event.artifactId} status=${event.status}${
          event.findings.length > 0
            ? ` findings=${event.findings.map((f) => f.ruleId).join(",")}`
            : ""
        }\n`,
      );
    } else if (event.type === "sandbox.started") {
      streams.stderr(
        `[sandbox] launching Cloudflare Dynamic Worker (exec=${event.executionId})\n`,
      );
    } else if (event.type === "sandbox.completed") {
      streams.stderr(
        `[sandbox] status=${event.status} duration=${event.durationMs}ms bytes=${event.resultBytes} truncated=${event.truncated}\n`,
      );
      if (event.logs) {
        streams.stderr(`[sandbox:logs]\n${event.logs}\n`);
      }
      if (event.errorMessage) {
        streams.stderr(`[sandbox:error] ${event.errorMessage}\n`);
      }
    } else if (event.type === "error.classified") {
      streams.stderr(
        `[error:${event.classified.errorClass}] ${event.classified.message}\n`,
      );
    }
  };
}

export function renderRunResult(
  streams: CliStreams,
  result: HarnessRunResult,
  json: boolean,
): void {
  if (json) {
    streams.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (result.ok) {
    streams.stdout(`${result.answer}\n\n`);
  } else {
    streams.stderr(`Run failed [${result.status}]: ${result.answer}\n\n`);
  }

  streams.stderr(
    [
      `conversation_id=${result.conversationId}`,
      `run_id=${result.runId}`,
      `trace_id=${result.traceId}`,
      `model=${result.modelId}`,
      `executions=${result.executions.length}`,
      `tokens=in:${result.usage.inputTokens}/out:${result.usage.outputTokens}/cache_read:${result.usage.cacheReadTokens}`,
    ].join(" | ") + "\n",
  );
}

export function renderHistory(
  streams: CliStreams,
  conversationId: string,
  history: ConversationHistoryView,
  json: boolean,
): void {
  if (json) {
    streams.stdout(`${JSON.stringify(history, null, 2)}\n`);
    return;
  }

  if (history.conversation === null) {
    streams.stdout(`No conversation found for id ${conversationId}\n`);
    return;
  }

  streams.stdout(
    `Conversation: ${history.conversation.id} ("${history.conversation.title}")\n`,
  );
  streams.stdout(
    `Runs: ${history.runs.length} | Artifacts: ${history.artifacts.length} | Executions: ${history.executions.length} | Checkpoints: ${history.checkpoints.length}\n\n`,
  );

  for (const msg of history.messages) {
    streams.stdout(`[${msg.createdAt}] ${msg.role.toUpperCase()}: ${msg.content}\n`);
  }
}

export function renderConversationList(
  streams: CliStreams,
  conversations: readonly ConversationRecord[],
  json: boolean,
): void {
  if (json) {
    streams.stdout(`${JSON.stringify(conversations, null, 2)}\n`);
    return;
  }

  if (conversations.length === 0) {
    streams.stdout("No conversations recorded yet.\n");
    return;
  }

  for (const conv of conversations) {
    streams.stdout(`${conv.id} | ${conv.updatedAt} | ${conv.status} | ${conv.title}\n`);
  }
}

export function renderAuditVerification(
  streams: CliStreams,
  verification: AuditVerificationResult,
  json: boolean,
): void {
  if (json) {
    streams.stdout(`${JSON.stringify(verification, null, 2)}\n`);
    return;
  }

  if (verification.valid) {
    streams.stdout(
      `Audit chain OK: verified ${verification.checkedCount} record(s).\n`,
    );
  } else {
    streams.stderr(
      `Audit chain INVALID at seq=${verification.brokenAtSeq}: ${verification.reason}\n`,
    );
  }
}
