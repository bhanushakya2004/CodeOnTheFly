import {
  ArrowRight,
  Brain,
  CheckCircle2,
  Code2,
  Database,
  ShieldCheck,
  Sparkles,
  Workflow,
} from "lucide-react";
import { DynamicWorkerLogo } from "./BrandLogo";

export type FlowNodeKey =
  | "all"
  | "langgraph"
  | "bedrock"
  | "code"
  | "workerd"
  | "gateway"
  | "result";

export type NodeVisualState = "idle" | "running" | "done" | "error";

export interface WorkflowGraphProps {
  selectedNode: FlowNodeKey;
  onSelectNode: (node: FlowNodeKey) => void;
  states: {
    langgraph: NodeVisualState;
    bedrock: NodeVisualState;
    code: NodeVisualState;
    workerd: NodeVisualState;
    gateway: NodeVisualState;
    result: NodeVisualState;
  };
  stats: {
    modelId: string;
    turns: number;
    tokens: number;
    artifacts: number;
    subcalls: number;
    v8Ms: number | null;
    toolsCount: number;
    nodeCount: number;
    auditCount: number;
    checkpointCount: number;
  };
}

export function WorkflowGraph({
  selectedNode,
  onSelectNode,
  states,
  stats,
}: WorkflowGraphProps) {
  const nodes: Array<{
    key: Exclude<FlowNodeKey, "all">;
    step: string;
    title: string;
    sub: string;
    badge: string;
    state: NodeVisualState;
    renderIcon: () => React.ReactNode;
  }> = [
    {
      key: "langgraph",
      step: "Step 1",
      title: "LangGraph Host",
      sub: "9-node StateGraph orchestration",
      badge:
        stats.nodeCount > 0
          ? `${stats.nodeCount} live steps`
          : stats.checkpointCount > 0
            ? `${stats.checkpointCount} checkpoints`
            : "intake + discover",
      state: states.langgraph,
      renderIcon: () => <Workflow size={18} className="ic-sky" />,
    },
    {
      key: "bedrock",
      step: "Step 2",
      title: "Amazon Bedrock",
      sub: stats.modelId,
      badge: stats.turns > 0 ? `${stats.turns} turn · ${stats.tokens} tok` : "reasons & plans",
      state: states.bedrock,
      renderIcon: () => <Brain size={18} className="ic-indigo" />,
    },
    {
      key: "code",
      step: "Step 3",
      title: "Generated JS + AST",
      sub: "acorn parse & deny scan",
      badge: stats.artifacts > 0 ? `${stats.artifacts} script(s)` : "async () => {}",
      state: states.code,
      renderIcon: () => <Code2 size={18} className="ic-amber" />,
    },
    {
      key: "workerd",
      step: "Step 4",
      title: "Dynamic Worker",
      sub: "Cloudflare workerd V8 isolate",
      badge: stats.v8Ms !== null ? `${stats.v8Ms}ms · no net` : "globalOutbound: null",
      state: states.workerd,
      renderIcon: () => <DynamicWorkerLogo size={20} />,
    },
    {
      key: "gateway",
      step: "Step 5",
      title: "Capability Gateway",
      sub: "MCP :7100 + HMAC x-grant",
      badge: stats.subcalls > 0 ? `${stats.subcalls} RPC call(s)` : `${stats.toolsCount} calc_* APIs`,
      state: states.gateway,
      renderIcon: () => <ShieldCheck size={18} className="ic-cyan" />,
    },
    {
      key: "result",
      step: "Step 6",
      title: "Verified Result",
      sub: "Grounded answer + audit hash",
      badge:
        stats.auditCount > 0
          ? `${stats.auditCount} audit events`
          : states.result === "done"
            ? "audit verified"
            : "respond & save",
      state: states.result,
      renderIcon: () =>
        states.result === "done" ? (
          <CheckCircle2 size={18} className="ic-emerald" />
        ) : (
          <Sparkles size={18} className="ic-emerald" />
        ),
    },
  ];

  const row1 = nodes.slice(0, 3);
  const row2 = nodes.slice(3, 6);

  function renderCard(n: (typeof nodes)[number]) {
    const isSelected = selectedNode === n.key;
    return (
      <button
        key={n.key}
        type="button"
        aria-pressed={isSelected}
        onClick={() => onSelectNode(isSelected ? "all" : n.key)}
        className={`flow-node ${n.state} ${isSelected ? "selected" : ""}`}
        title={`Inspect ${n.title}`}
      >
        <div className="flow-node-top">
          <span className="flow-step">{n.step}</span>
          <span className="flow-node-status-wrap">
            <span className={`flow-action-tag ${isSelected ? "active" : ""}`}>
              {isSelected ? "Inspecting" : "Inspect"}
            </span>
            <span className={`flow-dot ${n.state}`} />
          </span>
        </div>
        <div className="flow-node-mid">
          <div className="flow-icon-box">{n.renderIcon()}</div>
          <div className="flow-text">
            <div className="flow-title">{n.title}</div>
            <div className="flow-sub">{n.sub}</div>
          </div>
        </div>
        <div className="flow-badge">{n.badge}</div>
      </button>
    );
  }

  return (
    <div className="flow-diagram-card">
      <div className="flow-header">
        <div className="flow-header-title">
          <Database size={14} className="ic-sky" />
          <span>Behind the Scenes — Interactive 6-Stage Architecture</span>
        </div>
        <div className="flow-filter-bar">
          <button
            type="button"
            className={`stage-chip ${selectedNode === "all" ? "active" : ""}`}
            onClick={() => onSelectNode("all")}
          >
            All 6 Stages
          </button>
          {selectedNode !== "all" && (
            <button type="button" className="reset-filter-btn" onClick={() => onSelectNode("all")}>
              Focused: {selectedNode} · Show All
            </button>
          )}
        </div>
      </div>

      {/* Row 1: Chat/LangGraph -> Bedrock -> Generated JS */}
      <div className="flow-row">
        {renderCard(row1[0]!)}
        <ArrowRight size={15} className={`flow-arrow ${states.bedrock !== "idle" ? "lit" : ""}`} />
        {renderCard(row1[1]!)}
        <ArrowRight size={15} className={`flow-arrow ${states.code !== "idle" ? "lit" : ""}`} />
        {renderCard(row1[2]!)}
      </div>

      {/* Visual vertical bridge from Step 3 (Generated JS) to Step 4 (Dynamic Worker V8) */}
      <div className="flow-bridge">
        <span className="flow-bridge-line" />
        <span className="flow-bridge-pill">
          <DynamicWorkerLogo size={14} />
          Safe V8 Isolate Boundary (No Host Secrets · No Internet)
        </span>
        <span className="flow-bridge-line" />
      </div>

      {/* Row 2: Dynamic Worker <-> Capability Gateway -> Verified Result */}
      <div className="flow-row">
        {renderCard(row2[0]!)}
        <ArrowRight size={15} className={`flow-arrow ${states.gateway !== "idle" ? "lit" : ""}`} />
        {renderCard(row2[1]!)}
        <ArrowRight size={15} className={`flow-arrow ${states.result !== "idle" ? "lit" : ""}`} />
        {renderCard(row2[2]!)}
      </div>
    </div>
  );
}
