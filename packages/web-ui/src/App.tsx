import { useEffect, useState } from "react";
import {
  Activity,
  Code2,
  Cpu,
  MessageSquarePlus,
  Play,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import type {
  ChatMessageItem,
  CodeArtifactView,
  ConversationItem,
  ExecutionView,
  NodeStepState,
  RuntimeConfigInfo,
  TokenUsageView,
} from "./types";

const SAMPLE_PROMPTS = [
  "Which service has the most errors, and what regional SLA metrics are impacted?",
  "Compare error counts and average latency across all services using Dynamic Worker JS.",
  "Show the top 3 error messages from orders-api with counts.",
];

export function App() {
  const [configInfo, setConfigInfo] = useState<RuntimeConfigInfo | null>(null);
  const [modelOverride, setModelOverride] = useState("");
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);

  const [steps, setSteps] = useState<NodeStepState[]>([]);
  const [artifacts, setArtifacts] = useState<CodeArtifactView[]>([]);
  const [executions, setExecutions] = useState<ExecutionView[]>([]);
  const [usage, setUsage] = useState<TokenUsageView | null>(null);
  const [warningBanner, setWarningBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [auditStatus, setAuditStatus] = useState<{ valid: boolean; count: number } | null>(
    null,
  );

  async function refreshConversations() {
    try {
      const res = await fetch("/api/conversations");
      if (res.ok) {
        const data = (await res.json()) as { conversations: ConversationItem[] };
        setConversations(data.conversations);
      }
    } catch {
      // Ignore transient load error on startup
    }
  }

  async function verifyAudit() {
    const res = await fetch("/api/audit/verify");
    if (res.ok) {
      const data = (await res.json()) as { valid: boolean; checkedCount: number };
      setAuditStatus({ valid: data.valid, count: data.checkedCount });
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
    };
    setMessages(data.messages);
    setArtifacts(data.artifacts);
    setExecutions(data.executions);
    setSteps([]);
    setWarningBanner(null);
    setErrorBanner(null);
  }

  useEffect(() => {
    void fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: RuntimeConfigInfo | null) => {
        if (cfg) {
          setConfigInfo(cfg);
          setModelOverride(cfg.modelId);
        }
      });
    void refreshConversations();
    void verifyAudit();
  }, []);

  function startNewConversation() {
    setActiveConvId(undefined);
    setMessages([]);
    setArtifacts([]);
    setExecutions([]);
    setSteps([]);
    setUsage(null);
    setWarningBanner(null);
    setErrorBanner(null);
  }

  async function handleRun(inputPrompt?: string) {
    const text = (inputPrompt ?? prompt).trim();
    if (!text || running) return;

    setRunning(true);
    setWarningBanner(null);
    setErrorBanner(null);
    setSteps([]);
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
          ...(modelOverride.trim() ? { modelId: modelOverride.trim() } : {}),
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
          } else if (evType === "sandbox.completed") {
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
                subcalls: 0,
                errorMessage:
                  typeof payload.errorMessage === "string" ? payload.errorMessage : null,
                logs: typeof payload.logs === "string" ? payload.logs : "",
              },
            ]);
          } else if (evType === "model.completed" && payload.usage) {
            setUsage(payload.usage as TokenUsageView);
          } else if (evType === "final") {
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
                finalResult.executions!.map((ex) => ({
                  ...ex,
                  logs: prev.find((p) => p.id === ex.id)?.logs ?? "",
                })),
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
      await verifyAudit();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Cpu size={18} color="#3b82f6" />
          <span>CodeOnTheFly</span>
          <span className="badge">LiteLLM + LangGraph + Cloudflare Dynamic Workers</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <input
            className="model-input"
            value={modelOverride}
            onChange={(e) => setModelOverride(e.target.value)}
            placeholder="LiteLLM model alias"
            title="Active LiteLLM model alias"
          />
          {auditStatus && (
            <button
              className={`badge ${auditStatus.valid ? "ok" : "err"}`}
              onClick={() => void verifyAudit()}
              style={{ cursor: "pointer" }}
            >
              <ShieldCheck size={14} />
              Audit {auditStatus.valid ? `OK (${auditStatus.count})` : "BROKEN"}
            </button>
          )}
        </div>
      </header>

      <div className="main-grid">
        <aside className="sidebar">
          <button className="btn primary" onClick={startNewConversation}>
            <MessageSquarePlus size={15} />
            New Thread
          </button>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8 }}>
            CONVERSATIONS
          </div>
          {conversations.map((c) => (
            <button
              key={c.id}
              className={`conv-item ${activeConvId === c.id ? "active" : ""}`}
              onClick={() => void loadConversation(c.id)}
              title={c.title}
            >
              {c.title}
            </button>
          ))}
        </aside>

        <main className="chat-pane">
          <div className="messages-scroll">
            {warningBanner && <div className="badge warn">{warningBanner}</div>}
            {errorBanner && <div className="badge err">{errorBanner}</div>}

            {messages.length === 0 && (
              <div className="card">
                <div className="card-title">Ready to Run Code On The Fly</div>
                <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                  Ask an analytical question. The model writes JavaScript against typed
                  <code> codemode.* </code>
                  capabilities, validates it, executes it inside an isolated Cloudflare
                  Dynamic Worker, and returns only the computed result.
                </p>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`msg-card ${m.role}`}>
                <div className="msg-role">{m.role}</div>
                <div>{m.content}</div>
              </div>
            ))}
          </div>

          <div className="composer">
            <div className="chips">
              {SAMPLE_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  className="chip"
                  disabled={running}
                  onClick={() => void handleRun(sample)}
                >
                  {sample}
                </button>
              ))}
            </div>
            <form
              className="input-row"
              onSubmit={(e) => {
                e.preventDefault();
                void handleRun();
              }}
            >
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask a question that requires filtering, aggregating, or joining data..."
                disabled={running}
              />
              <button className="btn primary" type="submit" disabled={running || !prompt.trim()}>
                <Play size={14} />
                {running ? "Running..." : "Run"}
              </button>
            </form>
          </div>
        </main>

        <section className="inspector">
          <div className="card">
            <div className="card-title">
              <span>
                <Activity size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Graph Pipeline
              </span>
              {configInfo && <span>{configInfo.defaultVariant}</span>}
            </div>
            <div className="steps-list">
              {steps.length === 0 ? (
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  Waiting for run...
                </span>
              ) : (
                steps.map((s, idx) => (
                  <span key={`${s.node}-${idx}`} className={`step-pill ${s.status}`}>
                    {s.node}
                    {s.durationMs !== undefined ? ` (${s.durationMs}ms)` : "..."}
                  </span>
                ))
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span>
                <Code2 size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Generated JavaScript ({artifacts.length})
              </span>
            </div>
            {artifacts.length === 0 ? (
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                No code generated yet.
              </span>
            ) : (
              artifacts.map((art) => (
                <div key={art.id} style={{ marginBottom: 10 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 11,
                      marginBottom: 4,
                    }}
                  >
                    <span>sha256:{art.sha256.slice(0, 8)}</span>
                    <span
                      className={`badge ${
                        art.validationStatus === "passed"
                          ? "ok"
                          : art.validationStatus === "rejected"
                            ? "err"
                            : ""
                      }`}
                    >
                      {art.validationStatus}
                    </span>
                  </div>
                  <pre className="code-box">{art.code}</pre>
                </div>
              ))
            )}
          </div>

          <div className="card">
            <div className="card-title">
              <span>
                <Terminal size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Dynamic Worker Sandbox ({executions.length})
              </span>
            </div>
            {executions.length === 0 ? (
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                No sandbox executions yet.
              </span>
            ) : (
              executions.map((ex) => (
                <div key={ex.id} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>
                    status={ex.status} · {ex.durationMs}ms · subcalls={ex.subcalls} ·{" "}
                    {ex.resultBytes}B
                  </div>
                  {ex.logs && <pre className="code-box">{ex.logs}</pre>}
                  {ex.resultPreview && (
                    <pre className="code-box" style={{ marginTop: 6 }}>
                      {ex.resultPreview}
                    </pre>
                  )}
                  {ex.errorMessage && (
                    <pre className="code-box" style={{ marginTop: 6, color: "var(--danger)" }}>
                      {ex.errorMessage}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>

          {usage && (
            <div className="card">
              <div className="card-title">LiteLLM Token Accounting</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                Input: <strong>{usage.inputTokens}</strong> · Output:{" "}
                <strong>{usage.outputTokens}</strong> · Cache Read:{" "}
                <strong>{usage.cacheReadTokens}</strong> · Total:{" "}
                <strong>{usage.totalTokens}</strong>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
