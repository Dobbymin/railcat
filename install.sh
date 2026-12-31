#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-} == --engine ]]; then
  shift
  exec bash "$(dirname "$0")/scripts/install-engine.sh" "$@"
fi
exec node "$(cd "$(dirname "$0")" && pwd)/scripts/install.mjs" "$@"
