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

/** Extracts visible thinking/reasoning blocks and assistant narration text from an AIMessage. */
function extractReasoningAndText(message: AIMessage): {
  thinkingText: string;
  assistantText: string;
} {
  const thinkingParts: string[] = [];
  const textParts: string[] = [];

  if (typeof message.content === "string") {
    if (message.content.trim()) {
      textParts.push(message.content.trim());
    }
  } else if (Array.isArray(message.content)) {
    for (const block of message.content) {
      if (typeof block !== "object" || block === null) continue;
      const b = block as Record<string, unknown>;
      if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) {
        thinkingParts.push(b.thinking.trim());
      } else if (b.type === "reasoning" && typeof b.reasoning === "string" && b.reasoning.trim()) {
        thinkingParts.push(b.reasoning.trim());
      } else if (b.type === "reasoning" && (b.signature || b.redactedContent)) {
        thinkingParts.push(
          "Provider-encrypted reasoning trace attached (reasoning block executed internally).",
        );
      } else if (
        b.type === "reasoning_content" &&
        typeof b.reasoningText === "object" &&
        b.reasoningText !== null &&
        typeof (b.reasoningText as { text?: unknown }).text === "string"
      ) {
        const t = (b.reasoningText as { text: string }).text.trim();
        if (t) thinkingParts.push(t);
      } else if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
        textParts.push(b.text.trim());
      }
    }
  }

  const akReasoning = message.additional_kwargs?.reasoning_content;
  if (typeof akReasoning === "string" && akReasoning.trim()) {
    thinkingParts.push(akReasoning.trim());
  }

  return {
    thinkingText: thinkingParts.join("\n\n"),
    assistantText: textParts.join("\n\n"),
  };
}

/**
 * Agent node:
 * Enforces model-call & wall-clock budgets, optionally binds the `codemode_code` tool,
 * invokes Amazon Bedrock via ChatBedrockConverse, and streams thinking/usage events.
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

      const toolsCount = codeToolDesc !== null ? 1 : 0;

      logger.info(
        "model.request",
        {
          model: modelMetadata.modelId,
          aws_region: modelMetadata.awsRegion,
          effort: modelMetadata.effort,
          max_tokens: modelMetadata.maxTokens,
          tools_count: toolsCount,
          message_count: promptMessages.length,
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 4,
        },
      );

      deps.emitEvent({
        type: "model.requested",
        runId: req.runId,
        modelId: modelMetadata.modelId,
        awsRegion: modelMetadata.awsRegion,
        toolsCount,
        messageCount: promptMessages.length,
      });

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
                          "Plain JavaScript async arrow function (`async () => { ... }`) using calc.* helpers and/or codemode.* capabilities.",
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
            answer: `Bedrock call failed (${classified.errorClass}): ${classified.message}${classified.hint ? `\n\nHint: ${classified.hint}` : ""}`,
            errorClass: classified.errorClass,
          },
        };
      }

      const latencyMs = Math.round(performance.now() - startedAt);
      const usage = extractTokenUsage(response.usage_metadata, response.response_metadata);
      const stopReason = extractStopReason(response.response_metadata);
      const { thinkingText, assistantText } = extractReasoningAndText(response);
      const toolCalls = (response.tool_calls ?? []).map((t) => t.name);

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
          tool_calls: toolCalls,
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
        ...(thinkingText ? { thinkingText } : {}),
        ...(assistantText ? { assistantText } : {}),
        toolCalls,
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
