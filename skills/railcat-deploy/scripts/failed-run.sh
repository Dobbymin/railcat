#!/usr/bin/env bash
# The log of a failed deploy run without the output of the containers, which is production data.
# Usage: failed-run.sh <run id>
# deploy.sh prints that output after "health check failed". From there on only its own result lines are shown.
set -euo pipefail
[[ ${1:-} =~ ^[0-9]+$ ]] || { echo "usage: failed-run.sh <run id>" >&2; exit 64; }
# each line is: job <tab> step <tab> time <space> text
gh run view "$1" --log-failed | awk '
  { text = $0; sub(/^[^\t]*\t[^\t]*\t[^ ]* /, "", text) }
  hidden && text !~ /^(rollback: |##\[error\])/ { n++; next }
  { print }
  text ~ /^deploy: health check failed/ { hidden = 1 }
  END { if (n) print n " lines hidden: container output needs production_logs: true (railcat-observability)" }'
