# Build context: repo root. turbo prune keeps only this app and its workspace deps.
ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo

FROM base AS prune
COPY . .
RUN pnpm dlx turbo@^2 prune @PROJECT/backend --docker

FROM base AS build
COPY --from=prune /repo/out/json/ .
# postinstall (prisma generate) needs the schema, which arrives with full/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY --from=prune /repo/out/full/ .
RUN pnpm --filter @PROJECT/backend exec prisma generate \
 && pnpm exec turbo run build --filter=@PROJECT/backend
# prod-only node_modules (prisma CLI is a dependency for migrate deploy)
RUN pnpm --filter @PROJECT/backend deploy --prod --legacy --ignore-scripts /prod \
 && cp -R apps/backend/dist apps/backend/prisma apps/backend/prisma.config.ts /prod/

FROM node:${NODE_VERSION}-slim AS runtime
LABEL railcat.project=PROJECT
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /prod /app
EXPOSE 3000
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main.js"]
