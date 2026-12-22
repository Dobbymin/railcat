#!/usr/bin/env bash
# Usage: scaffold-desktop-release.sh [repo-dir]
# Adds a tag-triggered release workflow to a railcat Tauri or GPUI repo.
set -euo pipefail
T="$(cd "$(dirname "$0")/../templates/release" && pwd)"
cd "${1:-.}"
if [ -f apps/desktop/tauri.conf.json ]; then kind=tauri other=gpui
elif grep -qs '^gpui-kit[ .=]' apps/desktop/Cargo.toml; then kind=gpui other=tauri
else echo "no Tauri or GPUI app in apps/desktop" >&2; exit 1; fi
wf=.github/workflows/desktop-release.yml
[ ! -e "$wf" ] || { echo "$wf already exists: not overwritten" >&2; exit 1; }

# GPUI has no bundler: add the cargo-packager settings, an icon and the Windows GUI subsystem.
if [ "$kind" = gpui ]; then
  project=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-\n' '-')
  manifest=apps/desktop/Cargo.toml main=apps/desktop/src/main.rs icon=apps/desktop/icons/icon.png
  if ! grep -q '^\[package\.metadata\.packager' "$manifest"; then
    cat >> "$manifest" <<TOML

# Installers (cargo-packager). Change the identifier before the first release.
[package.metadata.packager]
product-name = "$project"
identifier = "com.example.$project.desktop"
icons = ["icons/icon.png"]

[package.metadata.packager.macos]
signing-identity = "-" # ad-hoc, not a certificate

[package.metadata.packager.deb]
depends = ["libfontconfig1", "libvulkan1", "libwayland-client0", "libx11-xcb1", "libxkbcommon-x11-0"]
TOML
  fi
  if [ ! -e "$icon" ]; then mkdir -p apps/desktop/icons; cp "$T/icon.png" "$icon"; fi
  # without this a release build opens a console window on Windows
  if ! grep -q 'windows_subsystem' "$main"; then
    printf '#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]\n' | cat - "$main" > "$main.tmp"
    mv "$main.tmp" "$main"
  fi
fi

mkdir -p .github/workflows
sed -e "/^# >>> $other\$/,/^# <<< $other\$/d" -e "/^# >>> $kind\$/d" -e "/^# <<< $kind\$/d" "$T/desktop-release.yml" > "$wf"
echo "scaffold-desktop-release: $kind workflow written to $wf"
