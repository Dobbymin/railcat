#!/usr/bin/env bash
# The only way railcat pushes to and merges an issue branch. Run it on that branch.
#   pr.sh push                              turn off auto-merge of the open PR, then push HEAD
#   pr.sh merge <PR> [--not-runnable <reason>] <required check>...
#                                           wait for the checks, then merge if HEAD is the PR head, passed the review
#                                           and verify gates, and no comment is open. Exit 75: no answer yet,
#                                           run it again
#   pr.sh comments <PR>                     list open comments of people with write access: id, author, kind, url
#   pr.sh answer <PR> <id> <file>           reply with the file; resolves a review thread
#   pr.sh seen <PR> <id>                    the comment asks for nothing (kept in this clone only)
# GitHub's own auto-merge is not used: it looks at checks only, so a comment left while CI runs would be merged over.
# An <id> is <node id>@<hash of the text>: an edited comment, or a new reply in a thread, is open again.
# --not-runnable is only for a repo that has no verify skill and a diff that cannot change a running app.
set -euo pipefail
die() { echo "pr.sh: $1" >&2; exit "${2:-1}"; }
top=$(git rev-parse --show-toplevel)
branch=$(git symbolic-ref --quiet --short HEAD) || die "detached HEAD"
default=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true); default=${default#origin/}
case $branch in main|master|"$default") die "refusing to run on $branch";; esac
head=$(git rev-parse HEAD)
here=$(cd "$(dirname "$0")" && pwd)
seen="$(cd "$(git rev-parse --git-common-dir)" && pwd)/railcat-seen-comments"

allowed=" " denied=" "
# only people with write access can ask for a change, or mark one as answered
can_write() { # <login>
  local permission
  case $allowed in *" $1 "*) return 0;; esac
  case $denied in *" $1 "*) return 1;; esac
  # an account that is not a collaborator, such as a bot, is a 404
  if ! permission=$(gh api "repos/{owner}/{repo}/collaborators/$1/permission" --jq .permission 2>&1); then
    case $permission in *"HTTP 404"*) permission=none;; *) die "could not read the permission of $1: $permission";; esac
  fi
  case $permission in admin|write|maintain) allowed="$allowed$1 "; return 0;; esac
  denied="$denied$1 "; return 1
}

# One line per item: kind, node id, author, url, text (base64).
# A reply made by `answer` carries a marker with the id it answers, and is not an item itself.
open_comments() { # <PR>
  local items answered=" " printed=" " kind node author url text id
  items=$(gh api graphql -F owner='{owner}' -F name='{repo}' -F number="$1" -f query='
    query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
      reviewThreads(first:100){totalCount nodes{id isResolved comments(first:100){totalCount nodes{body author{login} url}}}}
      latestOpinionatedReviews(first:100){totalCount nodes{id state author{login} url}}
      reviews(first:100){totalCount nodes{id state body author{login} url}}
      comments(first:100){totalCount nodes{id body author{login} url}}}}}' --jq '
    def who: .author.login // "ghost";
    def answers: [.body | scan("<!-- railcat-answers: ([A-Za-z0-9_=-]+@[0-9a-f]+) -->")] | flatten;
    def marked: who as $w | .url as $u | answers[] | ["answer", ., $w, $u, "-"];
    def text: if . == "" then "-" else @base64 end;
    .data.repository.pullRequest
    | (if ([.reviewThreads,.latestOpinionatedReviews,.reviews,.comments] | any(.totalCount > 100)) or (.reviewThreads.nodes | any(.comments.totalCount > 100))
        then ["many","-","-","-","-"] else empty end),
      (.reviewThreads.nodes[]
        | .id as $id | (if .isResolved then "resolved" else "thread" end) as $kind
        | [.comments.nodes[] | select(answers == [])] as $said
        | ([$said[] | who + ": " + .body] | join("\n") | text) as $text
        | (.comments.nodes[] | marked), ($said[] | [$kind, $id, who, .url, $text])),
      (.latestOpinionatedReviews.nodes[] | select(.state == "CHANGES_REQUESTED") | ["changes-requested", .id, who, .url, "-"]),
      (.reviews.nodes[] | select(.state != "CHANGES_REQUESTED" and .state != "PENDING" and .body != "") | ["review", .id, who, .url, (.body | text)]),
      (.comments.nodes[] | if answers == [] then ["comment", .id, who, .url, (.body | text)] else marked end)
    | @tsv') || die "could not read the comments of PR $1"
  if [ -f "$seen" ]; then answered=" $(tr '\n' ' ' < "$seen") "; fi
  while IFS=$'\t' read -r kind node author url text; do
    if [ "$kind" = many ]; then die "more than 100 comments: check PR $1 by hand"; fi
    if [ "$kind" = answer ] && can_write "$author"; then answered="$answered$node "; fi
  done <<< "$items"
  while IFS=$'\t' read -r kind node author url text; do
    case $kind in ""|answer) continue;; esac
    can_write "$author" || continue
    id="$node@$(printf '%s' "$text" | git hash-object --stdin | cut -c1-12)"
    case $kind in
      comment|review) case $answered in *" $id "*) continue;; esac;;
      # a thread that railcat resolved is open again when its text changed since; one that a person resolved stays closed
      resolved) case $answered in *" $id "*) continue;; *" $node@"*) kind="changed-after-answer";; *) continue;; esac;;
    esac
    # a thread has one line per comment, so that a request below somebody else's comment counts
    case $printed in *" $id "*) continue;; esac
    printed="$printed$id "
    printf '%s\t%s\t%s\t%s\n' "$id" "$author" "$kind" "$url"
  done <<< "$items"
}

pr_head_is_ours() { # <PR>
  local remote pushed open i
  for i in 1 2 3 4 5 6; do
    remote=$(gh pr view "$1" --json headRefOid --jq .headRefOid)
    [ "$remote" != "$head" ] || return 0
    # right after a push the PR still shows the previous commit for some seconds
    pushed=$(git ls-remote origin "refs/heads/$branch" | cut -f1)
    [ "$pushed" = "$head" ] || die "PR head $remote is not the local HEAD $head"
    # a wrong number, or a PR that was merged or closed before the push, never shows it
    open=$(gh pr view "$1" --json state,headRefName --jq '.state + " " + .headRefName')
    [ "$open" = "OPEN $branch" ] || die "PR $1 ($open) does not have the local HEAD $head"
    [ "$i" = 6 ] || sleep "${RAILCAT_STATE_INTERVAL:-3}"
  done
  die "GitHub does not show the pushed commit $head on PR $1 yet" 75
}

wait_for_checks() { # <PR> <check>...
  local pr=$1 end out rows name states running; shift
  end=$(( $(date +%s) + ${RAILCAT_CHECK_WAIT:-75} ))
  while :; do
    # gh exits with 1 or 8 while a check fails or runs, and prints nothing when there is none yet
    out=$(gh pr checks "$pr" --json name,bucket --jq '.[] | ["check", .name, .bucket] | @tsv' 2>&1 || true)
    rows=$(printf '%s\n' "$out" | sed -n $'s/^check\t//p')
    running=
    for name in "$@"; do
      states=$(printf '%s\n' "$rows" | awk -F'\t' -v n="$name" '$1 == n { print $2 }' | sort -u | tr '\n' ' ')
      case $states in
        "pass ") ;;
        *fail*|*cancel*|*skipping*) die "check $name: $states";;
        *) running="$running $name";;
      esac
    done
    [ -n "$running" ] || return 0
    [ "$(date +%s)" -lt "$end" ] || die "no result yet:$running
$out" 75
    sleep "${RAILCAT_CHECK_INTERVAL:-15}"
  done
}

# Merge only when GitHub says it can be merged. An admin is not held back by branch protection, and gh lets through
# every state it does not know as bad. UNKNOWN: GitHub is still computing, e.g. right after another merge.
mergeable_now() { # <PR>
  local state i
  for i in 1 2 3 4 5 6; do
    state=$(gh pr view "$1" --json mergeStateStatus --jq .mergeStateStatus)
    case $state in
      CLEAN|HAS_HOOKS|UNSTABLE) return 0;; # UNSTABLE: only a check that is not required fails
      UNKNOWN) [ "$i" = 6 ] || sleep "${RAILCAT_STATE_INTERVAL:-3}";;
      *) die "PR $1 is not mergeable: $state";;
    esac
  done
  die "GitHub is still computing whether PR $1 can be merged" 75
}

versioned() { case $1 in *[!A-Za-z0-9_=@-]*|*@*@*) false;; ?*@????????????) true;; *) false;; esac || die "$1 is not an id printed by comments"; }

case ${1:-} in
  push)
    # somebody may have turned auto-merge on; GitHub would then merge an unreviewed commit as soon as CI passes
    armed=$(gh pr list --head "$branch" --state open --json number,autoMergeRequest \
      --jq '.[] | select(.autoMergeRequest != null) | .number')
    for n in $armed; do gh pr merge "$n" --disable-auto; done
    git push -u origin HEAD ;;
  merge)
    usage="usage: merge <PR> [--not-runnable <reason>] <required check>..."
    [ $# -ge 3 ] || die "$usage"
    pr=$2; shift 2
    not_runnable=
    if [ "$1" = --not-runnable ]; then not_runnable=${2:-}; [ -n "$not_runnable" ] && [ $# -ge 3 ] || die "$usage"; shift 2; fi
    case $1 in -*|auto|now) die "$usage";; esac
    gates() {
      pr_head_is_ours "$pr"
      bash "$here/review.sh" gate
      if [ -f "$top/.claude/skills/verify/verify.sh" ]; then
        bash "$top/.claude/skills/verify/verify.sh" gate "$head"
      else
        [ -n "$not_runnable" ] || die "no verify skill in this repo: 실행 검증 is 미실행"
      fi
      left=$(open_comments "$pr")
      [ -z "$left" ] || die "open comments on PR $pr:
$left"
    }
    pr_head_is_ours "$pr"
    merged() { [ "$(gh pr view "$pr" --json state --jq .state)" = MERGED ]; }
    if merged; then # an earlier run was cut off after the merge
      echo "PR $pr is already merged"
    else
      gates # do not wait for CI when something is missing already
      wait_for_checks "$pr" "$@"
      gates # again: comments and commits may have arrived meanwhile
      # a queue merges later, over comments that arrive meanwhile
      queue=$(gh api graphql -F owner='{owner}' -F name='{repo}' -F number="$pr" --jq .data.repository.pullRequest.isMergeQueueEnabled \
        -f query='query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){isMergeQueueEnabled}}}')
      [ "$queue" = false ] || die "the default branch uses a merge queue: PR $pr stays open, ask the user"
      mergeable_now "$pr"
      # not --delete-branch: in a worktree gh then fails after the merge, because it cannot switch to the default branch.
      gh pr merge "$pr" --squash --match-head-commit "$head"
      merged || die "PR $pr is not merged yet: look at it on GitHub, its branch is kept"
    fi
    git push --quiet origin --delete "$branch" 2>/dev/null || echo "merged; remote branch $branch is already gone or could not be deleted" >&2 ;;
  comments)
    [ $# -eq 2 ] || die "usage: comments <PR>"
    open_comments "$2" ;;
  answer)
    [ $# -eq 4 ] && [ -s "$4" ] || die "usage: answer <PR> <id> <file>"
    versioned "$3"
    body=$(cat "$4"; printf '\n\n<!-- railcat-answers: %s -->' "$3")
    case $3 in
      PRRT_*)
        gh api graphql -f id="${3%@*}" -f body="$body" -f query='mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{url}}}' >/dev/null
        gh api graphql -f id="${3%@*}" -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}' >/dev/null ;;
      *) printf '%s\n' "$body" | gh pr comment "$2" --body-file - ;;
    esac ;;
  seen)
    [ $# -eq 3 ] || die "usage: seen <PR> <id>"
    versioned "$3"
    case $3 in PRRT_*) die "a review thread is closed with answer, not seen";; esac
    echo "$3" >> "$seen" ;;
  *) die "usage: push | merge <PR> <required check>... | comments <PR> | answer <PR> <id> <file> | seen <PR> <id>" ;;
esac
