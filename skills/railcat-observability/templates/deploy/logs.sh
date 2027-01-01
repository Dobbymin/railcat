#!/usr/bin/env bash
# Reads production logs through a log-only SSH key. Read-only; nothing is changed on the server.
# Usage: bash deploy/logs.sh status
#        bash deploy/logs.sh <SERVICES> [lines, default 200] [since, e.g. 30m, 2h]
# The project must allow it: production_logs: true under observability: in .railcat/config.yaml of the default branch.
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

# Asked from origin each time: a branch cannot allow itself, and a permission that was taken away ends at once.
# The files here can only take the permission away.
# A linked worktree has no local.yaml of its own: the one of the main checkout counts too.
cd "$(dirname "$0")/.."
export GIT_TERMINAL_PROMPT=0
if ! head=$(git ls-remote origin HEAD | cut -f 1) || [ -z "$head" ] ||
  ! { git cat-file -e "$head^{commit}" 2>/dev/null || git fetch -q origin HEAD; }; then
  echo "logs: not allowed: the permission on the default branch of origin cannot be read" >&2
  exit 77
fi
main=$(git rev-parse --git-common-dir 2>/dev/null)/.. || main=.
committed=$(git show "$head:.railcat/config.yaml" 2>/dev/null | sed 's/#.*//' || true)
all=$committed$'\n'$(sed 's/#.*//' .railcat/config.yaml .railcat/local.yaml "$main/.railcat/local.yaml" 2>/dev/null || true)
# what is left of these keys after the allowed forms are taken out is a "false", or something unreadable
left=$(sed -E -e 's/(production_logs|observability):[[:space:]]+true([[:space:],}]|$)/\2/g' \
  -e 's/observability:[[:space:]]*(\{|$)/\1/g' <<< "$all")
if ! grep -Eq '(^|[{,[:space:]])production_logs:[[:space:]]+true([[:space:],}]|$)' <<< "$committed" ||
  grep -Eq 'production_logs|observability' <<< "$left"; then
  echo "logs: not allowed: .railcat/config.yaml on the default branch of origin needs observability: { production_logs: true }, and no .railcat file here may say otherwise" >&2
  exit 77
fi
if [ ! -f "$conf" ] || [ ! -f "$key" ]; then
  echo "logs: $conf or $key is missing: log access is not set up on this computer" >&2
  exit 78
fi
# -F: ~/.ssh/config is not read, because a key set there for every host would be tried as well
# and give more than the logs. IdentitiesOnly: the same for keys in ssh-agent.
exec ssh -F "$conf" -T -o BatchMode=yes -o ConnectTimeout=10 \
  -i "$key" -o IdentitiesOnly=yes -o PreferredAuthentications=publickey \
  -o ControlPath=none -o ClearAllForwardings=yes -o ForwardAgent=no -- PROJECT-logs "$request"
