import { Fragment, type ReactNode, useEffect, useState } from "react";
import {
  ArrowRight,
  Code2,
  Eye,
  EyeOff,
  History,
  PanelLeftClose,
  Play,
  Plus,
} from "lucide-react";
import { DynamicWorkerLogo } from "./components/BrandLogo";
import {
  BedrockModelCard,
  CodeArtifactsCard,
  DynamicWorkerSpotlight,
  GatewayInspectorCard,
  LangGraphHostCard,
  VerifiedResultCard,
} from "./components/StageInspectors";
import { type FlowNodeKey, type NodeVisualState, WorkflowGraph } from "./components/WorkflowGraph";
import type {
  AuditEventView,
  ChatMessageItem,
  CheckpointView,
  CodeArtifactView,
  ConversationItem,
  ExecutionView,
  ModelTurnView,
  NodeStepState,
  RunSummaryView,
  RuntimeConfigInfo,
  SubcallTraceView,
  TokenUsageView,
} from "./types";

interface ScenarioChip {
  readonly badge: string;
  readonly label: string;
  readonly whyCodeMode: string;
  readonly prompt: string;
}

const SCENARIOS: readonly ScenarioChip[] = [
  {
    badge: "240-Account Audit",
    label: "Aggregate all 240 customers by region",
    whyCodeMode:
      "Paginates 240 customer accounts via cursor inside V8 instead of flooding LLM context.",
    prompt:
      "Using cursor pagination with calc_customer_accounts({ limit: 100 }) inside the Dynamic Worker, fetch ALL customer accounts, calculate each account's net monthly bill in USD (volume slab, annual discount, coupon rules, addons, API overages, regional tax, and credits), group total net revenue and seat counts by region (US, IN, EU, UK), rank the top 3 highest-bill accounts, and log progress with console.log.",
  },
  {
    badge: "Fleet Optimizer",
    label: "IN + EU Pro to Enterprise migration sweep",
    whyCodeMode:
      "Simulates Enterprise annual pricing across dozens of Pro accounts and ranks dollar savings.",
    prompt:
      "Inspect all IN and EU customer accounts currently on the pro plan using calc_customer_accounts. Inside the Dynamic Worker, compare each customer's current monthly USD bill against switching to enterprise annual (keeping same seats, addons, and monthly_api_calls), and return how many accounts save money plus the top 5 highest savings.",
  },
  {
    badge: "Quote + Break-Even",
    label: "140 Pro India INR + Enterprise break-even",
    whyCodeMode:
      "Combines 11M API overages, GST, INR FX conversion, and a 100-300 seat break-even loop.",
    prompt:
      "Quote 140 Pro seats billed annually with STARTUP20 and audit_logs in India (INR) assuming 11M monthly API calls (include overage charges, 18% GST, and effective monthly INR per seat). In the same Dynamic Worker run, compute the exact minimum seat count (100-300) where Enterprise annual becomes cheaper than Pro annual at 11M API calls.",
  },
  {
    badge: "Coupon + FX Matrix",
    label: "Compare acme_corp, nova_labs & fin_pulse",
    whyCodeMode:
      "Resolves coupon eligibility constraints, tax ordering, and USD/INR/EUR rates with console.log trace.",
    prompt:
      "Compare exact monthly bills in USD, INR, and EUR for acme_corp, nova_labs, and fin_pulse showing coupon eligibility reasons, API overages, regional tax order, and remaining credits. Log each account computation step with console.log inside the Dynamic Worker.",
  },
];

function renderInlineMd(text: string) {
  const parts: Array<{ text: string; kind: "text" | "bold" | "code" }> = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  for (const m of text.matchAll(regex)) {
    const idx = m.index ?? 0;
    if (idx > last) parts.push({ text: text.slice(last, idx), kind: "text" });
    const tok = m[0];
    if (tok.startsWith("**")) parts.push({ text: tok.slice(2, -2), kind: "bold" });
    else parts.push({ text: tok.slice(1, -1), kind: "code" });
    last = idx + tok.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), kind: "text" });
  return parts.map((p, idx) => {
    if (p.kind === "bold") return <strong key={idx}>{p.text}</strong>;
    if (p.kind === "code") return <code key={idx}>{p.text}</code>;
    return <Fragment key={idx}>{p.text}</Fragment>;
  });
}

function MarkdownView({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith("|") && lines[i + 1]?.trim().match(/^\|[\s\-:|]+\|?$/)) {
      const headers = trimmed
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        rows.push(
          lines[i]!
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim()),
        );
        i++;
      }
      blocks.push(
        <div key={blocks.length} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInlineMd(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, ci) => (
                    <td key={ci}>{renderInlineMd(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch?.[2]) {
      const level = headingMatch[1]!.length;
      blocks.push(
        <div key={blocks.length} className={`md-h md-h${level}`}>
          {renderInlineMd(headingMatch[2])}
        </div>,
      );
      i++;
      continue;
    }

    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      const items: string[] = [];
      while (
        i < lines.length &&
        (lines[i]!.trim().startsWith("- ") || lines[i]!.trim().startsWith("* "))
      ) {
        items.push(lines[i]!.trim().slice(2));
        i++;
      }
      blocks.push(
        <ul key={blocks.length} className="md-list">
          {items.map((it, li) => (
            <li key={li}>{renderInlineMd(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    blocks.push(
      <p key={blocks.length} className="md-p">
        {renderInlineMd(trimmed)}
      </p>,
    );
    i++;
  }

  return <div className="md-root">{blocks}</div>;
}

function formatConvTime(iso: string): string {
  try {
    const dt = new Date(iso);
    return dt.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function App() {
  const [configInfo, setConfigInfo] = useState<RuntimeConfigInfo | null>(null);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);

  const [showHistory, setShowHistory] = useState(
    typeof window !== "undefined" ? window.innerWidth > 1020 : true,
  );
  const [showBehindScenes, setShowBehindScenes] = useState(false);
  const [selectedFlowNode, setSelectedFlowNode] = useState<FlowNodeKey>("all");

  const [steps, setSteps] = useState<NodeStepState[]>([]);
  const [discoveredTools, setDiscoveredTools] = useState<string[]>([]);
  const [modelTurns, setModelTurns] = useState<ModelTurnView[]>([]);
  const [runs, setRuns] = useState<RunSummaryView[]>([]);
  const [checkpoints, setCheckpoints] = useState<CheckpointView[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventView[]>([]);
  const [auditCheck, setAuditCheck] = useState<{
    valid: boolean;
    checkedCount: number;
    reason?: string;
  } | null>(null);
  const [verifyingAudit, setVerifyingAudit] = useState(false);
  const [persistedModelCalls, setPersistedModelCalls] = useState(0);
  const [artifacts, setArtifacts] = useState<CodeArtifactView[]>([]);
  const [executions, setExecutions] = useState<ExecutionView[]>([]);
  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [usage, setUsage] = useState<TokenUsageView | null>(null);
  const [warningBanner, setWarningBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function refreshConversations() {
    try {
      const res = await fetch("/api/conversations");
      if (res.ok) {
        const data = (await res.json()) as { conversations: ConversationItem[] };
        setConversations(data.conversations);
      }
    } catch {
      // Ignore startup fetch errors
    }
  }

  async function fetchHistoryPayload(convId: string) {
    const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}/history`);
    if (!res.ok) return null;
    return (await res.json()) as {
      messages: ChatMessageItem[];
      artifacts: CodeArtifactView[];
      executions: ExecutionView[];
      runs?: RunSummaryView[];
      checkpoints?: CheckpointView[];
      auditEvents?: AuditEventView[];
    };
  }

  async function loadConversation(convId: string) {
    setActiveConvId(convId);
    const data = await fetchHistoryPayload(convId);
    if (!data) return;

    setMessages(data.messages);
    setArtifacts(data.artifacts);
    setExecutions(data.executions);
    setRuns(data.runs ?? []);
    setCheckpoints(data.checkpoints ?? []);
    setAuditEvents(data.auditEvents ?? []);
    setAuditCheck(null);
    setSteps([]);
    setModelTurns([]);
    setSandboxRunning(false);

    if (Array.isArray(data.runs) && data.runs.length > 0) {
      const totals = data.runs.reduce(
        (acc, r) => {
          const inp = r.inputTokens ?? 0;
          const out = r.outputTokens ?? 0;
          return {
            calls: acc.calls + (r.modelCalls ?? 0),
            inputTokens: acc.inputTokens + inp,
            outputTokens: acc.outputTokens + out,
            totalTokens: acc.totalTokens + (r.totalTokens ?? inp + out),
            cacheReadTokens: acc.cacheReadTokens + (r.cacheReadTokens ?? 0),
          };
        },
        { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0 },
      );
      setPersistedModelCalls(totals.calls);
      setUsage({
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens,
        totalTokens: totals.totalTokens,
        cacheReadTokens: totals.cacheReadTokens,
      });
    } else {
      setPersistedModelCalls(0);
      setUsage(null);
    }
    setWarningBanner(null);
    setErrorBanner(null);
    setSelectedFlowNode("all");
    if (showBehindScenes || (typeof window !== "undefined" && window.innerWidth <= 1020)) {
      setShowHistory(false);
    }
  }

  useEffect(() => {
    void fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: RuntimeConfigInfo | null) => {
        if (cfg) setConfigInfo(cfg);
      });
    void fetch("/api/capabilities")
      .then((r) => (r.ok ? r.json() : null))
      .then((cap: { ok?: boolean; upstreamTools?: string[] } | null) => {
        if (cap?.ok && Array.isArray(cap.upstreamTools)) {
          setDiscoveredTools(cap.upstreamTools);
        }
      })
      .catch(() => undefined);
    void refreshConversations();
  }, []);

  function startNewRun() {
    setActiveConvId(undefined);
    setMessages([]);
    setArtifacts([]);
    setExecutions([]);
    setRuns([]);
    setCheckpoints([]);
    setAuditEvents([]);
    setAuditCheck(null);
    setSteps([]);
    setModelTurns([]);
    setPersistedModelCalls(0);
    setSandboxRunning(false);
    setUsage(null);
    setWarningBanner(null);
    setErrorBanner(null);
    setSelectedFlowNode("all");
  }

  function toggleBehindScenes() {
    setShowBehindScenes((prev) => {
      const next = !prev;
      if (next) {
        setShowHistory(false);
      }
      return next;
    });
  }

  async function verifyAuditChain() {
    setVerifyingAudit(true);
    try {
      const res = await fetch("/api/audit/verify");
      if (res.ok) {
        const result = (await res.json()) as {
          valid: boolean;
          checkedCount: number;
          reason?: string;
        };
        setAuditCheck(result);
      }
    } finally {
      setVerifyingAudit(false);
    }
  }

  async function copyCode(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleRun(inputPrompt?: string) {
    const text = (inputPrompt ?? prompt).trim();
    if (!text || running) return;

    setRunning(true);
    setShowBehindScenes(true);
    setShowHistory(false);
    setWarningBanner(null);
    setErrorBanner(null);
    setSteps([]);
    setModelTurns([]);
    setRuns([]);
    setCheckpoints([]);
    setAuditEvents([]);
    setAuditCheck(null);
    setPersistedModelCalls(0);
    setArtifacts([]);
    setExecutions([]);
    setSandboxRunning(false);
    setUsage(null);
    setSelectedFlowNode("all");
    setPrompt("");

    setMessages((prev) => [
      ...prev,
      {
        id: `tmp-${Date.now()}`,
        role: "user",
        content: text,
        createdAt: new Date().toISOString(),
      },
    ]);

    let completedConvId: string | undefined = activeConvId;

    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          prompt: text,
          ...(activeConvId ? { conversationId: activeConvId } : {}),
          stream: true,
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error(`API returned HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const eventMatch = /^event:\s*(.+)$/m.exec(frame);
          const dataMatch = /^data:\s*(.+)$/m.exec(frame);
          if (!eventMatch?.[1] || !dataMatch?.[1]) continue;

          const evType = eventMatch[1].trim();
          const payload = JSON.parse(dataMatch[1]) as Record<string, unknown>;

          if (evType === "run.started" && typeof payload.conversationId === "string") {
            completedConvId = payload.conversationId;
            setActiveConvId(payload.conversationId);
          } else if (evType === "capabilities.discovered") {
            if (Array.isArray(payload.upstreamTools)) {
              setDiscoveredTools(payload.upstreamTools.map(String));
            }
          } else if (evType === "node.started") {
            setSteps((prev) => [
              ...prev,
              {
                node: String(payload.node),
                step: Number(payload.step),
                status: "running",
              },
            ]);
          } else if (evType === "node.completed") {
            const nodeName = String(payload.node);
            const dur = Number(payload.durationMs);
            setSteps((prev) =>
              prev.map((s) =>
                s.node === nodeName && s.status === "running"
                  ? { ...s, status: "done", durationMs: dur }
                  : s,
              ),
            );
          } else if (evType === "model.requested") {
            const modelId = typeof payload.modelId === "string" ? payload.modelId : "";
            const awsRegion =
              typeof payload.awsRegion === "string" ? payload.awsRegion : "us-east-1";
            setModelTurns((prev) => [
              ...prev,
              {
                turn: prev.length + 1,
                modelId,
                awsRegion,
                status: "calling",
              },
            ]);
          } else if (evType === "model.completed") {
            const thinkingText =
              typeof payload.thinkingText === "string" ? payload.thinkingText : undefined;
            const assistantText =
              typeof payload.assistantText === "string" ? payload.assistantText : undefined;
            const toolCalls = Array.isArray(payload.toolCalls)
              ? payload.toolCalls.map(String)
              : undefined;
            const turnUsage = payload.usage as TokenUsageView | undefined;
            if (turnUsage) {
              setUsage(turnUsage);
            }
            setModelTurns((prev) =>
              prev.map((t, idx) =>
                idx === prev.length - 1
                  ? {
                      ...t,
                      status: "done",
                      ...(thinkingText ? { thinkingText } : {}),
                      ...(assistantText ? { assistantText } : {}),
                      ...(toolCalls ? { toolCalls } : {}),
                      ...(turnUsage ? { usage: turnUsage } : {}),
                    }
                  : t,
              ),
            );
          } else if (evType === "model.fable_warning") {
            setWarningBanner(String(payload.message));
          } else if (evType === "code.generated") {
            setArtifacts((prev) => [
              ...prev,
              {
                id: String(payload.artifactId),
                sha256: String(payload.sha256),
                code: String(payload.code),
                sizeBytes: Number(payload.sizeBytes),
                validationStatus: "pending",
                validationFindings: [],
              },
            ]);
          } else if (evType === "code.validated") {
            const id = String(payload.artifactId);
            setArtifacts((prev) =>
              prev.map((a) =>
                a.id === id
                  ? {
                      ...a,
                      validationStatus: payload.status as CodeArtifactView["validationStatus"],
                      validationFindings:
                        (payload.findings as CodeArtifactView["validationFindings"]) ?? [],
                    }
                  : a,
              ),
            );
          } else if (evType === "sandbox.started") {
            setSandboxRunning(true);
          } else if (evType === "sandbox.completed") {
            setSandboxRunning(false);
            const trace = Array.isArray(payload.subcallTrace)
              ? (payload.subcallTrace as SubcallTraceView[])
              : undefined;
            setExecutions((prev) => [
              ...prev,
              {
                id: String(payload.executionId),
                artifactId: String(payload.artifactId),
                status: String(payload.status),
                durationMs: Number(payload.durationMs),
                resultBytes: Number(payload.resultBytes),
                resultTruncated: Boolean(payload.truncated),
                resultPreview:
                  typeof payload.resultPreview === "string" ? payload.resultPreview : "",
                subcalls: Number(payload.subcalls ?? 0),
                ...(trace ? { subcallTrace: trace } : {}),
                errorMessage:
                  typeof payload.errorMessage === "string" ? payload.errorMessage : null,
                logs: typeof payload.logs === "string" ? payload.logs : "",
              },
            ]);
          } else if (evType === "error.classified") {
            setModelTurns((prev) =>
              prev.map((t, idx) =>
                idx === prev.length - 1 && t.status === "calling"
                  ? { ...t, status: "error" }
                  : t,
              ),
            );
          } else if (evType === "final") {
            setSandboxRunning(false);
            const finalResult = payload as {
              ok: boolean;
              conversationId: string;
              answer: string;
              usage: TokenUsageView;
              artifacts?: CodeArtifactView[];
              executions?: ExecutionView[];
            };
            completedConvId = finalResult.conversationId;
            setActiveConvId(finalResult.conversationId);
            setUsage(finalResult.usage);
            if (finalResult.artifacts) setArtifacts(finalResult.artifacts);
            if (finalResult.executions) {
              setExecutions((prev) =>
                finalResult.executions!.map((ex) => {
                  const prevEx = prev.find((p) => p.id === ex.id);
                  return {
                    ...ex,
                    logs: prevEx?.logs || ex.logsPreview || "",
                    resultPreview: prevEx?.resultPreview || ex.resultPreview,
                    subcallTrace:
                      prevEx?.subcallTrace && prevEx.subcallTrace.length > 0
                        ? prevEx.subcallTrace
                        : ex.subcallTrace,
                  };
                }),
              );
            }
            if (!finalResult.ok) {
              setErrorBanner(finalResult.answer);
            }
            setMessages((prev) => [
              ...prev,
              {
                id: `ans-${Date.now()}`,
                role: "assistant",
                content: finalResult.answer,
                createdAt: new Date().toISOString(),
              },
            ]);
          }
        }
      }

      if (completedConvId) {
        const hist = await fetchHistoryPayload(completedConvId);
        if (hist) {
          setRuns(hist.runs ?? []);
          setCheckpoints(hist.checkpoints ?? []);
          setAuditEvents(hist.auditEvents ?? []);
        }
      }
      await refreshConversations();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setSandboxRunning(false);
      setRunning(false);
    }
  }

  const activeModelId = configInfo?.modelId ?? "us.anthropic.claude-sonnet-5";
  const awsRegion = configInfo?.awsRegion ?? "us-east-1";
  const totalSubcalls = executions.reduce((acc, e) => acc + e.subcalls, 0);
  const totalV8Ms =
    executions.length > 0 ? executions.reduce((acc, e) => acc + e.durationMs, 0) : null;

  const hasAssistant = messages.some((m) => m.role === "assistant");
  const langgraphState: NodeVisualState = steps.some((s) => s.status === "running")
    ? "running"
    : steps.length > 0 || runs.length > 0 || hasAssistant
      ? "done"
      : "idle";
  const bedrockState: NodeVisualState = modelTurns.some((t) => t.status === "calling")
    ? "running"
    : modelTurns.some((t) => t.status === "error")
      ? "error"
      : modelTurns.length > 0 || persistedModelCalls > 0 || hasAssistant
        ? "done"
        : "idle";
  const codeState: NodeVisualState = steps.some(
    (s) => s.node === "validate_code" && s.status === "running",
  )
    ? "running"
    : artifacts.some((a) => a.validationStatus === "passed")
      ? "done"
      : artifacts.some((a) => a.validationStatus === "rejected")
        ? "error"
        : "idle";
  const workerdState: NodeVisualState = sandboxRunning
    ? "running"
    : executions.some((e) => e.status === "completed")
      ? "done"
      : executions.length > 0
        ? "error"
        : "idle";
  const gatewayState: NodeVisualState = sandboxRunning
    ? "running"
    : totalSubcalls > 0 || executions.length > 0
      ? "done"
      : "idle";
  const resultState: NodeVisualState = running
    ? "idle"
    : errorBanner
      ? "error"
      : hasAssistant
        ? "done"
        : "idle";

  const hasBehindScenesData =
    running || artifacts.length > 0 || executions.length > 0 || modelTurns.length > 0;

  const workspaceClass = [
    "workspace",
    showBehindScenes ? "split" : "chat-only",
    showHistory ? "history-open" : "",
  ]
    .filter(Boolean)
    .join(" ");

  function renderFocusedStagePanels() {
    switch (selectedFlowNode) {
      case "langgraph":
        return (
          <LangGraphHostCard
            steps={steps}
            runs={runs}
            checkpoints={checkpoints}
            discoveredTools={discoveredTools}
          />
        );
      case "bedrock":
        return (
          <BedrockModelCard
            modelTurns={modelTurns}
            runs={runs}
            usage={usage}
            activeModelId={activeModelId}
            awsRegion={awsRegion}
            artifactsCount={artifacts.length}
          />
        );
      case "code":
        return (
          <CodeArtifactsCard
            artifacts={artifacts}
            activeModelId={activeModelId}
            copiedId={copiedId}
            onCopy={(id, code) => void copyCode(id, code)}
            alwaysExpanded={true}
          />
        );
      case "workerd":
        return (
          <DynamicWorkerSpotlight
            executions={executions}
            sandboxRunning={sandboxRunning}
          />
        );
      case "gateway":
        return (
          <GatewayInspectorCard
            discoveredTools={discoveredTools}
            executions={executions}
          />
        );
      case "result":
        return (
          <VerifiedResultCard
            executions={executions}
            auditEvents={auditEvents}
            usage={usage}
            auditCheck={auditCheck}
            verifyingAudit={verifyingAudit}
            onVerifyAudit={() => void verifyAuditChain()}
          />
        );
      case "all":
      default:
        return (
          <>
            <DynamicWorkerSpotlight
              executions={executions}
              sandboxRunning={sandboxRunning}
            />
            <CodeArtifactsCard
              artifacts={artifacts}
              activeModelId={activeModelId}
              copiedId={copiedId}
              onCopy={(id, code) => void copyCode(id, code)}
              alwaysExpanded={false}
            />
            <GatewayInspectorCard
              discoveredTools={discoveredTools}
              executions={executions}
            />
            <BedrockModelCard
              modelTurns={modelTurns}
              runs={runs}
              usage={usage}
              activeModelId={activeModelId}
              awsRegion={awsRegion}
              artifactsCount={artifacts.length}
            />
            <LangGraphHostCard
              steps={steps}
              runs={runs}
              checkpoints={checkpoints}
              discoveredTools={discoveredTools}
            />
            <VerifiedResultCard
              executions={executions}
              auditEvents={auditEvents}
              usage={usage}
              auditCheck={auditCheck}
              verifyingAudit={verifyingAudit}
              onVerifyAudit={() => void verifyAuditChain()}
            />
          </>
        );
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <DynamicWorkerLogo size={30} />
          <div className="brand-copy">
            <div className="brand-name">CodeOnTheFly</div>
            <div className="brand-sub">Cloudflare Dynamic Worker · LangGraph · Bedrock</div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="model-pill" title="Active Amazon Bedrock model from .env">
            {activeModelId} · {awsRegion}
          </span>

          <button
            type="button"
            className={`history-toggle-btn ${showHistory ? "open" : ""}`}
            onClick={() => setShowHistory((v) => !v)}
            title="Toggle vertical chat history drawer"
          >
            {showHistory ? <PanelLeftClose size={15} /> : <History size={15} />}
            <span>History ({conversations.length})</span>
          </button>

          <button
            type="button"
            className={`bts-toggle-btn ${showBehindScenes ? "open" : ""}`}
            onClick={toggleBehindScenes}
          >
            {showBehindScenes ? <EyeOff size={15} /> : <Eye size={15} />}
            <span>{showBehindScenes ? "Hide Behind the Scenes" : "Behind the Scenes"}</span>
            {hasBehindScenesData && !showBehindScenes && (
              <span className={`bts-count ${running ? "pulse" : ""}`}>
                {running ? "Live" : `${executions.length || artifacts.length}`}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className={workspaceClass}>
        {/* VERTICAL CHAT HISTORY SIDEBAR / DRAWER */}
        {showHistory && (
          <aside className="history-sidebar" aria-label="Chat history">
            <div className="history-sidebar-head">
              <span className="history-sidebar-title">Saved Runs</span>
              <button
                type="button"
                className="new-run-btn"
                onClick={startNewRun}
                disabled={running}
              >
                <Plus size={14} />
                New Chat
              </button>
            </div>

            <div className="history-list">
              {conversations.length === 0 ? (
                <div className="history-empty">
                  No runs recorded yet. Launch any precanned scenario on the right.
                </div>
              ) : (
                conversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`history-item ${activeConvId === c.id ? "active" : ""}`}
                    onClick={() => void loadConversation(c.id)}
                    title={c.title}
                  >
                    <span className="history-item-title">{c.title}</span>
                    <span className="history-item-meta">{formatConvTime(c.updatedAt)}</span>
                  </button>
                ))
              )}
            </div>
          </aside>
        )}

        {/* CHATBOT SCREEN */}
        <section className="chat-pane">
          <div className="chat-container">
            <div className="chat-utility-bar">
              <div className="chat-utility-left">
                {!showHistory ? (
                  <>
                    <button
                      type="button"
                      className="utility-btn"
                      onClick={() => setShowHistory(true)}
                    >
                      <History size={14} />
                      Chats ({conversations.length})
                    </button>
                    <button
                      type="button"
                      className="new-run-btn"
                      onClick={startNewRun}
                      disabled={running}
                    >
                      <Plus size={14} />
                      New Chat
                    </button>
                  </>
                ) : (
                  <span className="utility-hint">Active Workspace</span>
                )}
              </div>
              <span className="utility-hint">
                {executions.length > 0
                  ? `${executions.length} V8 run(s) · ${totalSubcalls} RPC calls`
                  : `${discoveredTools.length} Gateway APIs ready`}
              </span>
            </div>

            <div className="messages-scroll">
              {warningBanner && <div className="notice warn">{warningBanner}</div>}
              {errorBanner && <div className="notice err">{errorBanner}</div>}

              {messages.length === 0 ? (
                <div className="hero-panel">
                  <div className="hero-top">
                    <DynamicWorkerLogo size={36} />
                    <div>
                      <div className="hero-eyebrow">CODE-MODE AGENT · CLOUDFLARE WORKERD</div>
                      <h2>Watch an AI agent write JS &amp; run it inside a V8 isolate</h2>
                    </div>
                  </div>
                  <p>
                    Instead of shipping 240 JSON customer rows through LLM context,{" "}
                    <strong>{activeModelId}</strong> writes one JavaScript function, executes it inside
                    an isolated <strong>Cloudflare Dynamic Worker</strong> (
                    <code>globalOutbound: null</code>), and summarizes only the compact computed result.
                  </p>

                  {discoveredTools.length > 0 && (
                    <div className="api-grid">
                      {discoveredTools.map((t) => (
                        <div key={t} className="api-pill">
                          <code>codemode.{t}()</code>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="hero-scenarios-head">
                    One-Click Complex POC Examples (Click any card to run live)
                  </div>
                  <div className="hero-scenarios-grid">
                    {SCENARIOS.map((sc) => (
                      <button
                        key={sc.badge}
                        type="button"
                        className="hero-scenario-card"
                        disabled={running}
                        onClick={() => void handleRun(sc.prompt)}
                      >
                        <div className="hero-scenario-top">
                          <span className="scenario-badge">{sc.badge}</span>
                          <ArrowRight size={13} className="ic-sky" />
                        </div>
                        <div className="hero-scenario-title">{sc.label}</div>
                        <div className="hero-scenario-why">{sc.whyCodeMode}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m, idx) => {
                  const isLastAssistant =
                    m.role === "assistant" && idx === messages.length - 1;
                  return (
                    <div key={m.id} className={`msg-card ${m.role}`}>
                      <div className="msg-head">
                        <span className="msg-role">
                          {m.role === "user" ? "You" : "CodeOnTheFly Agent"}
                        </span>
                        {m.role === "assistant" && totalV8Ms !== null && (
                          <span className="msg-meta">Verified in V8 · {totalV8Ms}ms</span>
                        )}
                      </div>
                      <div className="msg-body">
                        {m.role === "assistant" ? <MarkdownView content={m.content} /> : m.content}
                      </div>

                      {isLastAssistant && (
                        <div className="msg-footer">
                          <div className="msg-badges">
                            <span className="mini-stat">
                              <DynamicWorkerLogo size={13} />
                              {executions.length} V8 isolate run(s)
                            </span>
                            <span className="mini-stat">
                              <Code2 size={12} className="ic-amber" />
                              {artifacts.length} JS script(s)
                            </span>
                            {totalSubcalls > 0 && (
                              <span className="mini-stat">{totalSubcalls} RPC calls</span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="inline-bts-btn"
                            onClick={toggleBehindScenes}
                          >
                            <Eye size={13} />
                            {showBehindScenes ? "Hide Behind the Scenes" : "See Dynamic Worker"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {running && (
                <div className="live-banner">
                  <span>Running LangGraph -&gt; Bedrock -&gt; Cloudflare Dynamic Worker…</span>
                  {!showBehindScenes && (
                    <button
                      type="button"
                      className="inline-bts-btn"
                      onClick={() => setShowBehindScenes(true)}
                    >
                      <Eye size={13} />
                      Watch Live Flow
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="composer-panel">
              {messages.length > 0 && (
                <div className="scenario-quick-row">
                  {SCENARIOS.map((sc) => (
                    <button
                      key={sc.badge}
                      type="button"
                      className="scenario-chip-btn"
                      disabled={running}
                      onClick={() => void handleRun(sc.prompt)}
                      title={sc.prompt}
                    >
                      <span className="scenario-badge">{sc.badge}</span>
                      <span>{sc.label}</span>
                    </button>
                  ))}
                </div>
              )}

              <form
                className="query-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRun();
                }}
              >
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Ask across 240 accounts, billing slabs, tax/FX rules, or break-even sweeps…"
                  disabled={running}
                />
                <button className="run-btn" type="submit" disabled={running || !prompt.trim()}>
                  <Play size={14} />
                  {running ? "Running…" : "Send"}
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* BEHIND THE SCENES INSPECTOR */}
        {showBehindScenes && (
          <aside className="bts-pane">
            <div className="bts-scroll">
              <WorkflowGraph
                selectedNode={selectedFlowNode}
                onSelectNode={setSelectedFlowNode}
                states={{
                  langgraph: langgraphState,
                  bedrock: bedrockState,
                  code: codeState,
                  workerd: workerdState,
                  gateway: gatewayState,
                  result: resultState,
                }}
                stats={{
                  modelId: activeModelId,
                  turns: modelTurns.length || persistedModelCalls || (hasAssistant ? 1 : 0),
                  tokens: usage?.totalTokens ?? 0,
                  artifacts: artifacts.length,
                  subcalls: totalSubcalls,
                  v8Ms: totalV8Ms,
                  toolsCount: discoveredTools.length,
                  nodeCount: steps.length,
                  auditCount: auditEvents.length,
                  checkpointCount: checkpoints.length,
                }}
              />

              {renderFocusedStagePanels()}
            </div>
          </aside>
        )}
      </main>
    </div>
  );
}
