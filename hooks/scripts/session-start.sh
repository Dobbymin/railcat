#!/usr/bin/env bash
# Inject .railcat/config.yaml into the session context when present.
cfg="${CLAUDE_PROJECT_DIR:-$PWD}/.railcat/config.yaml"
[ -f "$cfg" ] || exit 0
echo "railcat config (.railcat/config.yaml):"
cat "$cfg"
