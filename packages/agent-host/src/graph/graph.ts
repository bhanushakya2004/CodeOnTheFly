import {
  type BaseCheckpointSaver,
  END,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { classifyModelError } from "../model/error-classifier.js";
import { createAgentNode } from "./nodes/agent.js";
import { createBuildContextNode } from "./nodes/build-context.js";
import { createFinalizeNode } from "./nodes/finalize.js";
import { createIntakeNode } from "./nodes/intake.js";
import { createRespondNode } from "./nodes/respond.js";
import type { GraphDependencies } from "./nodes/shared.js";
import { HarnessStateSchema } from "./state.js";

export interface BuildGraphOptions {
  readonly deps: GraphDependencies;
  readonly checkpointer: BaseCheckpointSaver;
  readonly retryInitialIntervalMs?: number;
  readonly retryMaxAttempts?: number;
}

/**
 * Compiles the Phase 1 LangGraph StateGraph:
 * START -> intake -> build_context -> agent -> respond -> finalize -> END
 */
export function buildHarnessGraph(options: BuildGraphOptions) {
  const { deps, checkpointer } = options;

  const builder = new StateGraph(HarnessStateSchema)
    .addNode("intake", createIntakeNode(deps))
    .addNode("build_context", createBuildContextNode(deps))
    .addNode("agent", createAgentNode(deps), {
      retryPolicy: {
        maxAttempts: options.retryMaxAttempts ?? 3,
        initialInterval: options.retryInitialIntervalMs ?? 500,
        backoffFactor: 2,
        jitter: true,
        retryOn: (err) => classifyModelError(err).retryable,
      },
    })
    .addNode("respond", createRespondNode(deps))
    .addNode("finalize", createFinalizeNode(deps))
    .addEdge(START, "intake")
    .addEdge("intake", "build_context")
    .addEdge("build_context", "agent")
    .addEdge("agent", "respond")
    .addEdge("respond", "finalize")
    .addEdge("finalize", END);

  return builder.compile({ checkpointer });
}

export type CompiledHarnessGraph = ReturnType<typeof buildHarnessGraph>;
