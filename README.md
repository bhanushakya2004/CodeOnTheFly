<div align="center">

# CodeOnTheFly

**Open-source TypeScript Code Mode AI Agent MVP: deterministic multi-variable math, BigInt, and financial calculations executed at runtime inside Cloudflare Dynamic Workers (V8 isolates), orchestrated with LangGraph.js and Amazon Bedrock (`ChatBedrockConverse`).**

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

## Why CodeOnTheFly?

Large Language Models are strong at parsing messy natural-language word problems—extracting 10–20 variables, units, and constraints—but unreliable when chaining multi-step arithmetic, factorials (`1332!`), loan/EMI amortization, or currency rounding in token space.

**CodeOnTheFly** solves this by separating **language extraction** from **deterministic execution**:

1. **Extract Variables & Author JS (`packages/agent-host`):** Amazon Bedrock (`ChatBedrockConverse`) reads the user's natural-language problem, extracts all inputs into named variables, and writes a plain JavaScript `async () => { ... }` function via the single `codemode_code` tool.
2. **Static AST Safety Gate (`acorn`):** Every generated script is persisted to SQLite **before** validation (`code_artifacts`), parsed via `acorn`, checked against disallow rules (`fetch`, `eval`, `Function`, `process`, `require`, `import()`), and bounded with self-correction retries.
3. **Isolated Cloudflare Dynamic Worker (`packages/codemode-worker`):** Each script executes in a fresh `workerd` V8 isolate (`DynamicWorkerExecutor`, `globalOutbound: null`, zero secrets, zero filesystem, 15s default timeout) equipped with:
   - **Built-in `calc.*` deterministic math & financial toolkit:** `calc.factorial` (`BigInt`), `calc.bigAdd` / `bigSub` / `bigMul` / `bigDivDecimal` (exact quotient, remainder, scientific notation, and decimal digits), `calc.round` (half-away-from-zero), `calc.sum` (Kahan summation), `calc.pct`, `calc.compound`, `calc.emi`, `calc.npv`, `calc.irr`, `calc.cagr`, and `calc.convertUnits`.
   - **Safe serialization:** `BigInt`, `Infinity`, `NaN`, `Date`, `Map`, and `Set` normalize cleanly without JSON serialization crashes.
   - **Optional `codemode.*` RPC stubs:** When external pricing, tax, FX, or account tables are needed, the sandbox calls the policy-enforcing Capability Gateway over Workers RPC.
4. **Policy-Enforcing MCP Capability Gateway (`packages/capability-gateway`):** Enforces Origin guard, 256 KB streaming byte cap, constant-time Bearer `timingSafeEqual`, short-lived HMAC `x-grant` verification, Zod input validation, and uniform redacted response envelopes. Even when the gateway is omitted or offline, pure `calc.*` math discovery and execution continue to work seamlessly.
5. **Clean Verification UI (`packages/web-ui`):** Opens as a focused natural-language calculator + answer view with a **Verify Script** panel showing the 3-step pipeline (`Write JS` -> `AST Check` -> `V8 Isolate`), syntax-highlighted generated variables and formulas, deterministic V8 output, and an optional **Runtime & Audit** tab for LangGraph steps, token usage, Gateway RPC traces, and SHA-256 audit verification.

---

## Architecture

```mermaid
flowchart LR
  UI["React Web UI (:5173)<br/>Verify Script + Runtime/Audit"] -->|"POST /api/runs (SSE)"| HOST["Agent Host (:3001)<br/>LangGraph.js · acorn · SSE"]
  HOST -->|"Bedrock Converse (SigV4)"| BR["Amazon Bedrock<br/>ChatBedrockConverse"]
  HOST --- SQ[("SQLite (/app/data)<br/>checkpoints.db + harness.db")]
  HOST -->|"POST /mcp (Bearer + x-grant)"| CMW["Code Mode Worker (:8787)<br/>Cloudflare workerd + LOADER"]
  CMW -->|"DynamicWorkerExecutor<br/>globalOutbound: null"| SBX["Dynamic Worker V8 Isolate<br/>calc.* Math Toolkit + Zero Secrets"]
  SBX -. "optional codemode.* RPC" .-> CMW
  CMW -->|"POST /mcp (Bearer + x-grant)"| GW["Capability Gateway (:7100)<br/>Auth · Limits · Sample Financial APIs"]
```

---

## Example Use Cases

| Problem Class | Example Prompt | How V8 Computes It |
|---|---|---|
| **Multi-variable word problems** | *"500 km drive to Jaipur at 65 km/h, 20 km/L mileage, ₹2000 fuel @ ₹102/L, ₹650 meal + 1h break starting 8:00 AM..."* | Extracts named variables (`distanceKm`, `mileageKmPerL`, etc.), computes fuel consumed vs filled, total spend, and arrival time deterministically. |
| **Arbitrary-precision math** | *"(1332! + 92) / 99"* | Uses `calc.factorial(1332)` (`BigInt`) + `calc.bigDivDecimal(..., 99, 25)` to avoid `Infinity` overflow and return exact quotient, remainder (`92`), scientific notation, and decimals. |
| **Financial & loan modeling** | *"Compare ₹25L loan at 8.65% over 20y vs 15y + ₹3L prepayment at month 24"* | Runs `calc.emi` and exact monthly amortization loops inside V8 without token-math drift. |
| **Gateway-backed business logic** | *"Quote 140 Pro annual seats in India (INR) with STARTUP20, 11M API calls, 18% GST + Enterprise break-even"* | Calls `codemode.calc_pricing_plans`, `calc_tax_and_promos`, and `calc_fx_rates` over signed RPC and sweeps 100–300 seats in V8. |

---

## Workspace Structure

```text
CodeOnTheFly/
├── packages/
│   ├── shared/               # @codeonthefly/shared — Zod env config, contracts, HMAC grants, SHA-256 audit, redaction
│   ├── capability-gateway/   # @codeonthefly/capability-gateway — Streamable HTTP MCP server + sample financial/SaaS tools
│   ├── codemode-worker/      # @codeonthefly/codemode-worker — Cloudflare workerd + Dynamic Worker sandbox + calc.* prelude
│   ├── agent-host/           # @codeonthefly/agent-host — LangGraph.js 9-node engine, Bedrock Converse, SQLite, SSE API, CLI
│   └── web-ui/               # @codeonthefly/web-ui — React + Vite + Nginx calculator & script verification UI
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

1. Copy `.env.example` to `.env` and fill in your Amazon Bedrock credentials and `MODEL_ID` / `AWS_REGION`:
   ```bash
   cp .env.example .env
   ```
2. Build and start all services:
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:5173**, run a built-in example or type any multi-variable math/financial prompt, and verify the generated JS script and V8 output live.

Optional CLI inside Docker:
```bash
docker compose --profile cli run --rm agent-host-cli ask --verbose "What is (factorial(1332) + 92) / 99?"
```

### Option 2: Local Development (Node.js `>= 22.15`)

```bash
# 1. Install dependencies & configure .env
npm install
cp .env.example .env

# 2. Build all packages and Web UI
npm run build

# 3. Start services in separate terminals
npm run dev:gateway   # Optional Capability Gateway on :7100
npm run dev:worker    # Cloudflare Dynamic Worker (workerd) on :8787
npm run dev:api       # Agent Host HTTP/SSE API on :3001
npm run dev:ui        # React + Vite Web UI on :5173
```

Useful CLI commands:

```bash
npm run cli -- ask --verbose "Compare a 2500000 loan at 8.65% over 20 years vs 15 years."
npm run cli -- list
npm run cli -- history --thread <conversation_id>
npm run cli -- verify-audit
```

---

## Security & Trust Boundaries

| Boundary | Control |
|---|---|
| **Untrusted LLM JS (`workerd` V8 isolate)** | `globalOutbound: null` (blocks `fetch` / sockets), zero `fs` / `process` / `require` / env secrets, 15s default timeout (`SANDBOX_TIMEOUT_MS`), 20 RPC subcall cap, 24k-char truncation |
| **Capability Gateway (`:7100/mcp`)** | Origin guard, 256 KB streaming cap, constant-time Bearer auth (`timingSafeEqual`), 60s HMAC `x-grant` verification, Zod validation, row/byte caps |
| **Host Validation & Persistence** | Code persisted **before** static `acorn` checks (`code_artifacts`), `audit_events` protected by append-only triggers + SHA-256 hash chain, secret redaction on logs/errors |

---

## Testing & Verification

All unit, contract, SQLite restart, real `workerd` isolation (`S-01`–`S-07` + `calc.*` math tests), and SSE end-to-end tests run offline with deterministic `BaseChatModel` doubles:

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
