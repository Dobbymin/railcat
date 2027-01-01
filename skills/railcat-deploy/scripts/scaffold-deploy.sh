#!/usr/bin/env bash
# Usage: scaffold-deploy.sh <on-merge|manual> [repo-dir]
# Tier 1: apps/backend is NestJS (with apps/frontend) or axum (apps/backend/Cargo.toml; frontend optional).
set -euo pipefail
trigger=$1 dir=${2:-.}
case $trigger in on-merge|manual) ;; *) echo "trigger must be on-merge|manual" >&2; exit 1;; esac
T="$(cd "$(dirname "$0")/../templates/deploy" && pwd)"
cd "$dir"
if [ -f apps/backend/Cargo.toml ]; then be=axum; else be=nest; fi
# with apps/desktop (Tauri, GPUI), apps/frontend is the desktop UI: only the server is deployed
if [ -d apps/frontend ] && [ ! -d apps/desktop ]; then has_fe=fe; else has_fe=nofe; fi
if [ $be = nest ] && { [ $has_fe = nofe ] || [ ! -d apps/backend ] || [ ! -f turbo.json ]; }; then
  echo "Tier 1 deploy needs a railcat monorepo with apps/frontend and apps/backend, or an axum backend. See railcat-deploy SKILL.md Tier 2." >&2
  exit 1
fi
if [ $has_fe = fe ]; then
  [ -f turbo.json ] || { echo "Tier 1 deploy needs turbo.json next to apps/frontend. See railcat-deploy SKILL.md Tier 2." >&2; exit 1; }
  if ! grep -q '"packageManager": *"bun@' package.json; then
    echo "Tier 1 deploy templates need \"packageManager\": \"bun@<version>\" in package.json. Keep the existing deploy files, or migrate the repo to bun first." >&2
    exit 1
  fi
fi
if [ $be = axum ] && ! grep -q '^channel *= *"[0-9]' rust-toolchain.toml 2>/dev/null; then
  echo "rust-toolchain.toml must pin channel to a version number: the Docker image tag comes from it." >&2
  exit 1
fi
if [ $has_fe = fe ]; then
  project=$(node -p 'require("./package.json").name')
else
  # same normalization as scaffold-axum.sh
  project=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-\n' '-')
  case $project in [a-z0-9]*) ;; *) echo "directory name gives an invalid Docker project name: $project. Rename the directory." >&2; exit 1;; esac
fi
fe=none port=
if [ $has_fe = fe ]; then
  if ls apps/frontend/next.config.* >/dev/null 2>&1; then fe=next port=3000; else fe=vite port=80; fi
fi

# A project may already deploy in its own way: write nothing over it.
targets="apps/backend/Dockerfile docker-compose.prod.yml nginx/templates/default.conf.template deploy/deploy.sh .github/workflows/deploy.yml .dockerignore .env.prod.example"
if [ $has_fe = fe ]; then targets="$targets apps/frontend/Dockerfile"; fi
if [ $fe = vite ]; then targets="$targets apps/frontend/nginx.spa.conf"; fi
taken=
for f in $targets; do if [ -e "$f" ] || [ -L "$f" ]; then taken="$taken $f"; fi; done
for d in apps apps/backend apps/frontend nginx nginx/templates deploy .github .github/workflows; do
  if [ -L "$d" ]; then taken="$taken $d"; fi
done
if [ -n "$taken" ]; then
  echo "Already there, nothing written:$taken. Keep the existing deployment, or move these files away first." >&2
  exit 1
fi

# Template lines ending in "#@nest|#@axum|#@fe|#@nofe" stay only for that setup.
if [ $be = nest ]; then other_be=axum; else other_be=nest; fi
if [ $has_fe = fe ]; then other_fe=nofe; else other_fe=fe; fi
render() {
  sed -E -e "/#@($other_be|$other_fe)\$/d" -e "s/[[:space:]]*#@($be|$has_fe)\$//" "$1" |
    sed -e "s/@PROJECT/@$project/g" -e "s/PROJECT/$project/g" -e "s/FRONTEND_PORT_VALUE/$port/g"
}
if [ $be = axum ]; then
  render "$T/axum.Dockerfile" > apps/backend/Dockerfile
else
  render "$T/backend.Dockerfile" > apps/backend/Dockerfile
fi
if [ $has_fe = fe ]; then
  render "$T/frontend/$fe.Dockerfile" > apps/frontend/Dockerfile
  if [ "$fe" = vite ]; then cp "$T/frontend/nginx.spa.conf" apps/frontend/nginx.spa.conf; fi
fi
render "$T/docker-compose.prod.yml" > docker-compose.prod.yml
mkdir -p nginx/templates deploy .github/workflows
render "$T/nginx/templates/default.conf.template" > nginx/templates/default.conf.template
render "$T/deploy/deploy.sh" > deploy/deploy.sh
chmod +x deploy/deploy.sh
render "$T/.dockerignore" > .dockerignore
render "$T/.env.prod.example" > .env.prod.example
if [ "$trigger" = manual ]; then
  # drop the push trigger: the "  push:" line and its indented children
  awk '/^  push:/ { skip = 1; next } skip && /^    / { next } { skip = 0; print }' \
    "$T/github/deploy.yml" > .github/workflows/deploy.yml
  if ! grep -q '^  workflow_dispatch:' .github/workflows/deploy.yml || grep -q '^  push:' .github/workflows/deploy.yml; then
    echo "Failed to strip push trigger from deploy.yml template" >&2; exit 1
  fi
else
  cp "$T/github/deploy.yml" .github/workflows/deploy.yml
fi
echo "scaffold-deploy: $project (backend=$be, frontend=$fe, trigger=$trigger)"
