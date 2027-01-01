---
id: verification
description: 고정한 성공 조건을 구현자와 분리해 확인하는 공통 검증 절차
---

# Verification (shared step)

A statement by whoever implemented the change never completes it.

1. Fix the success criteria before checking, as checks with an observable result. Take them from the request and the documents; ask when two readings would differ. Do not loosen them afterwards.
2. Choose the depth by risk: always the changed behavior; add its direct callers when they depend on it; the whole suite for shared code, contracts or data; failure and recovery for changes to persisted data, security or operations. Use the project's own checks and the runtime's own tools first.
3. Start a verifier that did not implement the change (`references/roles/verifier.md`). Give it the original goal, the criteria and the final content, not your conclusion. Without sub-agents, rerun deterministic checks on the final content and say that no separate agent checked it.
4. A change that can alter the running app is also used the way its user does: follow the repo's `.claude/skills/verify/SKILL.md` when it exists. Its `verify.sh` records commits only, so with uncommitted changes run its commands directly, stop what you started, and claim no `verify.sh` result. No such skill → `references/verify.md` creates one, when the request covers adding files.
5. Any later edit or commit makes earlier results stale: check the final content again.

Give each criterion one result:

| Result | Meaning |
|---|---|
| `PASS` | ran on the final content and gave the expected result |
| `FAIL` | ran and gave a wrong result |
| `BLOCKED` | could not run (missing tool, credential, port or display) |
| `SKIPPED` | not run by choice |
| `NOT_APPLICABLE` | the criterion does not apply to this change, with the reason |

The work is complete only when every required check is `PASS`, or `NOT_APPLICABLE` with a reason. Report the target (commit, plus whether there are uncommitted changes), each check with its result, and what was not verified. In a verify skill report, `PASS` is `통과`, `FAIL` is `실패`, `BLOCKED` and `SKIPPED` are `미실행`, and `NOT_APPLICABLE` is `해당 없음`.

## Evidence with the engine (optional)

When `~/.railcat/engine/railcat` is installed and has the `verify` command (otherwise report in the format above):

- `railcat verify run --check <name> -- <command> [args]` runs the command in the current worktree and records what it saw.
- `railcat verify record --check <name> --result <result> --reason <text>` is for checks no command can do, such as looking at a screen. It stays marked as reported. Never use it to replace a command that failed.
- `railcat verify status --require <name,name>` exits 0 only when every required check holds for the current content.
- Inside a run, add `--run <id> --task <id>` to all three.
