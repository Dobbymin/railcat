#!/usr/bin/env bash
# Usage: scaffold-gpui.sh <target-dir> [none|axum]
# The Rust base (scaffold-rust.sh) plus a GPUI app in apps/desktop, built on gpui-kit. No Node.
# axum adds the server of scaffold-axum.sh in apps/backend; the app shows its GET /api/health.
set -euo pipefail
usage="usage: scaffold-gpui.sh <target-dir> [none|axum]"
[ $# -ge 1 ] && [ $# -le 2 ] || { echo "$usage" >&2; exit 1; }
target=$1 server=${2:-none}
case $server in none|axum) ;; *) echo "$usage" >&2; exit 1;; esac
# gpui-kit is pre-1.0 GPUI underneath: every release of the family is pinned to this version.
KIT=1.1.0
here="$(cd "$(dirname "$0")" && pwd)"
T="$(cd "$here/../templates/rust/gpui" && pwd)"
if [ "$server" = axum ]; then
  bash "$here/scaffold-axum.sh" none four-layer "$target"
else
  bash "$here/scaffold-rust.sh" "$target"
fi
cd "$target"

mkdir -p apps
cp -R "$T/apps/desktop" apps/
awk -v kit="$KIT" '
  /^members = / { print "members = [\"crates/*\", \"apps/*\"]"; next }
  { print }
  $0 == "[workspace.dependencies]" { print "gpui-kit = \"=" kit "\"" }
' Cargo.toml > Cargo.toml.tmp
mv Cargo.toml.tmp Cargo.toml
grep -q '"apps/\*"' Cargo.toml || { echo "could not add apps/* to Cargo.toml" >&2; exit 1; }
cat "$T/agents/AGENTS.gpui.md" >> AGENTS.md

if [ "$server" = axum ]; then
  cp -R "$T/axum/apps" "$T/axum/crates" .
  # add <line> to <file> after the line <anchor>, or fail
  add_after() {
    # ENVIRON, not -v: BSD awk rejects a newline in -v values
    LINE="$3" awk -v anchor="$2" '{ print } index($0, anchor) == 1 { print ENVIRON["LINE"] }' "$1" > "$1.tmp"
    mv "$1.tmp" "$1"
    grep -qF "${3%%$'\n'*}" "$1" || { echo "$1: could not add $3" >&2; exit 1; }
  }
  add_after Cargo.toml 'app-core = ' 'app-api = { path = "crates/api" }
ureq = { version = "3", default-features = false, features = ["json", "rustls"] }'
  add_after apps/desktop/Cargo.toml 'app-core.workspace = true' 'app-api.workspace = true
ureq.workspace = true'
  add_after apps/backend/Cargo.toml 'app-core.workspace = true' 'app-api.workspace = true'
  # one definition: the server's response types move to the crate both sides use
  response=apps/backend/src/modules/health/response.rs
  mkdir -p crates/api/src
  mv "$response" crates/api/src/lib.rs
  printf 'pub use app_api::{HealthResponse, Status};\n' > "$response"
  cat "$T/agents/AGENTS.gpui-axum.md" >> AGENTS.md
  cargo fmt --all
fi

cargo generate-lockfile
# gpui-kit only asks for `^` versions of its own crates, so hold them at the same release.
# Dependents first: a crate cannot move down while a newer dependent still requires it.
for crate in gpui-component gpui-kit-assets gpui-component-macros gpui-base; do
  cargo update -p "$crate" --precise "$KIT"
done
echo "scaffold-gpui: done in $PWD (server=$server)"
