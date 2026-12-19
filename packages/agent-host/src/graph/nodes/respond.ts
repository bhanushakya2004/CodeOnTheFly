import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

/**
 * Extracts human-readable assistant text from LangChain message content.
 * Preserves signed reasoning/thinking blocks inside checkpoints while omitting them
 * from final user-facing answers.
 */
export function extractAssistantText(message: BaseMessage | undefined): string {
  if (!message) {
    return "";
  }
  const content = message.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (
        typeof block === "object" &&
        block !== null &&
        "type" in block &&
        block.type === "text" &&
        "text" in block &&
        typeof block.text === "string"
      ) {
        parts.push(block.text);
      }
    }
    return parts.join("");
  }
  return "";
}

/**
 * Response node (Step 4):
 * Formats the final outcome and persists the assistant turn in harness.db.messages
 * when the run succeeded.
 */
export function createRespondNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "respond", 4, () => {
      const req = requireRequest(state);

      if (state.final !== null) {
        return { final: state.final };
      }

      const lastAiMessage = [...state.messages]
        .reverse()
        .find((msg) => msg instanceof AIMessage || msg.getType() === "ai");
      const answer = extractAssistantText(lastAiMessage).trim();

      deps.repos.messages.append({
        conversationId: req.conversationId,
        runId: req.runId,
        role: "assistant",
        content: answer,
      });

      deps.logger.info(
        "response.final",
        {
          status: "succeeded",
          answer_chars: answer.length,
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 4,
        },
      );

      return {
        final: {
          status: "succeeded",
          answer,
          errorClass: null,
        },
      };
    });
  };
}
