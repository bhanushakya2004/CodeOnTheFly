import { type AIMessage, type BaseMessage, SystemMessage } from "@langchain/core/messages";
import { classifyModelError, classifyStopReason } from "../../model/error-classifier.js";
import { extractStopReason, extractTokenUsage } from "../../model/usage.js";
import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import { buildSystemPrompt } from "./build-context.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

const MAX_CONTEXT_MESSAGES = 24;

function windowConversationMessages(messages: readonly BaseMessage[]): BaseMessage[] {
  if (messages.length <= MAX_CONTEXT_MESSAGES) {
    return [...messages];
  }
  return messages.slice(-MAX_CONTEXT_MESSAGES);
}

/**
 * Agent node (Step 3):
 * Enforces model-call & wall-clock budgets, invokes the configured BaseChatModel,
 * records normalized token usage, and classifies provider errors or abnormal stop reasons.
 * Retryable transient errors are rethrown so LangGraph's RetryPolicy handles backoff.
 */
export function createAgentNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "agent", 3, async () => {
      const req = requireRequest(state);
      const { config, model, modelMetadata, logger } = deps;

      if (Date.now() > req.deadlineMs) {
        const error = {
          errorClass: "budget_exhausted" as const,
          retryable: false,
          message: `Run wall-clock deadline (${config.runtime.maxWallTimeMs}ms) exceeded`,
        };
        deps.emitEvent({ type: "error.classified", runId: req.runId, classified: error });
        return {
          errors: error,
          final: {
            status: "budget_exhausted",
            answer: error.message,
            errorClass: error.errorClass,
          },
        };
      }

      if (state.attempts.modelCalls >= config.runtime.maxModelCalls) {
        const error = {
          errorClass: "budget_exhausted" as const,
          retryable: false,
          message: `Max model calls budget (${config.runtime.maxModelCalls}) reached`,
        };
        deps.emitEvent({ type: "error.classified", runId: req.runId, classified: error });
        return {
          errors: error,
          final: {
            status: "budget_exhausted",
            answer: error.message,
            errorClass: error.errorClass,
          },
        };
      }

      const systemPrompt = buildSystemPrompt(state.contextSummary);
      const promptMessages: BaseMessage[] = [
        new SystemMessage(systemPrompt),
        ...windowConversationMessages(state.messages),
      ];

      logger.info(
        "model.request",
        {
          model: modelMetadata.modelId,
          effort: modelMetadata.effort,
          max_tokens: modelMetadata.maxTokens,
          message_count: promptMessages.length,
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 3,
        },
      );

      const startedAt = performance.now();
      let response: AIMessage;
      try {
        response = await model.invoke(promptMessages);
      } catch (err) {
        const classified = classifyModelError(err);
        logger.warn(
          "error.classified",
          {
            error_class: classified.errorClass,
            retryable: classified.retryable,
            message: classified.message,
          },
          {
            trace_id: req.traceId,
            conversation_id: req.conversationId,
            run_id: req.runId,
            step: 3,
          },
        );
        deps.emitEvent({
          type: "error.classified",
          runId: req.runId,
          classified,
        });

        // Rethrow retryable failures so LangGraph node RetryPolicy executes bounded backoff.
        if (classified.retryable) {
          throw err;
        }

        return {
          attempts: {
            modelCalls: state.attempts.modelCalls + 1,
            transientRetries: state.attempts.transientRetries,
          },
          errors: classified,
          final: {
            status: "failed",
            answer: `Model call failed (${classified.errorClass}): ${classified.message}`,
            errorClass: classified.errorClass,
          },
        };
      }

      const latencyMs = Math.round(performance.now() - startedAt);
      const usage = extractTokenUsage(response.usage_metadata, response.response_metadata);
      const stopReason = extractStopReason(response.response_metadata);

      logger.info(
        "model.response",
        {
          model: modelMetadata.modelId,
          latency_ms: latencyMs,
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cache_read_tokens: usage.cacheReadTokens,
          cache_write_tokens: usage.cacheWriteTokens,
          stop_reason: stopReason ?? "end_turn",
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 3,
        },
      );

      deps.emitEvent({
        type: "model.completed",
        runId: req.runId,
        modelId: modelMetadata.modelId,
        usage,
        stopReason,
      });

      const stopError = classifyStopReason(stopReason);
      if (stopError !== null) {
        logger.warn(
          "error.classified",
          {
            error_class: stopError.errorClass,
            retryable: stopError.retryable,
            message: stopError.message,
          },
          {
            trace_id: req.traceId,
            conversation_id: req.conversationId,
            run_id: req.runId,
            step: 3,
          },
        );
        deps.emitEvent({
          type: "error.classified",
          runId: req.runId,
          classified: stopError,
        });

        return {
          messages: [response],
          attempts: {
            modelCalls: state.attempts.modelCalls + 1,
            transientRetries: state.attempts.transientRetries,
          },
          usage,
          errors: stopError,
          final: {
            status: "failed",
            answer:
              stopError.errorClass === "model_refusal"
                ? `Request declined by model safety policy (${stopError.message}).`
                : `Model output was truncated (${stopError.message}).`,
            errorClass: stopError.errorClass,
          },
        };
      }

      return {
        messages: [response],
        attempts: {
          modelCalls: state.attempts.modelCalls + 1,
          transientRetries: state.attempts.transientRetries,
        },
        usage,
      };
    });
  };
}
