#!/usr/bin/env bash
# Who may change production now? Reads the runs of the deploy workflow; changes nothing.
# Usage: incident-owner.sh [workflow file, default deploy.yml]
# Exit 0: railcat-observability, the last deploy passed. 1: railcat-deploy, it did not.
#      75: nobody, a deploy or rollback is under way. 2: cannot tell.
set -euo pipefail
workflow=${1:-deploy.yml}
unknown() { echo "owner: unknown, $1" >&2; exit 2; }

# Runs of pull requests (previews) and skipped runs deploy nothing. A rerun keeps its place in the list
# but gets a new startedAt.
runs=$(gh run list --workflow "$workflow" --limit 100 --json databaseId,status,conclusion,startedAt,headSha,event --jq '
  map(select((.event | startswith("pull_request") | not) and .conclusion != "skipped")) | sort_by(.startedAt) | reverse
  | (map(select(.status != "completed")) + map(select(.status == "completed")))[0] // empty
  | [.status, (.conclusion | if . == "" or . == null then "none" else . end), .databaseId, .headSha, .event] | @tsv') ||
  unknown "the runs of $workflow cannot be read"
[ -n "$runs" ] || unknown "$workflow has no runs"
IFS=$'\t' read -r status conclusion id sha event <<< "$runs"

if [ "$status" != completed ]; then
  echo "owner: nobody, run $id is $status ($sha, $event)"
  exit 75
fi
if [ "$conclusion" != success ]; then
  echo "owner: railcat-deploy, run $id ended with $conclusion ($sha, $event)"
  exit 1
fi
echo "owner: railcat-observability, run $id passed ($sha, $event)"
