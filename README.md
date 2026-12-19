# CodeOnTheFly

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.15-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![LangGraph.js](https://img.shields.io/badge/Orchestration-LangGraph.js-1C3C3C)](https://langchain-ai.github.io/langgraphjs/)
[![Amazon Bedrock](https://img.shields.io/badge/LLM-Claude%20on%20Amazon%20Bedrock-FF9900?logo=amazonaws&logoColor=white)](https://aws.amazon.com/bedrock/)
[![MCP](https://img.shields.io/badge/Protocol-Model%20Context%20Protocol-000000)](https://modelcontextprotocol.io/)
[![Cloudflare Workers](https://img.shields.io/badge/Sandbox-Cloudflare%20Dynamic%20Workers-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/dynamic-workers/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](Dockerfile)
[![PRs Welcome](https://img.shields.io/badge/PRs-Welcome-brightgreen.svg)](CONTRIBUTING.md)

**CodeOnTheFly** is an open-source TypeScript **Dynamic Agent Harness** built on **LangGraph.js**, **Amazon Bedrock (Claude)**, **Model Context Protocol (MCP)**, and **Cloudflare Code Mode (Dynamic Workers)**. Instead of flooding an LLM's context window with raw datasets or maintaining dozens of brittle single-purpose tools, the harness lets the model compose compact JavaScript against typed capability APIs inside isolated V8 sandboxes — returning only verified, computed results.

> **Repository Description:** Open-source TypeScript Dynamic Agent Harness with LangGraph.js, Amazon Bedrock (Claude), SQLite checkpointing & audit logs, Model Context Protocol (MCP), and Cloudflare Dynamic Workers (Code Mode), packaged with Docker.
>
> **Topics / Tags:** `typescript` · `agent-harness` · `llm-agents` · `langgraph` · `amazon-bedrock` · `claude` · `model-context-protocol` · `mcp` · `cloudflare-workers` · `code-mode` · `sqlite` · `docker` · `opentelemetry`

---

## Why CodeOnTheFly?

Analytical AI agents querying databases, logs, and structured files typically hit two walls:

1. **Context bloat & arithmetic drift:** Pulling raw SQL rows or log lines directly into model context wastes tokens, increases latency, and causes LLM calculation errors.
2. **Tool explosion:** Hand-building specialized tools for every analytical question makes agents brittle as query shapes evolve.

**CodeOnTheFly** provides a clean, modular, inspectable harness architecture designed to support and benchmark both traditional MCP tool calling and sandboxed **Code Mode**:

- **Explicit Orchestration (`LangGraph.js`):** Every lifecycle stage (intake, context construction, model invocation, validation, error classification, approvals, response, and audit finalization) is an explicit graph node with durable SQLite checkpointing.
- **Provider-Neutral Model Layer (`Amazon Bedrock`):** Built around LangChain's `BaseChatModel` abstraction backed by `ChatBedrockConverse` for Claude on Amazon Bedrock, with explicit error classification (`transient`, `refusal`, `truncated`), token/cache accounting, and Fable-tier model usage warnings.
- **Split SQLite Persistence (`WAL` + Hash-Chained Audit):** Separates LangGraph execution checkpoints (`checkpoints.db`) from application records (`harness.db`: conversations, messages, runs, and an append-only SHA-256 hash-chained `audit_events` log).
- **MCP & Sandboxed Code Execution:** Designed around a single policy-enforcing **Capability Gateway** and isolated **Cloudflare Dynamic Workers** (`globalOutbound: null`, zero secrets in isolate `env`, capability-scoped RPC stubs).

---

## Architecture Overview

```mermaid
flowchart LR
  CLI["CLI / API Adapter"] --> HOST["Agent Host<br/>Node.js + LangGraph.js"]
  HOST <--> BR["Claude on Amazon Bedrock"]
  HOST --- SQ[("SQLite<br/>checkpoints.db + harness.db")]
  HOST -->|"MCP: code tool (Code Mode)"| CMW["Code Mode Worker<br/>Cloudflare Workers runtime"]
  CMW --> SBX["Dynamic Worker Sandbox<br/>V8 isolate · no network · no secrets"]
  SBX -. "codemode.* RPC stubs" .-> CMW
  CMW -->|"MCP + per-run grant"| GW["Capability Gateway<br/>policy · limits · redaction · audit"]
  HOST -->|"MCP: direct tools"| GW
  GW --> PGC["PostgreSQL MCP (read-only)"] --> PG[("PostgreSQL")]
  GW --> LOGC["Log Connector (read-only)"] --> LOGS[("Logs / Loki")]
  GW --> FSC["Filesystem MCP (read-only)"] --> FILES[("CSV / JSON files")]
  HOST -. OTLP .-> OBS["OpenTelemetry → Loki / Tempo / Prometheus → Grafana"]
```

### Core Packages

| Package | Responsibility |
|---|---|
| [`packages/shared`](packages/shared) (`@codeonthefly/shared`) | Domain contracts, Zod configuration validation, uniform MCP envelope schemas, error taxonomy, ULID generation, SHA-256 hash chaining, and redacted structured logging |
| [`packages/agent-host`](packages/agent-host) (`@codeonthefly/agent-host`) | LangGraph.js `StateGraph` agent engine, Bedrock model factory & error classifier, SQLite persistence (`checkpoints.db` & `harness.db`), and the CLI |

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Language & Runtime** | TypeScript (strict ESM), Node.js `>= 22.15` (`24 LTS` supported in Docker) |
| **Orchestration** | LangGraph.js (`@langchain/langgraph`, `StateGraph`, `StateSchema`, `SqliteSaver`) |
| **LLM Provider** | Claude on Amazon Bedrock (`@langchain/aws` `ChatBedrockConverse`, `@langchain/core`) |
| **Persistence** | SQLite (`better-sqlite3`, `@langchain/langgraph-checkpoint-sqlite`, WAL mode) |
| **Validation & Contracts** | Zod (`zod`), ULID (`ulid`) |
| **Protocol & Sandbox** | Model Context Protocol (MCP), Cloudflare Workers (`workerd`), `@cloudflare/codemode` |
| **Testing & Quality** | Vitest (`@vitest/coverage-v8`), ESLint (`typescript-eslint`), GitHub Actions CI |
| **Containerization** | Docker (multi-stage build), Docker Compose |
| **Observability (Target)** | OpenTelemetry Node SDK, OTel Collector, Loki, Tempo, Prometheus, Grafana |

---

## Repository Structure

```text
CodeOnTheFly/
├── .github/
│   ├── ISSUE_TEMPLATE/          # Bug report and feature request templates
│   ├── workflows/               # CI pipeline (typecheck, lint, build, test coverage)
│   └── PULL_REQUEST_TEMPLATE.md
├── packages/
│   ├── shared/                  # @codeonthefly/shared — contracts, config, crypto, logger, events
│   └── agent-host/              # @codeonthefly/agent-host — LangGraph graph, Bedrock factory, SQLite, CLI
├── .dockerignore
├── .editorconfig
├── .env.example                 # Template for Bedrock, SQLite, and runtime settings
├── .gitignore
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── Dockerfile                   # Multi-stage Node.js container image
├── docker-compose.yml           # Containerized CLI/runtime with persistent SQLite volume
├── eslint.config.mjs
├── LICENSE                      # MIT License
├── package.json                 # npm workspaces root & scripts
├── SECURITY.md
├── tsconfig.base.json
├── tsconfig.json
└── vitest.config.ts
```

---

## Getting Started

### Prerequisites

- **Node.js** `>= 22.15` and **npm** `>= 10` (for local development), **or** **Docker** + **Docker Compose**
- An **AWS account** with Amazon Bedrock model access enabled for Claude (optional for running offline unit/integration tests, which use deterministic model doubles)

### 1. Local Setup

```bash
# Clone the repository
git clone https://github.com/bhanushakya2004/CodeOnTheFly.git
cd CodeOnTheFly

# Install workspace dependencies
npm install

# Copy environment template
cp .env.example .env

# Run typecheck, lint, tests, and build
npm run typecheck
npm run lint
npm test
npm run build
```

### 2. CLI Usage

Once built, run the CLI locally (configure AWS credentials in `.env` or your environment before invoking Bedrock):

```bash
# Show CLI help
npm run cli -- --help

# Ask a question (starts a new conversation thread)
npm run cli -- ask "Summarize key considerations for read-only database agents."

# Continue an existing conversation thread
npm run cli -- ask --thread <conversation_id> "Give me a concise checklist."

# List conversations or inspect message history
npm run cli -- list
npm run cli -- history --thread <conversation_id>

# Verify tamper-evident audit log integrity
npm run cli -- verify-audit
```

### 3. Running with Docker

The repository includes a multi-stage [`Dockerfile`](Dockerfile) and [`docker-compose.yml`](docker-compose.yml) configured with a persistent `./data` mount for SQLite (`checkpoints.db` and `harness.db`).

```bash
# Copy environment template first
cp .env.example .env

# Build the container image
docker compose build

# Inspect CLI options inside Docker
docker compose run --rm agent-host --help

# Run a prompt using Docker (passes through AWS_* and MODEL_* variables from .env)
docker compose run --rm agent-host ask "Hello from Dockerized CodeOnTheFly!"

# Verify audit log hash chain
docker compose run --rm agent-host verify-audit
```

---

## Configuration

See [`.env.example`](.env.example) for all supported environment variables:

| Variable | Default | Description |
|---|---|---|
| `MODEL_PROVIDER` | `bedrock-converse` | Active model provider (`bedrock-converse`) |
| `MODEL_ID` | `anthropic.claude-sonnet-5-5` | Bedrock Claude model or inference profile ID |
| `MODEL_EFFORT` | `medium` | Reasoning effort tier (`low`, `medium`, `high`) |
| `MODEL_MAX_TOKENS` | `16000` | Maximum output tokens per model call |
| `ALLOW_FABLE_MODELS` | `true` | Allows Fable-tier models with mandatory CLI warning + audit event; set `false` to block |
| `AWS_REGION` | `us-east-1` | AWS region with Bedrock model access |
| `HARNESS_DATA_DIR` | `./data` | Base directory for local SQLite storage |
| `HARNESS_DB_PATH` | `./data/harness.db` | Harness records database path |
| `CHECKPOINTS_DB_PATH` | `./data/checkpoints.db` | LangGraph `SqliteSaver` checkpoint database path |
| `HARNESS_MAX_MODEL_CALLS` | `12` | Maximum model invocations per run |
| `HARNESS_MAX_WALL_TIME_MS` | `180000` | Per-run wall-clock deadline in milliseconds |
| `HARNESS_RECURSION_LIMIT` | `40` | LangGraph `recursionLimit` per run |

---

## Testing

All core unit, contract, and checkpoint-resume integration tests run offline without AWS credentials:

```bash
# Run full test suite
npm test

# Run tests with V8 coverage report
npm run test:coverage

# Optional: run live Bedrock smoke test (requires valid AWS credentials & access)
RUN_LIVE_BEDROCK_TESTS=true npm run test:smoke
```

---

## Design Principles

- **Untrusted code & untrusted data:** LLM-generated code and retrieved database/log content are treated as untrusted across strict trust boundaries.
- **Pushdown first:** Source engines (`SQL`, `LogQL`) perform filtering and within-source aggregation; sandboxes handle cross-source joins, clustering, statistics, and reshaping.
- **Read-only by design:** Data connectors operate with least-privilege read-only credentials and strict policy guards.
- **Auditability & reproducibility:** Security decisions are recorded in a tamper-evident SHA-256 hash-chained audit table, and secrets are scrubbed before logging or persistence.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before opening an issue or pull request.

For security disclosures, see [SECURITY.md](SECURITY.md).

## License

This project is licensed under the [MIT License](LICENSE).
