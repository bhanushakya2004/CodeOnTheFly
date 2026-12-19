import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

/**
 * Error Classification & Correction Budget node:
 * Separates successful sandbox execution from runtime/limit errors and manages
 * the semantic code-correction loop budget.
 */
export function createClassifyNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "classify", 7, () => {
      const req = requireRequest(state);
      const exec = state.lastExecution;

      if (!exec) {
        return { pendingCode: null };
      }

      if (exec.status === "completed") {
        return { pendingCode: null };
      }

      const errorClass =
        exec.status === "timeout" || exec.status === "limit_exceeded"
          ? ("sandbox_limit" as const)
          : ("sandbox_runtime" as const);

      const classified = {
        errorClass,
        retryable: true,
        message: exec.errorMessage ?? `Sandbox ended with status=${exec.status}`,
        hint:
          errorClass === "sandbox_limit"
            ? "Use source-side aggregation (`sample_logs_stats`) and reduce subcalls."
            : "Inspect the runtime error & console logs and fix the JavaScript.",
      };

      deps.emitEvent({
        type: "error.classified",
        runId: req.runId,
        classified,
      });

      if (state.attempts.corrections >= deps.config.runtime.maxCorrections) {
        return {
          pendingCode: null,
          errors: classified,
          final: {
            status: "budget_exhausted",
            answer: `Sandbox execution failed after exhausting correction attempts: ${classified.message}`,
            errorClass,
          },
        };
      }

      return {
        pendingCode: null,
        attempts: {
          ...state.attempts,
          corrections: state.attempts.corrections + 1,
        },
        errors: classified,
      };
    });
  };
}
