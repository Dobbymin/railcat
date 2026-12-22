# Build context: repo root. turbo prune keeps only this app and its workspace deps.
ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-slim AS base
ARG BUN_VERSION
RUN npm install -g bun@${BUN_VERSION}
WORKDIR /repo

FROM base AS prune
COPY . .
RUN bunx turbo@^2 prune @PROJECT/backend --docker

FROM base AS build
COPY --from=prune /repo/out/json/ .
# postinstall (prisma generate) needs the schema, which arrives with full/
RUN bun install --frozen-lockfile --ignore-scripts
COPY --from=prune /repo/out/full/ .
RUN (cd apps/backend && bunx --no-install prisma generate) \
 && bunx --no-install turbo run build --filter=@PROJECT/backend

# prod-only node_modules (prisma CLI is a dependency for migrate deploy).
# Workspace packages are symlinks, so the runtime keeps the repo layout.
FROM base AS prod
COPY --from=prune /repo/out/json/ .
RUN bun install --production --frozen-lockfile --ignore-scripts
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/apps/backend/dist apps/backend/dist
COPY --from=build /repo/apps/backend/prisma apps/backend/prisma
COPY --from=build /repo/apps/backend/prisma.config.ts apps/backend/

FROM node:${NODE_VERSION}-slim AS runtime
LABEL railcat.project=PROJECT
ENV NODE_ENV=production
COPY --from=prod /repo /repo
WORKDIR /repo/apps/backend
EXPOSE 3000
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main.js"]
