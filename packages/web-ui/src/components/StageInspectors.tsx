import { Fragment, useState } from "react";
import {
  Activity,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Database,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
  Workflow,
} from "lucide-react";
import type {
  AuditEventView,
  CheckpointView,
  CodeArtifactView,
  ExecutionView,
  ModelTurnView,
  NodeStepState,
  RunSummaryView,
  TokenUsageView,
} from "../types";
import { DynamicWorkerLogo } from "./BrandLogo";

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

export function formatPreviewJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function CollapsibleCodeViewer({
  code,
  alwaysExpanded,
}: {
  code: string;
  alwaysExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const allLines = code.split(/\r?\n/);
  const collapsible = !alwaysExpanded && allLines.length > 14;
  const showLines = collapsible && !expanded ? allLines.slice(0, 14) : allLines;

  return (
    <div className="code-wrap">
      <div className="code-frame">
        {showLines.map((line, i) => (
          <div key={i} className="code-line">
            <span className="line-num">{i + 1}</span>
            <span className="line-src">{line ? highlightJsLine(line) : " "}</span>
          </div>
        ))}
      </div>
      {collapsible && (
        <button
          type="button"
          className="expand-code-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? (
            <>
              <ChevronUp size={13} /> Collapse script
            </>
          ) : (
            <>
              <ChevronDown size={13} /> Show all {allLines.length} lines ({allLines.length - 14} more)
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function DynamicWorkerSpotlight({
  executions,
  sandboxRunning,
}: {
  executions: ExecutionView[];
  sandboxRunning: boolean;
}) {
  return (
    <div className="panel-card isolate-card">
      <div className="panel-head">
        <div className="panel-title">
          <DynamicWorkerLogo size={19} />
          <span>Cloudflare Dynamic Worker V8 Isolate (workerd)</span>
        </div>
        <div className="head-actions">
          <span className="isolate-tag">
            <Lock size={11} />
            globalOutbound: null
          </span>
          <span className="metric-pill">
            {sandboxRunning ? "Isolate Running…" : `${executions.length} isolate run(s)`}
          </span>
        </div>
      </div>

      <div className="isolate-lifecycle">
        <span className={`life-step ${sandboxRunning || executions.length > 0 ? "active" : ""}`}>
          1. Ephemeral V8 Boot
        </span>
        <span className="life-arrow">-&gt;</span>
        <span className={`life-step ${sandboxRunning ? "live" : executions.length > 0 ? "active" : ""}`}>
          2. Execute Async JS
        </span>
        <span className="life-arrow">-&gt;</span>
        <span className={`life-step ${executions.some((e) => e.subcalls > 0) ? "active" : ""}`}>
          3. codemode.* RPC
        </span>
        <span className="life-arrow">-&gt;</span>
        <span className={`life-step ${executions.length > 0 && !sandboxRunning ? "done" : ""}`}>
          4. Destroy &amp; Return Summary
        </span>
      </div>

      <div className="security-strip">
        <span className="sec-pill">No host process.env</span>
        <span className="sec-pill">No raw fetch() / sockets</span>
        <span className="sec-pill">30s CPU / 20 RPC cap</span>
        <span className="sec-pill">Signed x-grant HMAC</span>
      </div>

      {sandboxRunning && (
        <div className="running-indicator">
          Spawning ephemeral Cloudflare Dynamic Worker isolate and executing generated code…
        </div>
      )}

      {executions.length === 0 && !sandboxRunning ? (
        <div className="empty-hint">
          Run any scenario to watch an isolated V8 worker spawn, execute loop logic +{" "}
          <code>codemode.*</code> RPC calls inside <code>workerd</code>, and return compact JSON.
        </div>
      ) : (
        <div className="turns-stack">
          {executions.map((ex, i) => {
            const logText = ex.logs || ex.logsPreview || "";
            const trace = ex.subcallTrace ?? [];
            return (
              <div key={ex.id} className="exec-block">
                <div className="exec-stats">
                  <span
                    className={`pill-status ${ex.status === "completed" ? "passed" : "error"}`}
                  >
                    Isolate #{i + 1}: {ex.status}
                  </span>
                  <span className="stat-chip">{ex.durationMs}ms in V8</span>
                  <span className="stat-chip">{ex.subcalls} Gateway RPC call(s)</span>
                  <span className="stat-chip">{ex.resultBytes}B JSON out</span>
                  {ex.resultTruncated && <span className="stat-chip warn">Truncated at 24KB</span>}
                </div>

                {trace.length > 0 && (
                  <div className="subpanel">
                    <div className="subpanel-label">
                      <ShieldCheck size={11} className="ic-cyan" />
                      Worker -&gt; Gateway RPC Calls ({trace.length})
                    </div>
                    <div className="rpc-chip-row">
                      {trace.map((call) => (
                        <span
                          key={call.index}
                          className={`rpc-chip ${call.ok ? "ok" : "err"}`}
                          title={call.error ?? `${call.tool} (${call.durationMs}ms)`}
                        >
                          <code>#{call.index} codemode.{call.tool}()</code>
                          <span className="rpc-meta">
                            {call.rows !== undefined ? `${call.rows} rows · ` : ""}
                            {call.durationMs}ms
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {logText && (
                  <div className="subpanel">
                    <div className="subpanel-label">
                      <Terminal size={11} /> V8 console.log
                    </div>
                    <pre className="term-box">{logText}</pre>
                  </div>
                )}

                {ex.resultPreview && (
                  <div className="subpanel">
                    <div className="subpanel-label">Compact Return Value Sent Back to Model</div>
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
            );
          })}
        </div>
      )}
    </div>
  );
}

export function CodeArtifactsCard({
  artifacts,
  activeModelId,
  copiedId,
  onCopy,
  alwaysExpanded,
}: {
  artifacts: CodeArtifactView[];
  activeModelId: string;
  copiedId: string | null;
  onCopy: (id: string, code: string) => void;
  alwaysExpanded: boolean;
}) {
  return (
    <div className="panel-card">
      <div className="panel-head">
        <div className="panel-title">
          <Code2 size={16} className="ic-amber" />
          <span>Agent-Generated JavaScript &amp; Acorn AST Check</span>
        </div>
        <span className="metric-pill">{artifacts.length} script(s)</span>
      </div>

      {artifacts.length === 0 ? (
        <div className="empty-hint">
          JavaScript authored at runtime by <code>{activeModelId}</code> and verified by{" "}
          <code>acorn</code> appears here before spawning the V8 isolate.
        </div>
      ) : (
        <div className="turns-stack">
          {artifacts.map((art, i) => (
            <div key={art.id} className="artifact-block">
              <div className="turn-head">
                <span>
                  Script #{i + 1} · <code>sha256:{art.sha256.slice(0, 8)}</code> · {art.sizeBytes}B
                </span>
                <div className="head-actions">
                  <span className={`pill-status ${art.validationStatus}`}>
                    <ShieldCheck size={12} />
                    AST {art.validationStatus}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onCopy(art.id, art.code)}
                    title="Copy generated code"
                  >
                    {copiedId === art.id ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
              </div>
              <CollapsibleCodeViewer code={art.code} alwaysExpanded={alwaysExpanded} />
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
  );
}

export function GatewayInspectorCard({
  discoveredTools,
  executions,
}: {
  discoveredTools: string[];
  executions: ExecutionView[];
}) {
  const allTraces = executions.flatMap((ex, exIdx) =>
    (ex.subcallTrace ?? []).map((t) => ({ ...t, execIndex: exIdx + 1 })),
  );
  const totalSubcalls = executions.reduce((acc, e) => acc + e.subcalls, 0);

  return (
    <div className="panel-card">
      <div className="panel-head">
        <div className="panel-title">
          <ShieldCheck size={16} className="ic-cyan" />
          <span>Capability Gateway (MCP :7100 + Signed x-grant)</span>
        </div>
        <span className="metric-pill">
          {discoveredTools.length} tools · {totalSubcalls} RPC call(s)
        </span>
      </div>

      {discoveredTools.length > 0 && (
        <div className="subpanel" style={{ marginBottom: 10 }}>
          <div className="subpanel-label">Authorized Sandbox Capabilities</div>
          <div className="rpc-chip-row">
            {discoveredTools.map((tool) => (
              <span key={tool} className="rpc-chip ok">
                <code>codemode.{tool}()</code>
                <span className="rpc-meta">Zod + row/byte cap</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {allTraces.length > 0 ? (
        <div className="md-table-wrap">
          <table className="md-table gateway-trace-table">
            <thead>
              <tr>
                <th className="col-run">Run</th>
                <th className="col-idx">#</th>
                <th className="col-tool">MCP Capability</th>
                <th className="col-rows">Rows</th>
                <th className="col-ms">Latency</th>
                <th className="col-dec">Decision</th>
              </tr>
            </thead>
            <tbody>
              {allTraces.map((tr) => (
                <tr key={`${tr.execIndex}-${tr.index}`}>
                  <td>#{tr.execIndex}</td>
                  <td>{tr.index}</td>
                  <td>
                    <code>codemode.{tr.tool}()</code>
                  </td>
                  <td>{tr.rows ?? "—"}</td>
                  <td>{tr.durationMs}ms</td>
                  <td>
                    <span className={`pill-status ${tr.ok ? "passed" : "error"}`}>
                      {tr.ok ? "allow" : "error"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-hint">
          {totalSubcalls > 0
            ? `Recorded ${totalSubcalls} authorized RPC call(s) across ${executions.length} isolate run(s). Run a new query to see per-call timing and row counts.`
            : "Every codemode.* RPC request made from inside the V8 isolate passes Bearer auth and HMAC x-grant verification here."}
        </div>
      )}
    </div>
  );
}

export function LangGraphHostCard({
  steps,
  runs,
  checkpoints,
  discoveredTools,
}: {
  steps: NodeStepState[];
  runs: RunSummaryView[];
  checkpoints: CheckpointView[];
  discoveredTools: string[];
}) {
  return (
    <div className="panel-card">
      <div className="panel-head">
        <div className="panel-title">
          <Workflow size={16} className="ic-sky" />
          <span>LangGraph Host StateGraph Orchestration</span>
        </div>
        <span className="metric-pill">
          {steps.length > 0
            ? `${steps.length} live node steps`
            : `${runs.length} run(s) · ${checkpoints.length} checkpoints`}
        </span>
      </div>

      {steps.length > 0 && (
        <div className="subpanel" style={{ marginBottom: 10 }}>
          <div className="subpanel-label">
            <Activity size={11} /> Live StateGraph Node Execution
          </div>
          <div className="steps-row">
            {steps.map((s, idx) => (
              <span key={`${s.node}-${idx}`} className={`node-tag ${s.status}`}>
                {s.step}. {s.node}
                {s.durationMs !== undefined ? ` (${s.durationMs}ms)` : "…"}
              </span>
            ))}
          </div>
        </div>
      )}

      {runs.length > 0 ? (
        <div className="turns-stack">
          {runs.map((r, ri) => (
            <div key={r.id} className="turn-block">
              <div className="turn-head">
                <span>
                  Run #{ri + 1} · <code>{r.variant}</code> · Status:{" "}
                  <strong>{r.status}</strong>
                </span>
                <span className={`pill-status ${r.status === "succeeded" ? "passed" : "error"}`}>
                  {r.modelCalls} model · {r.toolCalls} tool · {r.codeExecutions} V8
                </span>
              </div>
              <div className="empty-hint">
                Thread persisted {checkpoints.length} SQLite checkpoint snapshot(s); bound{" "}
                {discoveredTools.length} gateway capabilities via single Code Mode tool schema.
              </div>
            </div>
          ))}
        </div>
      ) : steps.length === 0 ? (
        <div className="empty-hint">
          9-node LangGraph graph (<code>intake -&gt; discover -&gt; build_context -&gt; call_model -&gt; validate_code -&gt; execute_tools -&gt; respond -&gt; finalize</code>) checkpoints every turn to SQLite.
        </div>
      ) : null}
    </div>
  );
}

export function BedrockModelCard({
  modelTurns,
  runs,
  usage,
  activeModelId,
  awsRegion,
  artifactsCount,
}: {
  modelTurns: ModelTurnView[];
  runs: RunSummaryView[];
  usage: TokenUsageView | null;
  activeModelId: string;
  awsRegion: string;
  artifactsCount: number;
}) {
  return (
    <div className="panel-card">
      <div className="panel-head">
        <div className="panel-title">
          <Brain size={16} className="ic-indigo" />
          <span>Amazon Bedrock Reasoning &amp; Code Authoring</span>
        </div>
        {usage && (
          <span className="metric-pill">
            {usage.inputTokens} in · {usage.outputTokens} out ({usage.totalTokens} tok)
          </span>
        )}
      </div>

      {modelTurns.length > 0 ? (
        <div className="turns-stack">
          {modelTurns.map((turn) => (
            <div key={turn.turn} className="turn-block">
              <div className="turn-head">
                <span>
                  Turn {turn.turn} · <code>{turn.modelId}</code> ({turn.awsRegion})
                </span>
                <span className={`pill-status ${turn.status}`}>{turn.status}</span>
              </div>
              {turn.thinkingText && <div className="thinking-box">{turn.thinkingText}</div>}
              {turn.toolCalls && turn.toolCalls.length > 0 && (
                <div className="toolcall-tag">
                  Tool invoked: <code>{turn.toolCalls.join(", ")}</code>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : runs.length > 0 ? (
        <div className="turns-stack">
          {runs.map((r, idx) => (
            <div key={r.id} className="turn-block">
              <div className="turn-head">
                <span>
                  Persisted Run #{idx + 1} · <code>{r.modelId}</code> ({awsRegion})
                </span>
                <span className={`pill-status ${r.status === "succeeded" ? "passed" : "error"}`}>
                  {r.modelCalls} turn(s)
                </span>
              </div>
              <div className="empty-hint">
                Model completed {r.modelCalls} Bedrock Converse turn(s), generated {artifactsCount}{" "}
                script(s), and processed {r.inputTokens} input / {r.outputTokens} output tokens.
                (Live thinking blocks stream during active runs.)
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-hint">
          <code>{activeModelId}</code> ({awsRegion}) inspects tool declarations and writes{" "}
          <code>async () =&gt; &#123; ... &#125;</code> code at runtime.
        </div>
      )}
    </div>
  );
}

export function VerifiedResultCard({
  executions,
  auditEvents,
  usage,
  auditCheck,
  verifyingAudit,
  onVerifyAudit,
}: {
  executions: ExecutionView[];
  auditEvents: AuditEventView[];
  usage: TokenUsageView | null;
  auditCheck: { valid: boolean; checkedCount: number; reason?: string } | null;
  verifyingAudit: boolean;
  onVerifyAudit: () => void;
}) {
  const latestOk = [...executions].reverse().find((e) => e.resultPreview);

  return (
    <div className="panel-card">
      <div className="panel-head">
        <div className="panel-title">
          <Sparkles size={16} className="ic-emerald" />
          <span>Verified Result &amp; SHA-256 Audit Chain</span>
        </div>
        <div className="head-actions">
          {usage && <span className="metric-pill">{usage.totalTokens} total tok</span>}
          <button
            type="button"
            className="verify-chain-btn"
            onClick={onVerifyAudit}
            disabled={verifyingAudit}
          >
            <CheckCircle2 size={12} />
            {verifyingAudit ? "Checking…" : "Verify Audit Chain"}
          </button>
        </div>
      </div>

      {auditCheck && (
        <div className={`audit-verify-banner ${auditCheck.valid ? "ok" : "err"}`}>
          {auditCheck.valid
            ? `Hash chain intact across ${auditCheck.checkedCount} tamper-evident audit event(s).`
            : `Audit check failed: ${auditCheck.reason ?? "chain mismatch"}`}
        </div>
      )}

      {latestOk?.resultPreview && (
        <div className="subpanel" style={{ marginBottom: 10 }}>
          <div className="subpanel-label">Grounded Output Returned by Dynamic Worker</div>
          <pre className="json-box">{formatPreviewJson(latestOk.resultPreview)}</pre>
        </div>
      )}

      {auditEvents.length > 0 ? (
        <div className="subpanel">
          <div className="subpanel-label">
            <Database size={11} /> Append-Only Run Audit Trail ({auditEvents.length})
          </div>
          <div className="audit-list">
            {auditEvents.map((ev) => (
              <div key={ev.id} className="audit-row">
                <span className="audit-seq">#{ev.seq}</span>
                <span className="audit-action">
                  <code>{ev.action}</code> on <code>{ev.resource}</code>
                </span>
                <span className={`pill-status ${ev.decision === "allow" ? "passed" : ev.decision === "deny" ? "error" : ""}`}>
                  {ev.decision}
                </span>
                <code className="audit-hash">{ev.hash.slice(0, 10)}…</code>
              </div>
            ))}
          </div>
        </div>
      ) : (
        !latestOk?.resultPreview && (
          <div className="empty-hint">
            Final answers are grounded on exact V8 isolate output and logged to the append-only
            SHA-256 hash chain in SQLite.
          </div>
        )
      )}
    </div>
  );
}
