# Contributing to CodeOnTheFly

Thank you for your interest in contributing to **CodeOnTheFly**! We welcome bug fixes, documentation improvements, new MCP connectors, security tests, and architectural enhancements.

## Prerequisites

- **Node.js** `>= 22.15` (Node `24 LTS` recommended)
- **npm** `>= 10`
- **Docker** & **Docker Compose** (optional for local Node dev; required for containerized runs)
- **Python / C++ build tools** only if `better-sqlite3` needs to compile from source on your platform

## Getting Started

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/bhanushakya2004/CodeOnTheFly.git
   cd CodeOnTheFly
   ```
2. Install workspace dependencies:
   ```bash
   npm install
   ```
3. Copy the example environment file and configure your settings when running against Amazon Bedrock:
   ```bash
   cp .env.example .env
   ```
4. Verify everything compiles and passes tests:
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```

## Workspace Architecture

CodeOnTheFly is organized as an npm workspaces TypeScript monorepo:

- `packages/shared` (`@codeonthefly/shared`): Shared domain contracts, Zod configuration & envelope schemas, error taxonomy, structured logging, redaction, and crypto helpers.
- `packages/agent-host` (`@codeonthefly/agent-host`): LangGraph.js `StateGraph` orchestration, Bedrock model adapter factory, SQLite persistence (`checkpoints.db` & `harness.db`), and the CLI.

## Development Standards

- **TypeScript Strictness:** All packages compile with `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes` enabled.
- **Test-Driven Development:** Write unit or integration tests for new logic, edge cases, and failure classifications. Target `>= 80%` test coverage on harness code (`npm run test:coverage`).
- **Offline Deterministic Tests:** Unit and default integration tests must run without live AWS credentials using deterministic model test doubles. Live Bedrock smoke tests should be run via `npm run test:smoke` gated behind `RUN_LIVE_BEDROCK_TESTS=true`.
- **Fail-Closed & Least Privilege:** Validate untrusted inputs with Zod, never commit secrets or `.env` files, and never log credentials or raw datasets.
- **Clean Commits & PRs:** Ensure `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` pass before opening a pull request.

## Running with Docker

```bash
docker compose build
docker compose run --rm agent-host --help
```

See [README.md](README.md) for full CLI and Docker usage examples.
