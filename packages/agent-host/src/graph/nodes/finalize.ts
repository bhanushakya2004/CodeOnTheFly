import { redactText } from "@codeonthefly/shared";
import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

/**
 * Finalize node (Step 5):
 * Updates the run record in harness.db, touches conversation updated_at, writes
 * the completion/failure audit event, and emits the terminal HarnessEvent.
 */
export function createFinalizeNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "finalize", 5, () => {
      const req = requireRequest(state);
      const outcome = state.final ?? {
        status: "failed" as const,
        answer: "Run terminated without a final response.",
        errorClass: "internal_error" as const,
      };
      const terminalStatus =
        outcome.status === "running" ? "failed" : outcome.status;

      const executions = deps.repos.executions.listByRun(req.runId);
      const totalSubcalls = executions.reduce((sum, e) => sum + e.subcalls, 0);

      deps.repos.runs.complete({
        runId: req.runId,
        status: terminalStatus,
        modelCalls: state.attempts.modelCalls,
        toolCalls: totalSubcalls,
        codeExecutions: state.attempts.codeExecutions,
        usage: state.usage,
        errorClass: outcome.errorClass,
      });
      deps.repos.conversations.touch(req.conversationId);

      const lastError = state.errors.at(-1);
      deps.repos.audit.append({
        actor: "agent",
        action: terminalStatus === "succeeded" ? "run.completed" : "run.failed",
        resource: `run:${req.runId}`,
        decision: terminalStatus === "succeeded" ? "allow" : "deny",
        reason:
          terminalStatus === "succeeded"
            ? `Run succeeded (model_calls=${state.attempts.modelCalls}, tokens=${state.usage.totalTokens})`
            : redactText(
                lastError?.message ?? `Run ended with status=${terminalStatus}`,
              ).text,
        runId: req.runId,
        traceId: req.traceId,
      });

      const durationMs =
        state.telemetry !== undefined ? Date.now() - state.telemetry.startedAtMs : 0;

      deps.logger.info(
        "run.completed",
        {
          status: terminalStatus,
          duration_ms: durationMs,
          model_calls: state.attempts.modelCalls,
          input_tokens: state.usage.inputTokens,
          output_tokens: state.usage.outputTokens,
          cache_read_tokens: state.usage.cacheReadTokens,
          cache_write_tokens: state.usage.cacheWriteTokens,
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 5,
        },
      );

      if (terminalStatus === "succeeded") {
        deps.emitEvent({
          type: "run.completed",
          runId: req.runId,
          conversationId: req.conversationId,
          threadId: req.threadId,
          status: terminalStatus,
          answer: outcome.answer,
          usage: state.usage,
        });
      } else {
        deps.emitEvent({
          type: "run.failed",
          runId: req.runId,
          conversationId: req.conversationId,
          threadId: req.threadId,
          status: terminalStatus,
          error: lastError ?? {
            errorClass: outcome.errorClass ?? "internal_error",
            retryable: false,
            message: outcome.answer,
          },
        });
      }

      return {};
    });
  };
}
