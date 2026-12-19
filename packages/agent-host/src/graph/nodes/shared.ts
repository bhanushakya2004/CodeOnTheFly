import {
  type HarnessConfig,
  type HarnessEvent,
  HarnessError,
  type StructuredLogger,
} from "@codeonthefly/shared";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { CodeModeExecutorClient } from "../../mcp/codemode-client.js";
import type { ModelMetadata } from "../../model/factory.js";
import type {
  ArtifactsRepository,
  AuditRepository,
  ConversationsRepository,
  ExecutionsRepository,
  MessagesRepository,
  RunsRepository,
} from "../../persistence/index.js";
import type { HarnessGraphState } from "../state.js";

export interface HarnessRepositories {
  readonly conversations: ConversationsRepository;
  readonly messages: MessagesRepository;
  readonly runs: RunsRepository;
  readonly audit: AuditRepository;
  readonly artifacts: ArtifactsRepository;
  readonly executions: ExecutionsRepository;
}

export interface GraphDependencies {
  readonly config: HarnessConfig;
  readonly model: BaseChatModel;
  readonly modelMetadata: ModelMetadata;
  readonly repos: HarnessRepositories;
  readonly logger: StructuredLogger;
  readonly emitEvent: (event: HarnessEvent) => void;
  readonly codeModeClient?: CodeModeExecutorClient;
}

export function requireRequest(state: HarnessGraphState) {
  if (!state.request) {
    throw new HarnessError("internal_error", "Graph state is missing active run request");
  }
  return state.request;
}

export async function runWithNodeLifecycle<T>(
  deps: GraphDependencies,
  state: HarnessGraphState,
  nodeName: string,
  step: number,
  fn: () => Promise<T> | T,
): Promise<T> {
  const request = state.request;
  const runId = request?.runId ?? "unknown";
  const startedAt = performance.now();

  const nodeLogger = deps.logger.child({
    ...(request !== null
      ? {
          trace_id: request.traceId,
          conversation_id: request.conversationId,
          run_id: request.runId,
        }
      : {}),
    step,
  });

  deps.emitEvent({
    type: "node.started",
    runId,
    node: nodeName,
    step,
  });
  nodeLogger.debug("graph.node.started", { node: nodeName });

  try {
    const result = await fn();
    const durationMs = Math.round(performance.now() - startedAt);
    deps.emitEvent({
      type: "node.completed",
      runId,
      node: nodeName,
      step,
      durationMs,
    });
    nodeLogger.info("graph.node.completed", { node: nodeName, duration_ms: durationMs });
    return result;
  } catch (err) {
    const durationMs = Math.round(performance.now() - startedAt);
    nodeLogger.warn("graph.node.failed", {
      node: nodeName,
      duration_ms: durationMs,
      error_name: err instanceof Error ? err.name : typeof err,
    });
    throw err;
  }
}
