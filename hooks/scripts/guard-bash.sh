#!/usr/bin/env bash
# PreToolUse(Bash) guard. Exit 2 blocks the command and shows stderr to the agent.
input=$(cat)
# fall back to the raw payload (stricter) when python3 is unavailable
cmd=$(printf '%s' "$input" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("tool_input",{}).get("command",""))' 2>/dev/null) || cmd=$input

# judge the branch where the command runs (a worktree subagent's cwd), not where the hook process started
dir=$(printf '%s' "$input" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("cwd",""))' 2>/dev/null)
[ -n "$dir" ] && [ -d "$dir" ] && cd "$dir"

block() { echo "railcat guard: $1" >&2; exit 2; }
has() { printf '%s' "$cmd" | grep -Eq -- "$1"; }

branch=$(git branch --show-current 2>/dev/null)
on_main=false; [ "$branch" = main ] || [ "$branch" = master ] && on_main=true

has '--no-verify|git[^;&|]* commit[^;&|]* -n( |$)' && block "--no-verify 금지. git hook 실패 원인을 고친 뒤 다시 커밋하세요."
has 'git[^;&|]* push[^;&|]*(--force([^-]|$)| -f( |$))' && block "force push 금지."
# first push (exactly 1 commit, no origin remote refs yet) is the only allowed default-branch push; local checks only
first=false
if has 'git[^;&|]* push' && [ "$(git rev-list --count HEAD 2>/dev/null)" = 1 ] && [ -z "$(git for-each-ref refs/remotes/origin 2>/dev/null)" ]; then first=true; fi
! $first && has 'git[^;&|]* push[^;&|]*[ :+](refs/heads/)?(main|master)( |$)' && block "main 직접 push 금지. 이슈 브랜치와 PR을 사용하세요."
! $first && $on_main && has 'git[^;&|]* push' && block "main 브랜치에서 push 금지. /railcat:work 로 이슈 브랜치를 만드세요."
# first commit in an empty repo is the only allowed default-branch commit (creates the branch)
git rev-parse --verify -q HEAD >/dev/null 2>&1 || on_main=false
$on_main && has 'git[^;&|]* commit' && block "main 브랜치에서 commit 금지. /railcat:work 로 이슈 브랜치를 만드세요."
has 'docker[^;&|]* volume prune' && block "docker volume prune 금지 (DB 볼륨 손실)."
has 'docker[^;&|]* system prune[^;&|]*--volumes' && block "docker system prune --volumes 금지 (DB 볼륨 손실)."
has 'docker(-| )compose[^;&|]* down[^;&|]*( -v( |$)|--volumes)' && block "docker compose down -v 금지 (DB 볼륨 손실)."
exit 0
