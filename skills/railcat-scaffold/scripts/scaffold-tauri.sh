#!/usr/bin/env bash
# Usage: scaffold-tauri.sh <four-layer|fsd> <none|axum> <target-dir>
# Cargo base → bun/Turborepo root → apps/frontend (Vite) → apps/desktop (Tauri v2) → TS bindings.
# axum: scaffold-axum.sh builds everything up to the frontend and adds apps/backend.
set -euo pipefail
[ $# -eq 3 ] || { echo "usage: scaffold-tauri.sh <four-layer|fsd> <none|axum> <target-dir>" >&2; exit 1; }
structure=$1 server=$2 target=$3
case $structure in four-layer|fsd) ;; *) echo "structure must be four-layer|fsd" >&2; exit 1;; esac
case $server in
  none|axum) ;;
  *) echo "server must be none|axum" >&2; exit 1 ;;
esac
D="$(cd "$(dirname "$0")" && pwd)"
. "$D/lib.sh"
T="$(cd "$D/../templates" && pwd)"
# checked before the tools and before anything is written
require_empty_target "$target"
for tool in bun node npm cargo rustc; do
  command -v "$tool" >/dev/null || { echo "$tool not found" >&2; exit 1; }
done
mkdir -p "$target"; target="$(cd "$target" && pwd)"
cd "$target"
project=$(project_name "$target")

if [ "$server" = none ]; then
# 1. Cargo workspace base (needs the still-empty target)
RAILCAT_MONOREPO=1 bash "$D/scaffold-rust.sh" .

# 2. JS root
write_monorepo_root "$T" "$project" '["apps/*"]' '["esbuild","sharp","unrs-resolver","lefthook"]' \
  scripts.dev="tauri dev" scripts.tauri="tauri"

# 3. UI
RAILCAT_MONOREPO=1 bash "$D/scaffold-frontend.sh" vite "$structure" apps/frontend
frontend_hook_jobs >> lefthook.yml

else
# 1-3. Rust base, apps/backend, JS root and apps/frontend
RAILCAT_MONOREPO=1 bash "$D/scaffold-axum.sh" vite "$structure" .
npm pkg set scripts.dev="tauri dev" scripts.tauri="tauri"
fi

# desktop member and its dependencies
# tauri-specta is a release candidate: it and specta are pinned exactly
sed -i.bak -e 's#^members = \["crates/\*"#&, "apps/desktop"#' -e '/^app-core = /a\
specta = "=2.0.0-rc.29"\
specta-typescript = "=0.0.16"\
tauri = "~2.13"\
tauri-build = "2"\
tauri-specta = { version = "=2.0.0-rc.30", features = ["derive", "typescript"] }
' Cargo.toml && rm Cargo.toml.bak

printf 'apps/desktop/gen/\n' >> .gitignore
# the CLI and @tauri-apps/api must stay on the same minor version as the tauri crate
bun add -d "@tauri-apps/cli@~2.13"
(cd apps/frontend && npm pkg set name="@$project/frontend" scripts.dev="vite --port 1420 --strictPort" && bun add "@tauri-apps/api@~2.13")
cp -R "$T/rust/tauri/frontend/." apps/frontend/

# 4. Tauri shell and the example command
cp -R "$T/rust/tauri/desktop" apps/desktop
sed -i.bak "s/@PROJECT/$project/g" apps/desktop/tauri.conf.json && rm apps/desktop/tauri.conf.json.bak
cp "$T/rust/tauri/core/greeting.rs" crates/core/src/
printf 'pub mod greeting;\n' >> crates/core/src/lib.rs
sed "s/@PROJECT/$project/g" "$T/rust/tauri/AGENTS.md" >> AGENTS.md
# Tauri needs PNG and ICO at compile time; generate them instead of shipping binaries in railcat
icons=$(mktemp -d); trap 'rm -rf "$icons"' EXIT
bunx --no-install tauri icon apps/desktop/app-icon.svg -o "$icons" >/dev/null
mkdir apps/desktop/icons && cp "$icons/icon.png" "$icons/icon.ico" apps/desktop/icons/

# the HTTP API: CORS for the desktop origins on the server, its origin in the CSP and the UI
if [ "$server" = axum ]; then
  X="$T/rust/tauri/axum"
  cp -R "$X/backend/." apps/backend/
  cp -R "$X/desktop/." apps/desktop/
  cp -R "$X/frontend/." apps/frontend/
  sed -i.bak -e '/^tokio = /a\
tower-http = { version = "0.6", features = ["cors"] }
' Cargo.toml && rm Cargo.toml.bak
  sed -i.bak -e '/^tokio.workspace/a\
tower-http.workspace = true
' apps/backend/Cargo.toml && rm apps/backend/Cargo.toml.bak
  sed -i.bak -e 's#^pub mod modules;#pub mod cors;\
pub mod modules;#' -e 's#^    OpenApiRouter::with_openapi#    let (router, api) = OpenApiRouter::with_openapi#' \
    -e 's#\.split_for_parts()$#.split_for_parts();\
    (router.layer(cors::layer()), api)#' apps/backend/src/lib.rs && rm apps/backend/src/lib.rs.bak
  sed -i.bak -e 's#^use tauri_specta#mod api;\
\
use tauri_specta#' -e 's#\.run(tauri::generate_context!())#.run(api::allow_api(tauri::generate_context!()))#' apps/desktop/src/lib.rs && rm apps/desktop/src/lib.rs.bak
  sed -i.bak 's#fetch("/api/health")#fetch(`${apiUrl}/api/health`)#' apps/frontend/src/shared/api/health.ts && rm apps/frontend/src/shared/api/health.ts.bak
  sed -i.bak -e '/^export type HealthResponse/a\
\
// relative in dev, where Vite proxies /api; only a production build takes the URL\
const apiUrl: string = import.meta.env.PROD ? (import.meta.env.VITE_API_URL ?? "") : ""
' apps/frontend/src/shared/api/health.ts && rm apps/frontend/src/shared/api/health.ts.bak
  printf 'export * from "./health"\nexport type * from "./schema"\n' >> apps/frontend/src/shared/api/index.ts
  # the overlay replaced .prettierignore: keep the other generated file out too
  printf 'src/shared/api/schema.d.ts\n' >> apps/frontend/.prettierignore
  sed "s/@PROJECT/$project/g" "$X/AGENTS.md" >> AGENTS.md
  for patched in 'apps/backend/src/lib.rs|cors::layer' 'apps/desktop/src/lib.rs|api::allow_api' 'apps/desktop/src/lib.rs|^mod api;' \
    'apps/frontend/src/shared/api/health.ts|const apiUrl' 'apps/frontend/src/shared/api/health.ts|{apiUrl}' 'apps/backend/Cargo.toml|^tower-http' 'Cargo.toml|^tower-http'; do
    grep -q -- "${patched#*|}" "${patched%%|*}" || { echo "${patched%%|*}: could not add ${patched#*|}" >&2; exit 1; }
  done
fi

# 5. bindings, lockfiles, format, git hook
bun install
cargo fmt --all
UPDATE_BINDINGS=1 cargo test -p desktop bindings
(cd apps/frontend && bunx --no-install prettier --write . >/dev/null)
install_git_hook
echo "scaffold-tauri: $project ($structure, server=$server) done in $target"
