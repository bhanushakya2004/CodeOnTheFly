import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

/**
 * Capability Discovery node (Step 3):
 * Queries the Cloudflare Code Mode Worker (/mcp) for the `code` tool declaration
 * and upstream `codemode.*` capability list when variant uses Code Mode.
 */
export function createDiscoverNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "discover", 3, async () => {
      const req = requireRequest(state);

      if (
        deps.codeModeClient === undefined ||
        (req.variant !== "C_codemode" && req.variant !== "hybrid")
      ) {
        return { capabilities: null };
      }

      try {
        const tool = await deps.codeModeClient.discoverCodeTool();
        deps.logger.info(
          "codemode.discovered",
          {
            upstream_tools: tool.upstreamTools,
            declaration_hash: tool.declarationHash,
          },
          {
            trace_id: req.traceId,
            conversation_id: req.conversationId,
            run_id: req.runId,
            step: 3,
          },
        );
        deps.emitEvent({
          type: "capabilities.discovered",
          runId: req.runId,
          declarationHash: tool.declarationHash,
          upstreamTools: [...tool.upstreamTools],
          codeToolDescription: tool.description,
        });
        return {
          capabilities: {
            codeToolDescription: tool.description,
            upstreamTools: [...tool.upstreamTools],
            declarationHash: tool.declarationHash,
          },
        };
      } catch (err) {
        deps.logger.warn(
          "codemode.discovery_unavailable",
          {
            message: err instanceof Error ? err.message : String(err),
          },
          {
            trace_id: req.traceId,
            conversation_id: req.conversationId,
            run_id: req.runId,
            step: 3,
          },
        );
        return { capabilities: null };
      }
    });
  };
}
