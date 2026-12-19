import { AIMessage } from "@langchain/core/messages";
import { describe, expect, it } from "vitest";
import { extractAssistantText } from "../../src/graph/nodes/respond.js";
import {
  addTokenUsage,
  extractStopReason,
  extractTokenUsage,
} from "../../src/model/usage.js";

describe("Contract: LangChain / Bedrock usage_metadata and content blocks", () => {
  it("normalizes LangChain usage_metadata including cache read and cache creation tokens", () => {
    const msg = new AIMessage({
      content: [
        { type: "thinking", thinking: "Internal reasoning trace", signature: "sig-123" },
        { type: "text", text: "Final concise answer." },
      ],
      usage_metadata: {
        input_tokens: 3120,
        output_tokens: 610,
        total_tokens: 3730,
        input_token_details: {
          cache_read: 2400,
          cache_creation: 500,
        },
      },
      response_metadata: {
        stopReason: "end_turn",
      },
    });

    const usage = extractTokenUsage(msg.usage_metadata, msg.response_metadata);
    expect(usage).toEqual({
      inputTokens: 3120,
      outputTokens: 610,
      totalTokens: 3730,
      cacheReadTokens: 2400,
      cacheWriteTokens: 500,
    });
    expect(extractStopReason(msg.response_metadata)).toBe("end_turn");
    expect(extractAssistantText(msg)).toBe("Final concise answer.");
  });

  it("falls back cleanly to Bedrock Converse response_metadata.usage when usage_metadata is absent", () => {
    const usage = extractTokenUsage(undefined, {
      stop_reason: "max_tokens",
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        cacheReadInputTokens: 20,
        cacheWriteInputTokens: 10,
      },
    });

    expect(usage).toEqual({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
    });
    expect(extractStopReason({ stop_reason: "max_tokens" })).toBe("max_tokens");
    expect(addTokenUsage(usage, usage).totalTokens).toBe(300);
  });
});
