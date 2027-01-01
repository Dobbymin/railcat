---
name: verify
description: Start this app and use the changed feature the way its user does, then report 통과, 실패, 미실행 or 해당 없음. Use before opening or merging a PR, before pushing a fix to an open PR, or when asked whether a change really works. Lint, type check and tests do not replace it.
---

# Verify

Run from the repo root of the checkout that has the change. Reports are written in Korean.

## 1. Decide what to check

1. Read `git diff origin/<default branch>...HEAD` and the issue's 완료 조건.
2. Nothing in the diff can change the running app (docs, comments, tests, CI, lint or editor config only) → run `bash .claude/skills/verify/verify.sh skip "<reason>"`, report `해당 없음` and stop. After a commit that already passed, look only at what changed since then; after `실패` or `미실행`, a new commit of docs does not turn the result into `해당 없음`. Dependency, build, migration and environment changes are NOT in this group: at least start the app.
3. Otherwise list the checks: each changed behavior as its user meets it, one failure or edge case per behavior, and one existing feature next to it.

## 2. Start

`$v` below is `.claude/skills/verify/verify.sh`. It keeps the lock, the processes and the result. MUST NOT edit its files under `.git/railcat-verify` by hand.

1. Commit everything first. `bash $v begin` refuses uncommitted and untracked files, because the app would run code that is not in the commit.
2. Exit code 75 → another checkout of this clone is verifying (they share ports and the database). Retry every 30 seconds for up to 25 minutes, then report `미실행`. A lock left by a dead session is taken over by `begin` 20 minutes after its last sign of life, so never delete one.
3. Start each process with `bash $v start <name> '<command>'`. Before `docker run --name <c>`, run `bash $v container <c>`.

<!-- FILL: one row per process, in start order. Only commands that were run successfully in this repo. -->
| Process | Start command | Ready when |
|---|---|---|

- Port already in use → MUST NOT stop that process. Use another port if the command allows it, otherwise report `미실행`.
- Pass settings as environment variables on the command. MUST NOT edit `.env.local`, and MUST NOT connect to a shared, staging or production service.

## 3. Use the feature

<!-- FILL: keep only the rows this repo has. -->
| Surface | How |
|---|---|

- Run `bash $v renew` before every check. It fails when another checkout took over after 20 minutes without a sign of life: begin again.
- Observe the result itself: the response body and the stored row, or the screen. A process that starts, a 200 without its body, or a passing test is not enough.
- Read the process logs and the browser console for new errors.
- A check fails → `bash $v end 실패`, fix the cause, commit, and start again from section 2. MUST NOT fix files while the app of this run counts as the result. MUST NOT weaken a check to pass.

## 4. Stop

Always, also after a failure: delete the temporary files you made in the repo, then `bash $v end <통과|실패|미실행>`. Run `end` as a command of its own, after you have read the output of every check: joined to the checks, it records a result nobody has seen. It stops the recorded processes with their children and the recorded containers, records the result for the commit, and releases the lock. When it says that files or `HEAD` changed during the run, the result is `미실행`: commit and verify again.

## 5. Report

```
실행 검증: 통과 | 실패 | 미실행 | 해당 없음
커밋: <the commit that `end` printed>
확인: <한 줄에 하나씩, 한 일 → 본 결과>
사유: <통과가 아닐 때만>
```

- `통과`: every check from section 1 was done on this commit and succeeded.
- `실패`: a check gave a wrong result that you could not fix.
- `미실행`: any check could not be done (a tool, port, credential or display is missing). Never report it as `통과`.
