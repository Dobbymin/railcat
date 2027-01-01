#!/usr/bin/env bash
# Records of the 별도 리뷰, bound to the reviewed commit.
#   begin [--more]        reviewer: print what to review; --more: the user allowed one round beyond the limit
#   pass  < findings      reviewer: no 차단 finding is left (참고 findings may be on stdin)
#   block < findings      reviewer: 차단 findings are left
#   show                  print the newest findings of this branch
#   gate                  exit 0 only when the change at HEAD is recorded as 통과, or changes documents only
# Documents do not count as content, so editing one keeps the result. Files that steer decisions or agents do count.
# Merging the default branch without touching the change keeps the result as well.
# A branch stacked on another one (pr.sh stack) is reviewed against that one. Such a result ends when the branch below is
# merged: the gate only accepts a review against the default branch.
set -euo pipefail
limit=3
die() { echo "review: $1" >&2; exit "${2:-1}"; }
cd "$(git rev-parse --show-toplevel)"
branch=$(git symbolic-ref --quiet --short HEAD) || die "detached HEAD"
state="$(cd "$(git rev-parse --git-common-dir)" && pwd)/railcat-review"
dir="$state/$(printf '%s' "$branch" | git hash-object --stdin)"
mkdir -p "$dir"

base_ref() {
  local ref
  for ref in "$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true)" origin/main origin/master; do
    if [ -n "$ref" ] && git rev-parse --verify --quiet "$ref^{commit}" >/dev/null; then echo "$ref"; return; fi
  done
  die "no default branch of origin found: git fetch origin && git remote set-head origin --auto"
}
default=$(base_ref)
parent=$(git config --get "branch.$branch.gh-merge-base" || true)
against=$default
if [ -n "$parent" ] && [ "origin/$parent" != "$default" ]; then
  against="origin/$parent"
  git rev-parse --verify --quiet "$against^{commit}" >/dev/null || die "$against is missing: run pr.sh sync"
fi
base=$(git merge-base "$against" HEAD)

is_document() { # <file> <tree before> <tree after>
  case $1 in
    AGENTS.md|*/AGENTS.md|CLAUDE.md|*/CLAUDE.md|SKILL.md|*/SKILL.md|.*/*|*/.claude/*|*/.agents/*) return 1;;
    docs/PRODUCT.md|docs/DESIGN.md|docs/SECURITY.md|DESIGN.md|docs/conventions/*) return 1;;
    README.md|*/README.md|CHANGELOG.md|LICENSE) return 0;;
    docs/*.md) # a quick PRD holds the security rules, before or after the change
      ! git grep -qE '^level:[[:space:]]*.?quick' "$2" -- ":(literal)$1" && ! git grep -qE '^level:[[:space:]]*.?quick' "$3" -- ":(literal)$1"
      return;;
  esac
  return 1
}
files=()
while IFS= read -r -d '' f; do is_document "$f" "$base" HEAD || files+=("$f"); done \
  < <(git diff --no-ext-diff --no-renames --name-only -z "$base" HEAD)
# HEAD still holds the reviewed change when it equals the reviewed commit merged cleanly with the current base,
# documents aside. After a merge of the default branch this needs git 2.38 (merge-tree --write-tree); an older git
# asks for a new review then.
holds() { # <reviewed commit>
  local tree f
  if git merge-base --is-ancestor "$base" "$1" 2>/dev/null; then
    tree="$1^{tree}" # the default branch was not merged since the review
  else
    tree=$(git merge-tree --write-tree "$1" "$base" 2>/dev/null) || return 1
  fi
  while IFS= read -r -d '' f; do is_document "$f" "$tree" "HEAD^{tree}" || return 1; done \
    < <(git diff --no-ext-diff --no-renames --name-only -z "$tree" "HEAD^{tree}")
}
clean() { [ -z "$(git status --porcelain --untracked-files=all)" ]; }

finish() { # <통과|차단>
  [ -f "$dir/open" ] || die "no review was started: run begin"
  local expected findings
  expected=$(cat "$dir/open"); findings=$(cat)
  clean || die "files changed during the review: a reviewer does not edit"
  [ "$(git rev-parse HEAD)" = "$expected" ] || die "HEAD moved during the review: run begin again"
  if [ "$1" = 차단 ]; then
    [ -n "$findings" ] || die "a block needs its findings on stdin"
    echo $(( $(cat "$dir/rounds" 2>/dev/null || echo 0) + 1 )) > "$dir/rounds"
    rm -f "$dir/passed"
  else
    rm -f "$dir/rounds"
    echo "$against" > "$dir/passed-against"
    echo "$expected" > "$dir/passed"
  fi
  printf '%s\n%s\n' "$1" "$findings" > "$dir/findings"
  git rev-parse HEAD > "$dir/reviewed"
  rm "$dir/open"
  echo "review: $1 ($(git rev-parse HEAD))"
}

case ${1:-} in
  begin)
    clean || die "uncommitted or untracked files: commit, ignore or remove them first"
    [ ${#files[@]} -gt 0 ] || { echo "review: 해당 없음 (documents only)"; exit 0; }
    rounds=$(cat "$dir/rounds" 2>/dev/null || echo 0)
    if [ "${2:-}" = --more ] && [ "$rounds" -ge "$limit" ]; then rounds=$((limit - 1)); echo "$rounds" > "$dir/rounds"; fi
    [ "$rounds" -lt "$limit" ] || die "$limit rounds ended with 차단: ask the user" 3
    git rev-parse HEAD > "$dir/open"
    echo "round: $((rounds + 1))/$limit"
    echo "diff: git diff $base HEAD"
    if [ -f "$dir/reviewed" ] && git merge-base --is-ancestor "$(cat "$dir/reviewed")" HEAD; then
      echo "since the last review: git diff $(cat "$dir/reviewed") HEAD"
      echo "last findings:"; cat "$dir/findings"
    fi ;;
  pass) finish 통과 ;;
  block) finish 차단 ;;
  show) cat "$dir/findings" 2>/dev/null || die "no review yet" ;;
  gate)
    [ "$against" = "$default" ] || die "stacked on $parent: merge that PR first, then run pr.sh sync and review again"
    [ ${#files[@]} -gt 0 ] || { echo "review: 해당 없음"; exit 0; }
    if [ -f "$dir/passed" ] && [ "$(cat "$dir/passed-against" 2>/dev/null || echo "$default")" = "$default" ] && holds "$(cat "$dir/passed")"; then echo "review: 통과"; exit 0; fi
    # the last review was of exactly this commit and blocked it
    [ "$(cat "$dir/reviewed" 2>/dev/null)" != "$(git rev-parse HEAD)" ] || die "별도 리뷰 $(head -n 1 "$dir/findings")"
    die "별도 리뷰 미실행" ;;
  *) sed -n '2,9s/^# \{0,1\}//p' "$0" >&2; exit 2 ;;
esac
