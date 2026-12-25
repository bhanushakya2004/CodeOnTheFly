import { Fragment, type ReactNode, useEffect, useState } from "react";
import {
  Activity,
  Brain,
  Check,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Play,
  Plus,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { DynamicWorkerLogo } from "./components/BrandLogo";
import { type FlowNodeKey, type NodeVisualState, WorkflowGraph } from "./components/WorkflowGraph";
import type {
  ChatMessageItem,
  CodeArtifactView,
  ConversationItem,
  ExecutionView,
  ModelTurnView,
  NodeStepState,
  RuntimeConfigInfo,
  TokenUsageView,
} from "./types";

interface ScenarioChip {
  readonly badge: string;
  readonly label: string;
  readonly prompt: string;
}

const SCENARIOS: readonly ScenarioChip[] = [
  {
    badge: "Quote + GST",
    label: "140 Pro seats (India / INR)",
    prompt:
      "Quote 140 Pro seats billed annually with STARTUP20 and audit_logs in India (INR). Show volume + coupon discounts, 18% GST, and effective monthly price per seat.",
  },
  {
    badge: "Multi-Account",
    label: "Compare 3 customer bills",
    prompt:
      "Compare monthly bills across acme_corp, nova_labs, and fin_pulse in USD and INR including API overages, tax rules, and prepaid credits.",
  },
  {
    badge: "Break-Even",
    label: "Pro vs Enterprise sweep",
    prompt:
      "At what exact seat count does Enterprise annual become cheaper than Pro annual? Compute a break-even sweep inside the Dynamic Worker.",
  },
];

const KEYWORD_RE =
  /\b(async|await|const|let|var|return|if|else|for|of|in|while|function|new|true|false|null|try|catch)\b/;

function highlightJsLine(line: string) {
  const tokenRegex =
    /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|codemode\.[a-zA-Z0-9_]+|\b(?:async|await|const|let|var|return|if|else|for|of|in|while|function|new|true|false|null|try|catch)\b|\b\d+(?:\.\d+)?\b)/g;
  const parts: Array<{ text: string; cls: string }> = [];
  let last = 0;
  for (const m of line.matchAll(tokenRegex)) {
    const idx = m.index ?? 0;
    if (idx > last) {
      parts.push({ text: line.slice(last, idx), cls: "" });
    }
    const tok = m[0];
    let cls = "";
    if (tok.startsWith("//")) cls = "tok-comment";
    else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) cls = "tok-str";
    else if (tok.startsWith("codemode.")) cls = "tok-rpc";
    else if (KEYWORD_RE.test(tok)) cls = "tok-kw";
    else if (/^\d/.test(tok)) cls = "tok-num";
    parts.push({ text: tok, cls });
    last = idx + tok.length;
  }
  if (last < line.length) {
    parts.push({ text: line.slice(last), cls: "" });
  }
  return parts.map((p, idx) =>
    p.cls ? (
      <span key={idx} className={p.cls}>
        {p.text}
      </span>
    ) : (
      <Fragment key={idx}>{p.text}</Fragment>
    ),
  );
}

function CodeViewer({ code }: { code: string }) {
  const lines = code.split(/\r?\n/);
  return (
    <div className="code-frame">
      {lines.map((line, i) => (
        <div key={i} className="code-line">
          <span className="line-num">{i + 1}</span>
          <span className="line-src">{line ? highlightJsLine(line) : " "}</span>
        </div>
      ))}
    </div>
  );
}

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

function formatPreviewJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function App() {
  const [configInfo, setConfigInfo] = useState<RuntimeConfigInfo | null>(null);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);

  const [showBehindScenes, setShowBehindScenes] = useState(false);
  const [selectedFlowNode, setSelectedFlowNode] = useState<FlowNodeKey>("all");

  const [steps, setSteps] = useState<NodeStepState[]>([]);
  const [discoveredTools, setDiscoveredTools] = useState<string[]>([]);
  const [modelTurns, setModelTurns] = useState<ModelTurnView[]>([]);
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

  async function loadConversation(convId: string) {
    setActiveConvId(convId);
    const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}/history`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      messages: ChatMessageItem[];
      artifacts: CodeArtifactView[];
      executions: ExecutionView[];
      runs?: Array<{
        modelCalls: number;
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
        cacheReadTokens?: number;
      }>;
    };
    setMessages(data.messages);
    setArtifacts(data.artifacts);
    setExecutions(data.executions);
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
    setSteps([]);
    setModelTurns([]);
    setPersistedModelCalls(0);
    setSandboxRunning(false);
    setUsage(null);
    setWarningBanner(null);
    setErrorBanner(null);
    setSelectedFlowNode("all");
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
    setWarningBanner(null);
    setErrorBanner(null);
    setSteps([]);
    setModelTurns([]);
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
            setActiveConvId(finalResult.conversationId);
            setUsage(finalResult.usage);
            if (finalResult.artifacts) setArtifacts(finalResult.artifacts);
            if (finalResult.executions) {
              setExecutions((prev) =>
                finalResult.executions!.map((ex) => {
                  const prevEx = prev.find((p) => p.id === ex.id);
                  return {
                    ...ex,
                    logs: prevEx?.logs ?? "",
                    resultPreview: prevEx?.resultPreview || ex.resultPreview,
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

      await refreshConversations();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setSandboxRunning(false);
      setRunning(false);
    }
  }

  const activeModelId = configInfo?.modelId ?? "us.anthropic.claude-sonnet-5";
  const totalSubcalls = executions.reduce((acc, e) => acc + e.subcalls, 0);
  const totalV8Ms =
    executions.length > 0 ? executions.reduce((acc, e) => acc + e.durationMs, 0) : null;

  const hasAssistant = messages.some((m) => m.role === "assistant");
  const langgraphState: NodeVisualState = steps.some((s) => s.status === "running")
    ? "running"
    : steps.length > 0 || hasAssistant
      ? "done"
      : "idle";
  const bedrockState: NodeVisualState = modelTurns.some((t) => t.status === "calling")
    ? "running"
    : modelTurns.some((t) => t.status === "error")
      ? "error"
      : modelTurns.length > 0 || hasAssistant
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

  const showReasoningCard =
    selectedFlowNode === "all" ||
    selectedFlowNode === "bedrock" ||
    selectedFlowNode === "langgraph" ||
    selectedFlowNode === "result";
  const showCodeCard =
    selectedFlowNode === "all" ||
    selectedFlowNode === "code" ||
    selectedFlowNode === "bedrock";
  const showWorkerCard =
    selectedFlowNode === "all" ||
    selectedFlowNode === "workerd" ||
    selectedFlowNode === "gateway" ||
    selectedFlowNode === "result";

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
            {activeModelId} · {configInfo?.awsRegion ?? "us-east-1"}
          </span>

          <button
            type="button"
            className={`bts-toggle-btn ${showBehindScenes ? "open" : ""}`}
            onClick={() => setShowBehindScenes((v) => !v)}
          >
            {showBehindScenes ? <EyeOff size={15} /> : <Eye size={15} />}
            <span>{showBehindScenes ? "Hide Behind the Scenes" : "Behind the Scenes"}</span>
            {hasBehindScenesData && !showBehindScenes && (
              <span className={`bts-count ${running ? "pulse" : ""}`}>
                {running ? "Live" : `${artifacts.length || executions.length}`}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className={`workspace ${showBehindScenes ? "split" : "chat-only"}`}>
        {/* CHATBOT SCREEN (Always visible; centered cleanly when Behind the Scenes is closed) */}
        <section className="chat-pane">
          <div className="chat-container">
            <div className="history-strip">
              <button className="new-run-btn" onClick={startNewRun} disabled={running}>
                <Plus size={14} />
                New Chat
              </button>
              <div className="history-pills">
                {conversations.slice(0, 4).map((c) => (
                  <button
                    key={c.id}
                    className={`history-pill ${activeConvId === c.id ? "active" : ""}`}
                    onClick={() => void loadConversation(c.id)}
                    title={c.title}
                  >
                    {c.title}
                  </button>
                ))}
              </div>
            </div>

            <div className="messages-scroll">
              {warningBanner && <div className="notice warn">{warningBanner}</div>}
              {errorBanner && <div className="notice err">{errorBanner}</div>}

              {messages.length === 0 ? (
                <div className="hero-panel">
                  <div className="hero-top">
                    <DynamicWorkerLogo size={36} />
                    <div>
                      <div className="hero-eyebrow">RUNTIME CODE-MODE AGENT</div>
                      <h2>Chat with an agent that writes &amp; runs JS in V8</h2>
                    </div>
                  </div>
                  <p>
                    Ask a multi-step SaaS pricing, discount, tax, or break-even question.{" "}
                    <strong>{activeModelId}</strong> writes JavaScript at runtime, validates it, and
                    runs it inside an isolated <strong>Cloudflare Dynamic Worker</strong>.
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
                          <span className="msg-meta">
                            Verified in V8 · {totalV8Ms}ms
                          </span>
                        )}
                      </div>
                      <div className="msg-body">
                        {m.role === "assistant" ? <MarkdownView content={m.content} /> : m.content}
                      </div>

                      {isLastAssistant && (
                        <div className="msg-footer">
                          <div className="msg-badges">
                            <span className="mini-stat">
                              <Code2 size={12} className="ic-amber" />
                              {artifacts.length} JS script(s)
                            </span>
                            <span className="mini-stat">
                              <DynamicWorkerLogo size={13} />
                              {executions.length} V8 run(s)
                            </span>
                            {totalSubcalls > 0 && (
                              <span className="mini-stat">{totalSubcalls} RPC calls</span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="inline-bts-btn"
                            onClick={() => setShowBehindScenes((v) => !v)}
                          >
                            <Eye size={13} />
                            {showBehindScenes ? "Hide Behind the Scenes" : "See Behind the Scenes"}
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
              <div className="scenario-grid">
                {SCENARIOS.map((sc) => (
                  <button
                    key={sc.badge}
                    className="scenario-card"
                    disabled={running}
                    onClick={() => void handleRun(sc.prompt)}
                    title={sc.prompt}
                  >
                    <span className="scenario-badge">{sc.badge}</span>
                    <span className="scenario-label">{sc.label}</span>
                  </button>
                ))}
              </div>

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
                  placeholder="Ask a billing math, promo rule, or break-even question…"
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

        {/* BEHIND THE SCENES INSPECTOR (Interactive Flow Diagram + Code + Dynamic Worker Output) */}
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
                }}
              />

              {/* Generated JavaScript Code Card */}
              {showCodeCard && (
                <div className="panel-card">
                  <div className="panel-head">
                    <div className="panel-title">
                      <Code2 size={16} className="ic-amber" />
                      <span>Agent-Generated JavaScript</span>
                    </div>
                    <span className="metric-pill">{artifacts.length} script(s)</span>
                  </div>

                  {artifacts.length === 0 ? (
                    <div className="empty-hint">
                      The runtime JS written by {activeModelId} appears here before execution.
                    </div>
                  ) : (
                    <div className="turns-stack">
                      {artifacts.map((art, i) => (
                        <div key={art.id} className="artifact-block">
                          <div className="turn-head">
                            <span>
                              Script #{i + 1} · <code>sha256:{art.sha256.slice(0, 8)}</code> ·{" "}
                              {art.sizeBytes}B
                            </span>
                            <div className="head-actions">
                              <span className={`pill-status ${art.validationStatus}`}>
                                <ShieldCheck size={12} />
                                AST {art.validationStatus}
                              </span>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => void copyCode(art.id, art.code)}
                                title="Copy generated code"
                              >
                                {copiedId === art.id ? <Check size={13} /> : <Copy size={13} />}
                              </button>
                            </div>
                          </div>
                          <CodeViewer code={art.code} />
                          {art.validationFindings.map((f, fi) => (
                            <div key={fi} className="finding-row">
                              {f.ruleId}: {f.message}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Cloudflare Dynamic Worker Execution Card */}
              {showWorkerCard && (
                <div className="panel-card isolate-card">
                  <div className="panel-head">
                    <div className="panel-title">
                      <DynamicWorkerLogo size={18} />
                      <span>Cloudflare Dynamic Worker Execution (workerd V8)</span>
                    </div>
                    <span className="isolate-tag">
                      <Lock size={11} />
                      globalOutbound: null
                    </span>
                  </div>

                  {sandboxRunning && (
                    <div className="running-indicator">
                      Spawning ephemeral V8 isolate and running generated JS…
                    </div>
                  )}

                  {executions.length === 0 && !sandboxRunning ? (
                    <div className="empty-hint">
                      V8 isolate runtime, Gateway RPC calls, <code>console.log</code> output, and
                      computed JSON return values appear here.
                    </div>
                  ) : (
                    <div className="turns-stack">
                      {executions.map((ex, i) => (
                        <div key={ex.id} className="exec-block">
                          <div className="exec-stats">
                            <span
                              className={`pill-status ${ex.status === "completed" ? "passed" : "error"}`}
                            >
                              Run #{i + 1}: {ex.status}
                            </span>
                            <span>{ex.durationMs}ms in V8</span>
                            <span>{ex.subcalls} Gateway RPC call(s)</span>
                            <span>{ex.resultBytes}B output</span>
                          </div>

                          {ex.logs && (
                            <div className="subpanel">
                              <div className="subpanel-label">
                                <Terminal size={11} /> V8 console.log
                              </div>
                              <pre className="term-box">{ex.logs}</pre>
                            </div>
                          )}

                          {ex.resultPreview && (
                            <div className="subpanel">
                              <div className="subpanel-label">Code Return Result (JSON)</div>
                              <pre className="json-box">{formatPreviewJson(ex.resultPreview)}</pre>
                            </div>
                          )}

                          {ex.errorMessage && (
                            <div className="subpanel">
                              <div className="subpanel-label err">Isolate Exception</div>
                              <pre className="term-box err">{ex.errorMessage}</pre>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Bedrock Reasoning & LangGraph Steps Card */}
              {showReasoningCard && (
                <div className="panel-card">
                  <div className="panel-head">
                    <div className="panel-title">
                      <Brain size={15} className="ic-indigo" />
                      <span>Bedrock Reasoning &amp; LangGraph Steps</span>
                    </div>
                    {usage && (
                      <span className="metric-pill">
                        {usage.inputTokens} in · {usage.outputTokens} out ({usage.totalTokens} tok)
                      </span>
                    )}
                  </div>

                  {modelTurns.length === 0 && steps.length === 0 ? (
                    <div className="empty-hint">
                      Live LangGraph node timings and Bedrock turn reasoning stream here during a run.
                    </div>
                  ) : (
                    <div className="turns-stack">
                      {modelTurns.map((turn) => (
                        <div key={turn.turn} className="turn-block">
                          <div className="turn-head">
                            <span>
                              Turn {turn.turn} · <code>{turn.modelId}</code> ({turn.awsRegion})
                            </span>
                            <span className={`pill-status ${turn.status}`}>{turn.status}</span>
                          </div>
                          {turn.thinkingText && (
                            <div className="thinking-box">{turn.thinkingText}</div>
                          )}
                          {turn.toolCalls && turn.toolCalls.length > 0 && (
                            <div className="toolcall-tag">
                              Tool called: <code>{turn.toolCalls.join(", ")}</code>
                            </div>
                          )}
                        </div>
                      ))}

                      {steps.length > 0 && (
                        <div className="subpanel">
                          <div className="subpanel-label">
                            <Activity size={11} /> LangGraph StateGraph Node Timings
                          </div>
                          <div className="steps-row">
                            {steps.map((s, idx) => (
                              <span key={`${s.node}-${idx}`} className={`node-tag ${s.status}`}>
                                {s.node}
                                {s.durationMs !== undefined ? ` ${s.durationMs}ms` : "…"}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </main>
    </div>
  );
}
