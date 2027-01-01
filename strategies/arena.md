---
id: arena
description: 같은 문제의 설계안이나 구현안을 여러 개 만들어 익명으로 비교하고, 선정안을 통합 전후로 다시 측정한다
---

# Arena

Let several agents solve the same problem apart from each other, drop the candidates that break a must condition, have a blind judge compare the rest, and improve the chosen one only as far as new measurements support it. For different tasks at the same time use `references/strategies/swarm.md`.

You, the main session, fix the conditions, measure, hide the authors and report. You do not judge. `railcat` below is the engine, `~/.railcat/engine/railcat`; it keeps the budget, the order and the check results. It cannot see whether the judge was blind or whether an excluded candidate was chosen: that is up to you.

## 1. Decide whether to run

1. **Asked for** → run it. **Not asked for** → only in `auto` or `autopilot` mode (`railcat config`), for a decision that is costly to reverse with at least two real options, when `budget:` is configured and section 2 leaves room for two candidates. Otherwise work normally; in `guided`, you may propose it.
2. **Design arena first.** Compare designs when reading the code, constraints and contracts can settle it. Run an **implementation arena** only for what designs cannot settle, such as measured speed or behavior, or when the user asks for implementations. Do not build what a design comparison already decided.

## 2. Fix the rules before any candidate starts

1. **Must conditions**: each with an observable check, and for implementations a command that exits non-zero when it is broken. **Weights**: what to compare among those that pass, each with how it is measured, which difference counts as noise, and how much it matters. Nothing here changes after the start.
2. **Candidate count**: from the remaining budget take the judge, the final task, the separate check of section 7 and one repetition of each, then divide the rest by the cost of one candidate. Usually two or three, never more than that result or the parallel limit. Fewer than two → no arena: say so and work normally. Without a configured budget, an arena the user asked for has two candidates unless they named a number, and runs as "Without the engine" below says: `run start` refuses a plan without a limit.
3. Give each candidate a different starting constraint or approach, so that they are not the same answer twice. Another vendor's model needs the user's approval.
4. Put scenario and measuring scripts in a folder outside every candidate worktree, so that no candidate can change its own test.
5. Use neutral names (`a`, `b`, `c`) for tasks, owners, branches and worktrees, never a model or an approach.

With the engine, `railcat run start` takes all of it at once: conditions, weights and the candidate count in `criteria`; one task per candidate; one `judge` task (role `reviewer`) that depends on all of them; for designs one `compare` task (role `reviewer`, section 6.5) that depends on `judge`; and for implementations one `final` task (role `worker`) that depends on `judge`, and one `check` task (role `verifier`, section 7) that depends on `final`. Each implementation candidate and `final` get their own worktree from the same commit, outside the checkout: `git worktree add -b arena/<run>/<name> <path> <commit>`. Do not set `integration`: it would demand that the losing candidates are merged too. Do not commit or stash changes of the user.

## 3. Make the candidates

1. Before each claim, compare the remaining budget with what the later tasks and their repetition need. Not enough left → start no further candidate. Never raise a limit, and never use the share of the later tasks.
2. Start one new sub-agent per candidate with the problem, the must conditions, its own constraint and nothing about the others. Design: role `architect`, read only, returns the design as text. Implementation: role `worker` with its worktree; it commits there and does not merge or push.
3. Finish a candidate task as `DONE` when its attempt has ended and was measured, including one that failed, was excluded or was not started for lack of budget: `--result "EXCLUDED: <condition>"`. `FAILED` or `BLOCKED` would stop the judge, which waits for all of them. A candidate that was not started still has to be claimed first: claim it with the smallest amount (`1` per dimension) and finish it with `--used <dimension>=0`.

## 4. Measure and exclude

1. You run the checks, not the candidates: the same scenario, machine, input and number of runs for each, one after another when time is measured. In its worktree, without `--run` and `--task`: `railcat verify run --check <name> -- <command>`.
2. A candidate is out when `railcat verify status --require <every must check>` refuses it in its worktree. `BLOCKED` or not run is not a pass. For a design, have a new sub-agent (`verifier`) check each must condition against the code and contracts, with the location as evidence.
3. Out means out: no score, no repair in this arena, not shown to the judge, however good the rest of it is. Report the condition it broke.
4. **All are out** → choose none, not even the least bad one. Look at the premise: is a must condition wrong, or are two of them in conflict? Report that and ask. **One is left** → say that there was no comparison, and go on with it to section 6 only when it also passes the judge alone.

## 5. Judge blind

1. Shuffle the remaining candidates and give them new labels (`X`, `Y`, …). Keep the mapping to yourself until the verdict is in.
2. For each, write one file outside the checkout with the design text, or `git diff <base> <commit>` plus the measured results. Remove what points to an author: model and agent names, commit messages and trailers, branch, worktree and owner names, run id, self-assessments. Change nothing else in the content; what cannot be removed without changing the code stays, and is named in the report.
3. Start a **new** sub-agent with `references/roles/reviewer.md`, which made no candidate. It gets the problem, the conditions, the weights and these files. It does not get your preference, the excluded candidates, or how the candidates were made.
4. It returns, per weight, which candidate is better with the evidence, a ranking, and the advantages of the others worth taking over, each marked as measured or only claimed. A difference within the noise is a tie; prefer the simpler candidate.

Who decides after that:

| Mode | Decision |
|---|---|
| `guided` | the user, from the ranking and the evidence |
| `auto` | you follow the ranking; a major design choice (public contract, stored data, security, a new dependency, hard to undo) goes to the user |
| `autopilot` | you follow the ranking within what was approved; outside it, ask |

Choosing another candidate than the first needs a reason from the evidence, in the report.

## 6. Combine and measure again

1. In the `final` worktree: `git merge --ff-only <chosen branch>`. Run every check and measurement there and note the commit and the numbers: this is **before**.
2. Take over only advantages that were measured, one at a time, each as its own commit: two in one commit cannot be told apart or rolled back alone. Nothing worth it → keep the chosen candidate as it is and say so.
3. After each one, run **every** must check and measurement again, in the same way: this is **after**.
4. A must check does not pass, or a weighted measurement is worse than before by more than the noise → `git reset --hard <noted commit>` in the `final` worktree only, and confirm with `verify status --require`. Otherwise note the new commit and numbers as the next before. No budget left to measure an addition → do not make it.
5. Design arena: write the combined design as text, claim `compare` and give the chosen and the combined one to a new blind judge, as in section 5. The combined one is used only when it breaks no must condition and is judged better. Nothing to combine → finish `compare` as in section 3.3, with the reason. No `final` or `check` task is needed.

## 7. End

1. The chosen implementation is a change like any other: claim `check` and have a separate agent check the final commit as `references/steps/verification.md` says.
2. Report in Korean: the conditions and weights, each candidate with its result or the condition that excluded it, the verdict and who decided, a before and after table of every measurement, what was taken over or rolled back, the budget used, and what was not verified.
3. Merging into the user's branch, pushing and opening a PR need the user's request.
4. Remove only the clean worktrees you created. Keep the branches of `final` and of the candidates until the user has decided, and name them.

## Without the engine or sub-agents

- No engine: keep the same order, put conditions and results in files outside the checkout, count the agents you start against the limit the user gave, and note the commit of every measurement.
- No sub-agents: you would judge your own work, so it is no blind comparison. Compare designs in text at most, call it an ordinary comparison, and leave the choice to the user.
