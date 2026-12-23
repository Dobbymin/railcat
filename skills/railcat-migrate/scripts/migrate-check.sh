#!/usr/bin/env bash
# Usage: scripts/migrate-check.sh <app-dir> <Cargo.toml> <binary>
# Checks a Rust migration against the recorded original. Needs DATABASE_URL (a *_test database) and rust-anything.
set -euo pipefail
app=${1:?app dir} manifest=${2:?Cargo.toml} bin=${3:?binary name}
: "${DATABASE_URL:?set it to the test database}"
# next to the manifest, where the generated .gitignore covers it
target="$(cd "$(dirname "$manifest")" && pwd)/target"

# `lift` removes the bindings gate runs through; section 7 also deletes rust/app. From then on replay is the check.
if [ -d "$app/rust/app" ] && [ ! -f "$app/rust/app/rust-anything.json" ]; then
  echo "missing migration metadata: $app/rust/app/rust-anything.json" >&2
  exit 1
fi
if [ -f "$app/rust/app/rust-anything.json" ] && ! grep -qs '"lifted": *true' "$app/rust/app/rust-anything.json"; then
  for crate in "$app"/rust/*/; do
    if [ -f "$crate/Cargo.toml" ] && [ -f "$crate/src/port.rs" ]; then rust-anything gate "$crate"; fi
  done
fi
# debug build keeps PR CI fast; section 7 manual verification reuses `scripts/rust.sh build`'s release binary
cargo build --locked --manifest-path "$manifest" --bin "$bin" --target-dir "$target"
rust-anything app replay "$app" --build "$target/debug/$bin"
