import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BindToolsInput,
} from "@langchain/core/language_models/chat_models";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import type { Runnable } from "@langchain/core/runnables";

export interface FakeToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface FakeModelTurn {
  readonly content?: string | Array<Record<string, unknown>>;
  readonly toolCalls?: readonly FakeToolCall[];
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
 * Deterministic BaseChatModel double supporting tool binding, tool calls,
 * reasoning blocks, usage metadata, and injected failures.
 */
export class FakeChatModel extends BaseChatModel<BaseChatModelCallOptions> {
  readonly recordedCalls: BaseMessage[][] = [];
  readonly recordedBoundTools: BindToolsInput[][] = [];
  private readonly turns: Array<FakeModelTurn | FakeTurnHandler>;
  private callIndex = 0;

  constructor(turns: Array<FakeModelTurn | FakeTurnHandler>) {
    super({ disableStreaming: true });
    this.turns = turns;
  }

  _llmType(): string {
    return "fake-litellm-chat-model";
  }

  override bindTools(
    tools: BindToolsInput[],
    _kwargs?: Partial<BaseChatModelCallOptions>,
  ): Runnable<BaseMessage[], AIMessage, BaseChatModelCallOptions> {
    this.recordedBoundTools.push(tools);
    return this;
  }

  _generate(
    messages: BaseMessage[],
    _options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    this.recordedCalls.push(messages);
    const currentIndex = this.callIndex++;
    const specOrFn = this.turns[currentIndex] ?? this.turns.at(-1) ?? {};
    const turn =
      typeof specOrFn === "function" ? specOrFn(messages, currentIndex) : specOrFn;

    if (turn.error) {
      return Promise.reject(turn.error);
    }

    const inputTokens = turn.inputTokens ?? 25;
    const outputTokens = turn.outputTokens ?? 12;
    const cacheReadTokens = turn.cacheReadTokens ?? 0;
    const cacheWriteTokens = turn.cacheWriteTokens ?? 0;

    const message = new AIMessage({
      content: turn.content ?? (turn.toolCalls?.length ? "" : "Deterministic test response."),
      ...(turn.toolCalls && turn.toolCalls.length > 0
        ? {
            tool_calls: turn.toolCalls.map((tc) => ({
              id: tc.id,
              name: tc.name,
              args: tc.args,
              type: "tool_call" as const,
            })),
          }
        : {}),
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
        finish_reason: turn.stopReason ?? "stop",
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
