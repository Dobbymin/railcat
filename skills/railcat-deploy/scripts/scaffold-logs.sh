#!/usr/bin/env bash
# Usage: scaffold-logs.sh [repo-dir]
# Adds read-only access to the production logs. Needs the files of scaffold-deploy.sh.
set -euo pipefail
T="$(cd "$(dirname "$0")/../templates/deploy" && pwd)"
cd "${1:-.}"
compose=docker-compose.prod.yml
[ -f "$compose" ] || { echo "$compose not found: set up the deploy first (railcat-deploy SKILL.md section 2)" >&2; exit 1; }
project=$(sed -n 's/^name: *//p' "$compose" | sed -e 's/ #.*//' | tr -d "\"'[:space:]")
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { echo "$compose has no valid top-level name" >&2; exit 1; }
services='backend|nginx'
if grep -q '^  frontend:' "$compose"; then services='backend|frontend|nginx'; fi

# a symlink would send the write outside the repo; an existing file may hold the user's edits
for p in deploy deploy/logs.sh deploy/logs-server.sh AGENTS.md; do
  [ ! -L "$p" ] || { echo "$p is a symlink: nothing written" >&2; exit 1; }
done
for p in deploy/logs.sh deploy/logs-server.sh; do
  [ ! -e "$p" ] || { echo "$p already exists: nothing written" >&2; exit 1; }
done

render() { sed -e "s/SERVICES/$services/g" -e "s/PROJECT/$project/g" "$1"; }
mkdir -p deploy
for f in logs.sh logs-server.sh; do
  render "$T/deploy/$f" > "deploy/$f"
  chmod +x "deploy/$f"
done
if ! grep -qs 'BEGIN:railcat-ops' AGENTS.md; then render "$T/AGENTS.ops.md" >> AGENTS.md; fi
echo "scaffold-logs: $project (services=$services)"
