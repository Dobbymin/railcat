---
name: verify
description: Start this app and use the changed feature the way its user does, then report 통과, 실패, 미실행 or 해당 없음. Use before opening or merging a PR, before pushing a fix to an open PR, or when asked whether a change really works. Lint, type check and tests do not replace it.
---

# Verify

Run from the repo root of the checkout that has the change. Reports are written in Korean.

## 1. Decide what to check

1. Read `git diff origin/<default branch>...HEAD` and the issue's 완료 조건.
2. Nothing in the diff can change the running app (docs, comments, tests, CI, lint or editor config only) → report `해당 없음` with that reason and stop. Dependency, build, migration and environment changes are NOT in this group: at least start the app.
3. Otherwise list the checks: each changed behavior as its user meets it, one failure or edge case per behavior, and one existing feature next to it.

## 2. Start

One verification at a time per clone, because worktrees share ports and the database:

```bash
lock="$(git rev-parse --path-format=absolute --git-common-dir)/railcat-verify.lock"
mkdir "$lock" && git rev-parse --show-toplevel > "$lock/owner"
```

`mkdir` fails → another verification is running. Retry for up to 15 minutes, then report `미실행` with the content of `$lock/owner`. MUST NOT remove a lock you did not create.

<!-- FILL: one row per process, in start order. Only commands that were run successfully in this repo. -->
| Process | Start command | Ready when |
|---|---|---|

- Run each process in the background, write its output to a log file outside the repo, and record its process id.
- Port already in use → MUST NOT stop that process. Use another port if the command allows it, otherwise report `미실행`.
- Pass settings as environment variables on the command. MUST NOT edit `.env.local`, and MUST NOT connect to a shared, staging or production service.

## 3. Use the feature

<!-- FILL: keep only the rows this repo has. -->
| Surface | How |
|---|---|

- Observe the result itself: the response body and the stored row, or the screen. A process that starts, a 200 without its body, or a passing test is not enough.
- Read the process logs and the browser console for new errors.
- A check fails → fix the cause and run all checks again. MUST NOT weaken a check to pass.

## 4. Stop

Always, also after a failure: stop only the processes and containers you started, including child processes (dev servers start their own, and stopping the parent can leave them running). Check that the ports you used are free again, delete temporary files, then `rm -r "$lock"`.

## 5. Report

```
실행 검증: 통과 | 실패 | 미실행 | 해당 없음
커밋: <the commit that was running>
확인: <한 줄에 하나씩, 한 일 → 본 결과>
사유: <통과가 아닐 때만>
```

- `통과`: every check from section 1 was done on this commit and succeeded.
- `실패`: a check gave a wrong result that you could not fix.
- `미실행`: any check could not be done (a tool, port, credential or display is missing). Never report it as `통과`.
