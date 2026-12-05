#!/usr/bin/env bash
# Self-test for guard-bash.sh. Run: bash hooks/scripts/guard-bash.test.sh
guard="$(cd "$(dirname "$0")" && pwd)/guard-bash.sh"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp" && git init -q -b main && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
fail=0
check() { # expected-exit branch command
  git switch -q "$2" 2>/dev/null || git switch -q -c "$2"
  printf '{"tool_input":{"command":%s}}' "$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$3")" | bash "$guard" 2>/dev/null
  got=$?; [ "$got" = "$1" ] || { echo "FAIL [$2] $3 → $got (want $1)"; fail=1; }
}
check 2 main 'git commit -m x'
check 2 main 'git push'
check 2 feat/1-x 'git push origin main'
check 2 feat/1-x 'git push origin HEAD:main'
check 2 feat/1-x 'git push origin +main'
check 2 feat/1-x 'git push origin HEAD:refs/heads/main'
check 2 feat/1-x 'git commit -n -m x'
check 2 feat/1-x 'git push --force'
check 2 feat/1-x 'git push -f origin feat/1-x'
check 2 feat/1-x 'git commit --no-verify -m x'
check 2 feat/1-x 'docker volume prune -f'
check 2 feat/1-x 'docker system prune -af --volumes'
check 2 feat/1-x 'docker compose -f prod.yml down -v'
check 0 feat/1-x 'git commit -m "feat: main 화면 (#1)"'
check 0 feat/1-x 'git push -u origin HEAD'
check 0 feat/1-x 'git push origin fix/main-page'
check 0 feat/1-x 'git log -n 5'
check 0 feat/1-x 'git push --force-with-lease'
check 0 feat/1-x 'docker image prune -af'
check 0 feat/1-x 'docker compose down'
check 0 main 'git status && git pull'
check 0 main 'git switch -c feat/2-y'
[ $fail = 0 ] && echo "guard-bash: all checks passed"
exit $fail
