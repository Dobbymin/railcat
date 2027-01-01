---
id: review
description: 구현자와 분리된 에이전트가 변경을 검토해 P0부터 P3까지 등급을 매기고 머지를 막을 지적을 판정한다
argument-hint: "[브랜치, PR 또는 변경 설명]"
aliases: [code review, second opinion, 리뷰, 코드 리뷰, 검토]
principles: [independent-verification, risk-aware-execution, respect-budgets]
roles: [reviewer]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `review`.

Request: $ARGUMENTS

# Review

Preconditions: there is a change to judge. With an empty request, take the current branch against the default branch, including uncommitted changes.

1. Read the success criteria and contracts (request, issue, documents) and the whole diff from the merge base. Name the risk: `low` (a simple document), `medium` (ordinary feature or fix), `high` (authentication, payment, schema or data migration, CI, hooks, policy), `critical` (deleting production data, irreversible migration, production permissions). Take the highest that any changed file or behavior reaches.
2. Choose the reviewers by risk and scope. Add only the angles the change touches: security, correctness, performance, tests, UX.

   | Risk | Reviewers |
   |---|---|
   | low | one |
   | medium | one, with the angles the change touches |
   | high, critical | one per touched angle, at most three, and one of another vendor |

3. **You do not judge.** Start each reviewer as a new sub-agent with `references/roles/reviewer.md` and `references/playbooks/interrogate.md`. Give it the goal, the criteria, the base commit and the open findings, not your conclusion. This playbook requires that sub-agent, so the user's request covers it. Reading your own change again is not a review. When none can be started, the result is `미실행`. Do not edit or commit from the moment a reviewer starts until its result is recorded. When the content changed anyway, start a new review.
4. Another vendor, only for a provider the user approved (`models.providers` in the railcat config, or the user said so in this conversation). Never send code to one otherwise, and never add the approval yourself. A stronger or weaker model of the same vendor is not another vendor. A requested model or tool that is not available is reported, not swapped. Without this review a `high` change is not eligible for automatic merge: say so.
5. Grade every finding with its location (`file:line`) and evidence (input or sequence, and the wrong result).

   | Grade | Meaning | Blocks the merge |
   |---|---|---|
   | `P0` | data loss, security hole, core use broken | yes |
   | `P1` | wrong behavior users will meet | yes |
   | `P2` | smaller defect | only when it breaks a stated contract or criterion: name it |
   | `P3` | suggestion | no |

6. A blocking finding stays open until the content is fixed and a new review confirms it, or a reviewer who is not the author dismisses it with a reason. A later review that does not mention it does not close it. Run at most `review.max_rounds` rounds (3 without a setting). Still open then → stop and give the user the findings and evidence.
7. Report in Korean: the target commit, the reviewers and their vendors, findings by grade, dismissed ones with the reason, the verdict (`통과`, `차단` or `미실행`) and what was not checked.

Evidence with the engine (optional), when `~/.railcat/engine/railcat` has the `review` command. Without it, everything above still applies and no automatic merge judgement exists.

- Order: commit, then `verify run` for each required check, then the reviews, then `gate`. A later commit or edit makes all of them stale. So does going back to an older commit: `gate` needs a passing review of this commit that is newer than every blocking finding. For a `high` change that includes the other vendor, so run `cross` last.
- A reviewer of the same runtime records its own result; you never write or edit one: `railcat review record --author <vendor> --reviewer <vendor>` with `{"findings":[{"grade":"P1","location":"a.go:3","summary":"...","evidence":"...","violates_contract":false}],"resolutions":[{"id":1,"action":"fixed","reason":"..."}]}` on stdin. `violates_contract` is required for `P2`. Vendors are `anthropic`, `openai` and `google`: the vendor of the model, not of the tool.
- Another vendor: `railcat review cross --author <vendor> --provider <vendor> [--model <name>]` runs its CLI read only on the current change. `google` needs a Gemini model name.
- `railcat review status` lists open findings and their ids.
- `railcat review gate --require <checks> --author <vendor>` says whether every condition for an automatic merge holds, and why not. It merges nothing and grants no permission: the `railcat-github` merge conditions still apply.
- `gate` trusts the check names and the author you pass. It takes a check only when `verify status` would, and only from a run the engine observed: a reported `PASS` or `NOT_APPLICABLE` does not count.
- A finding also applies to every other branch that changes a file its review covered, also after a merge. Closing counts only on the branch whose review closed it, while that branch holds the reviewed commit: a reset, amend or rebase after the closing review opens it again, so merge the default branch instead. A later branch that changes the file resolves it again in its own review, as `fixed` when its content handles it. It is lost when a file that is new on the branch is renamed while the work also moves to another branch name with rewritten commits: review again there from the start.

Required evidence: the reviewer's result with location and evidence for each finding.

Must not:
- Edit the code under review, or merge it.
- Commit, push, open an issue or a PR unless the request asks for it.
