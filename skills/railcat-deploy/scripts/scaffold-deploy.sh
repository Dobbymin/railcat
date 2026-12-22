#!/usr/bin/env bash
# Usage: scaffold-deploy.sh <on-merge|manual> [repo-dir]
# Tier 1: railcat Turborepo monorepo with apps/frontend (Vite or Next) and apps/backend (NestJS).
set -euo pipefail
trigger=$1 dir=${2:-.}
case $trigger in on-merge|manual) ;; *) echo "trigger must be on-merge|manual" >&2; exit 1;; esac
T="$(cd "$(dirname "$0")/../templates/deploy" && pwd)"
cd "$dir"
if [ ! -d apps/frontend ] || [ ! -d apps/backend ] || [ ! -f turbo.json ]; then
  echo "Tier 1 deploy needs a railcat monorepo with apps/frontend and apps/backend. See railcat-deploy SKILL.md Tier 2." >&2
  exit 1
fi
if ! grep -q '"packageManager": *"bun@' package.json; then
  echo "Tier 1 deploy templates need \"packageManager\": \"bun@<version>\" in package.json. Keep the existing deploy files, or migrate the repo to bun first." >&2
  exit 1
fi
project=$(node -p 'require("./package.json").name')
if ls apps/frontend/next.config.* >/dev/null 2>&1; then fe=next port=3000; else fe=vite port=80; fi

sub() { sed -e "s/@PROJECT/@$project/g" -e "s/PROJECT/$project/g" -e "s/FRONTEND_PORT_VALUE/$port/g" "$1"; }
sub "$T/backend.Dockerfile" > apps/backend/Dockerfile
sub "$T/frontend/$fe.Dockerfile" > apps/frontend/Dockerfile
if [ "$fe" = vite ]; then cp "$T/frontend/nginx.spa.conf" apps/frontend/nginx.spa.conf; fi
sub "$T/docker-compose.prod.yml" > docker-compose.prod.yml
mkdir -p nginx/templates deploy .github/workflows
cp "$T/nginx/templates/default.conf.template" nginx/templates/
sub "$T/deploy/deploy.sh" > deploy/deploy.sh
chmod +x deploy/deploy.sh
cp "$T/.dockerignore" "$T/.env.prod.example" .
if [ "$trigger" = manual ]; then
  node -e '
    const fs = require("fs");
    const src = fs.readFileSync(process.argv[1], "utf8");
    const out = src.replace(/^  push:\r?\n(?:    .*\r?\n)*/m, "");
    if (!/^\s*workflow_dispatch:/m.test(out) || /^\s*push:/m.test(out)) {
      console.error("Failed to strip push trigger from deploy.yml template");
      process.exit(1);
    }
    fs.writeFileSync(process.argv[2], out);
  ' "$T/github/deploy.yml" .github/workflows/deploy.yml
else
  cp "$T/github/deploy.yml" .github/workflows/deploy.yml
fi
echo "scaffold-deploy: $project (frontend=$fe, trigger=$trigger)"
