# syntax=docker/dockerfile:1

FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/web-ui/package.json packages/web-ui/tsconfig.json packages/web-ui/vite.config.ts packages/web-ui/index.html ./packages/web-ui/
COPY packages/shared/package.json ./packages/shared/
COPY packages/capability-gateway/package.json ./packages/capability-gateway/
COPY packages/agent-host/package.json ./packages/agent-host/
COPY packages/codemode-worker/package.json ./packages/codemode-worker/

RUN npm ci

COPY packages/web-ui/src ./packages/web-ui/src
COPY packages/web-ui/public ./packages/web-ui/public

RUN npm --workspace=packages/web-ui run build

FROM nginx:1.27-alpine AS runtime

COPY packages/web-ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/packages/web-ui/dist /usr/share/nginx/html

EXPOSE 80
