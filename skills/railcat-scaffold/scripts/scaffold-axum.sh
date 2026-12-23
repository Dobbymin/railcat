#!/usr/bin/env bash
# Usage: scaffold-axum.sh <vite|next|none> <four-layer|fsd> <target-dir>
# Rust base (scaffold-rust.sh) + axum server in apps/backend. vite|next adds bun workspaces + Turborepo
# with the frontend in apps/frontend; none has no Node files (the structure argument is unused).
set -euo pipefail
usage="usage: scaffold-axum.sh <vite|next|none> <four-layer|fsd> <target-dir>"
[ $# -eq 3 ] || { echo "$usage" >&2; exit 1; }
fe=$1 structure=$2 target=$3
case $fe in vite|next|none) ;; *) echo "$usage" >&2; exit 1;; esac
case $structure in four-layer|fsd) ;; *) echo "$usage" >&2; exit 1;; esac
D="$(cd "$(dirname "$0")" && pwd)"
T="$(cd "$D/../templates" && pwd)"
A="$T/rust/axum"
# check the JS tools before writing anything
if [ "$fe" != none ]; then
  for tool in bun node npm; do command -v "$tool" >/dev/null || { echo "$tool not found" >&2; exit 1; }; done
fi

# 1. Rust base (refuses a non-empty target), then the server
if [ "$fe" != none ]; then
  RAILCAT_MONOREPO=1 bash "$D/scaffold-rust.sh" "$target"
else
  bash "$D/scaffold-rust.sh" "$target"
fi
cd "$target"
project=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-\n' '-')
mkdir -p apps
cp -R "$A/backend" apps/backend
cp -R "$A/root/." .
cat "$A/AGENTS.railcat.md" >> AGENTS.md
sed -i.bak -e 's#^members = \["crates/\*"\]#members = ["crates/*", "apps/backend"]#' -e "/^app-core = /r $A/workspace-deps.toml" Cargo.toml
rm Cargo.toml.bak
cargo generate-lockfile
cargo fmt --all

# 2. frontend monorepo
if [ "$fe" != none ]; then
  cp "$T/monorepo/turbo.json" .
  # the frontend test reads files outside its package: without this, turbo replays a cached pass
  node -e 'const fs=require("fs"),c=JSON.parse(fs.readFileSync("turbo.json"));c.globalDependencies=["apps/backend/openapi.json","tools/openapi-types/package.json"];fs.writeFileSync("turbo.json",JSON.stringify(c,null,2)+"\n")'
  cat "$T/monorepo/.gitignore" >> .gitignore
  sed "s/@PROJECT/@$project/g" "$A/monorepo/AGENTS.md" >> AGENTS.md
  cp -R "$A/monorepo/tools" .
  sed -i.bak "s/@PROJECT/@$project/" tools/openapi-types/package.json && rm tools/openapi-types/package.json.bak
  [ -f package.json ] || echo '{}' > package.json
  npm pkg set name="$project" type=module packageManager="bun@$(bun -v)" \
    scripts.build="turbo run build" scripts.lint="turbo run lint" scripts.typecheck="turbo run typecheck" \
    scripts.test="turbo run test" scripts.e2e="turbo run e2e" scripts.e2e:install="turbo run e2e:install" \
    scripts.dev="turbo run dev" scripts.format="turbo run format" \
    scripts.openapi:types="bun run --cwd tools/openapi-types generate" \
    scripts.prepare="lefthook install || echo lefthook-not-installed"
  npm pkg set private=true workspaces='["apps/*","tools/*"]' \
    trustedDependencies='["esbuild","sharp","unrs-resolver","lefthook"]' --json
  bun add -d turbo lefthook
  lts=$(curl -fsSL https://nodejs.org/dist/index.json 2>/dev/null | python3 -c 'import json,sys; print(next(r["version"] for r in json.load(sys.stdin) if r["lts"]).lstrip("v").split(".")[0])' 2>/dev/null) || lts=$(node -p 'process.versions.node.split(".")[0]')
  echo "$lts" > .nvmrc

  RAILCAT_MONOREPO=1 bash "$D/scaffold-frontend.sh" "$fe" "$structure" apps/frontend
  (
    cd apps/frontend
    npm pkg set name="@$project/frontend" scripts.test="bun run --cwd ../../tools/openapi-types check:types && vitest run"
    mkdir -p src/shared/api
    cp "$A/monorepo/frontend/health.ts" "$A/monorepo/frontend/health.test.ts" src/shared/api/
    printf 'export * from "./health"\n' > src/shared/api/index.ts
    # generated file: prettier must not rewrite it, or the stale check fails
    printf '\nsrc/shared/api/schema.d.ts\n' >> .prettierignore
    # dev: the browser calls /api on the frontend origin, proxied to the axum server
    if [ "$fe" = vite ]; then
      sed -i.bak 's#^  plugins: \[react(), tailwindcss()\],#&\n  server: { proxy: { "/api": "http://localhost:3000" } },#' vite.config.ts && rm vite.config.ts.bak
      grep -q '"/api"' vite.config.ts || { echo "vite.config.ts: could not add the /api proxy" >&2; exit 1; }
    else
      node -e 'const fs=require("fs"),f=["next.config.mjs","next.config.ts","next.config.js"].find(fs.existsSync),s=fs.readFileSync(f,"utf8"),o=s.replace(/const nextConfig(: NextConfig)? = \{/,m=>m+`\n  rewrites: async () => [\n    { source: "/api/:path*", destination: "http://localhost:3000/api/:path*" },\n  ],`);if(o===s)throw new Error(f+": could not add the /api rewrite");fs.writeFileSync(f,o)'
      # the axum server owns port 3000
      node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync("package.json"));p.scripts.dev+=" --port 3001";fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")'
    fi
  )
  cat >> lefthook.yml <<YAML
    - name: frontend-oxlint
      root: apps/frontend/
      glob: "*.{js,jsx,ts,tsx}"
      run: bunx --no-install oxlint --max-warnings=0 {staged_files}
    - name: frontend-prettier
      root: apps/frontend/
      glob: "*.{js,jsx,ts,tsx,json,css,md}"
      run: bunx --no-install prettier --write {staged_files}
      stage_fixed: true
    - name: frontend-typecheck
      root: apps/frontend/
      glob: "*.{ts,tsx}"
      run: bun run typecheck
YAML

  bun install
  bun run openapi:types
  bun run build >/dev/null
  (cd apps/frontend && bunx --no-install prettier --write . >/dev/null)
  if git rev-parse --git-dir >/dev/null 2>&1; then
    bunx --no-install lefthook install || echo "WARN: lefthook hook not installed (core.hooksPath is set). See railcat-scaffold SKILL.md." >&2
  fi
fi
echo "scaffold-axum: $project (frontend=$fe) done in $PWD"
