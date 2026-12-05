# Build context: repo root. Static build served by nginx (SPA fallback).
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

FROM nginx:alpine AS runtime
LABEL railcat.project=PROJECT
COPY apps/frontend/nginx.spa.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/frontend/dist /usr/share/nginx/html
EXPOSE 80
