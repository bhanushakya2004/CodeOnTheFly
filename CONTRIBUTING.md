# Contributing to CodeOnTheFly

Thank you for contributing to **CodeOnTheFly**! This repository is an open-source TypeScript boilerplate for Code Mode AI agents powered by **LangGraph.js**, **Amazon Bedrock (`@langchain/aws`)**, **Model Context Protocol (MCP)**, and **Cloudflare Dynamic Workers**.

## Prerequisites

- **Node.js** `>= 22.15` (`Node 24 LTS` recommended)
- **npm** `>= 10`
- **Docker** & **Docker Compose** (for running the containerized Gateway + Worker + Agent Host + Web UI stack)

## Local Development

```bash
git clone https://github.com/bhanushakya2004/CodeOnTheFly.git
cd CodeOnTheFly
npm install
cp .env.example .env

npm run typecheck
npm run lint
npm test
npm run build
```

## Workspace Packages

- `packages/shared`: Shared domain contracts, Zod env config, HMAC grant signing, SHA-256 audit hash chaining, secret redaction, and structured JSON logging.
- `packages/capability-gateway`: Minimal Streamable HTTP MCP Capability Gateway with ordered middleware and pluggable tools.
- `packages/codemode-worker`: Cloudflare Worker running untrusted LLM-generated JavaScript inside `workerd` Dynamic Worker V8 isolates (`globalOutbound: null`, zero secrets).
- `packages/agent-host`: LangGraph.js orchestration, Amazon Bedrock Converse model factory, `acorn` AST code validator, SQLite persistence (`checkpoints.db` & `harness.db`), HTTP/SSE server, and CLI.
- `packages/web-ui`: React + Vite live SSE execution inspector UI.

## Contribution Guidelines

- **TypeScript Strictness:** Keep `npm run typecheck`, `npm run lint`, and `npm run build` green.
- **Offline Deterministic Tests:** Default unit, contract, `workerd` sandbox, and integration tests must run offline without external AWS credentials (`>= 80%` coverage target). Gate live Bedrock smoke checks behind `RUN_LIVE_BEDROCK_TESTS=true`.
- **Security Hygiene:** Never commit `.env`, AWS keys, or SQLite `.db` files, and always validate untrusted inputs/outputs at trust boundaries.
