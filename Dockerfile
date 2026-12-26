# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ARG INSTALL_GEMINI_CLI=true

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

RUN if [ "$INSTALL_GEMINI_CLI" = "true" ]; then \
      npm install -g @google/gemini-cli && npm cache clean --force; \
    fi

COPY --from=builder /app/dist ./dist
COPY mod-bridge ./mod-bridge
COPY .env.example ./

RUN mkdir -p /app/data /app/data/.mc-auth-cache /home/node/.gemini \
  && chown -R node:node /app /home/node/.gemini

ENV NODE_ENV=production \
    DAEMON_HOST=0.0.0.0 \
    DAEMON_PORT=38475 \
    MOD_BRIDGE_HOST=0.0.0.0 \
    MOD_BRIDGE_PORT=38476 \
    MCP_HTTP_HOST=0.0.0.0 \
    MCP_HTTP_PORT=38477 \
    MCP_HTTP_SESSION_MODE=stateful \
    ACP_PERSIST_SESSION=true \
    ACP_SESSION_CWD=/app/data \
    ACP_SESSION_FILE=/app/data/.mc-acp-session.json \
    BOT_MEMORY_PATH=/app/data/memory.json \
    MC_PROFILES_FOLDER=/app/data/.mc-auth-cache

USER node

EXPOSE 38475 38476 38477

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const port = process.env.DAEMON_PORT || 38475; fetch('http://127.0.0.1:' + port + '/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/cli.js", "play", "--no-repl"]
