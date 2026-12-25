#!/usr/bin/env bash
# The only way railcat pushes to and automatically merges an issue branch. Run it on that branch.
#   pr.sh push                              turn off auto-merge of the open PR, then push HEAD
#   pr.sh merge <PR> auto|now [--not-runnable <reason>]
#                                           merge only when the PR head is HEAD and HEAD passed the verify gate
# auto: GitHub merges after the required checks. now: the caller already checked them (local check gate).
# --not-runnable is only for a repo that has no verify skill and a diff that cannot change a running app.
set -euo pipefail
die() { echo "pr.sh: $1" >&2; exit 1; }
top=$(git rev-parse --show-toplevel)
branch=$(git symbolic-ref --quiet --short HEAD) || die "detached HEAD"
default=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true); default=${default#origin/}
case $branch in main|master|"$default") die "refusing to run on $branch";; esac
head=$(git rev-parse HEAD)

case ${1:-} in
  push)
    # auto-merge stays on across pushes, so an unverified commit could merge as soon as CI passes
    armed=$(gh pr list --head "$branch" --state open --json number,autoMergeRequest \
      --jq '.[] | select(.autoMergeRequest != null) | .number')
    for n in $armed; do gh pr merge "$n" --disable-auto; done
    git push -u origin HEAD ;;
  merge)
    pr=${2:-} mode=${3:-}
    case $mode in auto) flag=--auto;; now) flag=;; *) die "usage: merge <PR> auto|now";; esac
    remote=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
    [ "$remote" = "$head" ] || die "PR head $remote is not the local HEAD $head"
    verify="$top/.claude/skills/verify/verify.sh"
    if [ -f "$verify" ]; then
      bash "$verify" gate "$head"
    else
      [ "${4:-}" = --not-runnable ] && [ -n "${5:-}" ] || die "no verify skill in this repo: 실행 검증 is 미실행"
    fi
    gh pr merge "$pr" --squash $flag --delete-branch --match-head-commit "$head" ;;
  *) die "usage: push | merge <PR> auto|now" ;;
esac
