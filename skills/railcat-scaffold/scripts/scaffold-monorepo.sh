#!/usr/bin/env bash
# Usage: scaffold-monorepo.sh <vite|next|none> <four-layer|fsd> <nestjs|none> <target-dir>
# Turborepo: root files → apps/frontend, apps/backend (app scripts in monorepo mode) → packages/shared.
set -euo pipefail
fe=$1 structure=$2 be=$3 target=$4
D="$(cd "$(dirname "$0")" && pwd)"
. "$D/lib.sh"
T="$(cd "$D/../templates" && pwd)"
mkdir -p "$target"; target="$(cd "$target" && pwd)"
require_empty_target "$target"
require_own_files "$target"
cd "$target"
project=$(project_name "$target")

# 1. root
sed "s/@PROJECT/@$project/g" "$T/monorepo/AGENTS.md" >> AGENTS.md
[ -f CLAUDE.md ] || echo "@AGENTS.md" > CLAUDE.md
write_monorepo_root "$T" "$project" '["apps/*","packages/*"]' \
  '["esbuild","sharp","unrs-resolver","lefthook","prisma","@prisma/engines"]'

# 2. packages/shared
cp -R "$T/monorepo/packages" .
sed -i.bak "s/@PROJECT/@$project/" packages/shared/package.json && rm packages/shared/package.json.bak
(cd packages/shared && bun add zod && bun add -d typescript)

# 3. apps (monorepo mode: no own lockfile/lefthook/.nvmrc)
printf '# Playwright e2e runs in CI only, never here.\npre-commit:\n  parallel: true\n  jobs:\n' > lefthook.yml
if [ "$fe" != none ]; then
  RAILCAT_MONOREPO=1 bash "$D/scaffold-frontend.sh" "$fe" "$structure" apps/frontend
  (cd apps/frontend && npm pkg set name="@$project/frontend")
  frontend_hook_jobs >> lefthook.yml
fi
if [ "$be" != none ]; then
  RAILCAT_MONOREPO=1 bash "$D/scaffold-backend.sh" apps/backend
  (cd apps/backend && npm pkg set name="@$project/backend")
  hook_jobs backend "*.ts" "*.{ts,json,md}" >> lefthook.yml
fi

# 4. shared schema wiring: backend produces, frontend consumes
if [ "$be" != none ]; then
  (cd apps/backend && bun add "@$project/shared@workspace:*")
  sed -i.bak -e "s#^import { PrismaService }#import type { HealthResponse } from \"@$project/shared\"\n\nimport { PrismaService }#" \
    -e 's#  async check() {#  async check(): Promise<HealthResponse> {#' -e 's# as const }# }#' apps/backend/src/modules/health/health.service.ts
  rm apps/backend/src/modules/health/health.service.ts.bak
fi
if [ "$fe" != none ]; then
  (cd apps/frontend && bun add "@$project/shared@workspace:*")
  mkdir -p apps/frontend/src/shared/api
  sed "s/@PROJECT/@$project/g" "$T/monorepo/frontend/health.ts" > apps/frontend/src/shared/api/health.ts
  sed "s/@PROJECT/@$project/g" "$T/monorepo/frontend/health.test.ts" > apps/frontend/src/shared/api/health.test.ts
  echo 'export * from "./health"' > apps/frontend/src/shared/api/index.ts
fi

bun install
bun run build >/dev/null
for app in apps/*/; do (cd "$app" && bunx --no-install prettier --write . >/dev/null); done
install_git_hook
echo "scaffold-monorepo: $project (frontend=$fe backend=$be) done in $target"
