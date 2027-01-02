#!/usr/bin/env bash
set -eu
export LC_ALL=C

case "$#:${1-}" in
  1:index)
    file=index.txt
    url=https://www.getdesign.kr/llms.txt
    fallback=https://api.github.com/repos/CaesiumY/ko-design-md/contents/services
    ;;
  2:entry)
    [[ $2 =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "잘못된 slug입니다." >&2; exit 2; }
    file=$2.md
    url=https://www.getdesign.kr/services/$2/llms.txt
    fallback=https://raw.githubusercontent.com/CaesiumY/ko-design-md/main/services/$file
    ;;
  *)
    echo "사용법: fetch-design.sh index | fetch-design.sh entry <slug>" >&2
    exit 2
    ;;
esac

dir=${XDG_CACHE_HOME:-$HOME/.cache}/railcat-design
mkdir -p "$dir"
tmp=$(mktemp "$dir/.download.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT

download() {
  status=$(curl -q -sSL --connect-timeout 5 --max-time 30 -w '%{http_code}' -o "$tmp" "$1") || return 1
  if [[ $status == 404 && $1 == "$url" && $file != index.txt ]]; then
    echo "카탈로그에 $2 항목이 없습니다." >&2
    exit 4
  fi
  [[ $status == 200 && -s $tmp ]] || return 1
  if [[ $file != index.txt ]]; then
    [[ $(head -c 3 "$tmp") == --- ]]
  elif [[ $1 == "$url" ]]; then
    grep -q '/services/' "$tmp"
  else
    local line name='"name"[[:space:]]*:[[:space:]]*"([a-z0-9][a-z0-9-]*)\.md"' slugs=()
    while IFS= read -r line || [[ -n $line ]]; do
      while [[ $line =~ $name ]]; do
        slugs+=("${BASH_REMATCH[1]}")
        line=${line#*"${BASH_REMATCH[0]}"}
      done
    done < "$tmp"
    [[ ${#slugs[@]} -gt 0 ]] || return 1
    printf '%s\n' "${slugs[@]}" > "$tmp" || return 1
    echo "GitHub 목록에는 slug만 있고 설명은 없습니다." >&2
  fi
}

if ! download "$url" "${2-}" && ! download "$fallback"; then
  echo "받지 못함: $file" >&2
  exit 5
fi
mv -f "$tmp" "$dir/$file"
printf '%s\n' "$dir/$file"
