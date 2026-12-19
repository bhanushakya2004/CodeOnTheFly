import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  type ClassifiedError,
  deriveThreadId,
  type HarnessConfig,
  type HarnessEventListener,
  newId,
  newTraceId,
  type RunStatus,
  StructuredLogger,
  type TokenUsage,
  type Variant,
} from "@codeonthefly/shared";
import { classifyModelError } from "../model/error-classifier.js";
import { createChatModel } from "../model/factory.js";
import { ZERO_TOKEN_USAGE } from "../model/usage.js";
import {
  AuditRepository,
  type AuditVerificationResult,
  type CheckpointerHandle,
  type ConversationRecord,
  ConversationsRepository,
  type HarnessDatabaseHandle,
  type MessageRecord,
  MessagesRepository,
  openCheckpointer,
  openHarnessDatabase,
  type RunRecord,
  RunsRepository,
} from "../persistence/index.js";
import { buildHarnessGraph, type CompiledHarnessGraph } from "./graph.js";
import type { HarnessRepositories } from "./nodes/shared.js";

export interface AgentHarnessOptions {
  readonly config: HarnessConfig;
  /** Optional custom model double for deterministic tests or alternate providers. */
  readonly customModel?: BaseChatModel;
  readonly logger?: StructuredLogger;
  readonly retryInitialIntervalMs?: number;
  readonly retryMaxAttempts?: number;
}

export interface RunTurnInput {
  readonly prompt: string;
  readonly conversationId?: string;
  readonly modelIdOverride?: string;
  readonly variant?: Variant;
  readonly onEvent?: HarnessEventListener;
}

export interface HarnessRunResult {
  readonly ok: boolean;
  readonly status: RunStatus;
  readonly conversationId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly traceId: string;
  readonly modelId: string;
  readonly modelIsFable: boolean;
  readonly fableWarning?: string;
  readonly answer: string;
  readonly usage: TokenUsage;
  readonly error?: ClassifiedError;
}

export interface CheckpointSummary {
  readonly checkpointId: string | undefined;
  readonly parentCheckpointId: string | undefined;
  readonly step: number | undefined;
  readonly source: string | undefined;
  readonly messageCount: number;
}

export interface ConversationHistoryView {
  readonly conversation: ConversationRecord | null;
  readonly messages: MessageRecord[];
  readonly runs: RunRecord[];
  readonly checkpoints: CheckpointSummary[];
}

/**
 * Decoupled Agent Host engine managing SQLite databases, Bedrock/custom model factories,
 * and LangGraph execution with durable checkpoints.
 */
export class AgentHarness {
  private readonly config: HarnessConfig;
  private readonly customModel: BaseChatModel | undefined;
  private readonly logger: StructuredLogger;
  private readonly harnessDb: HarnessDatabaseHandle;
  private readonly checkpointer: CheckpointerHandle;
  private readonly repos: HarnessRepositories;
  private readonly retryInitialIntervalMs: number | undefined;
  private readonly retryMaxAttempts: number | undefined;
  private readonly inspectionGraph: CompiledHarnessGraph;
  private closed = false;

  constructor(options: AgentHarnessOptions) {
    this.config = options.config;
    this.customModel = options.customModel;
    this.retryInitialIntervalMs = options.retryInitialIntervalMs;
    this.retryMaxAttempts = options.retryMaxAttempts;
    this.logger =
      options.logger ??
      new StructuredLogger({
        service: "agent-host",
        env: options.config.runtime.env,
        level: options.config.runtime.logLevel,
      });

    this.harnessDb = openHarnessDatabase(options.config.persistence.harnessDbPath);
    this.checkpointer = openCheckpointer(options.config.persistence.checkpointsDbPath);

    this.repos = {
      conversations: new ConversationsRepository(this.harnessDb.db),
      messages: new MessagesRepository(this.harnessDb.db),
      runs: new RunsRepository(this.harnessDb.db),
      audit: new AuditRepository(this.harnessDb.db),
    };

    const baseCreated = createChatModel({
      modelConfig: this.config.model,
      ...(this.customModel !== undefined ? { customModel: this.customModel } : {}),
    });

    this.inspectionGraph = buildHarnessGraph({
      deps: {
        config: this.config,
        model: baseCreated.model,
        modelMetadata: baseCreated.metadata,
        repos: this.repos,
        logger: this.logger,
        emitEvent: () => undefined,
      },
      checkpointer: this.checkpointer.saver,
    });
  }

  /** Executes one user turn inside a conversation thread and persists full lifecycle state. */
  async run(input: RunTurnInput): Promise<HarnessRunResult> {
    this.assertOpen();

    const createdModel = createChatModel({
      modelConfig: this.config.model,
      ...(input.modelIdOverride !== undefined
        ? { modelIdOverride: input.modelIdOverride }
        : {}),
      ...(this.customModel !== undefined ? { customModel: this.customModel } : {}),
    });

    const conversationId = input.conversationId?.trim() || newId();
    const threadId = deriveThreadId(conversationId);
    const runId = newId();
    const traceId = newTraceId();
    const variant: Variant = input.variant ?? "A_traditional";
    const now = new Date().toISOString();
    const deadlineMs = Date.now() + this.config.runtime.maxWallTimeMs;

    const emitEvent: HarnessEventListener = (event) => {
      input.onEvent?.(event);
    };

    const graph = buildHarnessGraph({
      deps: {
        config: this.config,
        model: createdModel.model,
        modelMetadata: createdModel.metadata,
        repos: this.repos,
        logger: this.logger,
        emitEvent,
      },
      checkpointer: this.checkpointer.saver,
      ...(this.retryInitialIntervalMs !== undefined
        ? { retryInitialIntervalMs: this.retryInitialIntervalMs }
        : {}),
      ...(this.retryMaxAttempts !== undefined
        ? { retryMaxAttempts: this.retryMaxAttempts }
        : {}),
    });

    try {
      const finalState = await graph.invoke(
        {
          request: {
            text: input.prompt,
            conversationId,
            runId,
            threadId,
            traceId,
            userId: this.config.runtime.userId,
            variant,
            now,
            deadlineMs,
          },
          telemetry: {
            startedAtMs: Date.now(),
            stepCount: 0,
          },
        },
        {
          configurable: { thread_id: threadId },
          recursionLimit: this.config.runtime.recursionLimit,
        },
      );

      const outcome = finalState.final ?? {
        status: "failed" as const,
        answer: "Run completed without a final outcome.",
        errorClass: "internal_error" as const,
      };
      const lastError = finalState.errors.at(-1);

      return {
        ok: outcome.status === "succeeded",
        status: outcome.status,
        conversationId,
        threadId,
        runId,
        traceId,
        modelId: createdModel.metadata.modelId,
        modelIsFable: createdModel.metadata.isFable,
        ...(createdModel.metadata.fableWarning !== undefined
          ? { fableWarning: createdModel.metadata.fableWarning }
          : {}),
        answer: outcome.answer,
        usage: finalState.usage,
        ...(lastError !== undefined ? { error: lastError } : {}),
      };
    } catch (err) {
      const classified = classifyModelError(err);
      const existingRun = this.repos.runs.findById(runId);

      if (existingRun !== null && existingRun.status === "running") {
        this.repos.runs.complete({
          runId,
          status: "failed",
          modelCalls: existingRun.modelCalls,
          usage: { ...ZERO_TOKEN_USAGE },
          errorClass: classified.errorClass,
        });
        this.repos.audit.append({
          actor: "agent",
          action: "run.failed",
          resource: `run:${runId}`,
          decision: "deny",
          reason: classified.message,
          runId,
          traceId,
        });
      }

      emitEvent({
        type: "run.failed",
        runId,
        conversationId,
        threadId,
        status: "failed",
        error: classified,
      });

      return {
        ok: false,
        status: "failed",
        conversationId,
        threadId,
        runId,
        traceId,
        modelId: createdModel.metadata.modelId,
        modelIsFable: createdModel.metadata.isFable,
        ...(createdModel.metadata.fableWarning !== undefined
          ? { fableWarning: createdModel.metadata.fableWarning }
          : {}),
        answer: `Run failed (${classified.errorClass}): ${classified.message}`,
        usage: { ...ZERO_TOKEN_USAGE },
        error: classified,
      };
    }
  }

  listConversations(limit = 50): ConversationRecord[] {
    this.assertOpen();
    return this.repos.conversations.listByUser(this.config.runtime.userId, limit);
  }

  async getConversationHistory(
    conversationId: string,
  ): Promise<ConversationHistoryView> {
    this.assertOpen();
    const conversation = this.repos.conversations.findById(conversationId);
    const messages = this.repos.messages.listByConversation(conversationId);
    const runs = this.repos.runs.listByConversation(conversationId);
    const checkpoints = await this.getCheckpointHistory(conversationId);

    return {
      conversation,
      messages,
      runs,
      checkpoints,
    };
  }

  async getCheckpointHistory(conversationId: string): Promise<CheckpointSummary[]> {
    this.assertOpen();
    const threadId = deriveThreadId(conversationId);
    const snapshots: CheckpointSummary[] = [];

    for await (const snapshot of this.inspectionGraph.getStateHistory({
      configurable: { thread_id: threadId },
    })) {
      const values = snapshot.values as { messages?: unknown[] } | undefined;
      const checkpointId =
        typeof snapshot.config.configurable?.checkpoint_id === "string"
          ? snapshot.config.configurable.checkpoint_id
          : undefined;
      const parentCheckpointId =
        typeof snapshot.parentConfig?.configurable?.checkpoint_id === "string"
          ? snapshot.parentConfig.configurable.checkpoint_id
          : undefined;

      snapshots.push({
        checkpointId,
        parentCheckpointId,
        step: snapshot.metadata?.step,
        source: snapshot.metadata?.source,
        messageCount: Array.isArray(values?.messages) ? values.messages.length : 0,
      });
    }

    return snapshots;
  }

  getAuditEventsForRun(runId: string) {
    this.assertOpen();
    return this.repos.audit.listByRun(runId);
  }

  verifyAuditChain(): AuditVerificationResult {
    this.assertOpen();
    return this.repos.audit.verifyChain();
  }

  async deleteThreadCheckpoints(conversationId: string): Promise<void> {
    this.assertOpen();
    const threadId = deriveThreadId(conversationId);
    await this.checkpointer.saver.deleteThread(threadId);
    this.repos.conversations.updateStatus(conversationId, "deleted");
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.checkpointer.close();
    this.harnessDb.close();
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("AgentHarness has already been closed");
    }
  }
}

export function createAgentHarness(options: AgentHarnessOptions): AgentHarness {
  return new AgentHarness(options);
}
