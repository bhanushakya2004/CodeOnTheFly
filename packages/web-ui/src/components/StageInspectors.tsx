import { Fragment, useState } from "react";
import {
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
  /\b(async|await|const|let|var|return|if|else|for|of|in|while|function|new|true|false|null|BigInt|Number|Math|JSON|Promise|Date)\b/;

function highlightJsLine(line: string) {
  const tokenRegex =
    /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|(?:codemode|calc)\.[a-zA-Z0-9_]+|\b(?:async|await|const|let|var|return|if|else|for|of|in|while|function|new|true|false|null|BigInt|Number|Math|JSON|Promise|Date)\b|\b\d+(?:\.\d+)?n?\b)/g;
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
    else if (tok.startsWith("codemode.") || tok.startsWith("calc.")) cls = "tok-rpc";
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

function CollapsibleCodeViewer({ code }: { code: string }) {
  const [expanded, setExpanded] = useState(false);
  const allLines = code.split(/\r?\n/);
  const limit = 28;
  const collapsible = allLines.length > limit;
  const showLines = collapsible && !expanded ? allLines.slice(0, limit) : allLines;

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
              <ChevronUp size={13} /> Collapse
            </>
          ) : (
            <>
              <ChevronDown size={13} /> Show all {allLines.length} lines
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function ScriptVerifyCard({
  artifacts,
  copiedId,
  onCopy,
}: {
  artifacts: CodeArtifactView[];
  copiedId: string | null;
  onCopy: (id: string, code: string) => void;
}) {
  return (
    <div className="panel-card">
      <div className="panel-head">
        <div className="panel-title">
          <Code2 size={15} className="ic-amber" />
          <span>Generated JavaScript</span>
        </div>
        {artifacts.length > 0 && (
          <span className="metric-pill">{artifacts.length} script(s)</span>
        )}
      </div>

      {artifacts.length === 0 ? (
        <div className="empty-hint">
          Run any problem to inspect the generated variables and formula here.
        </div>
      ) : (
        <div className="turns-stack">
          {artifacts.map((art, i) => (
            <div key={art.id} className="artifact-block">
              <div className="turn-head">
                <span>
                  #{i + 1} · {art.sizeBytes}B
                </span>
                <div className="head-actions">
                  <span className={`pill-status ${art.validationStatus}`}>
                    <ShieldCheck size={11} />
                    AST {art.validationStatus}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onCopy(art.id, art.code)}
                    title="Copy script"
                  >
                    {copiedId === art.id ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
              </div>
              <CollapsibleCodeViewer code={art.code} />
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

export function SandboxOutputCard({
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
          <DynamicWorkerLogo size={17} />
          <span>Deterministic V8 Output</span>
        </div>
        <span className="isolate-tag">
          <Lock size={11} />
          workerd isolated
        </span>
      </div>

      {sandboxRunning && (
        <div className="running-indicator">Executing in isolated V8 worker…</div>
      )}

      {executions.length === 0 && !sandboxRunning ? (
        <div className="empty-hint">
          The exact return value and console trace from <code>workerd</code> appear here.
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
                    Run #{i + 1}: {ex.status}
                  </span>
                  <span className="stat-chip">{ex.durationMs}ms</span>
                  {ex.subcalls > 0 && (
                    <span className="stat-chip">{ex.subcalls} RPC</span>
                  )}
                  {ex.resultTruncated && (
                    <span className="stat-chip warn">Truncated</span>
                  )}
                </div>

                {ex.resultPreview && (
                  <pre className="json-box">{formatPreviewJson(ex.resultPreview)}</pre>
                )}

                {logText && (
                  <div className="subpanel">
                    <div className="subpanel-label">
                      <Terminal size={11} /> Console Log
                    </div>
                    <pre className="term-box">{logText}</pre>
                  </div>
                )}

                {trace.length > 0 && (
                  <div className="rpc-chip-row">
                    {trace.map((call) => (
                      <span
                        key={call.index}
                        className={`rpc-chip ${call.ok ? "ok" : "err"}`}
                        title={call.error ?? `${call.tool} (${call.durationMs}ms)`}
                      >
                        <code>codemode.{call.tool}()</code>
                        <span className="rpc-meta">{call.durationMs}ms</span>
                      </span>
                    ))}
                  </div>
                )}

                {ex.errorMessage && (
                  <pre className="term-box err">{ex.errorMessage}</pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function RuntimeAuditView({
  steps,
  runs,
  checkpoints,
  discoveredTools,
  modelTurns,
  usage,
  activeModelId,
  awsRegion,
  executions,
  auditEvents,
  auditCheck,
  verifyingAudit,
  onVerifyAudit,
}: {
  steps: NodeStepState[];
  runs: RunSummaryView[];
  checkpoints: CheckpointView[];
  discoveredTools: string[];
  modelTurns: ModelTurnView[];
  usage: TokenUsageView | null;
  activeModelId: string;
  awsRegion: string;
  executions: ExecutionView[];
  auditEvents: AuditEventView[];
  auditCheck: { valid: boolean; checkedCount: number; reason?: string } | null;
  verifyingAudit: boolean;
  onVerifyAudit: () => void;
}) {
  const allTraces = executions.flatMap((ex, exIdx) =>
    (ex.subcallTrace ?? []).map((t) => ({ ...t, execIndex: exIdx + 1 })),
  );

  return (
    <>
      {/* Model & Tokens */}
      <div className="panel-card">
        <div className="panel-head">
          <div className="panel-title">
            <Brain size={15} className="ic-indigo" />
            <span>Model &amp; Reasoning</span>
          </div>
          {usage && (
            <span className="metric-pill">
              {usage.inputTokens} in · {usage.outputTokens} out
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
                {turn.thinkingText && (
                  <div className="thinking-box">{turn.thinkingText}</div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-hint">
            <code>{activeModelId}</code> ({awsRegion})
            {runs.length > 0
              ? ` completed ${runs.reduce((s, r) => s + r.modelCalls, 0)} turn(s).`
              : " — waiting for run."}
          </div>
        )}
      </div>

      {/* LangGraph Steps */}
      <div className="panel-card">
        <div className="panel-head">
          <div className="panel-title">
            <Workflow size={15} className="ic-sky" />
            <span>LangGraph Steps</span>
          </div>
          <span className="metric-pill">
            {checkpoints.length} checkpoints
          </span>
        </div>

        {steps.length > 0 ? (
          <div className="steps-row">
            {steps.map((s, idx) => (
              <span key={`${s.node}-${idx}`} className={`node-tag ${s.status}`}>
                {s.step}. {s.node}
                {s.durationMs !== undefined ? ` (${s.durationMs}ms)` : "…"}
              </span>
            ))}
          </div>
        ) : (
          <div className="empty-hint">
            {runs.length > 0
              ? `${runs.length} persisted run(s) across ${checkpoints.length} SQLite checkpoints.`
              : "Live LangGraph node timings stream here during execution."}
          </div>
        )}
      </div>

      {/* Gateway RPC (only verbose when tools/traces exist) */}
      {(allTraces.length > 0 || discoveredTools.length > 0) && (
        <div className="panel-card">
          <div className="panel-head">
            <div className="panel-title">
              <ShieldCheck size={15} className="ic-cyan" />
              <span>Capability Gateway</span>
            </div>
            <span className="metric-pill">
              {discoveredTools.length} tools · {allTraces.length} calls
            </span>
          </div>
          {allTraces.length > 0 ? (
            <div className="md-table-wrap">
              <table className="md-table gateway-trace-table">
                <thead>
                  <tr>
                    <th className="col-idx">#</th>
                    <th className="col-tool">Capability</th>
                    <th className="col-rows">Rows</th>
                    <th className="col-ms">Time</th>
                    <th className="col-dec">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {allTraces.map((tr) => (
                    <tr key={`${tr.execIndex}-${tr.index}`}>
                      <td>{tr.index}</td>
                      <td>
                        <code>codemode.{tr.tool}()</code>
                      </td>
                      <td>{tr.rows ?? "—"}</td>
                      <td>{tr.durationMs}ms</td>
                      <td>
                        <span className={`pill-status ${tr.ok ? "passed" : "error"}`}>
                          {tr.ok ? "ok" : "err"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-hint">
              Available if needed: {discoveredTools.map((t) => `codemode.${t}`).join(", ")}
            </div>
          )}
        </div>
      )}

      {/* Audit Hash Chain */}
      <div className="panel-card">
        <div className="panel-head">
          <div className="panel-title">
            <Database size={15} className="ic-emerald" />
            <span>Audit Hash Chain</span>
          </div>
          <button
            type="button"
            className="verify-chain-btn"
            onClick={onVerifyAudit}
            disabled={verifyingAudit}
          >
            <CheckCircle2 size={12} />
            {verifyingAudit ? "Checking…" : "Verify Chain"}
          </button>
        </div>

        {auditCheck && (
          <div className={`audit-verify-banner ${auditCheck.valid ? "ok" : "err"}`}>
            {auditCheck.valid
              ? `Intact across ${auditCheck.checkedCount} audit event(s).`
              : `Audit error: ${auditCheck.reason ?? "mismatch"}`}
          </div>
        )}

        {auditEvents.length > 0 ? (
          <div className="audit-list">
            {auditEvents.map((ev) => (
              <div key={ev.id} className="audit-row">
                <span className="audit-seq">#{ev.seq}</span>
                <span className="audit-action">
                  <code>{ev.action}</code> ({ev.resource})
                </span>
                <code className="audit-hash">{ev.hash.slice(0, 10)}…</code>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-hint">
            Tamper-evident SHA-256 audit events are recorded per run.
          </div>
        )}
      </div>
    </>
  );
}
