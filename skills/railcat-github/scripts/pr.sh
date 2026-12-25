#!/usr/bin/env bash
# The only way railcat pushes to and automatically merges an issue branch. Run it on that branch.
#   pr.sh push                              turn off auto-merge of the open PR, then push HEAD
#   pr.sh merge <PR> auto|now [--not-runnable <reason>]
#                                           merge only when the PR head is HEAD, HEAD passed the review and verify
#                                           gates, and no comment is open
#   pr.sh comments <PR>                     list open comments of people with write access: id, author, kind, url
#   pr.sh answer <PR> <id> <file>           reply with the file; resolves a review thread
#   pr.sh seen <PR> <id>                    the comment asks for nothing (kept in this clone only)
# auto: GitHub merges after the required checks. now: the caller already checked them (local check gate).
# --not-runnable is only for a repo that has no verify skill and a diff that cannot change a running app.
set -euo pipefail
die() { echo "pr.sh: $1" >&2; exit 1; }
top=$(git rev-parse --show-toplevel)
branch=$(git symbolic-ref --quiet --short HEAD) || die "detached HEAD"
default=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true); default=${default#origin/}
case $branch in main|master|"$default") die "refusing to run on $branch";; esac
head=$(git rev-parse HEAD)
here=$(cd "$(dirname "$0")" && pwd)
seen="$(cd "$(git rev-parse --git-common-dir)" && pwd)/railcat-seen-comments"

# One line per open item: id, author, kind, url. A reply made by `answer` carries a marker with the id it answers.
open_comments() { # <PR>
  local printed=" " items answered id author kind url ids allowed=" " denied=" " permission
  items=$(gh api graphql -F owner='{owner}' -F name='{repo}' -F number="$1" -f query='
    query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
      reviewThreads(first:100){totalCount nodes{id isResolved comments(first:100){totalCount nodes{author{login} url}}}}
      latestOpinionatedReviews(first:100){totalCount nodes{id state author{login} url}}
      reviews(first:100){totalCount nodes{id state body author{login} url}}
      comments(first:100){totalCount nodes{id body author{login} url}}}}}' --jq '
    .data.repository.pullRequest
    | (if ([.reviewThreads,.latestOpinionatedReviews,.reviews,.comments] | any(.totalCount > 100)) or (.reviewThreads.nodes | any(.comments.totalCount > 100)) then ["many","-","many","-"] else empty end),
      (.reviewThreads.nodes[] | select(.isResolved | not) | .id as $t | .comments.nodes[] | [$t, (.author.login // "ghost"), "thread", .url]),
      (.latestOpinionatedReviews.nodes[] | select(.state == "CHANGES_REQUESTED") | [.id, (.author.login // "ghost"), "changes-requested", .url]),
      (.reviews.nodes[] | select(.state != "CHANGES_REQUESTED" and .state != "DISMISSED" and .state != "PENDING" and .body != "") | [.id, (.author.login // "ghost"), "review", .url]),
      (.comments.nodes[]
        | (.body | [scan("<!-- railcat-answers: ([A-Za-z0-9_=-]+) -->")] | flatten) as $a
        | if ($a | length) > 0 then ($a[] as $x | [$x, (.author.login // "ghost"), "answer", .url])
          else [.id, (.author.login // "ghost"), "comment", .url] end)
    | @tsv') || die "could not read the comments of PR $1"
  # only people with write access can ask for a change, or mark one as answered
  can_write() {
    case $allowed in *" $1 "*) return 0;; esac
    case $denied in *" $1 "*) return 1;; esac
    # an account that is not a collaborator, such as a bot, is a 404
    if ! permission=$(gh api "repos/{owner}/{repo}/collaborators/$1/permission" --jq .permission 2>&1); then
      case $permission in *404*) permission=none;; *) die "could not read the permission of $1: $permission";; esac
    fi
    case $permission in admin|write|maintain) allowed="$allowed$1 "; return 0;; esac
    denied="$denied$1 "; return 1
  }
  answered=" "
  if [ -f "$seen" ]; then answered=" $(tr '\n' ' ' < "$seen") "; fi
  while IFS=$'\t' read -r id author kind url; do
    if [ "$kind" = many ]; then die "more than 100 comments: check PR $1 by hand"; fi
    if [ "$kind" = answer ] && can_write "$author"; then answered="$answered$id "; fi
  done <<< "$items"
  while IFS=$'\t' read -r id author kind url; do
    [ -n "$id" ] && [ "$kind" != answer ] || continue
    can_write "$author" || continue
    # an answer closes a comment; a thread has its own state, and requested changes wait for the reviewer
    if [ "$kind" = comment ] || [ "$kind" = review ]; then case $answered in *" $id "*) continue;; esac; fi
    # a thread has one line per comment, so that a request below somebody else's comment counts
    case $printed in *" $id "*) continue;; esac
    printed="$printed$id "
    printf '%s\t%s\t%s\t%s\n' "$id" "$author" "$kind" "$url"
  done <<< "$items"
}

case ${1:-} in
  push)
    # auto-merge stays on across pushes, so an unverified commit could merge as soon as CI passes
    armed=$(gh pr list --head "$branch" --state open --json number,autoMergeRequest \
      --jq '.[] | select(.autoMergeRequest != null) | .number')
    for n in $armed; do gh pr merge "$n" --disable-auto; done
    git push -u origin HEAD ;;
  merge)
    pr=${2:-} mode=${3:-}
    case $mode in auto) flag=--auto;; now) flag=;; *) die "usage: merge <PR> auto|now";; esac
    remote=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
    [ "$remote" = "$head" ] || die "PR head $remote is not the local HEAD $head"
    bash "$here/review.sh" gate
    verify="$top/.claude/skills/verify/verify.sh"
    if [ -f "$verify" ]; then
      bash "$verify" gate "$head"
    else
      [ "${4:-}" = --not-runnable ] && [ -n "${5:-}" ] || die "no verify skill in this repo: 실행 검증 is 미실행"
    fi
    left=$(open_comments "$pr")
    [ -z "$left" ] || die "open comments on PR $pr:
$left"
    gh pr merge "$pr" --squash $flag --delete-branch --match-head-commit "$head" ;;
  comments)
    [ $# -eq 2 ] || die "usage: comments <PR>"
    open_comments "$2" ;;
  answer)
    [ $# -eq 4 ] && [ -s "$4" ] || die "usage: answer <PR> <id> <file>"
    case $3 in
      PRRT_*)
        gh api graphql -f id="$3" -F body=@"$4" -f query='mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{url}}}' >/dev/null
        gh api graphql -f id="$3" -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}' >/dev/null ;;
      *) { cat "$4"; printf '\n\n<!-- railcat-answers: %s -->\n' "$3"; } | gh pr comment "$2" --body-file - ;;
    esac ;;
  seen)
    [ $# -eq 3 ] || die "usage: seen <PR> <id>"
    case $3 in PRRT_*) die "a review thread is closed with answer, not seen";; esac
    echo "$3" >> "$seen" ;;
  *) die "usage: push | merge <PR> auto|now | comments <PR> | answer <PR> <id> <file> | seen <PR> <id>" ;;
esac
