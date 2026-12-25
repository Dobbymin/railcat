#!/usr/bin/env bash
# Runs on the server as the forced command of a read-only SSH key. Installed as /usr/local/bin/PROJECT-logs.
# Whatever the client sends is only matched against the pattern below, never executed.
set -euo pipefail

request=${SSH_ORIGINAL_COMMAND:-}
if ! [[ $request =~ ^(status|(SERVICES)( [0-9]{1,4}( [0-9]{1,4}[smh])?)?)$ ]]; then
  echo "usage: status | <SERVICES> [lines up to 2000] [since, e.g. 30m, 2h]" >&2
  exit 64
fi
read -r service lines since <<< "$request"

find_containers() {
  docker ps -a --filter "label=com.docker.compose.project=PROJECT" \
    --filter "label=com.docker.compose.oneoff=False" "$@"
}

if [ "$service" = status ]; then
  find_containers --format '{{.Label "com.docker.compose.service"}}  {{.Status}}'
  exit 0
fi

container=$(find_containers --filter "label=com.docker.compose.service=$service" --format '{{.ID}}' | head -n 1)
[ -n "$container" ] || { echo "no container for $service" >&2; exit 1; }

lines=$((10#${lines:-200}))
[ "$lines" -le 2000 ] || lines=2000
args=(--timestamps --tail "$lines")
[ -z "${since:-}" ] || args+=(--since "$since")

# Best effort: masks common secrets and email addresses. The app itself MUST NOT log them.
docker logs "${args[@]}" "$container" 2>&1 | cut -c 1-4000 | sed -E \
  -e 's#([a-z][a-z0-9+.-]*://)[^/@[:space:]]*:[^@[:space:]]*@#\1[masked]@#Ig' \
  -e 's#\b(bearer|basic)[[:space:]]+[a-z0-9._~+/=-]+#\1 [masked]#Ig' \
  -e 's#\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*)?#[masked]#g' \
  -e 's#((set-)?cookie\\?["'\'']?[[:space:]]*[:=]).*#\1 [masked]#I' \
  -e 's#((password|passwd|secret|token|api[_-]?key|authorization)[a-z0-9_-]*\\?["'\'']?[[:space:]]*[:=][[:space:]]*)(\\?"[^"]*"|'\''[^'\'']*'\''|[^][:space:],;&}"'\'']+)#\1[masked]#Ig' \
  -e 's#[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+#[email]#Ig'
