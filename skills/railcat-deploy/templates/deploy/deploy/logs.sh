#!/usr/bin/env bash
# Reads production logs through a log-only SSH key. Read-only; nothing is changed on the server.
# Usage: bash deploy/logs.sh status
#        bash deploy/logs.sh <SERVICES> [lines, default 200] [since, e.g. 30m, 2h]
# Server address and user: ~/.ssh/PROJECT-logs.conf. Key: ~/.ssh/PROJECT-logs. Neither is in the repo.
set -euo pipefail

conf=$HOME/.ssh/PROJECT-logs.conf
key=$HOME/.ssh/PROJECT-logs
request="$*"
allowed='^(status|(SERVICES)( [0-9]{1,4}( [0-9]{1,4}[smh])?)?)$'
if ! [[ $request =~ $allowed ]]; then
  echo "usage: bash deploy/logs.sh status | <SERVICES> [lines up to 2000] [since, e.g. 30m, 2h]" >&2
  exit 64
fi
if [ ! -f "$conf" ] || [ ! -f "$key" ]; then
  echo "logs: $conf or $key is missing: log access is not set up on this computer" >&2
  exit 78
fi
# -F: ~/.ssh/config is not read, because a key set there for every host would be tried as well
# and give more than the logs. IdentitiesOnly: the same for keys in ssh-agent.
exec ssh -F "$conf" -T -o BatchMode=yes -o ConnectTimeout=10 \
  -o IdentityFile="$key" -o IdentitiesOnly=yes -o PreferredAuthentications=publickey \
  -o ControlPath=none -o ClearAllForwardings=yes -o ForwardAgent=no -- PROJECT-logs "$request"
