# shellcheck shell=bash
# Shared by the scaffold-*.sh scripts, which source it. Defines functions only.
# Call them as plain statements, not in $(...): a failure must stop the calling script.

# A new project may hold only docs, GitHub files and git data (SKILL.md section 1).
require_empty_target() { # <dir>
  if [ -d "$1" ] && [ -n "$(ls -A "$1" | grep -vE '^(\.git|\.github|\.railcat|docs|README\.md|LICENSE|AGENTS\.md|CLAUDE\.md|\.gitignore)$' || true)" ]; then
    echo "target is not empty: $1" >&2; exit 1
  fi
}

# Stop before anything is written when the scaffold would overwrite a convention file of the user,
# or write through a symlink into a file outside the project. A CLAUDE.md link to an existing file is never written.
require_own_files() { # <dir> [<docs/conventions file name>...]
  local dir=$1 name
  shift
  for name in AGENTS.md .gitignore CLAUDE.md ${1:+docs docs/conventions}; do
    if [ -L "$dir/$name" ] && ! { [ "$name" = CLAUDE.md ] && [ -f "$dir/$name" ]; }; then
      echo "$name is a symlink that would be written through: replace it first" >&2; exit 1
    fi
  done
  for name in "$@"; do
    if [ -e "$dir/docs/conventions/$name" ] || [ -L "$dir/docs/conventions/$name" ]; then
      echo "docs/conventions/$name already exists: move it first" >&2; exit 1
    fi
  done
}

# Copies what an official generator made. Files the target already has win:
# AGENTS.md and .gitignore get the generated lines appended, any other root file stays as it is.
copy_generated() { # <generated-dir> <target>
  local name
  for name in AGENTS.md .gitignore; do
    if [ -f "$2/$name" ] && [ -f "$1/$name" ]; then { echo; cat "$1/$name"; } >> "$2/$name"; fi
  done
  for name in AGENTS.md .gitignore CLAUDE.md README.md LICENSE; do
    if [ -e "$2/$name" ] || [ -L "$2/$name" ]; then rm -f "$1/$name"; fi
  done
  cp -R "$1/." "$2/"
}

# Formats the generated project, not the files the user may have brought.
format_generated() {
  bunx --no-install prettier --write . '!docs/**' '!.github/**' '!.railcat/**' '!*.md' >/dev/null
}

# Project name from the directory name: lowercase, other characters become "-".
project_name() { # <dir>
  basename "$1" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-\n' '-'
}

# .nvmrc: the current Node LTS major, or the local major when nodejs.org is unreachable.
write_nvmrc() {
  local lts
  lts=$(curl -fsSL https://nodejs.org/dist/index.json 2>/dev/null | python3 -c 'import json,sys; print(next(r["version"] for r in json.load(sys.stdin) if r["lts"]).lstrip("v").split(".")[0])' 2>/dev/null) || lts=$(node -p 'process.versions.node.split(".")[0]')
  echo "$lts" > .nvmrc
}

# bun workspaces + Turborepo root in the current directory.
# npm keeps the order in which keys are first set: extra scripts land between "dev" and "format".
write_monorepo_root() { # <templates-dir> <project> <workspaces-json> <trusted-dependencies-json> [scripts.<name>=<command>...]
  local templates=$1 project=$2 workspaces=$3 trusted=$4
  shift 4
  cp "$templates/monorepo/turbo.json" .
  cat "$templates/monorepo/.gitignore" >> .gitignore
  [ -f package.json ] || echo '{}' > package.json
  npm pkg set name="$project" type=module packageManager="bun@$(bun -v)" \
    scripts.build="turbo run build" scripts.lint="turbo run lint" scripts.typecheck="turbo run typecheck" \
    scripts.test="turbo run test" scripts.e2e="turbo run e2e" scripts.e2e:install="turbo run e2e:install" \
    scripts.dev="turbo run dev" "$@" scripts.format="turbo run format" \
    scripts.prepare="lefthook install || echo lefthook-not-installed"
  # bun runs dependency install scripts only for trustedDependencies (root package.json)
  npm pkg set private=true workspaces="$workspaces" trustedDependencies="$trusted" --json
  bun add -d turbo lefthook
  write_nvmrc
}

# lefthook.yml jobs of one app in a monorepo.
hook_jobs() { # <app> <oxlint-glob> <prettier-glob>
  cat <<YAML
    - name: $1-oxlint
      root: apps/$1/
      glob: "$2"
      run: bunx --no-install oxlint --max-warnings=0 {staged_files}
    - name: $1-prettier
      root: apps/$1/
      glob: "$3"
      run: bunx --no-install prettier --write {staged_files}
      stage_fixed: true
    - name: $1-typecheck
      root: apps/$1/
      glob: "*.{ts,tsx}"
      run: bun run typecheck
YAML
}
frontend_hook_jobs() { hook_jobs frontend "*.{js,jsx,ts,tsx}" "*.{js,jsx,ts,tsx,json,css,md}"; }

# prepare does not always run on bun install; install the git hook explicitly.
install_git_hook() {
  if git rev-parse --git-dir >/dev/null 2>&1; then
    bunx --no-install lefthook install || echo "WARN: lefthook hook not installed (core.hooksPath is set). See railcat-scaffold SKILL.md." >&2
  fi
}
