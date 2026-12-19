import { BaseChatModel, type BaseChatModelCallOptions } from "@langchain/core/language_models/chat_models";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";

export interface FakeModelTurn {
  readonly content?: string | Array<Record<string, unknown>>;
  readonly stopReason?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly error?: Error;
}

export type FakeTurnHandler = (
  messages: BaseMessage[],
  callIndex: number,
) => FakeModelTurn;

/**
 * Deterministic BaseChatModel double for offline unit, contract, and restart tests.
 */
export class FakeChatModel extends BaseChatModel<BaseChatModelCallOptions> {
  readonly recordedCalls: BaseMessage[][] = [];
  private readonly turns: Array<FakeModelTurn | FakeTurnHandler>;
  private callIndex = 0;

  constructor(turns: Array<FakeModelTurn | FakeTurnHandler>) {
    super({ disableStreaming: true });
    this.turns = turns;
  }

  _llmType(): string {
    return "fake-bedrock-chat-model";
  }

  _generate(
    messages: BaseMessage[],
    _options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    this.recordedCalls.push(messages);
    const currentIndex = this.callIndex++;
    const specOrFn = this.turns[currentIndex] ?? this.turns.at(-1) ?? {};
    const turn = typeof specOrFn === "function" ? specOrFn(messages, currentIndex) : specOrFn;

    if (turn.error) {
      return Promise.reject(turn.error);
    }

    const inputTokens = turn.inputTokens ?? 25;
    const outputTokens = turn.outputTokens ?? 12;
    const cacheReadTokens = turn.cacheReadTokens ?? 0;
    const cacheWriteTokens = turn.cacheWriteTokens ?? 0;

    const message = new AIMessage({
      content: turn.content ?? "Deterministic test response.",
      usage_metadata: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: inputTokens + outputTokens,
        input_token_details: {
          cache_read: cacheReadTokens,
          cache_creation: cacheWriteTokens,
        },
      },
      response_metadata: {
        stopReason: turn.stopReason ?? "end_turn",
      },
    });

    return Promise.resolve({
      generations: [
        {
          text: typeof turn.content === "string" ? turn.content : "",
          message,
        },
      ],
    });
  }
}
