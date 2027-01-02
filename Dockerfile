# LearnHarness cloud server (LH_CLOUD=1): one always-on server shared by
# your phone and PC. See docs/cloud-deploy.md for configuration.
#
#   docker build -t learnharness .
#   docker run -p 3000:3000 -v lh-data:/data --env-file cloud.env learnharness

# ─── Build: the same steps as the desktop release's server payload ─────────
# Node 26 matches CI; the session-query tool needs its node:sqlite authorizer.
FROM node:26-bookworm-slim AS build
WORKDIR /app
# The desktop shell's Electron binary is never used by the server.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run plugins:setup \
 && npm run build \
 && node scripts/build-server.mjs \
 && node scripts/build-frontdoor.mjs

# ─── Runtime ───────────────────────────────────────────────────────────────
FROM node:26-bookworm-slim
# Chromium runs the agent's interactive demos (found at /usr/bin/chromium).
# The Claude Code CLI is the optional "External CLI → Claude Code" provider.
ARG CLAUDE_CODE_VERSION=latest
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    LH_CLOUD=1 \
    LH_DATA_DIR=/data/data \
    LH_AUTH_FILE=/data/auth.json \
    HOME=/data/home \
    CHROME_PATH=/usr/bin/chromium

WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY docker/entrypoint.sh /usr/local/bin/lh-entrypoint
RUN chmod 0755 /usr/local/bin/lh-entrypoint

# Accounts (docs/accounts.md): frontdoor.mjs signs people in and runs server.js
# once per account. LH_ACCOUNTS=off runs server.js alone, single-user as before.
# Everything you create lives in /data: sessions, graph, settings, uploads,
# provider keys (auth.json) and the CLI's home folder. Mount a volume there
# and back it up. No VOLUME instruction: Railway rejects Dockerfiles with one.
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/login').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/lh-entrypoint"]
CMD ["node", "frontdoor.mjs"]
