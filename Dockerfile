# syntax=docker/dockerfile:1

FROM node:24-slim AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first for better layer caching
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/agent-host/package.json packages/agent-host/tsconfig.json ./packages/agent-host/

RUN npm ci

# Copy TypeScript sources and compile workspaces
COPY packages/shared/src ./packages/shared/src
COPY packages/agent-host/src ./packages/agent-host/src

RUN npm run build && npm prune --omit=dev

FROM node:24-slim AS runtime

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
COPY --from=builder --chown=node:node /app/packages/agent-host/package.json ./packages/agent-host/package.json
COPY --from=builder --chown=node:node /app/packages/agent-host/dist ./packages/agent-host/dist

USER node

VOLUME ["/app/data"]

ENTRYPOINT ["node", "packages/agent-host/dist/cli/index.js"]
CMD ["--help"]
