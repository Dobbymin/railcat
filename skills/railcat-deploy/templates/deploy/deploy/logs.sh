#!/usr/bin/env bash
# Reads production logs through a log-only SSH key. Read-only; nothing is changed on the server.
# Usage: bash deploy/logs.sh status
#        bash deploy/logs.sh <SERVICES> [lines, default 200] [since, e.g. 30m, 2h]
# The host PROJECT-logs (address, user, key) is defined in ~/.ssh/config, never in the repo.
set -euo pipefail

host=PROJECT-logs
if [ "$(ssh -T -G "$host" | sed -n 's/^hostname //p')" = "$host" ]; then
  echo "logs: host $host is not in ~/.ssh/config on this computer" >&2
  exit 78
fi
# ControlPath=none: a shared connection opened with another key would skip the log-only restriction
exec ssh -T -o BatchMode=yes -o ConnectTimeout=10 -o IdentitiesOnly=yes -o ControlPath=none \
  -o ClearAllForwardings=yes -o ForwardAgent=no "$host" "$*"
