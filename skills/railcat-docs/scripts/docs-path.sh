#!/usr/bin/env bash
# Resolves docs.path and refuses a wiki outside the repo that is not there, before anything is read or written.
#   docs-path.sh <docs.path>          prints "local <path>" or "external <path>", then "duplicate <path>" per local original
#   docs-path.sh --init <docs.path>   first use, confirmed by the user: accept an empty folder, create a missing one
# Exit 2: unavailable. Without --init nothing is ever created.
set -euo pipefail

die() { echo "unavailable: $1" >&2; exit 2; }

init=
if [ "${1:-}" = --init ]; then init=1; shift; fi
[ $# -eq 1 ] && [ -n "$1" ] || { echo "usage: docs-path.sh [--init] <docs.path>" >&2; exit 64; }
path=$1
case $path in "~") path=$HOME ;; "~/"*) path=$HOME/${path#"~/"} ;;
  "~"*|*'$'*) die "$path 의 ~나 변수를 풀 수 없습니다. 절대 경로나 ~/ 경로를 적으세요" ;; esac

top=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
top=$(cd "$top" && pwd -P)
# A linked worktree sits elsewhere and lacks untracked links, so outside paths count from the main checkout.
main=$top
common=$(git rev-parse --git-common-dir 2>/dev/null || true)
if [ -n "$common" ]; then
  common=$(cd "$common" && pwd -P)
  if [ "${common##*/}" = .git ]; then main=${common%/.git}; fi
fi

# real <path>: follow every link, also when the last parts do not exist yet
real() {
  local p=$1 rest=
  while [ ! -d "$p" ]; do
    [ ! -L "$p" ] || die "$p 링크가 가리키는 위치가 없습니다"
    [ ! -e "$p" ] || die "$p 은(는) 폴더가 아닙니다"
    case ${p##*/} in ..) die "$1 경로를 확인할 수 없습니다" ;; esac
    rest=/${p##*/}$rest
    p=$(dirname "$p")
  done
  # a drive path (C:/) on a system without drives ends at "."
  [ "$p" != . ] || die "$1 경로를 찾을 수 없습니다"
  p=$(cd "$p" 2>/dev/null && pwd -P) || die "$1 에 접근할 수 없습니다"
  printf '%s\n' "${p%/}$rest"
}
inside() { case $1/ in "$2"/*) return 0 ;; esac; return 1; }

case $path in
  /*|[A-Za-z]:*) dir=$(real "${path%/}") ;;
  *)  dir=$(real "$main/${path%/}")
      if inside "$dir" "$main"; then dir=$(real "$top/${path%/}"); fi ;;
esac
# an absolute path into the main checkout means the same folder of this worktree
if ! inside "$dir" "$top" && inside "$dir" "$main"; then dir=$top${dir#"$main"}; fi

if inside "$dir" "$top"; then
  echo "local $dir"
  exit 0
fi

if [ ! -d "$dir" ]; then
  [ -n "$init" ] || die "$dir 폴더가 없습니다"
  mkdir "$dir" 2>/dev/null || die "$dir 폴더를 만들 수 없습니다 (상위 폴더를 확인하세요)"
fi
[ -r "$dir" ] && [ -x "$dir" ] || die "$dir 을(를) 읽을 수 없습니다"
[ -w "$dir" ] || die "$dir 에 쓸 수 없습니다"
# an unmounted disk or an unfinished sync leaves an empty folder
if [ -z "$init" ] && [ -z "$(ls "$dir")" ]; then die "$dir 폴더가 비어 있습니다"; fi
echo "external $dir"
for name in idea prd mvp; do
  file=$top/docs/$name.md
  if [ -f "$file" ] && [ ! "$file" -ef "$dir/$name.md" ] && ! grep -q '^status: superseded' "$file"; then echo "duplicate $file"; fi
done
