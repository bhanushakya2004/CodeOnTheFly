import type { RunStatus, TokenUsage, Variant } from "../contracts/domain.js";
import type { ClassifiedError } from "../contracts/errors.js";

export type HarnessEvent =
  | {
      readonly type: "run.started";
      readonly runId: string;
      readonly conversationId: string;
      readonly threadId: string;
      readonly traceId: string;
      readonly variant: Variant;
      readonly modelId: string;
    }
  | {
      readonly type: "node.started";
      readonly runId: string;
      readonly node: string;
      readonly step: number;
    }
  | {
      readonly type: "node.completed";
      readonly runId: string;
      readonly node: string;
      readonly step: number;
      readonly durationMs: number;
    }
  | {
      readonly type: "model.fable_warning";
      readonly runId: string;
      readonly modelId: string;
      readonly message: string;
    }
  | {
      readonly type: "model.completed";
      readonly runId: string;
      readonly modelId: string;
      readonly usage: TokenUsage;
      readonly stopReason: string | undefined;
    }
  | {
      readonly type: "error.classified";
      readonly runId: string;
      readonly classified: ClassifiedError;
    }
  | {
      readonly type: "run.completed";
      readonly runId: string;
      readonly conversationId: string;
      readonly threadId: string;
      readonly status: RunStatus;
      readonly answer: string;
      readonly usage: TokenUsage;
    }
  | {
      readonly type: "run.failed";
      readonly runId: string;
      readonly conversationId: string;
      readonly threadId: string;
      readonly status: RunStatus;
      readonly error: ClassifiedError;
    };

export type HarnessEventListener = (event: HarnessEvent) => void;
