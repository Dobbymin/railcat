#!/usr/bin/env bash
set -euo pipefail
umask 077
export GH_HOST=github.com
repo=Dobbymin/railcat
fail() { echo "railcat: $*" >&2; exit 1; }
[[ $# -le 1 ]] || fail 'install.sh --engine [vX.Y.Z]'
tag=${1:-v$(awk -F'"' '/^  "version":/ {print $4}' "$(dirname "$0")/../package.json")}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail '잘못된 버전'
case $(uname -s) in Linux) os=linux;; Darwin) os=darwin;; *) fail '미지원 OS';; esac
case $(uname -m) in x86_64) arch=amd64;; arm64|aarch64) arch=arm64;; *) fail '미지원 CPU';; esac
asset=railcat-$tag-$os-$arch
root=${HOME:?}/.railcat
dir=$root/engine
[[ ! -L $root && ! -L $dir ]] || fail '심볼릭 링크 경로'
mkdir -p "$root"
if mkdir "$dir" 2>/dev/null; then
  echo railcat-v2 > "$dir/.owner"
fi
[[ -O $dir && -f $dir/.owner && ! -L $dir/.owner && $(cat "$dir/.owner") == railcat-v2 ]] || fail '기존 디렉터리 보존'
mkdir "$dir/.lock" || fail '설치 잠금 확인 필요'
stage=
trap 'if [[ -n $stage ]]; then rm -rf "$stage"; fi; rmdir "$dir/.lock"' EXIT
stage=$(mktemp -d "$dir/.install.XXXXXXXX")
cd "$stage"
for name in railcat previous; do
  [[ ! -L ../$name && ( ! -e ../$name || -f ../$name ) ]] || fail '잘못된 설치 대상'
done
sha=$(gh api "repos/$repo/git/ref/tags/$tag" --jq 'select(.object.type=="commit") | .object.sha')
[[ $sha =~ ^[0-9a-f]{40}$ ]] || fail '태그 확인 실패'
gh release download "$tag" --repo "$repo" --pattern "$asset" --pattern SHA256SUMS
for file in SHA256SUMS "$asset"; do
  [[ -f $file && ! -L $file ]] || fail '자산 누락'
  gh attestation verify "$file" --repo "$repo" --signer-workflow "$repo/.github/workflows/release.yml" \
    --source-ref refs/heads/main --source-digest "$sha" --deny-self-hosted-runners
done
expected=$(awk -v file="$asset" 'NF==2 && $2==file {print $1}' SHA256SUMS)
[[ $expected =~ ^[0-9a-f]{64}$ ]] || fail '체크섬 누락'
if command -v sha256sum >/dev/null; then actual=$(sha256sum "$asset"); else actual=$(shasum -a 256 "$asset"); fi
[[ ${actual%% *} == "$expected" ]] || fail '체크섬 불일치'
chmod 700 "$asset"
[[ $(./"$asset" version) == "OK $tag" ]] || fail '버전 불일치'
./"$asset" doctor --json
if [[ -f ../railcat ]]; then
  if cmp -s "$asset" ../railcat; then exit 0; fi
  ln ../railcat previous
  mv -f previous ../previous
fi
mv -f "$asset" ../railcat
if ! ../railcat doctor --json; then
  if [[ -f ../previous ]]; then mv -f ../previous ../railcat; else rm -f ../railcat; fi
  fail '활성화 실패'
fi
echo "$dir/railcat"
