#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME=$tmp PATH=$tmp:$PATH
engine=$HOME/.railcat/engine
cat > "$tmp/gh" <<'FAKE'
#!/usr/bin/env bash
set -eu
sha=0123456789012345678901234567890123456789
case $1 in
api) echo "$sha";;
release)
  file=$7
  cat > "$file" <<EOF
#!/bin/sh
echo run >> "$HOME/runs"
if [ "\$1" = version ]; then echo "OK $3"; fi
if [ "\$0" = ../railcat ] && [ "$CASE" = broken ]; then exit 1; fi
EOF
  if command -v sha256sum >/dev/null; then sha256sum "$file" > SHA256SUMS; else shasum -a 256 "$file" > SHA256SUMS; fi
  if [[ $CASE == tampered ]]; then echo '# changed' >> "$file"; fi;;
attestation)
  repo=Dobbymin/railcat
  workflow=$repo/.github/workflows/release.yml
  case $CASE in
    unsigned) exit 1;;
    no-manifest) [[ $3 != SHA256SUMS ]] || exit 1;;
    wrong-repo) repo=other/railcat;;
    other-workflow) workflow=$repo/.github/workflows/dev.yml;;
  esac
  [[ "$*" == "attestation verify $3 --repo $repo --signer-workflow $workflow --source-ref refs/heads/main --source-digest $sha --deny-self-hosted-runners" ]];;
*) exit 1;;
esac
FAKE
chmod +x "$tmp/gh"
reject() {
  if CASE=$1 ./install.sh --engine v2.0.1 >"$tmp/log" 2>&1; then exit 1; fi
}
reject unsigned
[[ ! -e $engine/railcat && ! -e $tmp/runs ]]
CASE=good ./install.sh --engine v2.0.0
cp "$engine/railcat" "$tmp/good"
rm "$tmp/runs"
for reason in tampered unsigned no-manifest wrong-repo other-workflow; do
  reject "$reason"
  [[ ! -e $tmp/runs ]]
  cmp "$engine/railcat" "$tmp/good"
done
reject broken
[[ -s $tmp/runs ]]
cmp "$engine/railcat" "$tmp/good"
CASE=good ./install.sh --engine v2.0.1
cmp "$engine/previous" "$tmp/good"
[[ $("$engine/railcat" version) == 'OK v2.0.1' ]]
mkdir "$tmp/empty"
before=$(find "$tmp" | sort)
PATH="$tmp/empty" "$1" doctor --json | grep ENGINE_ONLY
[[ $(find "$tmp" | sort) == "$before" ]]
