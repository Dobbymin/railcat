#!/usr/bin/env bash
# Self-test for guard-bash.sh. Run: bash hooks/scripts/guard-bash.test.sh
guard="$(cd "$(dirname "$0")" && pwd)/guard-bash.sh"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp" && git init -q -b main && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
git update-ref refs/remotes/origin/main HEAD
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
# payload cwd decides the branch: worktree on an issue branch allowed while this checkout is on main, and vice versa
git switch -q main; wt=$(mktemp -d)/wt; git worktree add -q -b feat/3-z "$wt"
cwd_check() { # expected-exit cwd command
  printf '{"cwd":"%s","tool_input":{"command":"%s"}}' "$2" "$3" | bash "$guard" 2>/dev/null
  got=$?; [ "$got" = "$1" ] || { echo "FAIL [cwd $2] $3 → $got (want $1)"; fail=1; }
}
cwd_check 0 "$wt" 'git commit -m x'
(cd "$wt" && cwd_check 2 "$tmp" 'git commit -m x') || fail=1
git worktree remove -f "$wt"
# empty repo (no commits): first commit on main allowed, push still blocked
empty=$(mktemp -d); git -C "$empty" init -q -b main; cd "$empty"
check 0 main 'git commit -m "chore: railcat 설정 추가"'
git -c user.email=t@t -c user.name=t commit -q --allow-empty -m first
git init -q --bare "$empty.git"; git remote add origin "$empty.git"
check 0 main 'git push -u origin main'
check 2 main 'git commit -m "feat: x"'
git push -q origin main
check 2 main 'git push -u origin main'
# unreachable remote: main push blocked after 2nd commit, non-git command fast
u=$(mktemp -d); cd "$u"; git init -q -b main; git remote add origin https://nonexistent.invalid/x.git
git -c user.email=t@t -c user.name=t commit -q --allow-empty -m a
git -c user.email=t@t -c user.name=t commit -q --allow-empty -m b
check 2 main 'git push origin main'
s0=$SECONDS; check 0 main 'ls'; [ $((SECONDS-s0)) -lt 3 ] || { echo "FAIL slow guard"; fail=1; }
# origin has only develop: main push blocked (1 commit, but origin ref exists)
d=$(mktemp -d); cd "$d"; git init -q -b main; git -c user.email=t@t -c user.name=t commit -q --allow-empty -m a
git init -q --bare "$d.git"; git remote add origin "$d.git"; git push -q origin main:develop
check 2 main 'git push origin main'
rm -rf "$u" "$d" "$d.git"; cd "$empty"
rm -rf "$empty.git"; cd "$tmp"
[ $fail = 0 ] && echo "guard-bash: all checks passed"
exit $fail
