---
id: swarm
description: 독립 작업을 worktree로 나눠 동시에 실행하고, 합친 결과를 다시 검증한다
---

# Swarm

Split one goal into independent tasks, work on them at the same time in separate worktrees, and merge each result into one integration worktree. Each task still follows its own playbook. Use it when at least two tasks that write do not depend on each other; otherwise work in order.

You, the main session, plan, claim, merge and report. Workers only change their own worktree. `railcat` below is the engine, `~/.railcat/engine/railcat`; the engine starts no worker and merges nothing, it refuses what the Git state does not support. Without the engine, or without sub-agents, do the tasks one at a time and say so.

## 1. Plan

1. Write the tasks with what each one changes. Two tasks that change the same file or contract are not independent: join them, or make one depend on the other. Put a shared contract (type, schema, API) in a task of its own that the others depend on.
2. Start from the current commit, and do not commit or stash changes of the user. Uncommitted changes that the tasks need → ask first.
3. Create one branch and worktree for the integration and one for each task that writes, all from the same commit, outside the checkout: `git worktree add -b swarm/<run>/<task> <path> <commit>`. Tasks with a read-only role (`researcher`, `reviewer`, `verifier`, `architect`) may share a worktree.
4. Choose the checks that prove the combined result, such as `test` and `build`. They cannot be changed after the start.
5. `railcat run start` with `worktree` on every task and `"integration": {"worktree": "<path>", "checks": ["test"]}`.

## 2. Run

1. Claim runnable tasks for the workers, one owner name each. `parallel` in the answer is the limit and the number running in the whole project (`github.parallel` in `.railcat/config.yaml`, 4 when unset). Start fewer when the budget or the size of the tasks does not justify more. `PARALLEL_LIMIT` and `WORKTREE_BUSY` mean wait, never work without a claim.
2. Before a task that depends on others starts, merge the integration branch into its worktree.
3. Give each worker its worktree, task, playbook, success criteria and `references/roles/worker.md`. It commits on its own branch, and does not merge, push or touch another worktree.
4. Keep every claim alive until its result is merged: a longer `--ttl`, or `run heartbeat`.

## 3. Integrate, one task at a time

In the integration worktree, for each finished task:

1. Note the current commit, then `git merge --no-ff <task branch>`.
2. **Conflict** → `git merge --abort`, then `run finish --status BLOCKED --result "<conflicting files>"`. Do not resolve it there. Only this task and the ones that depend on it stop; go on with the rest.
3. Merged → run every check on the merged content: `railcat verify run --check <name> -- <command>`, without `--run` and `--task`. A pass from before the merge does not count.
4. **A check fails** → `git reset --hard <noted commit>` in the integration worktree only, which is yours and holds nothing uncommitted. Let the worker fix it under the same claim and merge again, or finish it `BLOCKED` with the reason. Never use `git revert` for this: a later merge would leave the work out.
5. Passed → `run finish --status DONE`. The engine refuses it while the work is uncommitted, not merged, or not checked after the merge, or when earlier finished work is missing.

## 4. End

1. Blocked tasks: finish the other tasks, report the files and the reason, and stop there. MUST NOT call `run resume` on your own, in any execution mode and even when the conflict looks trivial: the run stays `BLOCKED` until the user, after reading the report, chooses to retry. Then `run resume`, claim the task, merge the integration branch into its worktree, resolve there, check, then section 3.
2. Have a separate agent check the integration branch as `references/steps/verification.md` says. Checks that pass on each part do not replace it.
3. Report the integration branch and commit, each task's state, the checks, and what was not verified. Merging into the user's branch, pushing and opening a PR need the user's request.
4. When the run has ended (`DONE` or cancelled), remove only the clean worktrees you created. Release the claims you no longer work on: they count against the limit until they expire. Keep the integration branch and the blocked ones.
