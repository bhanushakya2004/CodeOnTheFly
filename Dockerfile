# syntax=docker/dockerfile:1

FROM node:24-slim AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/capability-gateway/package.json packages/capability-gateway/tsconfig.json ./packages/capability-gateway/
COPY packages/agent-host/package.json packages/agent-host/tsconfig.json ./packages/agent-host/
COPY packages/codemode-worker/package.json packages/codemode-worker/tsconfig.json ./packages/codemode-worker/
COPY packages/web-ui/package.json ./packages/web-ui/

RUN npm ci

COPY packages/shared/src ./packages/shared/src
COPY packages/capability-gateway/src ./packages/capability-gateway/src
COPY packages/agent-host/src ./packages/agent-host/src
COPY packages/codemode-worker/src ./packages/codemode-worker/src
COPY packages/codemode-worker/scripts ./packages/codemode-worker/scripts
COPY packages/codemode-worker/wrangler.jsonc ./packages/codemode-worker/wrangler.jsonc

RUN npx tsc -b && npm prune --omit=dev

FROM node:24-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    HARNESS_DATA_DIR=/app/data \
    HARNESS_DB_PATH=/app/data/harness.db \
    CHECKPOINTS_DB_PATH=/app/data/checkpoints.db

WORKDIR /app

RUN mkdir -p /app/data && chown -R node:node /app

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/capability-gateway/package.json ./packages/capability-gateway/package.json
COPY --from=builder --chown=node:node /app/packages/capability-gateway/dist ./packages/capability-gateway/dist
COPY --from=builder --chown=node:node /app/packages/agent-host/package.json ./packages/agent-host/package.json
COPY --from=builder --chown=node:node /app/packages/agent-host/dist ./packages/agent-host/dist
COPY --from=builder --chown=node:node /app/packages/codemode-worker ./packages/codemode-worker

USER node

VOLUME ["/app/data"]

ENTRYPOINT ["node", "packages/agent-host/dist/cli/index.js"]
CMD ["--help"]
