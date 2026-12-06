# Build context: repo root. Runs `next start` on port 3000.
ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo

FROM base AS prune
COPY . .
RUN pnpm dlx turbo@^2 prune @PROJECT/frontend --docker

FROM base AS build
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY --from=prune /repo/out/full/ .
RUN pnpm exec turbo run build --filter=@PROJECT/frontend

FROM base AS runtime
LABEL railcat.project=PROJECT
ENV NODE_ENV=production
COPY --from=build /repo /repo
WORKDIR /repo/apps/frontend
EXPOSE 3000
CMD ["pnpm", "start", "-p", "3000"]
