import { ArrowRight, CheckCircle2, Code2, ShieldCheck } from "lucide-react";
import { DynamicWorkerLogo } from "./BrandLogo";

export type InspectorTab = "verify" | "runtime";
export type NodeVisualState = "idle" | "running" | "done" | "error";

export interface WorkflowGraphProps {
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  states: {
    bedrock: NodeVisualState;
    code: NodeVisualState;
    workerd: NodeVisualState;
  };
  stats: {
    artifacts: number;
    subcalls: number;
    v8Ms: number | null;
    tokens: number;
  };
}

function StepPill({
  label,
  detail,
  state,
  icon,
}: {
  label: string;
  detail: string;
  state: NodeVisualState;
  icon: React.ReactNode;
}) {
  return (
    <div className={`pipe-step ${state}`}>
      <span className="pipe-step-icon">{icon}</span>
      <div className="pipe-step-copy">
        <span className="pipe-step-label">{label}</span>
        <span className="pipe-step-detail">{detail}</span>
      </div>
      <span className={`flow-dot ${state}`} />
    </div>
  );
}

export function WorkflowGraph({
  activeTab,
  onSelectTab,
  states,
  stats,
}: WorkflowGraphProps) {
  return (
    <div className="pipe-header-card">
      <div className="pipe-top-row">
        <div className="pipe-tabs" role="tablist" aria-label="Inspector view">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "verify"}
            className={`pipe-tab ${activeTab === "verify" ? "active" : ""}`}
            onClick={() => onSelectTab("verify")}
          >
            <Code2 size={13} />
            Verify Script
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "runtime"}
            className={`pipe-tab ${activeTab === "runtime" ? "active" : ""}`}
            onClick={() => onSelectTab("runtime")}
          >
            <ShieldCheck size={13} />
            Runtime &amp; Audit
          </button>
        </div>

        <div className="pipe-meta-pills">
          {stats.subcalls > 0 && (
            <span className="stat-chip">{stats.subcalls} RPC</span>
          )}
          {stats.tokens > 0 && (
            <span className="stat-chip">{stats.tokens} tok</span>
          )}
        </div>
      </div>

      <div className="pipe-strip">
        <StepPill
          label="1. Write JS"
          detail={states.bedrock === "running" ? "Extracting..." : states.bedrock === "done" ? "Ready" : "Waiting"}
          state={states.bedrock}
          icon={<Code2 size={14} className="ic-indigo" />}
        />
        <ArrowRight size={13} className={`flow-arrow ${states.code !== "idle" ? "lit" : ""}`} />
        <StepPill
          label="2. AST Check"
          detail={
            states.code === "done"
              ? `${stats.artifacts} passed`
              : states.code === "error"
                ? "Rejected"
                : states.code === "running"
                  ? "Checking..."
                  : "acorn"
          }
          state={states.code}
          icon={<CheckCircle2 size={14} className="ic-amber" />}
        />
        <ArrowRight size={13} className={`flow-arrow ${states.workerd !== "idle" ? "lit" : ""}`} />
        <StepPill
          label="3. V8 Isolate"
          detail={
            states.workerd === "running"
              ? "Running..."
              : stats.v8Ms !== null
                ? `${stats.v8Ms}ms`
                : "No network"
          }
          state={states.workerd}
          icon={<DynamicWorkerLogo size={15} />}
        />
      </div>
    </div>
  );
}
