# Node/TypeScript server → Rust axum

Guide of the `railcat-migrate` skill. Its `SKILL.md` has the rules for every migration; they apply here too. Paths such as `templates/` and `scripts/` are relative to the skill's folder.

Moves a whole backend server to axum + `sqlx` with [rust-anything](https://github.com/erkamyaman/rust-anything): record the original, port it piece by piece, remove the original from the path, then move the result into `apps/backend` + `crates/core`. The frontend stays as it is. A new project uses `railcat-scaffold`; a single slow function needs only `rust-anything go`, not this skill.

`<app>` below is the folder of the original server (`.` in a single-app repo, e.g. `apps/backend` in a monorepo).

## 0. Rules

| Rule | Reason |
|---|---|
| Record and replay only against a disposable local PostgreSQL database whose name ends in `_test`, with synthetic data | The database is wiped on every start; responses are committed as cases |
| MUST NOT change the database schema until cutover | Both versions must read the same data for comparison and rollback |
| MUST NOT edit a recorded case, or add `known-diffs.jsonl` / `known-failures.txt` entries, to make a port pass without the user's yes | A mismatch is a bug in the port |
| MUST NOT run `obligations waive`, `obligations attest`, or write `obligations-bindings.toml` before the user approves that bundle (section 6) | These sign off untested behavior |
| MUST NOT delete the original's code without a separate yes | It is the rollback |
| One `app wire` and one full `app replay` at a time | They share `rust/app` and the database |

## 1. Preconditions

1. `railcat-github` section 0 (preflight), and section 1 when the repo is not set up. Every change goes issue → branch → PR.
2. `cargo`, `rustup`, Node.js (the version in `.nvmrc`, because the original runs under it), and Docker MUST be available. At least 5 GB of free disk (`df -h .`): debug builds take about 1.5 GB.
3. Stack:

   | Original | Support |
   |---|---|
   | NestJS or another Node/TS HTTP server + PostgreSQL | Tier 1 |
   | Python, Go, Ruby, Java, Kotlin, PHP, C# server, or another database | Best-effort: say so (in Korean). The scripts in `templates/db/` are PostgreSQL-only |
   | CLI, library, frontend, desktop app | Out of scope: point to rust-anything itself and stop |

4. CLI: this skill is checked with `rust-anything` **6.3.0**. If `rust-anything --version` is missing or differs, ask: "`rust-anything` 6.3.0 CLI를 설치할까요?" On yes: `npm install -g rust-anything@6.3.0` (prebuilt) or `cargo install rust-anything --version 6.3.0 --locked`.
5. Official skill. If the `rust-anything` skill is not available, ask before copying it into the runtime's skill folder (`<skills>`: `~/.claude/skills`, `~/.codex/skills`, `~/.cursor/skills`, otherwise `~/.agents/skills`). A temporary `HOME` gives the files of the installed CLI version without touching any agent's settings:

   ```bash
   tmp=$(mktemp -d) && HOME="$tmp" rust-anything setup --agent claude >/dev/null && mkdir -p <skills> && cp -R "$tmp/.claude/skills/rust-anything" <skills>/ && rm -rf "$tmp"
   ```

   MUST NOT run `rust-anything setup` with the real `HOME`: it edits the global settings of every agent it finds. When the user declines, stop: porting needs the skill.
6. Read `rust-anything/SKILL.md`, `whole-app.md`, and `languages/typescript.md` (or the original's language). This skill decides where railcat differs; those files own the porting steps. Trust `--help` of the installed version over the online docs, which describe unreleased flags.

## 2. Decide whether to migrate

1. Ask why (one question): 속도 / 메모리·배포 크기 / 스택 통일 / 기타.
2. When speed is a goal, ask for a finite command that represents real load and run `rust-anything worth-it <app> -- <command>`. It judges speed only.
3. If it says to keep the original, show the numbers, recommend stopping, and continue only on the user's yes.
4. Run `rust-anything analyze <app> --whole-app` and interview the user on its numbered decisions with a recommended answer each. Fixed by railcat, do not ask: axum, `sqlx`, tokio, the current schema, one-time cutover. Write the answers to `<app>/rust/DECISIONS.md`.

## 3. Issues

Show the list first and create it only on yes (`railcat-github` section 2 rules; no `mvp.md` is needed). One parent `[feat] 백엔드 Rust 전환`, children:

| Child issue | Content | Depends on |
|---|---|---|
| 준비 | section 4: recording, front door, CI | - |
| 포팅: `<unit>` | section 5.1, one per file with pure logic. Touches only `<app>/rust/<unit>-rs/` | 준비 |
| 라우트: `<module>` | section 5.2, one per controller | its 포팅 issues and the previous 라우트 issue |
| 원본 제거 (`lift`) | section 6 | every 라우트 issue |
| railcat 구조로 재배치 | section 7 | lift |
| 컷오버 | section 8 | 재배치 |

Every child body MUST contain these lines under 작업 범위, because `/railcat:work` and its workers read the issue, not this guide:

- `railcat-migrate` 스킬의 `references/axum.md`에서 섹션 0과 섹션 `<N>`을 따른다. `<app>` = `<path>`
- lift, 재배치, 컷오버 only: `사용자 승인 필요: 병렬 실행 제외`

This chain lets `/railcat:work all` port units in parallel and wire routes one at a time. GitHub issues are the only status; `<app>/rust/MAP.md` lists unit → issue number and nothing else.

lift, 재배치, and 컷오버 need the user, so `railcat-github` section 6 skips issues with that marker. Tell the user to start them with `/railcat:work #N`.

## 4. Prepare

1. Copy `templates/db/` to `<app>/rust/db/`. Write `<app>/rust/db/seed.sql`: a few rows per table without explicit serial ids, fixed timestamps **in 2001**, non-ASCII text, and one row per state the code branches on. `pg` MUST resolve from `<app>`; otherwise add it as a dev dependency.
2. Start the test database and apply the original's schema:

   ```bash
   docker run -d --rm --name <project>-migrate-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app_test -p 127.0.0.1:55432:5432 postgres:17
   export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/app_test
   ```

   Stop this container when the work ends. MUST NOT touch other containers or volumes.
   In parallel work, each worktree uses its own container name and port.
3. Isolate the original. Recording sends about 100 generated requests, writes included, to whatever the original is connected to. List every variable it reads for databases, caches, queues, mail, payment, and other services (`process.env`, config modules, `.env*` files it loads). Point each database variable at the test container and give every external service a dummy key and an unreachable or `--effects` address, exported in the shell so they win over `.env*` files. Show the user the variable names (never the values) and what each points to, and start only on yes.
4. Write `<app>/rust/db/inputs.jsonl`: `{"name","method","path","headers","body"}` per line, run in name order (prefix `01-`, `02-`). For **every route** include: success, each validation failure, not found, malformed JSON body (`{bad`) when it takes a body, unauthorized when it is guarded, and a read after each write. Behavior without a case can differ and still pass.
5. Build the original, then record it (build output, because Node cannot run decorators):

   ```bash
   cd <app> && rust-anything app record . --http --inputs rust/db/inputs.jsonl --ready "GET <path>" \
     --normalize 'now=20[2-9][0-9]-[0-9]{2}-[0-9]{2}T[0-9:.]+Z?' \
     --db-reset "node rust/db/reset.mjs" --db-dump "node rust/db/dump.mjs" -- <start command>
   rust-anything app replay .
   ```

   `<start command>` starts the built server directly, e.g. `node dist/main.js`; it takes the port from `PORT` or `{port}`. `<path>` is a cheap GET that answers 2xx; without one, drop `--ready`.

   Before trusting the recording, open the `.effects` file of a write case: the new row MUST be there. If not, the original wrote to another database: stop and tell the user.

   The replay MUST pass 100%. The `now` normalizer hides only times generated during the run; the 2001 seed times are compared exactly, which catches a wrong time format. MUST NOT use `--normalize timestamps`: it hides both. Outbound HTTP or mail: add `--effects` (`rust-anything app record --help`); it does not catch a client that ignores the proxy variables. Malformed JSON answers contain V8's parser message, which Rust cannot reproduce in general. Ask the user whether any client reads error text; if none does, add `--error-bodies status-only`, and say that it stops comparing the body of **every** 4xx/5xx answer.
6. `rust-anything app front-door .` → 100% passed at 100% fallback.
7. CI: follow [ci.md](ci.md).

## 5. Port

### 5.1 Unit (pure logic)

Only exported pure functions and plain classes can be a unit. Controllers, services, and anything async or injected cannot: `bridge` keeps them in the original. Bridge a single file, not the module folder:

```bash
cd <app> && rust-anything bridge . src/modules/<module>/<file>.ts --kind napi --end-state scaffold
rust-anything record rust/<unit>-rs    # then write src/port.rs
rust-anything refresh rust/<unit>-rs && rust-anything build rust/<unit>-rs && rust-anything diff rust/<unit>-rs && rust-anything gate rust/<unit>-rs
```

Done when `gate` passes. If a module mixes logic into its service, extract the logic into a pure function first in its own commit, and replay the original.

### 5.2 Routes (HTTP + database)

HTTP handling, validation, and `sqlx` queries go into the glue `<app>/rust/app/src/units/<unit>.rs`. `gate` does not see the glue; only `app replay` checks it.

1. `app wire` needs a unit crate that passes `gate`. A controller without pure logic goes into the glue of an existing unit as a submodule: `units/<unit>/<module>.rs`, declared with `mod <module>;` in `units/<unit>.rs`. `units/mod.rs` is regenerated, so MUST NOT declare it there. When the app has no pure function at all, extract one first (e.g. a formatter or validation rule).
2. Pass the unit's whole route list on every wire. A path with one method: `--route 'GET /api/x'`. A path with two or more methods: `--route '/api/x/{id}'` without a method, and match on `req.method()` in the glue. In 6.3.0 `--route 'GET …' --route 'DELETE …'` on one path generates an unused import that fails `lift`.
3. Use the `sqlx` version of `railcat-scaffold/templates/rust/axum/workspace-deps.toml`, static SQL strings, and bound parameters. Keep column types and defaults as they are.
4. `rust-anything app wire . <unit>-rs …` MUST end at 100% with a lower fallback rate. Fix one case at a time with `app replay . --case <name>`.
5. The last 라우트 issue wires `*` for unknown routes. Under the global prefix Nest answers JSON; outside it Express answers an HTML page.

Known NestJS differences to port: weak `ETag` on every JSON answer; `ParseIntPipe` accepts `-?\d+` and an id outside INT4 is a 500 from Prisma; Express parses the JSON body before routing, so malformed JSON is a 400 even on an unknown route; times are `YYYY-MM-DDTHH:MM:SS.mmmZ`; JS `\s` and `slice` differ from Rust (`src/utf16.rs` of the unit).

## 6. Lift

Requires: every unit passes `gate`, replay 100%, fallback 0.

1. Run `rust-anything obligations . --check`. It lists every export, including DI classes and generated code, and cannot read Nest routes.
2. Show the user the open items **bundled by module**: each id, and the recorded cases that exercise it. Items without a case are shown separately; record a case where one is possible. Generated Prisma client = one bundle. The families (`export`, `route`, `env`, …) = one bundle, shown with the route list read from the controllers and the cases of each route.
3. Ask per bundle. On yes: covered items → `[[bind]]` entries in `rust/obligations-bindings.toml`; generated code and items without a case → `obligations waive … --reason "<user's reason>"`; families → `obligations attest … --reason "<user's reason>"`.
4. `cargo clippy --manifest-path rust/app/Cargo.toml -- -D warnings`, then `rust-anything app lift .`. It checks a copy and writes back only when everything passes.

## 7. Move into the railcat structure

1. When `<app>` is `apps/backend`, first `git mv apps/backend apps/backend-legacy`, rename its package, and use the new path as `<app>`.
2. Scaffold into a temporary empty folder with `railcat-scaffold/scripts/scaffold-axum.sh none four-layer <tmp>` and copy in what the repo does not have: `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `clippy.toml`, `.cargo/`, `scripts/rust.sh`, `.sqlx/`, `apps/backend`, `crates/core`, `docs/conventions/rust.md`. Merge `.gitignore` (it MUST ignore `/target`), `lefthook.yml`, and `AGENTS.md`; MUST NOT overwrite them.
3. `port.rs` logic → `crates/core/src/`. Glue → `apps/backend/src/modules/<feature>/{routes,service,repository}.rs`. The template's `health` route has no `ETag`; add it for all JSON answers in one `map_response` layer.
4. Migrations: add a baseline of the current schema after `0001_init.sql`, with `IF NOT EXISTS` on everything, so it is a no-op on the existing database. Check it on the existing schema and on an empty database. With `deploy/deploy.sh`, the rollback to the original stops at migrations it does not know: once the rehearsal of section 8 item 4 passed, list every file of `apps/backend/migrations` in `deploy/rollback-safe` with that reason.
5. Delete `<app>/rust/app` and the unit crates; keep `<app>/rust/{app-cases,db}` and the decision files. Point the CI check to the new binary ([ci.md](ci.md)).
6. Verify: `bash scripts/rust.sh lint`, `typecheck`, `test`, `build`, and `rust-anything app replay <app> --build "$PWD/target/release/backend"` at 100%.
7. Set `backend: { stack: axum, structure: feature-module, db: postgres-sqlx }` in `.railcat/config.yaml`.
8. `.claude/skills/verify/SKILL.md` still starts the original: replace its server rows with the axum rows of `railcat-scaffold` `references/verify.md` and run it once.
9. The merge of this PR can be the cutover: where a push to the default branch deploys, it puts the Rust server into production. Check before the PR is ready to merge: `deploy.trigger` in `.railcat/config.yaml`, the deploy workflows, and `bash <railcat-github dir>/scripts/pr.sh deploys`. That command is silent when an approver is set, but the merge still queues the deployment. When it deploys: leave the PR open, finish section 8 items 1–4 on its branch, and merge only on the user's yes to the production cutover. With an approver, tell the user not to approve the run before that. Ask the same about the 원본 제거 (`lift`) PR of section 6 when the deployed image is built from what it changes.

## 8. Cutover

1. Rollback check on a copy of realistic data: write with the Rust server, read and write with the original, and the reverse, for every route that writes.
2. Deploy setup or changes: `railcat-deploy`. The database is unchanged, so its rollback to the previous image returns to the original, when `deploy/rollback-safe` lists the new migrations (section 7 item 4). That needs the original's image to be running before the first Rust deploy.
3. Show the user the replay result, accepted items, and what no case covers. Deploy to staging first, then production, each only on yes. The first start against a real database runs the baseline migration and the first write, so each environment first passes the recovery gate (next item).
4. Recovery gate: `SKILL.md` section C, with `kind: data` and the folder `<app>/rust/cutover/`. On a disposable `*_test` copy, `migrate` starts the relocated Rust server and sends one write, `verify` reads that row through the original, `restore` loads the backup, and `state` is `bash -o pipefail -c 'pg_dump "$DATABASE_URL" | grep -vE "^.(un)?restrict "'` (rows, schema and sequences; `rust/db/dump.mjs` refuses a real database). Run `migrate-gate.mjs check` with a fresh backup of staging, then of production, before each first deploy.
5. After the user confirms production is stable, ask: "원본 서버 코드를 삭제할까요?" On yes, a separate PR turns the cases worth keeping into Rust tests, then removes the original, `<app>/rust`, `scripts/migrate-check.sh`, and its CI steps. Schema changes are allowed from here, with `sqlx` migrations; one that rewrites or drops existing data goes through `SKILL.md` section C.

## Done

- [ ] Every unit passes `gate`; replay 100%; fallback 0; `obligations --check` lists nothing
- [ ] `lift` passed, and the relocated binary replays at 100%
- [ ] CI runs the check on every PR
- [ ] The report lists accepted items and behavior no case covers
