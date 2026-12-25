<div align="center">

# CodeOnTheFly

**Open-source TypeScript MVP & learning boilerplate for Code Mode AI agents: LangGraph.js orchestration, Amazon Bedrock (`ChatBedrockConverse`), Cloudflare Dynamic Workers (V8 isolates), policy-enforcing MCP Capability Gateway, SQLite persistence, and a live React SSE Inspector.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.15-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Amazon Bedrock](https://img.shields.io/badge/Model-Amazon%20Bedrock-FF9900?logo=amazonaws&logoColor=white)](https://aws.amazon.com/bedrock/)
[![LangGraph.js](https://img.shields.io/badge/Orchestration-LangGraph.js-1C3C3C)](https://langchain-ai.github.io/langgraphjs/)
[![Cloudflare Dynamic Workers](https://img.shields.io/badge/Sandbox-Cloudflare%20Dynamic%20Workers-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/dynamic-workers/)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20Streamable%20HTTP-000000)](https://modelcontextprotocol.io/)
[![React](https://img.shields.io/badge/UI-React%20%2B%20SSE-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Docker](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED?logo=docker&logoColor=white)](docker-compose.yml)

</div>

---

## What Is CodeOnTheFly?

Traditional tool-calling agents bounce raw records back into the model's context window on every turn. **CodeOnTheFly** implements the **Code Mode** pattern cleanly end-to-end so you can study, inspect, and extend every boundary:

1. **Why Code Mode + Dynamic Workers for SaaS Billing?** LLMs frequently make mistakes in multi-step percentage, cap, tax, and currency arithmetic. Here, Amazon Bedrock writes plain JavaScript rules at runtime, a Cloudflare Dynamic Worker V8 isolate runs the math deterministically with zero secrets or internet egress, and only the exact compact summary returns to the model.
2. **Explicit LangGraph.js Orchestration (`packages/agent-host`):** A typed 9-node `StateGraph` (`intake -> build_context -> discover -> agent -> validate_code -> execute_tools -> classify -> respond -> finalize`) with transient retry policies, bounded semantic self-correction, and split SQLite persistence (`checkpoints.db` + tamper-evident SHA-256 hash-chained `harness.db`).
3. **Direct Amazon Bedrock Integration (`@langchain/aws`):** Calls Bedrock Converse (`ChatBedrockConverse`) directly using AWS credentials and `BEDROCK_MODEL_ID` / `MODEL_ID` (`us.anthropic.claude-sonnet-5`), extracting reasoning blocks, tool calls, and token usage (`input`, `output`, `cache_read`, `cache_write`).
4. **Isolated Cloudflare Dynamic Workers (`packages/codemode-worker`):** Converts Gateway MCP schemas into `codemode.*` TypeScript declarations via `@cloudflare/codemode`, then executes LLM-written `async () => { ... }` JavaScript inside fresh `workerd` V8 isolates (`globalOutbound: null`, zero Node globals, zero secrets, 20-subcall cap, 30 s timeout). *Code runs inside server-side `workerd` V8 isolates—never in the browser.*
5. **Policy-Enforcing MCP Capability Gateway (`packages/capability-gateway`):** Enforces strict middleware order (`Origin` guard -> 256 KB body cap -> constant-time Bearer `timingSafeEqual` -> short-lived HMAC `x-grant` token verification -> Zod schemas -> row/byte caps -> uniform redacted `Envelope`).
6. **Chatbot Screen + "Behind the Scenes" Visual Flow UI (`packages/web-ui`):** Opens cleanly as a focused chat interface with a **Behind the Scenes** toggle revealing an interactive 6-stage graphical architecture flow, agent-generated JavaScript (`Code2`), Cloudflare Dynamic Worker V8 execution logs/results, and LangGraph step timings over Server-Sent Events (SSE).

---

## MVP Architecture

```mermaid
flowchart LR
  UI["React Web UI (:5173)<br/>& Verbose CLI"] -->|"POST /api/runs (SSE)"| HOST["Agent Host (:3001)<br/>LangGraph.js · acorn · SSE"]
  HOST -->|"Converse API (SigV4)"| BR["Amazon Bedrock<br/>Claude Sonnet 5 (us.anthropic.claude-sonnet-5)"]
  HOST --- SQ[("SQLite (/app/data)<br/>checkpoints.db + harness.db")]
  HOST -->|"POST /mcp (Bearer + x-grant)"| CMW["Code Mode Worker (:8787)<br/>Cloudflare workerd + LOADER"]
  CMW -->|"DynamicWorkerExecutor<br/>globalOutbound: null"| SBX["Dynamic Worker V8 Isolate<br/>No network · No secrets"]
  SBX -. "codemode.* RPC stubs" .-> CMW
  CMW -->|"POST /mcp (Bearer + x-grant)"| GW["Capability Gateway (:7100)<br/>calc_pricing_plans · tax_and_promos · fx · customers"]
```

---

## How One Request Runs

1. **Discover (`discover`):** `agent-host` calls `codemode-worker` (`POST /mcp` `server/discover`), which turns `capability-gateway` schemas into `declare const codemode: { ... }` TypeScript types.
2. **Reason & Write Code (`agent`):** `ChatBedrockConverse` sends your prompt and the single `codemode_code` tool to Amazon Bedrock. The model reasons and emits an `async () => { ... }` function.
3. **Validate (`validate_code`):** Raw code is persisted to `code_artifacts` **before** static checks (`acorn` JS parse, 32 KB limit, disallowed API scan, allow-listed `codemode.*` check). Rejections loop back to `agent` (up to `maxCorrections`).
4. **Execute in V8 Isolate (`execute_tools`):** `agent-host` signs a 60 s HMAC `x-grant` token and sends the code to `workerd`. Inside the Dynamic Worker isolate, `codemode.*` calls cross Workers RPC to `capability-gateway` and return only a compact JSON summary.
5. **Synthesize & Audit (`respond -> finalize`):** Bedrock reads the bounded `<= 8 KB` sandbox output, writes the final answer, updates SQLite checkpoints, and appends a SHA-256 chained audit record.

---

## Workspace Structure

```text
CodeOnTheFly/
├── packages/
│   ├── shared/               # @codeonthefly/shared — Zod env config, contracts, HMAC grants, SHA-256 audit, redaction
│   ├── capability-gateway/   # @codeonthefly/capability-gateway — Streamable HTTP MCP server + sample tools
│   ├── codemode-worker/      # @codeonthefly/codemode-worker — Cloudflare workerd + Dynamic Worker LOADER sandbox
│   ├── agent-host/           # @codeonthefly/agent-host — LangGraph.js engine, Bedrock Converse, SQLite, SSE API, CLI
│   └── web-ui/               # @codeonthefly/web-ui — React + Vite + Nginx live LangGraph & sandbox inspector
├── Dockerfile                # Multi-stage runtime image for Node + workerd services
├── docker-compose.yml        # Full 4-service MVP stack (capability-gateway, codemode-worker, agent-host-api, web-ui)
├── .env.example              # Environment configuration template
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE                   # MIT License
```

---

## Quick Start

### Option 1: Docker Compose (Recommended)

1. Copy `.env.example` to `.env` and add your AWS Bedrock credentials and desired `MODEL_ID` / `AWS_REGION`:
   ```bash
   cp .env.example .env
   ```
2. Build and launch the full MVP stack (`capability-gateway`, `codemode-worker`, `agent-host-api`, and `web-ui`):
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:5173** to chat with the agent and watch every LangGraph step, Bedrock thought, generated JS artifact, and `workerd` V8 execution live.
3. **Open the UI** or CLI using the built-in **Pricing, Discount, Tax & Currency Calculator** (`calc_pricing_plans`, `calc_tax_and_promos`, `calc_fx_rates`, `calc_customer_accounts`):
   ```bash
   docker compose --profile cli run --rm agent-host-cli ask --verbose "Quote 140 Pro seats billed annually with STARTUP20 in India (INR) including 18% GST."
   ```

### Option 2: Local Development (Node.js `>= 22.15`)

```bash
# 1. Install dependencies & configure .env
npm install
cp .env.example .env

# 2. Build all TypeScript packages and Web UI
npm run build

# 3. Start each service in separate terminals
npm run dev:gateway   # Capability Gateway on :7100
npm run dev:worker    # Cloudflare Dynamic Worker (workerd) on :8787
npm run dev:api       # Agent Host HTTP/SSE API on :3001
npm run dev:ui        # React + Vite Web UI on :5173
```

Useful CLI commands:

```bash
npm run cli -- ask --verbose "Compare monthly bills across acme_corp, nova_labs, and fin_pulse in USD and INR."
npm run cli -- list
npm run cli -- history --thread <conversation_id>
npm run cli -- verify-audit
```

---

## Security & Trust Boundaries

| Boundary | Control |
|---|---|
| **Untrusted LLM JS (`workerd` V8 isolate)** | `globalOutbound: null` (blocks `fetch` / sockets), zero `fs` / `process` / `require` / env secrets, 30 s timeout, 20 RPC subcall cap, 24k-char truncation |
| **Capability Gateway (`:7100/mcp`)** | Origin guard, 256 KB streaming cap, constant-time Bearer auth (`timingSafeEqual`), 60 s HMAC `x-grant` verification, Zod validation, 72 h range & row/byte caps |
| **Host Validation & Persistence** | Code persisted **before** static `acorn` checks (`code_artifacts`), `audit_events` protected by append-only triggers + SHA-256 hash chain, secret redaction on logs/errors |

---

## Extending This Boilerplate

1. **Add custom tools:** Add Zod schemas and handlers in [`packages/capability-gateway/src/tools/`](packages/capability-gateway/src/tools/) and register them in `catalog.ts` and `GATEWAY_TOOL_ALLOWLIST`. `@cloudflare/codemode` automatically exposes them as typed `codemode.*` functions.
2. **Configure your Bedrock model:** Set `BEDROCK_MODEL_ID` (or `MODEL_ID`) and `AWS_REGION` in `.env` without changing graph code.
3. **Customize validation or run budgets:** Adjust static AST checks in [`packages/agent-host/src/code/validator.ts`](packages/agent-host/src/code/validator.ts) and limits in [`.env.example`](.env.example).

---

## Testing & Verification

All unit, contract, SQLite restart, real `workerd` isolation (`S-01`–`S-07`), and SSE end-to-end tests run offline with deterministic `BaseChatModel` doubles:

```bash
npm run typecheck
npm run lint
npm test
npm run test:coverage
```

Optional live test against Amazon Bedrock (requires `bedrock:InvokeModel` IAM access in `.env`):

```bash
RUN_LIVE_BEDROCK_TESTS=true npm run test:smoke
```

---

## Contributing, Security & License

- Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- For security reporting and trust boundaries, see [SECURITY.md](SECURITY.md).
- Licensed under the [MIT License](LICENSE).
