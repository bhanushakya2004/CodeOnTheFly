# CodeOnTheFly

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.15-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![LiteLLM](https://img.shields.io/badge/LLM%20Gateway-LiteLLM-4F46E5)](https://docs.litellm.ai/)
[![LangGraph.js](https://img.shields.io/badge/Orchestration-LangGraph.js-1C3C3C)](https://langchain-ai.github.io/langgraphjs/)
[![Cloudflare Dynamic Workers](https://img.shields.io/badge/Sandbox-Cloudflare%20Dynamic%20Workers-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/dynamic-workers/)
[![MCP](https://img.shields.io/badge/Protocol-Model%20Context%20Protocol-000000)](https://modelcontextprotocol.io/)
[![React](https://img.shields.io/badge/UI-React%20%2B%20SSE-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Docker](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED?logo=docker&logoColor=white)](docker-compose.yml)
[![PRs Welcome](https://img.shields.io/badge/PRs-Welcome-brightgreen.svg)](CONTRIBUTING.md)

**CodeOnTheFly** is an open-source TypeScript **MVP boilerplate** for building AI agents that **write JavaScript on the fly and execute it at runtime inside isolated Cloudflare Dynamic Workers (V8 isolates)** — orchestrated with **LangGraph.js**, routed centrally through **LiteLLM**, mediated by a policy-enforcing **MCP Capability Gateway**, and observable live in both a **React SSE Inspector UI** and a **verbose CLI**.

> **Repository Description:** Open-source TypeScript boilerplate for Code Mode AI agents: LiteLLM gateway routing, LangGraph.js orchestration, Cloudflare Dynamic Workers (V8 isolates), MCP Capability Gateway, SQLite persistence, React SSE visual inspector, and Docker Compose.
>
> **Topics / Tags:** `typescript` · `agent-harness` · `llm-agents` · `litellm` · `langgraph` · `model-context-protocol` · `mcp` · `cloudflare-workers` · `dynamic-workers` · `code-mode` · `sqlite` · `react` · `docker`

---

## Why Use This Boilerplate?

Traditional tool-calling loops force raw data through model context on every turn. **CodeOnTheFly** implements the **Code Mode** pattern cleanly out of the box so you can plug in your own data sources and capabilities:

1. **Central Model Routing via LiteLLM:** Route requests to Amazon Bedrock, OpenAI, Anthropic, or local Ollama through one OpenAI-compatible gateway (`litellm_config.yaml`) with unified token tracking, retries, and model alias switching.
2. **Runtime JavaScript Execution in V8 Isolates:** The model emits `async () => { ... }` functions against typed `codemode.*` declarations. Code runs inside a fresh **Cloudflare Dynamic Worker** (`globalOutbound: null`, zero secrets in isolate `env`, subcall and byte limits), not in `eval()` or the browser.
3. **Policy-Enforcing MCP Capability Gateway:** All capability calls from the isolate cross Workers RPC to a single trusted Gateway enforcing Origin checks, constant-time Bearer auth, HMAC per-run grant tokens, Zod validation, and row/byte caps.
4. **Full Visibility (Web UI + CLI):** Watch every graph transition, generated JavaScript artifact, validation finding, Dynamic Worker `console.log`, and token count live in the React UI or terminal (`--verbose`).

---

## MVP Architecture

```mermaid
flowchart LR
  UI["Web UI (React + SSE)<br/>& Verbose CLI"] --> API["Agent Host<br/>Node.js · LangGraph.js · HTTP/SSE"]
  API -->|"OpenAI-compatible /v1"| LITE["LiteLLM Proxy Gateway<br/>Routing · Token Tracking · Fallbacks"]
  LITE --> PROV["Bedrock / OpenAI / Anthropic / Ollama"]
  API --- SQ[("SQLite<br/>checkpoints.db + harness.db")]
  API -->|"MCP: code tool"| CMW["Code Mode Worker<br/>Cloudflare workerd + LOADER"]
  CMW --> SBX["Dynamic Worker Sandbox<br/>V8 isolate · no network · no secrets"]
  SBX -. "codemode.* RPC stubs" .-> CMW
  CMW -->|"MCP + Bearer + x-grant"| GW["Capability Gateway<br/>Auth · Limits · Sample Capabilities"]
```

---

## Workspace Structure

```text
CodeOnTheFly/
├── .github/                       # Issue/PR templates and CI workflow
├── packages/
│   ├── shared/                    # @codeonthefly/shared — config, contracts, crypto/grants, logger
│   ├── capability-gateway/        # @codeonthefly/capability-gateway — MCP server + sample capabilities
│   ├── codemode-worker/           # @codeonthefly/codemode-worker — Cloudflare Dynamic Worker sandbox
│   ├── agent-host/                # @codeonthefly/agent-host — LangGraph engine, LiteLLM, SQLite, SSE API, CLI
│   └── web-ui/                    # @codeonthefly/web-ui — React + Vite live SSE inspector dashboard
├── litellm_config.yaml            # Central LiteLLM proxy routing configuration
├── Dockerfile                     # Multi-stage runtime image for Node + workerd services
├── docker-compose.yml             # Full MVP stack (LiteLLM, Gateway, Worker, Agent API, Web UI)
├── .env.example                   # Environment configuration template
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE                        # MIT License
```

---

## Quick Start

### Option 1: Docker Compose (Recommended)

1. Copy `.env.example` to `.env` and add your upstream provider key(s) (e.g. `AWS_*` for Bedrock, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` consumed by `litellm_config.yaml`):
   ```bash
   cp .env.example .env
   ```
2. Build and start the full MVP stack (`litellm`, `capability-gateway`, `codemode-worker`, `agent-host-api`, and `web-ui`):
   ```bash
   docker compose up --build
   ```
3. Open the visual Web UI at **http://localhost:5173**!
4. Or invoke the CLI against the running stack:
   ```bash
   docker compose --profile cli run --rm agent-host-cli ask --verbose "Which service has the most errors?"
   ```

### Option 2: Local Development (Node.js `>= 22.15`)

```bash
# 1. Install all workspace dependencies
npm install

# 2. Configure environment variables
cp .env.example .env

# 3. Build all TypeScript packages and Web UI
npm run build

# 4. Run each service in separate terminals (with LiteLLM running on :4000)
npm run dev:gateway   # Capability Gateway on :7100
npm run dev:worker    # Cloudflare Dynamic Worker (workerd) on :8787
npm run dev:api       # Agent Host HTTP/SSE API on :3001
npm run dev:ui        # React + Vite Web UI on :5173
```

You can also run prompts directly via the CLI with verbose step/code/sandbox logs:

```bash
npm run cli -- ask --verbose "Compare error counts and latency across services."
npm run cli -- list
npm run cli -- history --thread <conversation_id>
npm run cli -- verify-audit
```

---

## Extending This Boilerplate

To adapt **CodeOnTheFly** for your own domain:
1. **Add capabilities:** Register your own read-only tools in [`packages/capability-gateway/src/tools/`](packages/capability-gateway/src/tools/) — `@cloudflare/codemode` automatically turns their JSON Schemas into `codemode.*` TypeScript definitions for the LLM.
2. **Swap or route models:** Edit [`litellm_config.yaml`](litellm_config.yaml) or pass `LITELLM_MODEL` without changing application code.
3. **Customize validation or budgets:** Adjust static AST/policy checks in [`packages/agent-host/src/code/validator.ts`](packages/agent-host/src/code/validator.ts) and run limits in [`.env.example`](.env.example).

---

## Testing & Verification

All unit, contract, SQLite restart, real `workerd` isolation (`S-01`–`S-07`), and SSE end-to-end tests run offline with deterministic model test doubles:

```bash
npm run typecheck
npm run lint
npm test
npm run test:coverage
```

Optional live test against a running LiteLLM gateway:

```bash
RUN_LIVE_LITELLM_TESTS=true npm run test:smoke
```

---

## Contributing, Security & License

- Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- For security reporting and trust boundaries, see [SECURITY.md](SECURITY.md).
- Licensed under the [MIT License](LICENSE).
