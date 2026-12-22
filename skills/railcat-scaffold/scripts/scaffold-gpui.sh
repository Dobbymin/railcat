#!/usr/bin/env bash
# Usage: scaffold-gpui.sh <target-dir>
# The Rust base (scaffold-rust.sh) plus a GPUI app in apps/desktop, built on gpui-kit. No Node.
set -euo pipefail
target=$1
# gpui-kit is pre-1.0 GPUI underneath: every release of the family is pinned to this version.
KIT=1.1.0
here="$(cd "$(dirname "$0")" && pwd)"
T="$(cd "$here/../templates/rust/gpui" && pwd)"
bash "$here/scaffold-rust.sh" "$target"
cd "$target"

cp -R "$T/apps" .
awk -v kit="$KIT" '
  $0 == "members = [\"crates/*\"]" { print "members = [\"crates/*\", \"apps/*\"]"; next }
  { print }
  $0 == "[workspace.dependencies]" { print "gpui-kit = \"=" kit "\"" }
' Cargo.toml > Cargo.toml.tmp
mv Cargo.toml.tmp Cargo.toml
grep -q '"apps/\*"' Cargo.toml || { echo "could not add apps/* to Cargo.toml" >&2; exit 1; }
cat "$T/agents/AGENTS.gpui.md" >> AGENTS.md

cargo generate-lockfile
# gpui-kit only asks for `^` versions of its own crates, so hold them at the same release.
# Dependents first: a crate cannot move down while a newer dependent still requires it.
for crate in gpui-component gpui-kit-assets gpui-component-macros gpui-base; do
  cargo update -p "$crate" --precise "$KIT"
done
echo "scaffold-gpui: done in $PWD"
