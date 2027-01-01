#!/usr/bin/env bash
# Who may change production now? Reads the runs of the deploy workflow; changes nothing.
# Usage: incident-owner.sh [workflow file, default deploy.yml] [branch or tag that deploys, default: the default branch; '*' = any]
# Exit 0: railcat-observability, the last deploy passed. 1: railcat-deploy, it did not.
#      75: nobody, a deploy or rollback is under way. 2: cannot tell.
set -euo pipefail
workflow=${1:-deploy.yml}
unknown() { echo "owner: unknown, $1" >&2; exit 2; }

BRANCH=${2:-$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)} || unknown "the default branch cannot be read"
[ -n "$BRANCH" ] || unknown "the default branch cannot be read"
export BRANCH

# Runs of other branches say nothing about production, except one that somebody started by hand:
# it may have deployed that branch.
# Runs of pull requests (previews) and skipped runs deploy nothing. A rerun keeps its place in the list
# but gets a new startedAt.
runs=$(gh run list --workflow "$workflow" --limit 100 --json databaseId,status,conclusion,startedAt,headSha,event,headBranch --jq '
  map(select((.event | startswith("pull_request") | not) and .conclusion != "skipped"
    and (env.BRANCH == "*" or .headBranch == env.BRANCH or .event == "workflow_dispatch"))) | sort_by(.startedAt) | reverse
  | (map(select(.status != "completed")) + map(select(.status == "completed")))[0] // empty
  | [.status, (.conclusion | if . == "" or . == null then "none" else . end), .databaseId, .headSha, .event, .headBranch] | @tsv') ||
  unknown "the runs of $workflow cannot be read"
[ -n "$runs" ] || unknown "$workflow has no runs on $BRANCH"
IFS=$'\t' read -r status conclusion id sha event ran_on <<< "$runs"

if [ "$status" != completed ]; then
  echo "owner: nobody, run $id is $status ($sha, $event)"
  exit 75
fi
if [ "$BRANCH" != '*' ] && [ "$ran_on" != "$BRANCH" ]; then
  unknown "run $id was started by hand on $ran_on and ended with $conclusion ($sha): it may have deployed that branch"
fi
if [ "$conclusion" != success ]; then
  echo "owner: railcat-deploy, run $id ended with $conclusion ($sha, $event)"
  exit 1
fi
echo "owner: railcat-observability, run $id passed ($sha, $event)"
