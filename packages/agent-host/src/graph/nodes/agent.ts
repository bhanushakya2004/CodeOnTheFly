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
 * Agent node:
 * Enforces model-call & wall-clock budgets, optionally binds the `codemode_code` tool,
 * invokes the configured LiteLLM / BaseChatModel, and classifies errors or stop reasons.
 */
export function createAgentNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "agent", 4, async () => {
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

      const codeToolDesc = state.capabilities?.codeToolDescription ?? null;
      const systemPrompt = buildSystemPrompt(state.contextSummary, codeToolDesc !== null);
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
          tools_count: codeToolDesc !== null ? 1 : 0,
          message_count: promptMessages.length,
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 4,
        },
      );

      const startedAt = performance.now();
      let response: AIMessage;
      try {
        if (codeToolDesc !== null && typeof model.bindTools === "function") {
          const runnable = model.bindTools(
            [
              {
                type: "function",
                function: {
                  name: "codemode_code",
                  description: codeToolDesc,
                  parameters: {
                    type: "object",
                    properties: {
                      code: {
                        type: "string",
                        description:
                          "JavaScript async arrow function (`async () => { ... }`) calling codemode.* capabilities.",
                      },
                    },
                    required: ["code"],
                  },
                },
              },
            ],
            { tool_choice: "auto" },
          );
          response = await runnable.invoke(promptMessages);
        } else {
          response = await model.invoke(promptMessages);
        }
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
            step: 4,
          },
        );
        deps.emitEvent({
          type: "error.classified",
          runId: req.runId,
          classified,
        });

        if (classified.retryable) {
          throw err;
        }

        return {
          attempts: {
            ...state.attempts,
            modelCalls: state.attempts.modelCalls + 1,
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
          stop_reason: stopReason ?? "stop",
          tool_calls: (response.tool_calls ?? []).map((t) => t.name),
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 4,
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
            step: 4,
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
            ...state.attempts,
            modelCalls: state.attempts.modelCalls + 1,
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
          ...state.attempts,
          modelCalls: state.attempts.modelCalls + 1,
        },
        usage,
      };
    });
  };
}
