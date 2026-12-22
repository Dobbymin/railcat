#!/usr/bin/env bash
# Usage: scaffold-rust.sh <target-dir>
# Cargo workspace base shared by the Rust stacks: crates/core, lints, pinned toolchain, checks, git hook. No Node.
set -euo pipefail
target=$1
T="$(cd "$(dirname "$0")/../templates/rust" && pwd)"
mkdir -p "$target"; target="$(cd "$target" && pwd)"
if [ -n "$(ls -A "$target" | grep -vE '^(\.git|\.github|\.railcat|docs|README\.md|LICENSE|AGENTS\.md|CLAUDE\.md|\.gitignore)$' || true)" ]; then
  echo "target is not empty: $target" >&2; exit 1
fi
doc=docs/conventions/rust.md
if [ -e "$target/$doc" ] || [ -L "$target/$doc" ] || [ -L "$target/docs" ] || [ -L "$target/docs/conventions" ]; then
  echo "$doc already exists or its path contains a symlink: move it first" >&2; exit 1
fi
# Appending or writing through a symlink would change a file outside the project. A CLAUDE.md link to an existing file is never written.
if [ -L "$target/AGENTS.md" ] || [ -L "$target/.gitignore" ] || { [ -L "$target/CLAUDE.md" ] && [ ! -f "$target/CLAUDE.md" ]; }; then
  echo "AGENTS.md, .gitignore or CLAUDE.md is a symlink that would be written through: replace it with a file first" >&2; exit 1
fi
command -v cargo >/dev/null || { echo "cargo not found: install Rust from https://rustup.rs" >&2; exit 1; }
version=$(cd "$target" && rustc --version | cut -d' ' -f2)
cp -R "$T/base/." "$target/"
cp "$T/lefthook.yml" "$target/"
cd "$target"

printf '[toolchain]\nchannel = "%s"\nprofile = "minimal"\ncomponents = ["clippy", "rustfmt"]\n' "$version" > rust-toolchain.toml
printf '\n# railcat\ntarget/\n.env\n.env.local\n' >> .gitignore
cat "$T/agents/AGENTS.railcat.md" >> AGENTS.md
[ -f CLAUDE.md ] || echo "@AGENTS.md" > CLAUDE.md
mkdir -p docs/conventions
sed "s/YYYY-MM-DD/$(date +%F)/" "$T/agents/docs/conventions/rust.md" > docs/conventions/rust.md

cargo generate-lockfile
# a composing scaffold (RAILCAT_MONOREPO=1) installs the hook itself
if [ -z "${RAILCAT_MONOREPO:-}" ] && git rev-parse --git-dir >/dev/null 2>&1; then
  if ! command -v lefthook >/dev/null; then
    echo "WARN: lefthook not found, git hook not installed. See railcat-scaffold references/rust.md." >&2
  else
    lefthook install || echo "WARN: lefthook hook not installed (core.hooksPath is set). See railcat-scaffold SKILL.md." >&2
  fi
fi
echo "scaffold-rust: base done in $target"
