---
name: railcat-migrate
description: Move an existing server, database or piece of infrastructure to another technology, checked against the original's recorded behavior and with a rehearsed way back. Includes a full guide for porting a Node/TypeScript backend to the railcat Rust axum structure. Use when the user runs /railcat:migrate or asks to port, rewrite, or convert an existing server or project to Rust or another stack, to move data to another database or host, or to replace infrastructure ("서버 Rust로 전환해줘", "MySQL에서 PostgreSQL로 옮겨줘", "DB 이전해줘", "인프라 옮겨줘"). Not for an ordinary schema migration inside a feature.
---

# railcat-migrate

Moves something that works to another technology without losing behavior or data.

With a user present run `node <railcat skill dir>/scripts/audience.mjs get` once per session (`../railcat` next to this skill). Only for `non-developer`, read and follow `../railcat/references/non-developer.md` before the pack question. For `developer`, `unset` or an error, continue without a question or notice. Never ask the mode here. Workers and `RAILCAT_AUTOMATION` skip this check.

First, also for a move with a guide: `packs.migrate: false` in `.railcat/config.yaml` or `.railcat/local.yaml` → stop and ask whether to turn it on. Without the key, go on.

This file is the common procedure for every migration. A technology guide adds the concrete steps for one target:

| Move | Guide |
|---|---|
| Node/TypeScript HTTP server (other languages best-effort) → Rust axum | [references/axum.md](references/axum.md): read it and follow its sections 1–8. They implement sections A–E below |
| Anything else | No guide. Say so (in Korean), call the result best-effort, and follow sections A–E with the target's official documentation |

An issue that cites a numbered section of this skill ("섹션 5") without a file means that section of `references/axum.md`. The sections here have letters.

Paths such as `scripts/` and `references/` are relative to this skill's folder.

## Output language

Questions, reports, issue/PR text MUST be Korean. Code, paths, commands stay as-is.

## Rules

| Rule | Reason |
|---|---|
| MUST NOT start moving data or infrastructure, in any environment that is not disposable, before `migrate-gate.mjs check` passes (section C) | Without a tested way back, a failed move loses data |
| MUST NOT change or weaken a recorded case, a comparison or an integrity check to make the new version pass without the user's yes | A difference is a bug in the move until the user accepts it |
| MUST NOT delete the original code, data, backup or infrastructure without a separate yes | It is the way back |
| Every production step needs its own yes, also after the gate passed | The gate checks the preparation, it does not approve the move |
| Record, compare and rehearse only on disposable copies with synthetic or masked data. MUST NOT commit dumps, backups or connection strings | They hold personal data and secrets |

Every change goes issue → branch → PR (`railcat-github`). An issue that touches production or needs an answer from the user carries `사용자 승인 필요: 병렬 실행 제외` in its body.

## A. Scope and original contract

1. Ask why (one question) and what must not change. When the move does not serve that reason, show why, recommend stopping, and continue only on yes.
2. List what others rely on: routes and answers, error shapes, events, jobs, files, tables and who else reads or writes them, ports, DNS names, variables, permissions. This list is the contract.
3. Record the original's answers for every item: success, each failure, and a read after each write. An item without a recorded case is listed as unchecked, never as equal.
4. Say which parts move: `code`, `data`, `infra`. Data that stays in the same database but is rewritten by the move counts as `data`. When unsure, it is `data`.

## B. Stages and the way back

Split the move so that each stage can be used and undone on its own, and keep the original able to run until the end. Show the user one table and start only on yes: stage, what changes, how it is checked, how to go back, and until when going back loses nothing.

New writes after the switch are the usual gap: say whether the original can read them, or how they are copied back. When neither is possible, say so in the table as the point of no return.

## C. Gate for data and infrastructure

Skip this section only when the move is `code` alone.

1. Make one folder per move, e.g. `docs/migrations/<name>/`, with `plan.json` and every script its commands use:

   ```json
   {
     "kind": "data",
     "from": "MySQL 8 shop",
     "to": "PostgreSQL 17 shop",
     "recovery": "Who does what, in order, to return production to the original",
     "stop_when": "The results that stop the move and start the recovery",
     "point_of_no_return": "From when going back loses data, and what happens then",
     "rehearsal": {
       "state": "prints what the application would read now, in a stable order",
       "backup": "makes the backup, outside this folder",
       "migrate": "runs the move, then one write through the new version",
       "verify": "exits 0 only when the moved result is complete and correct",
       "restore": "returns to the original from that backup"
     }
   }
   ```

   - `kind` is `data` or `infra`. The `rehearsal` values are shell commands, run from the current folder.
   - `state` only reads, and MUST also run against the real environment: step 4 and a recovery need it there. It covers everything the move can damage: rows, schema, sequences, constraints and indexes, grants; for infrastructure the resources, settings and the address the application uses. No timestamps or random values (new `pg_dump` versions print random `\restrict` lines: filter them out).
   - `verify` compares source and target, not only row counts: counts and a checksum per table, null and default values, encodings, time zones, number precision, sequences, foreign keys.
   - Scripts read addresses from variables, so that the same script runs in the rehearsal and in production. No secret in the folder.
2. Point every variable at a disposable copy, show the user the variable names (never the values) and what each points to, and rehearse on yes:

   ```bash
   node <skill dir>/scripts/migrate-gate.mjs rehearse docs/migrations/<name>
   ```

   It runs the whole move and the recovery: `verify` must fail before the move and pass after it, the move must change `state`, and `restore` must bring back exactly the first `state`. Only then it writes `rehearsal.json`. It refuses a `DATABASE_URL` that is not a local `*_test` database; it cannot judge other variables.
3. Commit the folder. Any later change to it makes the rehearsal invalid: rehearse again.
4. Before each real move, with writes stopped: run the `state` command against that environment and keep its output (or a checksum of it) outside the repo, take a fresh backup, and join the check to the move, so that a refusal stops it:

   ```bash
   node <skill dir>/scripts/migrate-gate.mjs check docs/migrations/<name> --backup <file> && <move command>
   ```

   A provider snapshot has no file: save the provider's answer that shows it finished, and pass that.

Refused → fix the plan and rehearse again. MUST NOT write `rehearsal.json` by hand or run the move without the gate. When the user has no way to recover, stop here and say what is missing; a yes to "just do it" does not replace the plan.

## D. Prove that it is equal

1. Run every recorded case of section A against the new version and compare with the original's answers and resulting data. A case that was never compared is not equal.
2. Break the new version once on purpose (one wrong value) and see the comparison fail. A comparison that cannot fail proves nothing.
3. For data and infrastructure, run `verify` on the real result right after the move.
4. Report per contract item: equal, accepted difference (with the user's yes), or unchecked.

## E. Switch and clean up

1. Show the user the result of section D, the unchecked items, and the way back. Staging first, then production, each only on yes. Deploys go through `railcat-deploy` or the project's own pipeline.
2. Something in `stop_when` happens → stop, follow `recovery`, then run `state` again and compare it with the output kept in section C step 4. A difference is new writes you can name, or the recovery is not complete. Report the recovery's result, not only that it ran.
3. After the user confirms that production is stable, ask separately about deleting the original. Until then keep it and the backup.

## Done

- [ ] Every contract item is equal, accepted, or listed as unchecked
- [ ] Data or infrastructure: the gate passed before every real move, and `verify` passed after it
- [ ] The original and the backup still exist, or the user said yes to deleting them
