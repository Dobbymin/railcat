#!/usr/bin/env bash
# Usage: scripts/migrate-check.sh <app-dir> <Cargo.toml> <binary>
# Checks a Rust migration against the recorded original. Needs DATABASE_URL (a *_test database) and rust-anything.
set -euo pipefail
app=${1:?app dir} manifest=${2:?Cargo.toml} bin=${3:?binary name}
: "${DATABASE_URL:?set it to the test database}"
# next to the manifest, where the generated .gitignore covers it
target="$(cd "$(dirname "$manifest")" && pwd)/target"

# `lift` removes the bindings gate runs through; from then on replay is the check
if ! grep -qs '"lifted": *true' "$app/rust/app/rust-anything.json"; then
  for crate in "$app"/rust/*/; do
    if [ -f "$crate/Cargo.toml" ] && [ -f "$crate/src/port.rs" ]; then rust-anything gate "$crate"; fi
  done
fi
cargo build --locked --manifest-path "$manifest" --bin "$bin" --target-dir "$target"
rust-anything app replay "$app" --build "$target/debug/$bin"
