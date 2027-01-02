#!/usr/bin/env bash
# Usage: scaffold-frontend.sh <vite|next> <four-layer|fsd> <target-dir> [sqlite [login]]
# RAILCAT_MONOREPO=1: app only (no lockfile, lefthook, .nvmrc); the monorepo root owns those.
# Tier 1 frontend: official CLI (shadcn init → Vite/Next + Tailwind v4 + shadcn/ui) + railcat overlay.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
stack=$1 structure=$2 target=$3 db=${4:-} login=${5:-}
mono=${RAILCAT_MONOREPO:-}
case $db in ""|sqlite) ;; *) echo "database must be empty or sqlite" >&2; exit 1;; esac
case $login in ""|login) ;; *) echo "fifth argument must be empty or login" >&2; exit 1;; esac
if [ -n "$login" ] && [ "$db" != sqlite ]; then
  echo "login requires sqlite" >&2
  exit 1
fi
if [ -n "$db" ] && [ -n "$mono" ]; then
  echo "sqlite cannot be used with RAILCAT_MONOREPO" >&2
  exit 1
fi
case $stack in vite|next) ;; *) echo "stack must be vite|next" >&2; exit 1;; esac
case $structure in four-layer|fsd) ;; *) echo "structure must be four-layer|fsd" >&2; exit 1;; esac

T="$(cd "$(dirname "$0")/../templates/frontend" && pwd)"
mkdir -p "$target"; target="$(cd "$target" && pwd)"
require_empty_target "$target"
conventions=("$T/agents/docs/conventions/"*.md)
[ -n "$db" ] && conventions+=("$T/sqlite/agents/docs/conventions/database.md")
require_own_files "$target" "${conventions[@]##*/}"

# 1. official CLI into a temp dir, then copy without its .git / node_modules
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
(cd "$tmp" && CI=1 bunx shadcn@latest init -t "$stack" -n app -b radix -p nova --no-monorepo -y)
rm -rf "$tmp/app/.git" "$tmp/app/node_modules"
copy_generated "$tmp/app" "$target"
cd "$target"
[ -n "$mono" ] && rm -f bun.lock

# 2. move shadcn output into layers
if [ "$stack" = vite ]; then
  ui=src/components/ui; lib=src/lib; layer2=pages
  mkdir -p src/app/providers src/shared/ui src/shared/lib
  mv src/components/theme-provider.tsx src/app/providers/
  rm -f src/App.tsx
else
  ui=components/ui; lib=lib; layer2=views
  mkdir -p src/app/providers src/shared/ui src/shared/lib
  mv components/theme-provider.tsx src/app/providers/
  # Next keeps routes in root app/; layers live in src/, so "@/*" points to src
  node -e 'const f="tsconfig.json",fs=require("fs"),c=JSON.parse(fs.readFileSync(f));c.compilerOptions.paths={"@/*":["./src/*"]};fs.writeFileSync(f,JSON.stringify(c,null,2)+"\n")'
fi
mv "$ui"/* src/shared/ui/; mv "$lib"/utils.ts src/shared/lib/
rm -rf "$(dirname "$ui")" "$lib" hooks

# 3. overlay templates
cp -R "$T/common/." .
[ -z "$mono" ] && cp "$T/../git/lefthook.yml" .
cp -R "$T/$stack/." .
layers="\"app\", \"$layer2\", \"features\", \"shared\""
[ "$structure" = fsd ] && layers="\"app\", \"$layer2\", \"widgets\", \"features\", \"entities\", \"shared\""
sed "s/^const LAYERS = .*/const LAYERS = [$layers]/" "$T/structure/oxlint.boundaries.js" > oxlint.boundaries.js
for d in features $( [ "$structure" = fsd ] && echo widgets entities ); do mkdir -p "src/$d"; touch "src/$d/.gitkeep"; done
sed -i.bak 's#"src/index.css"#"'"$( [ "$stack" = vite ] && echo src/index.css || echo app/globals.css )"'"#' .prettierrc && rm .prettierrc.bak

# agent rules: keep any existing AGENTS.md (Next ships one) and append railcat rules
cat "$T/agents/AGENTS.railcat.md" >> AGENTS.md
[ -f CLAUDE.md ] || echo "@AGENTS.md" > CLAUDE.md
mkdir -p docs/conventions
if [ -n "$db" ]; then
  cp -R "$T/sqlite/common/." .
  cp -R "$T/sqlite/$stack/." .
  cat "$T/sqlite/agents/AGENTS.sqlite.md" >> AGENTS.md
fi
if [ -n "$login" ]; then
  cp -R "$T/login/common/." .
  cp -R "$T/login/$stack/." .
  if [ -d "$T/login/screens" ]; then cp -R "$T/login/screens/." "src/$layer2/"; fi
  if [ -f "$T/login/agents/AGENTS.login.md" ]; then cat "$T/login/agents/AGENTS.login.md" >> AGENTS.md; fi
fi
for f in "${conventions[@]}"; do sed "s/YYYY-MM-DD/$(date +%F)/" "$f" > "docs/conventions/$(basename "$f")"; done

# 4. dependencies and scripts
# bun runs dependency install scripts only for this list (it replaces bun's built-in one)
[ -z "$mono" ] && npm pkg set trustedDependencies='["esbuild","sharp","unrs-resolver","lefthook"]' --json
if [ "$stack" = vite ]; then bun add react-router; fi
# eslint → oxlint (typescript-eslint does not support TypeScript 7)
rm -f eslint.config.*
node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync("package.json"));for(const k of Object.keys(p.devDependencies||{}))if(/eslint|^globals$/.test(k))delete p.devDependencies[k];fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")'
bun add -d oxlint oxlint-tsgolint \
  @trivago/prettier-plugin-sort-imports vitest @playwright/test
npm pkg set scripts.lint="oxlint" scripts.test="vitest run" scripts.e2e="playwright test" scripts.e2e:install="playwright install --with-deps chromium" \
  scripts.format="prettier --write ."
if [ -z "$mono" ]; then
  bun add -d lefthook
  npm pkg set scripts.prepare="lefthook install || echo lefthook-not-installed" packageManager="bun@$(bun -v)"
fi
if [ "$stack" = vite ]; then npm pkg set scripts.typecheck="tsc -b"; else npm pkg set scripts.typecheck="tsc --noEmit"; fi

# 5. Node LTS pin, env, ignores
[ -z "$mono" ] && write_nvmrc
printf '\n# railcat\n.env.local\nplaywright-report/\ntest-results/\n' >> .gitignore

if [ -n "$db" ]; then
  npm pkg set trustedDependencies='["esbuild","sharp","unrs-resolver","lefthook","better-sqlite3","prisma","@prisma/engines"]' --json
  bun add prisma@7 @prisma/client@7 @prisma/adapter-better-sqlite3@7 zod
  dev=$(node -p 'require("./package.json").scripts.dev')
  if [ "$stack" = vite ]; then
    bun add --exact nitro@3.0.26123000
    start="node .output/server/index.mjs"
    node -e '
      const fs = require("node:fs"), file = "tsconfig.node.json"
      const input = fs.readFileSync(file, "utf8")
      const output = input.replace(/("include"\s*:\s*\[)/, `$1"server", "prisma.config.ts", `)
      if (input === output) throw new Error("Missing tsconfig.node.json include")
      fs.writeFileSync(file, output)'
  else
    start="next start"
    node -e '
      const fs = require("node:fs"), file = "tsconfig.json"
      const config = JSON.parse(fs.readFileSync(file))
      config.compilerOptions.allowImportingTsExtensions = true
      fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n")'
  fi
  npm pkg set scripts.postinstall="prisma generate" scripts.db:migrate="prisma migrate dev" \
    scripts.lint="oxlint && node scripts/check-db.mjs" \
    scripts.dev="prisma migrate deploy && $dev" scripts.start="prisma migrate deploy && $start"
  printf '.output/\nserver/db/generated/\ndata/*\n!data/.gitkeep\n' >> .gitignore
  printf '\n.output/\nserver/db/generated/\ndata/\n' >> .prettierignore
fi

if [ -n "$login" ]; then
  bun add better-auth@~1.7.32
  bunx shadcn@latest add input field -y
  (umask 077; touch .env.local)
  chmod 600 .env.local
  if ! grep -Eq '^[[:space:]]*(export[[:space:]]+)?BETTER_AUTH_SECRET[[:space:]]*=' .env.local; then
    secret=$(openssl rand -hex 32)
    printf '\nBETTER_AUTH_SECRET=%s\n' "$secret" >> .env.local
  fi
  printf '\n# openssl rand -hex 32\nBETTER_AUTH_SECRET=\n' >> .env.example
fi

[ -z "$mono" ] && bun install
[ -n "$db" ] && bunx --no-install prisma generate
format_generated
[ -z "$mono" ] && install_git_hook
echo "scaffold-frontend: $stack $structure done in $target"
