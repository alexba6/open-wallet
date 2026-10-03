# ═══════════════════════════════════════════════════════════════════════════
#  API image (NestJS) — and its migrations.
#
#  One image, two entry points:
#    /app      the API, production dependencies only;
#    /migrate  the @open-wallet/db package with the Prisma CLI, for
#              `prisma migrate deploy`, run by an init container.
#  Same tag, so migrations and code cannot diverge.
#
#  Build context: the monorepo root, not this folder:
#    docker build -f apps/api/Dockerfile .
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
RUN pnpm install --offline --frozen-lockfile
# prisma.config.ts resolves DATABASE_URL as soon as it loads, even for a
# `prisma generate` that connects to nothing.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN pnpm turbo build --filter=@open-wallet/api...
# `pnpm deploy` copies each workspace package according to its `files` field,
# with its own dependencies only: no sources, no build tooling.
RUN pnpm --filter=@open-wallet/api deploy --legacy --prod /out/app \
 && pnpm --filter=@open-wallet/db deploy --legacy /out/migrate \
 && cp packages/db/prisma.config.ts /out/migrate/

# ── Runtime ───────────────────────────────────────────────────────────────
FROM node:24-alpine
ENV NODE_ENV=production TZ=Europe/Paris
WORKDIR /app
COPY --from=build --chown=node:node /out/app /app
COPY --from=build --chown=node:node /out/migrate /migrate
# Numeric user: Kubernetes can only check `runAsNonRoot` against a UID, not a
# name.
USER 1000
EXPOSE 3001
CMD ["node", "dist/main.js"]
