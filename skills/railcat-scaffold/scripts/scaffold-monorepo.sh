#!/usr/bin/env bash
# Usage: scaffold-monorepo.sh <vite|next|none> <four-layer|fsd> <nestjs|none> <target-dir>
# Turborepo: root files → apps/frontend, apps/backend (app scripts in monorepo mode) → packages/shared.
set -euo pipefail
fe=$1 structure=$2 be=$3 target=$4
D="$(cd "$(dirname "$0")" && pwd)"
T="$(cd "$D/../templates" && pwd)"
mkdir -p "$target"; target="$(cd "$target" && pwd)"
if [ -n "$(ls -A "$target" | grep -vE '^(\.git|\.github|\.railcat|docs|README\.md|LICENSE|AGENTS\.md|CLAUDE\.md|\.gitignore)$' || true)" ]; then
  echo "target is not empty: $target" >&2; exit 1
fi
cd "$target"
project=$(basename "$target" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-\n' '-')

# 1. root
cp "$T/monorepo/turbo.json" .
cat "$T/monorepo/.gitignore" >> .gitignore
sed "s/@PROJECT/@$project/g" "$T/monorepo/AGENTS.md" >> AGENTS.md
[ -f CLAUDE.md ] || echo "@AGENTS.md" > CLAUDE.md
[ -f package.json ] || echo '{}' > package.json
npm pkg set name="$project" type=module packageManager="bun@$(bun -v)" \
  scripts.build="turbo run build" scripts.lint="turbo run lint" scripts.typecheck="turbo run typecheck" \
  scripts.test="turbo run test" scripts.e2e="turbo run e2e" scripts.e2e:install="turbo run e2e:install" \
  scripts.dev="turbo run dev" scripts.format="turbo run format" \
  scripts.prepare="lefthook install || echo lefthook-not-installed"
# bun runs dependency install scripts only for trustedDependencies (root package.json)
npm pkg set private=true workspaces='["apps/*","packages/*"]' \
  trustedDependencies='["esbuild","sharp","unrs-resolver","lefthook","prisma","@prisma/engines"]' --json
bun add -d turbo lefthook
lts=$(curl -fsSL https://nodejs.org/dist/index.json 2>/dev/null | python3 -c 'import json,sys; print(next(r["version"] for r in json.load(sys.stdin) if r["lts"]).lstrip("v").split(".")[0])' 2>/dev/null) || lts=$(node -p 'process.versions.node.split(".")[0]')
echo "$lts" > .nvmrc

# 2. packages/shared
cp -R "$T/monorepo/packages" .
sed -i.bak "s/@PROJECT/@$project/" packages/shared/package.json && rm packages/shared/package.json.bak
(cd packages/shared && bun add zod && bun add -d typescript)

# 3. apps (monorepo mode: no own lockfile/lefthook/.nvmrc)
hook_jobs() { # <app> <oxlint-glob> <prettier-glob>
  cat <<YAML
    - name: $1-oxlint
      root: apps/$1/
      glob: "$2"
      run: bunx --no-install oxlint --max-warnings=0 {staged_files}
    - name: $1-prettier
      root: apps/$1/
      glob: "$3"
      run: bunx --no-install prettier --write {staged_files}
      stage_fixed: true
    - name: $1-typecheck
      root: apps/$1/
      glob: "*.{ts,tsx}"
      run: bun run typecheck
YAML
}
printf '# Playwright e2e runs in CI only, never here.\npre-commit:\n  parallel: true\n  jobs:\n' > lefthook.yml
if [ "$fe" != none ]; then
  RAILCAT_MONOREPO=1 bash "$D/scaffold-frontend.sh" "$fe" "$structure" apps/frontend
  (cd apps/frontend && npm pkg set name="@$project/frontend")
  hook_jobs frontend "*.{js,jsx,ts,tsx}" "*.{js,jsx,ts,tsx,json,css,md}" >> lefthook.yml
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
if git rev-parse --git-dir >/dev/null 2>&1; then
  bunx --no-install lefthook install || echo "WARN: lefthook hook not installed (core.hooksPath is set). See railcat-scaffold SKILL.md." >&2
fi
echo "scaffold-monorepo: $project (frontend=$fe backend=$be) done in $target"
