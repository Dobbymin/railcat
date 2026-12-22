#!/usr/bin/env bash
# Usage: scripts/rust.sh <lint|typecheck|test|build>. CI and local checks run the same commands.
set -euo pipefail
cd "$(dirname "$0")/.."

case ${1:-} in
  lint)
    cargo fmt --all --check
    cargo clippy --workspace --all-targets --locked -- -D warnings
    # crates/core stays framework-free, including transitive, optional and platform-specific dependencies
    tree=$(cargo tree -p app-core --all-features -e normal,build --target all --prefix none --locked)
    if grep -E '^(axum|axum-core|tauri|gpui|gpui-kit|gpui-base|gpui-component|gpui-kit-assets|gpui-component-macros)( |$)' <<< "$tree"; then
      echo "crates/core must not depend on axum, tauri or gpui (listed above)" >&2
      exit 1
    fi
    ;;
  typecheck) cargo check --workspace --all-targets --locked ;;
  test) cargo test --workspace --locked ;;
  build)
    # a Tauri release binary embeds the built UI: run `bun run build` first
    features=""
    if [ -f apps/desktop/tauri.conf.json ]; then features="--features desktop/custom-protocol"; fi
    cargo build --workspace --release --locked $features
    ;;
  *) echo "usage: scripts/rust.sh <lint|typecheck|test|build>" >&2; exit 1 ;;
esac
