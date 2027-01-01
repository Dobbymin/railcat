# Verify skill

Creates and proves `.claude/skills/verify/`, the repo's own way to start the app and use a changed feature. The `railcat-github` merge gate (section 4) needs it. It needs no optional pack.

## Find what exists

Look before creating anything: a verify or run skill already in the repo, `package.json` scripts, `Makefile`, compose files, CI workflows, the README. Use the project's own commands and the runtime's own tools first.

## Create

1. Never overwrite. `.claude/skills/verify/SKILL.md` exists → keep it, compare it with the template, and offer the missing parts.
2. Copy the folder `templates/project/.claude/skills/verify/` (`SKILL.md` and `verify.sh`, relative to the `railcat` SKILL.md) to the same path in the repo.
3. Replace each `<!-- FILL -->` comment and its empty table with what "Find what exists" found. Ask only what the repo cannot answer (e.g. a test account); MUST NOT write a secret value into the file.
   - Features are started and checked the same way (a small repo): one skill, one table of processes and surfaces.
   - Features are started or checked in different ways: keep one skill and add a feature map, one row per feature with its paths, processes, how to check it and what else depends on it. Add a nested `SKILL.md` (`apps/<app>/.claude/skills/verify/`, using the root `verify.sh`) only when an app cannot be checked together with the others.
4. Unless the root `AGENTS.md` already points to the skill, add: `Before opening or merging a PR, or pushing a fix to one, follow .claude/skills/verify/SKILL.md.` Make sure `CLAUDE.md` contains `@AGENTS.md`.

## First run (mandatory)

A method that was never run proves nothing. Right after creating or changing it, follow it once from preparing the environment through checking one real feature to stopping everything, and correct every command that did not work as written.

- You may commit: commit, then run the skill. Fixing the skill afterwards makes a new commit; when only the skill changed, record it with `verify.sh skip`.
- You may not commit: `verify.sh begin` refuses uncommitted files, so run the same commands directly, stop what you started, and say that no result was recorded for a commit.
- It could not run (missing Docker, browser, display or credential) → report the method as created but `미실행`, never as passed, and say that it will block automatic merges.
