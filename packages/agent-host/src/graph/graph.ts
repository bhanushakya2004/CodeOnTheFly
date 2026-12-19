import { AIMessage } from "@langchain/core/messages";
import {
  type BaseCheckpointSaver,
  END,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { classifyModelError } from "../model/error-classifier.js";
import { createAgentNode } from "./nodes/agent.js";
import { createBuildContextNode } from "./nodes/build-context.js";
import { createClassifyNode } from "./nodes/classify.js";
import { createDiscoverNode } from "./nodes/discover.js";
import { createExecuteToolsNode } from "./nodes/execute-tools.js";
import { createFinalizeNode } from "./nodes/finalize.js";
import { createIntakeNode } from "./nodes/intake.js";
import { createRespondNode } from "./nodes/respond.js";
import type { GraphDependencies } from "./nodes/shared.js";
import { createValidateCodeNode } from "./nodes/validate-code.js";
import { type HarnessGraphState, HarnessStateSchema } from "./state.js";

export interface BuildGraphOptions {
  readonly deps: GraphDependencies;
  readonly checkpointer: BaseCheckpointSaver;
  readonly retryInitialIntervalMs?: number;
  readonly retryMaxAttempts?: number;
}

function routeAfterAgent(
  state: HarnessGraphState,
): "validate_code" | "respond" {
  if (state.final !== null) {
    return "respond";
  }

  const lastAi = [...state.messages]
    .reverse()
    .find((m): m is AIMessage => m instanceof AIMessage || m.getType() === "ai");

  const hasCodeCall = lastAi?.tool_calls?.some(
    (tc) => tc.name === "codemode_code" || tc.name === "code",
  );
  return hasCodeCall ? "validate_code" : "respond";
}

function routeAfterValidateCode(
  state: HarnessGraphState,
): "execute_tools" | "agent" | "respond" {
  if (state.final !== null) {
    return "respond";
  }
  if (state.pendingCode?.passed) {
    return "execute_tools";
  }
  return "agent";
}

function routeAfterClassify(state: HarnessGraphState): "agent" | "respond" {
  return state.final !== null ? "respond" : "agent";
}

/**
 * Compiles the CodeOnTheFly LangGraph StateGraph:
 * START -> intake -> build_context -> discover -> agent
 *   <-> validate_code -> execute_tools -> classify
 *   -> respond -> finalize -> END
 */
export function buildHarnessGraph(options: BuildGraphOptions) {
  const { deps, checkpointer } = options;

  const builder = new StateGraph(HarnessStateSchema)
    .addNode("intake", createIntakeNode(deps))
    .addNode("build_context", createBuildContextNode(deps))
    .addNode("discover", createDiscoverNode(deps))
    .addNode("agent", createAgentNode(deps), {
      retryPolicy: {
        maxAttempts: options.retryMaxAttempts ?? 3,
        initialInterval: options.retryInitialIntervalMs ?? 500,
        backoffFactor: 2,
        jitter: true,
        retryOn: (err) => classifyModelError(err).retryable,
      },
    })
    .addNode("validate_code", createValidateCodeNode(deps))
    .addNode("execute_tools", createExecuteToolsNode(deps))
    .addNode("classify", createClassifyNode(deps))
    .addNode("respond", createRespondNode(deps))
    .addNode("finalize", createFinalizeNode(deps))
    .addEdge(START, "intake")
    .addEdge("intake", "build_context")
    .addEdge("build_context", "discover")
    .addEdge("discover", "agent")
    .addConditionalEdges("agent", routeAfterAgent, {
      validate_code: "validate_code",
      respond: "respond",
    })
    .addConditionalEdges("validate_code", routeAfterValidateCode, {
      execute_tools: "execute_tools",
      agent: "agent",
      respond: "respond",
    })
    .addEdge("execute_tools", "classify")
    .addConditionalEdges("classify", routeAfterClassify, {
      agent: "agent",
      respond: "respond",
    })
    .addEdge("respond", "finalize")
    .addEdge("finalize", END);

  return builder.compile({ checkpointer });
}

export type CompiledHarnessGraph = ReturnType<typeof buildHarnessGraph>;
