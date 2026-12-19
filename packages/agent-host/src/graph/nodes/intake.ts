import { Overwrite } from "@langchain/langgraph";
import { ZERO_TOKEN_USAGE } from "../../model/usage.js";
import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

/**
 * Intake node (Step 1):
 * Ensures conversation & run rows exist idempotently, records user input message,
 * resets per-run accumulators on multi-turn threads, and logs model/Fable audit events.
 */
export function createIntakeNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "intake", 1, () => {
      const req = requireRequest(state);
      const { repos, modelMetadata, logger } = deps;

      const conv = repos.conversations.getOrCreate({
        conversationId: req.conversationId,
        userId: req.userId,
        titleHint: req.text,
      });

      const existingRun = repos.runs.findById(req.runId);
      if (existingRun === null) {
        repos.runs.create({
          id: req.runId,
          conversationId: conv.id,
          threadId: req.threadId,
          traceId: req.traceId,
          variant: req.variant,
          modelProvider: modelMetadata.provider,
          modelId: modelMetadata.modelId,
          modelEffort: modelMetadata.effort,
          modelIsFable: modelMetadata.isFable,
          startedAt: req.now,
        });

        repos.messages.append({
          conversationId: conv.id,
          runId: req.runId,
          role: "user",
          content: req.text,
          createdAt: req.now,
        });

        repos.audit.append({
          actor: `user:${req.userId}`,
          action: "model.selected",
          resource: modelMetadata.modelId,
          decision: "allow",
          reason: `Configured ${modelMetadata.provider} model (effort=${modelMetadata.effort})`,
          runId: req.runId,
          traceId: req.traceId,
        });

        if (modelMetadata.isFable && modelMetadata.fableWarning) {
          logger.warn(
            "model.fable_selected",
            { model: modelMetadata.modelId },
            {
              trace_id: req.traceId,
              conversation_id: conv.id,
              run_id: req.runId,
              step: 1,
            },
          );
          repos.audit.append({
            actor: "agent",
            action: "model.fable_warning",
            resource: modelMetadata.modelId,
            decision: "allow",
            reason: modelMetadata.fableWarning,
            runId: req.runId,
            traceId: req.traceId,
          });
          deps.emitEvent({
            type: "model.fable_warning",
            runId: req.runId,
            modelId: modelMetadata.modelId,
            message: modelMetadata.fableWarning,
          });
        }
      }

      logger.info(
        "request.received",
        {
          input_chars: req.text.length,
          variant: req.variant,
        },
        {
          trace_id: req.traceId,
          conversation_id: conv.id,
          run_id: req.runId,
          step: 1,
        },
      );

      deps.emitEvent({
        type: "run.started",
        runId: req.runId,
        conversationId: conv.id,
        threadId: req.threadId,
        traceId: req.traceId,
        variant: req.variant,
        modelId: modelMetadata.modelId,
      });

      return {
        capabilities: null,
        pendingCode: null,
        lastExecution: null,
        attempts: {
          modelCalls: 0,
          codeExecutions: 0,
          corrections: 0,
          transientRetries: 0,
        },
        usage: new Overwrite({ ...ZERO_TOKEN_USAGE }),
        errors: new Overwrite([]),
        final: null,
        telemetry: {
          startedAtMs: Date.now(),
          stepCount: 1,
        },
      };
    });
  };
}
