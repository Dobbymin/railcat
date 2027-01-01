#!/usr/bin/env bash
# Runs on the server as the forced command of a read-only SSH key. Installed as /usr/local/bin/PROJECT-logs.
# Whatever the client sends is only matched against the pattern below, never executed.
set -euo pipefail
# the client can send LC_*; in C, sed also handles bytes that are not valid text
export LC_ALL=C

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
# mask runs before cut, so a secret is never cut before its closing quote. \x27 is a single quote.
mask() {
  local sep='(\\?["\x27]?[[:space:]]*[:=]|\\?["\x27][[:space:]]*,)[[:space:]]*'
  local assign='\\?["\x27]?[[:space:]]*[:=][[:space:]]*'
  # "..." and '...' with escapes, and \"...\" inside an escaped JSON string
  local quoted='"([^"\\]|\\.)*"?|\x27([^\x27\\]|\\.)*\x27?|\\"([^"\\]|\\\\(\\.|.))*(\\")?'
  local list='\[[^]]*\]?'
  local bare='[^][:space:],;&}"\x27\\[][^[:space:],;&}"\x27]*'
  # \x01 keeps names like TokenExpiredError: out of the token rule. Bearer/Basic come first:
  # the token rule would take only the word "Bearer". \x02 stands for [masked] until the end,
  # because its "]" would close a list too early.
  sed -E \
    -e 's#(Error):#\1\x01:#g' \
    -e 's#\bbearer[[:space:]]+[a-z0-9._~+/=-]+#Bearer \x02#Ig' \
    -e 's#\bbasic[[:space:]]+[a-z0-9+/=]{8,}#Basic \x02#Ig' \
    -e "s#((authorization|cookie)$sep)($quoted|$list)#\1[masked]#Ig" \
    -e "s#((authorization|cookie)$sep)[^][:space:]\"\x27\\\\[].*#\1[masked]#I" \
    -e "s#((password|passwd|passphrase|secret|token|(api|access|private)[_-]?key)[a-z0-9_-]*$assign)((Some\()?($quoted)|$list|$bare)#\1[masked]#Ig" \
    -e "s#((^|[^a-z])(pass|pwd)$assign)((Some\()?($quoted)|$bare)#\1[masked]#Ig" \
    -e 's#([a-z][a-z0-9+.-]*://)[^/@[:space:]"\x27]*:[^@[:space:]"\x27]*@#\1[masked]@#Ig' \
    -e 's#\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*)?#[masked]#g' \
    -e 's#\b((AKIA|ASIA)[A-Z0-9]{16}|(gh[pousr]_|github_pat_|[sr]k_(live|test)_|sk-|xox[a-z]-)[A-Za-z0-9_-]{10,})#[masked]#g' \
    -e 's#[a-z0-9._%+-]+@([a-z0-9-]+\.)+[a-z]{2,}#[email]#Ig' \
    -e 's#\x01##g' \
    -e 's#\x02#[masked]#g'
}

docker logs "${args[@]}" "$container" 2>&1 | mask | cut -c 1-4000
