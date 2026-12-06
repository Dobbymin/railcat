#!/usr/bin/env bash
# PreToolUse(Bash) guard. Exit 2 blocks the command and shows stderr to the agent.
input=$(cat)
# fall back to the raw payload (stricter) when python3 is unavailable
cmd=$(printf '%s' "$input" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("tool_input",{}).get("command",""))' 2>/dev/null) || cmd=$input

block() { echo "railcat guard: $1" >&2; exit 2; }
has() { printf '%s' "$cmd" | grep -Eq -- "$1"; }

branch=$(git branch --show-current 2>/dev/null)
on_main=false; [ "$branch" = main ] || [ "$branch" = master ] && on_main=true

has '--no-verify|git[^;&|]* commit[^;&|]* -n( |$)' && block "--no-verify 금지. git hook 실패 원인을 고친 뒤 다시 커밋하세요."
has 'git[^;&|]* push[^;&|]*(--force([^-]|$)| -f( |$))' && block "force push 금지."
# first push of the first commit (remote has no default branch yet) is the only allowed default-branch push
first=false
git rev-parse --verify -q HEAD >/dev/null 2>&1 && ! git ls-remote --exit-code --heads origin main >/dev/null 2>&1 && ! git ls-remote --exit-code --heads origin master >/dev/null 2>&1 && git remote | grep -q . && first=true
! $first && has 'git[^;&|]* push[^;&|]*[ :+](refs/heads/)?(main|master)( |$)' && block "main 직접 push 금지. 이슈 브랜치와 PR을 사용하세요."
! $first && $on_main && has 'git[^;&|]* push' && block "main 브랜치에서 push 금지. /railcat:work 로 이슈 브랜치를 만드세요."
# first commit in an empty repo is the only allowed default-branch commit (creates the branch)
git rev-parse --verify -q HEAD >/dev/null 2>&1 || on_main=false
$on_main && has 'git[^;&|]* commit' && block "main 브랜치에서 commit 금지. /railcat:work 로 이슈 브랜치를 만드세요."
has 'docker[^;&|]* volume prune' && block "docker volume prune 금지 (DB 볼륨 손실)."
has 'docker[^;&|]* system prune[^;&|]*--volumes' && block "docker system prune --volumes 금지 (DB 볼륨 손실)."
has 'docker(-| )compose[^;&|]* down[^;&|]*( -v( |$)|--volumes)' && block "docker compose down -v 금지 (DB 볼륨 손실)."
exit 0
