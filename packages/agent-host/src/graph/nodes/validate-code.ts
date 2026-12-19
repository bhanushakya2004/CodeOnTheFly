import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { validateGeneratedCode } from "../../code/validator.js";
import type { HarnessGraphState, HarnessGraphUpdate } from "../state.js";
import {
  type GraphDependencies,
  requireRequest,
  runWithNodeLifecycle,
} from "./shared.js";

/**
 * Code Validation node:
 * Persists every proposed code artifact BEFORE validation (ADR-012),
 * runs static syntax/policy checks, and feeds actionable rejections back to the model.
 */
export function createValidateCodeNode(deps: GraphDependencies) {
  return async (state: HarnessGraphState): Promise<HarnessGraphUpdate> => {
    return runWithNodeLifecycle(deps, state, "validate_code", 5, () => {
      const req = requireRequest(state);
      const lastAi = [...state.messages]
        .reverse()
        .find((m): m is AIMessage => m instanceof AIMessage || m.getType() === "ai");

      const toolCall = lastAi?.tool_calls?.find(
        (tc) => tc.name === "codemode_code" || tc.name === "code",
      );

      if (!toolCall) {
        const error = {
          errorClass: "model_malformed" as const,
          retryable: false,
          message: "Expected a codemode_code tool call but none was present.",
        };
        return {
          errors: error,
          final: {
            status: "failed",
            answer: error.message,
            errorClass: error.errorClass,
          },
        };
      }

      const rawArgs = toolCall.args as { code?: unknown } | undefined;
      const rawCode = typeof rawArgs?.code === "string" ? rawArgs.code : "";
      const toolCallId = toolCall.id ?? `tc_${req.runId}_${state.attempts.modelCalls}`;
      const previousArtifacts = deps.repos.artifacts.listByRun(req.runId);
      const parentArtifactId = previousArtifacts.at(-1)?.id ?? null;

      // Persist immutable code artifact BEFORE validation
      const artifact = deps.repos.artifacts.createPending({
        runId: req.runId,
        step: state.attempts.modelCalls,
        toolCallId,
        parentArtifactId,
        code: rawCode,
        modelId: deps.modelMetadata.modelId,
      });

      const validation = validateGeneratedCode(
        rawCode,
        state.capabilities?.upstreamTools ?? [],
      );
      const status = validation.passed ? "passed" : "rejected";
      deps.repos.artifacts.recordValidation(artifact.id, status, validation.findings);

      deps.emitEvent({
        type: "code.generated",
        runId: req.runId,
        artifactId: artifact.id,
        sha256: artifact.sha256,
        code: validation.normalizedCode || rawCode,
        sizeBytes: artifact.sizeBytes,
        toolsReferenced: validation.toolsReferenced,
      });

      deps.emitEvent({
        type: "code.validated",
        runId: req.runId,
        artifactId: artifact.id,
        status,
        findings: validation.findings,
      });

      deps.logger.info(
        "code.validation",
        {
          artifact_id: artifact.id,
          status,
          bytes: artifact.sizeBytes,
          tools_referenced: validation.toolsReferenced,
          rules: validation.findings.map((f) => f.ruleId),
        },
        {
          trace_id: req.traceId,
          conversation_id: req.conversationId,
          run_id: req.runId,
          step: 5,
        },
      );

      if (validation.passed) {
        return {
          pendingCode: {
            artifactId: artifact.id,
            toolCallId,
            rawCode,
            normalizedCode: validation.normalizedCode,
            sha256: artifact.sha256,
            passed: true,
            findings: [...validation.findings],
          },
        };
      }

      const reasonSummary = validation.findings
        .map((f) => `[${f.ruleId}] ${f.message}`)
        .join("; ");

      deps.repos.audit.append({
        actor: "agent",
        action: "code.rejected",
        resource: `artifact:${artifact.id}`,
        decision: "deny",
        reason: reasonSummary,
        runId: req.runId,
        traceId: req.traceId,
      });

      const classified = {
        errorClass: "code_rejected" as const,
        retryable: true,
        message: reasonSummary,
        hint: "Rewrite the async arrow function addressing the validation findings.",
      };
      deps.emitEvent({
        type: "error.classified",
        runId: req.runId,
        classified,
      });

      if (state.attempts.corrections >= deps.config.runtime.maxCorrections) {
        return {
          pendingCode: {
            artifactId: artifact.id,
            toolCallId,
            rawCode,
            normalizedCode: validation.normalizedCode,
            sha256: artifact.sha256,
            passed: false,
            findings: [...validation.findings],
          },
          errors: classified,
          final: {
            status: "budget_exhausted",
            answer: `Generated code failed validation after maximum correction attempts: ${reasonSummary}`,
            errorClass: "code_rejected",
          },
        };
      }

      const remaining = deps.config.runtime.maxCorrections - state.attempts.corrections - 1;
      const feedbackMsg = new ToolMessage({
        tool_call_id: toolCallId,
        content: `Code rejected by static validator:\n${validation.findings
          .map((f) => `- (${f.ruleId}) ${f.message}`)
          .join("\n")}\nCorrections remaining after this attempt: ${remaining}. Rewrite using an async arrow function calling codemode.* only.`,
      });

      return {
        messages: [feedbackMsg],
        pendingCode: {
          artifactId: artifact.id,
          toolCallId,
          rawCode,
          normalizedCode: validation.normalizedCode,
          sha256: artifact.sha256,
          passed: false,
          findings: [...validation.findings],
        },
        attempts: {
          ...state.attempts,
          corrections: state.attempts.corrections + 1,
        },
        errors: classified,
      };
    });
  };
}
