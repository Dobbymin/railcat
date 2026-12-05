#!/usr/bin/env bash
# Usage: scaffold-backend.sh <target-dir>
# RAILCAT_MONOREPO=1: app only (no lockfile, workspace file, lefthook, .nvmrc); the monorepo root owns those.
# Tier 1 backend: official CLI (nest new) + railcat overlay (feature-module, PostgreSQL + Prisma, eslint boundaries).
set -euo pipefail
target=$1
mono=${RAILCAT_MONOREPO:-}
T="$(cd "$(dirname "$0")/../../../templates" && pwd)"
mkdir -p "$target"; target="$(cd "$target" && pwd)"
if [ -n "$(ls -A "$target" | grep -vE '^(\.git|\.github|\.railcat|docs|README\.md|LICENSE|AGENTS\.md|CLAUDE\.md|\.gitignore)$' || true)" ]; then
  echo "target is not empty: $target" >&2; exit 1
fi

# 1. official CLI into a temp dir (ESM + Vitest defaults), copy without .git / node_modules
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
(cd "$tmp" && pnpm dlx @nestjs/cli@latest new app --package-manager pnpm --skip-git --skip-install \
  --no-observe --skip-skills --no-interactive)
rm -rf "$tmp/app/node_modules"
[ -f "$target/README.md" ] && rm -f "$tmp/app/README.md"
cp -R "$tmp/app/." "$target/"
cd "$target"

# 2. replace the sample app with the railcat structure; oxlint → eslint (boundaries)
rm -f src/app.controller.ts src/app.controller.spec.ts src/app.service.ts test/app.e2e-spec.ts .oxlintrc.json
rsync -a --exclude agents "$T/backend/nest/" .
[ -z "$mono" ] && cp "$T/git/lefthook.yml" .
cat "$T/backend/nest/agents/AGENTS.railcat.md" >> AGENTS.md
[ -f CLAUDE.md ] || echo "@AGENTS.md" > CLAUDE.md
mkdir -p docs/conventions
sed "s/YYYY-MM-DD/$(date +%F)/" "$T/backend/nest/agents/docs/conventions/nestjs.md" > docs/conventions/nestjs.md

# 3. dependencies and scripts (pnpm 11+ blocks build scripts unless allowed)
[ -z "$mono" ] && printf 'allowBuilds:\n  lefthook: true\n  prisma: true\n  "@prisma/engines": true\n' >> pnpm-workspace.yaml
pnpm remove oxlint oxlint-tsgolint >/dev/null 2>&1 || npm pkg delete devDependencies.oxlint devDependencies.oxlint-tsgolint
pnpm add @nestjs/config zod @prisma/client@7 @prisma/adapter-pg@7 prisma@7  # prisma CLI is a runtime dep: the container runs `prisma migrate deploy`
pnpm add -D eslint @eslint/js typescript-eslint globals eslint-plugin-boundaries \
  eslint-import-resolver-typescript @trivago/prettier-plugin-sort-imports
npm pkg set scripts.lint="eslint ." scripts.typecheck="tsc --noEmit" scripts.e2e="vitest run --config ./vitest.config.e2e.ts" \
  scripts.postinstall="prisma generate" scripts.format="prettier --write ."
if [ -z "$mono" ]; then
  pnpm add -D lefthook
  npm pkg set scripts.prepare="lefthook install || echo lefthook-not-installed" packageManager="pnpm@$(pnpm -v)"
fi
npm pkg delete scripts.test:e2e scripts.deploy

# 4. Node LTS pin, ignores
lts=$(curl -fsSL https://nodejs.org/dist/index.json 2>/dev/null | python3 -c 'import json,sys; print(next(r["version"] for r in json.load(sys.stdin) if r["lts"]).lstrip("v").split(".")[0])' 2>/dev/null) || lts=$(node -p 'process.versions.node.split(".")[0]')
[ -z "$mono" ] && echo "$lts" > .nvmrc
printf 'node_modules/\ndist/\ncoverage/\n.env\n.env.local\nsrc/core/database/generated/\n*.tsbuildinfo\n' >> .gitignore

[ -z "$mono" ] && pnpm install
pnpm exec prisma generate  # postinstall is skipped when install is a no-op
pnpm exec prettier --write . >/dev/null
if [ -z "$mono" ] && git rev-parse --git-dir >/dev/null 2>&1; then
  pnpm exec lefthook install || echo "WARN: lefthook hook not installed (core.hooksPath is set). See railcat-scaffold SKILL.md." >&2
fi
echo "scaffold-backend: nest done in $target"
