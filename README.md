# CodeOnTheFly

> **Status:** Early build — architecture finalized, starting **Phase 1** (Agent Host, Bedrock integration, and SQLite persistence).

**CodeOnTheFly** is a learning-first, open-source TypeScript project building a **Dynamic Agent Harness with Cloudflare Code Mode**. Instead of stuffing large raw datasets into an LLM's context window or maintaining dozens of brittle, single-purpose tools, the agent writes short JavaScript functions against a typed capability API and runs them inside isolated **Cloudflare Dynamic Workers (V8 isolates)** — returning only compact, computed results to the model.

## Why this project exists

Analytical agents that query databases, logs, and files typically hit one of two walls:

1. **Context bloat & arithmetic drift:** Pulling raw rows or log lines directly into model context burns tokens, slows down turns, and degrades reasoning.
2. **Tool explosion:** Hand-building specialized tools for every analytical question makes the agent brittle whenever question shapes evolve.

**CodeOnTheFly** explores a third approach (**Code Mode**) and benchmarks it fairly against traditional MCP tool calling:
- Present approved capabilities as a typed TypeScript API (`codemode.*`).
- Let the model compose multi-step filtering, cross-source joins, pattern clustering, and chart reshaping in JavaScript.
- Execute that untrusted code inside a fresh V8 isolate with **no network egress and no secrets**, reaching data solely through capability-scoped RPC stubs mediated by a single **Capability Gateway**.
- Trace, audit, and measure token usage, latency, accuracy, and cost across variants on identical datasets.

## High-level architecture

```mermaid
flowchart LR
  CLI["CLI"] --> HOST["Agent Host<br/>Node.js + LangGraph.js"]
  HOST <--> BR["Claude on Amazon Bedrock"]
  HOST --- SQ[("SQLite<br/>checkpoints.db + harness.db")]
  HOST -->|"MCP: code tool (Code Mode)"| CMW["Code Mode Worker<br/>Cloudflare Workers runtime"]
  CMW --> SBX["Dynamic Worker Sandbox<br/>V8 isolate · no network · no secrets"]
  SBX -. "codemode.* RPC stubs" .-> CMW
  CMW -->|"MCP + grant"| GW["Capability Gateway<br/>policy · limits · redaction · audit"]
  HOST -->|"MCP: direct tools (baselines)"| GW
  GW --> PGC["PostgreSQL MCP (read-only)"] --> PG[("PostgreSQL")]
  GW --> LOGC["Log Connector (read-only)"] --> LOGS[("Logs / Loki")]
  GW --> FSC["Filesystem MCP (read-only)"] --> FILES[("CSV / JSON files")]
  HOST -. OTLP .-> OBS["OTel Collector → Loki / Tempo / Prometheus → Grafana"]
```

### Core components

- **Agent Host (`Node.js` + `LangGraph.js`):** Explicit `StateGraph` lifecycle covering intake, context budgeting, capability discovery, planning, model calls, static code validation, human-in-the-loop approvals (`interrupt()`), tool execution, error classification (separating transient retries from semantic code correction), result validation, and memory management.
- **Model Layer:** Provider-neutral LangChain `BaseChatModel` factory backed by **Claude on Amazon Bedrock** (`ChatBedrockConverse`, with a planned Bedrock Mantle adapter spike).
- **Persistence (`SQLite`):** Split cleanly into LangGraph execution snapshots (`checkpoints.db` via `SqliteSaver`) and harness records (`harness.db` for conversations, runs, immutable hash-addressed code artifacts, sandbox executions, tool calls, approvals, append-only hash-chained audit events, and curated long-term memories).
- **Code Mode Worker & Sandbox (`Cloudflare Workers` / `workerd`):** Exposes a single `code` MCP tool via `@cloudflare/codemode`, spawns a fresh Dynamic Worker per execution with `globalOutbound: null` and zero secrets in `env`, and proxies `codemode.*` RPC calls back to the Gateway.
- **Capability Gateway (`Node.js` + `MCP`):** The single policy enforcement point shared across all execution modes — enforces caller auth, per-run grants, tool allow-lists, SQL read-only guards, row/byte/time-range caps, redaction, and audit trails.
- **Data Connectors (read-only by design):** Least-privilege PostgreSQL (`postgres-mcp` in restricted mode + `SELECT`-only DB role), application log analysis (seeded synthetic logs → Loki via `mcp-grafana --disable-write`), and local files (`@modelcontextprotocol/server-filesystem --read-only`).
- **Observability (`OpenTelemetry` + `Grafana`):** End-to-end W3C `traceparent` and correlation IDs (`run_id`, `execution_id`, `audit_ref`) across traces (Tempo), structured JSON logs (Loki), and metrics (Prometheus) with strict separation between harness observability telemetry and log datasets analyzed by the agent.

## Technology stack

| Layer | Technology |
|---|---|
| Language | TypeScript (reusing Python/Go MCP servers at connector boundaries) |
| Orchestration | LangGraph.js (`StateGraph`) |
| LLM | Claude on Amazon Bedrock (`@langchain/aws` `ChatBedrockConverse`) |
| Sandbox | Cloudflare Workers, Worker Loader (Dynamic Workers), `@cloudflare/codemode` |
| Protocol | Model Context Protocol (MCP, Streamable HTTP & stdio), `@langchain/mcp-adapters` |
| Persistence | SQLite (`@langchain/langgraph-checkpoint-sqlite`, `better-sqlite3`) |
| Data Sources | PostgreSQL (`postgres-mcp`), Synthetic JSONL & Loki (`mcp-grafana`), Filesystem MCP |
| Observability | OpenTelemetry Node SDK, OTel Collector, Loki, Tempo, Prometheus, Grafana |

## How this project is being built

CodeOnTheFly is built incrementally in 9 verifiable phases, pairing working code and tests at every step:

1. **Phase 1 — Host Skeleton, Bedrock & SQLite:** CLI, explicit LangGraph `StateGraph`, Bedrock model factory, `SqliteSaver` checkpoints, and `harness.db` persistence.
2. **Phase 2 — Data, Capability Gateway & Baseline:** Seeded synthetic log + PostgreSQL retail datasets, read-only connectors, Capability Gateway policy enforcement, and traditional MCP tool-calling baseline.
3. **Phase 3 — Local Code Mode Worker:** Cloudflare Worker (`wrangler dev` / `workerd`), Dynamic Worker sandbox isolation, RPC proxy to the Gateway, static code validation, and sandbox security tests.
4. **Phase 4 — Harness Hardening:** Error classification, transient retry vs semantic correction loops, human-in-the-loop approvals (`interrupt()`), result validation, and Bedrock Mantle adapter spike.
5. **Phase 5 — Full Observability:** OpenTelemetry traces/metrics, structured JSON logging with secret redaction, Collector pipeline, and Grafana drill-down dashboards.
6. **Phase 6 — Loki Data Source & Full Experiment Suites:** Separate Loki data tenant via `mcp-grafana` and end-to-end log & SQL analysis task suites across all variants.
7. **Phase 7 — Benchmarks:** Controlled comparison of traditional MCP tools vs predefined filtering tools vs Code Mode (plus pushdown ablations) tracking tokens, latency, success rate, accuracy, and cost.
8. **Phase 8 — Remote Cloudflare Deployment:** Deployed Code Mode Worker with inbound auth, tunneled Gateway access, edge telemetry, and remote security verification.
9. **Phase 9 — Extensions:** Columnar/blob analytics (Parquet/S3), richer memory retrieval, and hybrid tool surfaces.

## Design principles

- **Untrusted code & untrusted data:** Both LLM-generated code and retrieved database/log content are treated as untrusted. Read-only DB privileges and Gateway policies enforce what data can be seen; V8 isolate boundaries enforce what generated code can do.
- **Pushdown first:** Source engines (`SQL`, `LogQL`) perform filtering and within-source aggregation; the sandbox handles cross-source joins, custom parsing/clustering, statistics, and chart shaping.
- **No destructive operations (v1):** All connectors are strictly read-only.
- **Reproducibility over hype:** Benchmark variants share the exact same Gateway, limits, datasets, and model configuration so trade-offs are measured honestly.
