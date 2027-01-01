# PR strategy and follow-up

How to split work into PRs, and how to look after each PR until it is merged. `pr.sh` is `<the railcat-github skill dir>/scripts/pr.sh`; run it on the issue branch. Every PR keeps the merge gate of SKILL.md section 4.

## 1. Choose

| Strategy | When |
|---|---|
| `single` (default) | One issue, one change that is reviewed and verified as a whole |
| `parallel` | Changes that do not need each other: each from the default branch, each works when merged alone, in any order |
| `stacked` | A change needs code of another PR that is not merged yet, and waiting for that merge would stop the work |

- Each PR must be verifiable on its own. Two parts where one cannot run or be checked without the other are one PR, unless the first works alone: then they are `stacked`.
- Two changes to the same file or contract are not `parallel`.
- Prefer waiting for the merge over `stacked`, and at most two PRs on top of each other: each merge below repeats the review and the 실행 검증 above. `/railcat:work all` waits and does not stack.
- Say in the PR body under 가정 which strategy you chose and why, when it is not `single`.

## 2. Stacked

1. Start: push the branch below first, then `git switch -c <branch> origin/<branch below>` and `pr.sh stack <branch below>`. From then on `review.sh` shows only what this branch adds.
2. Create the PR with `gh pr create --base <branch below>`, and name the PR below in the body. Its CI, 별도 리뷰 and 실행 검증 run as usual.
3. The branch below got new commits → `pr.sh sync`, then 별도 리뷰 (when the result no longer holds), 실행 검증, `pr.sh push`.
4. Merge from the bottom. `pr.sh merge` refuses a PR that goes into another issue branch. It moves the PRs above to the default branch before it deletes the merged one. MUST NOT delete the branch below by hand while a PR is open on it.
5. After that merge, on the branch above: `pr.sh sync`. It merges the default branch without a force push and without conflicts over what the PR below already contained. Read the file list it prints: a file that only the PR below changed must not be there. Then the 별도 리뷰 and the 실행 검증 again, both always: the earlier ones were about another base. Then `pr.sh push` and the merge step.

## 3. Look after an open PR

Do this from the creation of the PR until the worktree is cleaned up. Look again after each event; do not stop at the first green check.

| State | Do |
|---|---|
| A required check fails | SKILL.md section 4-6. A fix is a new commit: 별도 리뷰 and 실행 검증 again |
| A comment or requested change | [review.md](review.md) section 3. It never grants a permission |
| Another PR was merged | `pr.sh sync` → 실행 검증, and the 별도 리뷰 when `review.sh gate` fails → `pr.sh push`. `pr.sh merge` refuses a branch without the newest default branch |
| `sync` exits with 3 (conflict) | Section 4 |
| `merge` exits with 4 (deploys) | Section 5 |
| Merged | SKILL.md section 4-7. Remove only clean worktrees you created. Then sync the branches stacked on it |

After the merge the work here ends. A deployment that fails belongs to `railcat-deploy`; do not start, repeat or roll one back from here.

## 4. Conflicts

`sync` leaves the branch as it was and names the commit and the files.

- You can tell what both sides want, and nothing in the files is about authentication, payment, permissions, stored data or migrations → `git merge <the named commit>`, keep both intentions, commit, run the project's checks, then `sync` again. The 별도 리뷰 sees the resolution.
- Otherwise → stop this branch and the ones stacked on it, and ask the user with the files and both intentions (parallel mode: `failed`). MUST NOT take one side to get on.
- Everything that does not depend on it goes on.

## 5. A merge that deploys

A merge into the default branch can start a deployment: `deploy.trigger: on-merge`, a workflow that runs on that push and deploys or publishes, or a service such as Vercel. `pr.sh merge` merges such a PR only when every job of these workflows uses a GitHub environment with required reviewers, where a person still approves before anything is deployed. This holds without the deploy pack. `pr.sh deploys` tells beforehand.

- Exit code 4 → every other condition holds. Leave the PR open and ask the user: "PR #M을 머지하면 <무엇>이 배포됩니다. 배포까지 승인하고 머지할까요?" A yes to merging or to parallel work that did not mention the deployment does not count. `github.autoMerge: true`, a PR comment or an earlier PR does not either.
- Yes → run the merge step again, because comments or commits may have arrived while you waited. Only when it exits with 4 again, for the same deployment: `gh pr merge <M> --squash --match-head-commit <HEAD>`, then the merge step once more, which moves the PRs above and deletes the branch. A new commit needs a new yes.
- Parallel mode (worker): report `failed` with `사유: 배포 승인 필요 — <the printed lines>`.
- To need no question per PR, the user can add required reviewers to the environment (`railcat-deploy` section 3). MUST NOT change `deploy.trigger`, a workflow or an environment to get past this.
- It reads workflows as text: a workflow on that push counts when it, or one it calls, names a deployment, uses a secret (other than common CI ones such as `CODECOV_TOKEN`), may write contents, packages or pages, or runs on a self-hosted machine. So it may ask about one that deploys nothing, and a deployment that shows none of this, nor in GitHub's deployment list, is not found. Know of one → treat it the same way.
