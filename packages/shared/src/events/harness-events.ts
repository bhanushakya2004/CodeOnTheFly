import type {
  CodeValidationFinding,
  CodeValidationStatus,
  ExecutionStatus,
  RunStatus,
  TokenUsage,
  Variant,
} from "../contracts/domain.js";
import type { ClassifiedError } from "../contracts/errors.js";

export interface SubcallTraceEntry {
  readonly index: number;
  readonly tool: string;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly rows?: number;
  readonly error?: string;
}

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
      readonly type: "capabilities.discovered";
      readonly runId: string;
      readonly declarationHash: string;
      readonly upstreamTools: readonly string[];
      readonly codeToolDescription: string;
    }
  | {
      readonly type: "model.fable_warning";
      readonly runId: string;
      readonly modelId: string;
      readonly message: string;
    }
  | {
      readonly type: "model.requested";
      readonly runId: string;
      readonly modelId: string;
      readonly awsRegion: string;
      readonly toolsCount: number;
      readonly messageCount: number;
    }
  | {
      readonly type: "model.completed";
      readonly runId: string;
      readonly modelId: string;
      readonly usage: TokenUsage;
      readonly stopReason: string | undefined;
      readonly thinkingText?: string;
      readonly assistantText?: string;
      readonly toolCalls?: readonly string[];
    }
  | {
      readonly type: "code.generated";
      readonly runId: string;
      readonly artifactId: string;
      readonly sha256: string;
      readonly code: string;
      readonly sizeBytes: number;
      readonly toolsReferenced: readonly string[];
    }
  | {
      readonly type: "code.validated";
      readonly runId: string;
      readonly artifactId: string;
      readonly status: CodeValidationStatus;
      readonly findings: readonly CodeValidationFinding[];
    }
  | {
      readonly type: "sandbox.started";
      readonly runId: string;
      readonly executionId: string;
      readonly artifactId: string;
    }
  | {
      readonly type: "sandbox.completed";
      readonly runId: string;
      readonly executionId: string;
      readonly artifactId: string;
      readonly status: ExecutionStatus;
      readonly durationMs: number;
      readonly subcalls: number;
      readonly subcallTrace?: readonly SubcallTraceEntry[];
      readonly resultBytes: number;
      readonly truncated: boolean;
      readonly logs: string;
      readonly resultPreview: string;
      readonly errorMessage?: string;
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
