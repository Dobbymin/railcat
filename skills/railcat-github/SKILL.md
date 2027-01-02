---
name: railcat-github
description: Run the railcat GitHub flow — create parent/child issues from an approved mvp.md or quick prd.md, branch per issue, commit, open a PR, turn unfinished acceptance criteria into follow-up issues, and squash-merge when another agent reviewed the change, the app was verified by running it, PR comments are handled, and required CI checks pass; or implement all open issues in parallel worktrees. Use when the user runs /railcat:issues, /railcat:work, /railcat:work all, /railcat:pr, or asks to create issues from the MVP, start work on an issue, work on all issues in parallel, or open and merge a PR.
---

# railcat-github

Flow: issue → branch → commit → 별도 리뷰 → 실행 검증 → push → PR → CI → follow-up issues → PR comments → squash merge → issue closed.

## Output language

Issue titles and bodies, PR titles and bodies, commit subjects, and messages to the user MUST be written in Korean. Commit `type`, branch names, labels, code, and paths stay in English.

## 0. Preflight (every command)

Before section 0.5 too, with a user present run `node <railcat skill dir>/scripts/audience.mjs get` once per session (`../railcat` next to this skill). Only for `non-developer`, read and follow `../railcat/references/non-developer.md`. For `developer`, `unset` or an error, continue without a question or notice. Workers and `RAILCAT_AUTOMATION` skip this check.

1. Run `gh auth status`.
   - No account yet, or the user does not know how → `railcat-accounts` `references/accounts.md` GitHub, then continue here.
   - Not authenticated → tell the user to run `gh auth login` in their own terminal, then stop.
   - MUST NOT ask for, accept, or store a token in chat.
2. Run `gh repo view --json nameWithOwner,defaultBranchRef`. No GitHub remote → tell the user, stop.
3. Read `.railcat/config.yaml` if present. Defaults when missing:
   ```yaml
   github: { autoMerge: true, requiredChecks: [lint, typecheck, test], parallel: 4 }
   ```
4. When the runtime's permission check refuses a command (e.g. "Blocked by auto mode"), follow [references/permissions.md](references/permissions.md). MUST NOT work around the refusal or change permission settings.

## 0.5 Bootstrap (`/railcat:init` start)

Run before preflight when `/railcat:init` starts. Each step is skipped when already satisfied.

1. `gh` missing (`command -v gh` fails; on Windows `where gh`) → ask: "gh가 설치되어 있지 않습니다. 설치할까요?". Only on yes, run the OS command: macOS `brew install gh`, Windows `winget install --id GitHub.cli`. Other OS → point to https://cli.github.com and stop. Then tell the user to run `gh auth login` in their own terminal and stop (MUST NOT handle tokens).
   No account yet, or the user does not know how → `railcat-accounts` `references/accounts.md` GitHub, then continue here.
   Also run `gh auth status` here; when `gh` exists but is not logged in, give the same `gh auth login` instruction and stop.
2. Not a git repo → ask, then `git init -b main`.
3. No `origin` remote → ask: "원격 저장소를 연결할까요? (기존 원격 레포 연결 / `gh repo create`로 새로 만들기)".
   - Existing: ask for the URL, `git remote add origin <url>`, then `git fetch origin`. When the remote already has a default branch (e.g. created with a README), run `git checkout -b <default> origin/<default>` (or switch to the existing branch and track it) and skip step 4: `.railcat/config.yaml` is then added through the normal issue → branch → PR flow.
   - New: ask name and public/private, then `gh repo create <name> --<public|private> --source=. --remote=origin`.
4. No commits yet (`git rev-parse HEAD` fails) → write the default `.railcat/config.yaml` (section 0 defaults), then `git add .railcat && git commit -m "chore: railcat 설정 추가"` and `git push -u origin <default>`. This first commit and its first push are the ONLY allowed default-branch commit/push (guard hook allows the commit only while the repo has no commit, and the push only while the repo has exactly 1 commit and no `origin` remote refs). Everything after goes through issue → branch → PR.

## 1. Repo setup (first run only)

Do this when `.github/ISSUE_TEMPLATE/feature.md` is missing. First show the user what steps 1–2 will add and ask once; steps 3–5 each ask separately.

1. Copy templates from `templates/github/` (relative to this SKILL.md) into the repo's `.github/`:
   - `ISSUE_TEMPLATE/{feature,bug,chore}.md`
   - `pull_request_template.md`
   - `workflows/ci.yml` — only if `.github/workflows/` has no CI yet. It runs `bun run <task>` when `package.json` exists and `scripts/rust.sh <task>` when `Cargo.toml` exists (both when the repo has both); in an existing repo with another package manager or no `scripts/rust.sh`, change the setup, install, and run steps to match it. Every `github.requiredChecks` entry MUST be a matrix task; extra tasks (e.g. `build`) MAY run without being required.
2. Labels. Create each only if missing (`gh label list`), with `gh label create <name> --color <hex>`:

   | Label | Color |
   |---|---|
   | `feat` | `1D76DB` |
   | `fix` | `D73A4A` |
   | `refactor` | `A2EEEF` |
   | `chore` | `C5DEF5` |
   | `docs` | `0075CA` |
   | `test` | `BFD4F2` |
   | `HIGH` | `B60205` |
   | `MEDIUM` | `FBCA04` |
   | `LOW` | `0E8A16` |

   Labels have no prefix (`fix`, not `type:fix`).
3. If `github.defaultLabelsAsked` is not `true` in `.railcat/config.yaml`, ask once: "GitHub 기본 라벨(`bug`, `enhancement` 등)을 삭제할까요?" Delete only on yes. Record `github.defaultLabelsAsked: true` in `.railcat/config.yaml`.
4. Branch protection. Check with `gh api repos/{owner}/{repo}/branches/{default}/protection`. If existing protection exists, warn before changing reviews/restrictions; if required status checks are missing, show the user this command and run it only on yes:
   ```bash
   gh api -X PUT repos/{owner}/{repo}/branches/{default}/protection \
     -F 'required_status_checks[strict]=true' \
     -f 'required_status_checks[contexts][]=lint' \
     -f 'required_status_checks[contexts][]=typecheck' \
     -f 'required_status_checks[contexts][]=test' \
     -F enforce_admins=false -F required_pull_request_reviews=null -F restrictions=null
   ```
   Use one `contexts[]` line per entry in `github.requiredChecks`.
   If the check returns HTTP 403 with "Upgrade to GitHub Pro or make this repository public", protection is unavailable on this plan (private repo, free plan). Tell the user once, skip this step, and record `github.branchProtection: unavailable` in `.railcat/config.yaml`.

Commit setup files via the normal flow (issue → branch → PR). MUST NOT commit them to the default branch directly.

## 2. `/railcat:issues` — issues from MVP

Source: `<docs>/prd.md` when it has `level: quick` (its section 6), otherwise `<docs>/mvp.md`. Precondition: the source has `status: approved`. Otherwise stop and point to `/railcat:prd` or `/railcat:mvp`.

Resolve `<docs>` with the check of `railcat-docs` section 1 first. Wiki unavailable → stop: create no issue, because the numbers could not be written back and the next run would create them again.

1. Parse every Epic (`E-NN`) and Task (`T-NNN`). One that already has `이슈: #N` keeps its issue: do not create it again, and use `#N` for links and dependencies.
2. Build the issue list:
   - Epic → parent issue, label `feat` + its priority.
   - Task → child issue, labels = the task's `type` and `priority`.
   - Body follows `feature.md` / `bug.md` / `chore.md` (by type) section order: 배경 / 목표 / 작업 범위(MUST, MUST NOT) / 관련 파일 / 완료 조건 / 의존 이슈 / 상위 이슈. Carry the task's acceptance criteria verbatim as `- [ ]` items.
   - Title: `[T-001] <task 제목>` for tasks, `[E-01] <epic 제목>` for epics.
3. Show the user a preview table (ID, title, labels, parent, depends-on) and ask: "이 N개 이슈를 생성할까요?" MUST NOT create anything before yes.
4. Create epics first, then tasks in topological order of the dependency DAG, so 의존 이슈 can reference real `#N`.
5. Link each task to its epic:
   ```bash
   gh api graphql -f query='mutation($p:ID!,$c:ID!){addSubIssue(input:{issueId:$p,subIssueId:$c}){issue{number}}}' \
     -f p=<parent node id> -f c=<child node id>
   ```
   Node ids: `gh issue view <N> --json id --jq .id`.
   On failure, fall back: append `- [ ] #<child>` to the parent body under a `## 하위 이슈` section.
6. Write the mapping back into the source (add `이슈: #N` to each Epic and Task table). Bump nothing; this is not a content change. When writing fails, give the user the full list of IDs and issue numbers, and write it back before any other issue is created.
7. Report created issue numbers.

## 3. `/railcat:work #N` — branch and implement

1. `gh issue view N --json title,body,labels,state`. Closed → stop.
2. Branch name: `{type}/{N}-{slug}`.
   - `type` = the issue's type label (`feat` if none). Take it from the label only; never infer it from the files you change.
   - `slug` = English kebab-case summary of the title, at most 4 words. Example: issue #12 "대시보드 UI 구현" → `feat/12-dashboard-ui`.
3. `git fetch origin && git switch -c <branch> origin/<default>`. If the branch exists, switch to it. One issue that needs several PRs, or code of a PR that is not merged yet → choose the strategy with [references/pr-strategy.md](references/pr-strategy.md) section 1 first. Parallel mode (worker): always from `origin/<default>`.
4. Implement against the issue's 작업 범위 and 완료 조건. MUST NOT touch files outside 관련 파일 without saying why.
   - **Assumptions**: State them before coding. If the issue reads more than one way, ask; never pick silently. Parallel mode (worker): pick the most conservative reading inside 작업 범위 and record it under `가정` in the PR body; if the reading changes 작업 범위 or has an outward effect, stop and report `failed`.
   - **Simplicity**: Only what the issue asks. No options, interfaces, or config "for later"; no error handling for impossible cases. Extracting a function or hook that separates mixed abstraction levels in code you are writing is allowed.
   - **Surgical**: Do not reformat, rename, or refactor code the issue does not need. In an existing file, match that file's style; new files follow `docs/conventions/`. Never rewrite files only to match conventions; note the mismatch under 남은 작업. Remove only what your change made unused.
   - **Scope**: A simpler approach that changes 작업 범위 goes to 남은 작업 / 후속 이슈 후보, not into this branch.
   - **Guides**: Where the issue is silent, decide by `docs/PRODUCT.md`, `docs/DESIGN.md`, and `docs/SECURITY.md` when they exist. With a `prd.md` of `level: quick`, its 보안 and 데이터 처리 sections are the security guide. `prd.md` is in `<docs>` (`railcat-docs` section 1); if that is an unavailable wiki, say so in the PR body instead of assuming there is none.
   - **Documents**: When the issue changes a document (README, guide, `docs/`; not the files `railcat-docs` lists as not covered), follow `railcat-docs` "Documents changed while working on an issue".
   - **Verify**: Turn each 완료 조건 into a check you run. `bug` issues: commit a failing regression test before the fix.
5. Commit per logical unit:
   - Before each commit, review `git diff --staged` yourself. Check:
     1. Changes outside the issue's 작업 범위 or 관련 파일
     2. Secrets: `.env`, tokens, keys, credentials
     3. Debug leftovers: `console.log`, commented-out code, stray TODO
     4. Unintended files: lockfile churn unrelated to the change, build output, binaries
     5. More than one logical unit in this commit
   - Fix what you find, re-stage, and review again. Then tell the user the result in one line (e.g. "diff 검토: 이상 없음" or "diff 검토: 디버그 로그 2건 제거"). No user approval gate.
   - Format: `<type>: <한글 요약> (#N)`. Example: `feat: 대시보드 레이아웃 구현 (#12)`.
   - `type` ∈ `feat` `fix` `refactor` `chore` `docs` `test`.
   - MUST NOT use `--no-verify`. If a git hook fails, fix the cause and commit again.
6. Tick the 완료 조건 items in the issue body that are now verifiably done (`gh issue edit N --body-file`).

## 4. `/railcat:pr` — PR, follow-ups, merge

Run on the issue branch. From the creation of the PR until the cleanup after its merge, act as the `steward`: [references/pr-strategy.md](references/pr-strategy.md) says what to do after each event, for stacked PRs, conflicts, and merges that deploy. This adds no permission.

1. Extract `N` from the branch name. Before pushing, review the whole branch once with `git diff origin/<default>...HEAD` against the §3-5 checklist; this catches problems that span commits (code added then removed, scope creep). Fix with a new commit.
   Then the **별도 리뷰**: another agent, which did not write the change, reviews it. Follow [references/review.md](references/review.md) section 1 until the result is `통과`, or stop as it says.
   Then the **실행 검증**: follow the repo's `.claude/skills/verify/SKILL.md` on `HEAD` and keep its report. A fix makes a new commit, so review and verify again. Then push with `bash <this skill dir>/scripts/pr.sh push`. Every later push to this branch uses the same command: it first turns off GitHub's auto-merge if somebody turned it on. MUST NOT run `git push` directly.
   - The skill is missing → ask to create it with the `railcat` skill's `references/verify.md` (as its own issue and PR). Until then, or when the user declines, the result is `미실행`, except that a diff that cannot change a running app is `해당 없음`. Parallel mode (worker): do not ask; the same results apply.
   - `실패` or `미실행` → still push and create the PR, so the work is visible, but step 4 does not merge it.
2. Follow-ups: read the issue's 완료 조건. For each unchecked item:
   - Create a follow-up issue (same type label, same parent via `addSubIssue`, body references `#N`).
   - Show the list to the user first and create only on yes.
   - Parallel mode (worker): create nothing; list the items under 남은 작업 in the PR body and return them as 후속 이슈 후보.
3. Create the PR with `pull_request_template.md` sections: 요약 / 관련 이슈 (`Closes #N`; when the issue has several PRs, only the last one, the others `Refs #N`) / 변경 사항 / 검증 (commands actually run and their result) / 별도 리뷰 (result, rounds, fixed 차단 findings, open findings) / 실행 검증 (the verify report as is) / 가정 (or "없음") / 남은 작업 (follow-up links or "없음") / 스크린샷.
   - Title = the main commit subject.
4. Merge gate — all MUST hold for automatic merge:
   - The 별도 리뷰 is `통과` for the change at the PR head, or `해당 없음` (documents only).
   - `pr.sh comments <M>` lists nothing. Handle what it lists with [references/review.md](references/review.md) section 3.
   - The 실행 검증 is `통과` or `해당 없음`, recorded for the exact commit that is the PR head. After a later commit that changed only docs, comments, tests, or CI, record `해당 없음` for it (verify skill section 1).
   - `github.autoMerge` is `true`.
   - Branch protection on the default branch lists every `github.requiredChecks` entry as a required status check.
   - The PR goes into the default branch and holds its newest commit, so the results above are about what will be on it.
   - The merge starts no deployment, or a person still approves that deployment ([references/pr-strategy.md](references/pr-strategy.md) section 5).
   `pr.sh merge` in step 5 checks the first three and the last two.
   If the 별도 리뷰, comments, or 실행 검증 condition fails: leave the PR open, report the reason and the steps to check by hand, and stop. Merge only when a new run passes, or when the user, knowing the result, tells you to merge this PR. Parallel mode (worker): report `failed`.
   Wrong or outdated base → `pr.sh sync`, or wait for the PR below. The merge deploys → only the question in [references/pr-strategy.md](references/pr-strategy.md) section 5, which names the deployment.
   If another condition fails, do not auto-merge: tell the user which condition failed and ask "PR #M을 squash merge할까요?".
   Exception — protection unavailable: if the protection API returns the plan-limit 403 (or `github.branchProtection: unavailable` is set), the branch protection condition is waived: `pr.sh merge` itself requires every check it is given to pass. Any other 403/401/404 or network error is not this exception: stop and ask.
5. Merge: `bash <this skill dir>/scripts/pr.sh merge <M> <every github.requiredChecks entry>`, e.g. `merge 12 lint typecheck test`. It waits for these checks, then looks at the review, the 실행 검증 and the comments again, and merges the exact commit they belong to. Run it as a command of its own: no pipe such as `| tail`, which hides the exit code, and not joined with the 실행 검증 or the push. Exit code 75 → the checks are still running, or GitHub is still computing the state of the PR or does not show the last push yet: run it again, for at most 30 minutes in total; a check that never appears or was skipped → ask the user (parallel mode: report `failed`). It refuses when the default branch uses a merge queue: leave the PR open and tell the user. Exit code 4 → the merge deploys without a confirmed approver: references/pr-strategy.md section 5. "does not hold the newest", or "not mergeable" with `BEHIND` or `DIRTY` → `pr.sh sync` (step 6); `BLOCKED` or another state → tell the user what is missing. It stays with you until the merge: MUST NOT turn on GitHub's auto-merge, which would merge over a comment left while CI runs. MUST NOT work around a refusal with `gh pr merge`, except when the user tells you to merge after seeing the result. In a repo without the verify skill, a diff that cannot change a running app adds `--not-runnable "<reason>"` after the PR number.
6. CI fails → read `gh run view <id> --log-failed`, fix on the same branch, commit, run the 별도 리뷰 and the 실행 검증 again on the new commit, push with `pr.sh push`, update the report in the PR body, and repeat steps 4–5. The same applies after `pr.sh sync`, which merges the default branch into the PR; when that merge does not touch the change itself, `review.sh gate` still passes and only the 실행 검증 is repeated. MUST NOT bypass checks or merge with failing checks.
7. After merge: `git switch <default> && git pull`, delete the local branch, confirm issue `N` is closed.
   - Parallel mode (worker): skip this step; the orchestrator cleans up (section 6).

## 5. MUST NOT

| Action | Reason |
|---|---|
| Commit or push to the default branch | Every change goes through a PR |
| `git push --force` / `-f`, `--no-verify` | Destroys history / skips checks |
| Create issues, labels, protection rules without the user's yes (the recorded `non-developer` consent counts within its scope) | Outward-facing writes |
| Merge with failing or missing required checks | Breaks the merge safety contract |
| Run parallel mode without the section 4-4 merge gate | Waves depend on automatic merge |
| Review your own change as the 별도 리뷰, or record its result yourself | The author misses the same thing twice |
| Merge automatically with 별도 리뷰 `차단` or `미실행`, 실행 검증 `실패` or `미실행`, or report `통과` for something you did not run | Nobody looks at the app after an automatic merge |
| Merge a PR that deploys without an approver or the user's yes to that deployment | A yes to the merge is not a yes to the deployment |
| Ask for or print tokens | Secrets stay out of chat |

## 6. `/railcat:work all` — parallel implementation

First read [references/permissions.md](references/permissions.md): section 2 adds a line to the step 3 plan and a wording to its question, and section 3 says what to do when a merge is refused.

Run from the main checkout. Choose the execution mode matching the current runtime's capabilities:

| Tier | Runtime capability | Worker isolation & dispatch |
|---|---|---|
| 0 | Session spawning (e.g., Claude desktop app `start_session`) | Start one session per issue: `initiation: "user_asked"` (the step 3 yes), `context: "fresh"`, `use_worktree: true`, brief `agents/railcat-worker.md 지침대로 issue #N 처리`. Up to `P` running. The worker's no-asking rule stays; the user can open a session to steer it. |
| 1 | Native worktree subagent (e.g., Claude Code `railcat:railcat-worker` with `isolation: worktree`) | Launch up to `P` background workers (`issue #N`). |
| 2 | General subagent without built-in worktree isolation (e.g., Antigravity `invoke_subagent`, Codex CLI multi-agent `spawn_agent`) | Orchestrator runs `git worktree add ../<repo>-wt-<N> -b <type>/<N>-<slug>` (or `Workspace: "share"`/`"branch"`), then launches up to `P` subagents passing `issue #N`, `worktree: <absolute path>`, and section 5 `MUST NOT` rules. |
| 3 | Single-agent runtime or subagents disabled (e.g., single-agent Hermes / CLI session) | Execute ready issues sequentially in dependency DAG order (`sections 3` → `4`), waiting for CI/merge before starting the next issue. |

1. Preconditions — stop with the reason when one fails:
   - The section 4-4 merge gate can hold: `github.autoMerge` is `true`, and branch protection lists the required checks or is unavailable on this plan (`github.branchProtection: unavailable`). Also read `deploy.trigger` and `.github/workflows/`: when a merge deploys and no approver is set up ([references/pr-strategy.md](references/pr-strategy.md) section 5), every PR will stop open, so tell the user before they decide. Otherwise waves cannot advance; point to section 1 step 4, or to `/railcat:work #N` one at a time.
   - `.claude/skills/verify/SKILL.md` exists, and what it needs is available here (e.g. Docker is running, the Playwright browser is installed, a desktop window can be operated). Check this now, because workers cannot ask. Skill missing → offer to create it first (section 4-1). Something else missing → tell the user which issues will stop at `미실행` with their PR open, and continue only on yes.
   - Workers can start another agent for the 별도 리뷰 (Tier 0–2 runtimes with nested agents). If not, tell the user that every PR will stop open for their review, and continue only on yes.
   - The main checkout has no uncommitted changes.
2. Collect open task issues (`gh issue list --state open`; tasks only, not epics) and each one's 의존 이슈. An issue is ready when every 의존 이슈 is closed. Leave out issues whose body says `사용자 승인 필요: 병렬 실행 제외` and everything that depends on them; list them in the plan and the report as work for `/railcat:work #N`.
3. Show a wave plan table (wave, issue, title, depends-on) and ask once: "N개 이슈를 병렬로 구현하고, 별도 리뷰, 실행 검증, CI를 통과하면 자동 머지할까요? (동시 최대 P개)". P = `github.parallel`. Start nothing before yes.
4. Launch ready issues using the highest available tier above (at most `P` concurrently for Tiers 0–2; 1 at a time for Tier 3). Queue the rest.
5. When a worker (or sequential issue) returns — Tier 0: when a session's turn-end note arrives, treat the note as a hint only and take the status from `gh pr view <M> --json state` (`MERGED` → `merged`). If notes stop arriving after many automatic continuations, report the running sessions and ask the user to say "계속":
   - `merged` → note the worktree's branches, `git worktree remove <worktree>`, delete those local branches (`git branch -D`), `git pull` in the main checkout, then launch newly ready issues into free slots.
   - `failed` → mark the issue and every issue that depends on it, directly or transitively, as `blocked`. Keep its worktree. Independent issues continue. When only the 별도 리뷰, an answer to a comment, or the 실행 검증 is missing, list the open PR and what to check by hand; once the user has checked and merged it, dependent issues are ready again.
   - `pending` → check `gh pr view <M> --json state` later; treat it as `merged` once merged.
6. When no worker is running and no issue is ready: collect every 후속 이슈 후보, show them, and create them via section 4-2 only on yes. New follow-up issues are not started automatically; list them in the report.
7. Report a table: issue, status (`merged` / `blocked` / `pending`), PR, reason. Point to `/railcat:work #N` for blocked issues; their worktrees are kept.
   - Tier 0: add each issue's session link. For blocked issues, point first to continuing in that session, then `/railcat:work #N`. Do not archive sessions automatically; ask once whether to archive the merged ones.
