# ═══════════════════════════════════════════════════════════════════════════
#  Web image (Next, `standalone` output).
#
#  In production, the ingress sends /api/* straight to Nest: the rewrite in
#  next.config.ts only serves development. Server rendering reaches the API
#  through API_ORIGIN, read at runtime.
#
#  Build context: the monorepo root, not this folder:
#    docker build -f apps/web/Dockerfile .
# ═══════════════════════════════════════════════════════════════════════════

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable

# ── Construction ──────────────────────────────────────────────────────────
FROM base AS build
WORKDIR /repo
# The store is filled from the lockfile alone: this layer is only replayed
# when dependencies change, not on every code change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --frozen-lockfile
COPY . .
# Flat node_modules: Next's file tracing follows pnpm's symbolic links poorly,
# and the standalone output started without @swc/helpers (MODULE_NOT_FOUND
# when launching server.js).
RUN pnpm install --offline --frozen-lockfile --config.node-linker=hoisted
ENV NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN pnpm turbo build --filter=@open-wallet/web...

# ── Runtime ───────────────────────────────────────────────────────────────
FROM node:24-alpine
ENV NODE_ENV=production TZ=Europe/Paris NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
# The standalone output of a monorepo reproduces the tree from the workspace
# root: the server is in apps/web/. Next does not copy static assets, they
# have to be placed alongside.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER 1000
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
