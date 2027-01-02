---
name: railcat
description: End-to-end railcat orchestrator connecting a raw product idea to PRD, MVP, GitHub issues, project scaffolding, parallel/sequential issue implementation, PRs, and deployment. Use when the user invokes /railcat:init, asks to start a project with railcat ("railcat 시작해줘", "아이디어부터 배포까지"), or asks "개발자 모드로 바꿔줘" or "비개발자 모드로 바꿔줘", or wants to route any railcat stage on Claude Code, Antigravity, Codex, Hermes Agent, Cursor, or Gemini CLI. Also use it to route a code task to a railcat playbook, when the user asks to investigate how or why something works, add a feature, fix a bug, refactor, optimize, test, verify, review, interrogate or look back on repeated failures ("회고해줘", "리뷰해줘", "반례 찾아줘", "조사해줘", "원인 알려줘", "기능 추가해줘", "버그 고쳐줘", "리팩토링해줘", "성능 개선해줘", "테스트 작성해줘", "검증해줘").
---

# railcat

Orchestrates the full railcat pipeline across AI agent runtimes, and routes code tasks to playbooks.

## Output language

Questions, summaries, and reports MUST be in Korean. Code, file paths, branch names, and commands stay as-is.

## Audience mode

At the start of each new project (init, idea, prd, mvp or scaffold), before anything writes `.railcat/config.yaml`, MUST run `node <railcat skill dir>/scripts/audience.mjs get` once per project start. A new project has no `.railcat/config.yaml`, no planning document (`idea.md`, `prd.md`, `mvp.md`), and no application code; everything else is an existing project.

- When `RAILCAT_AUTOMATION` is set or nobody can answer, use `developer` for this run and MUST NOT save.
- In an existing project with a user present, run `get` once per session before the first request, also for a code task and when a command already named the playbook. `developer`, `unset` or an error changes nothing: no question and no notice.
- In `non-developer` mode, including right after switching to it, read and follow `references/non-developer.md` before any other question. In `developer` mode do not read it.
- New project and `unset`: ask once: "개발 경험이 있으신가요? (있음: 개발자 모드 / 없음: 비개발자 모드)". Run `set developer` or `set non-developer` with the same script, then show the corresponding notice below. Ask that question alone and wait for the answer before any Git, GitHub or planning check.
- New project with a saved value: do not ask; show its notice once. Developer: "현재 개발자 모드입니다. 바꾸려면 \"비개발자 모드로 바꿔줘\"라고 말씀하세요." Non-developer: "현재 비개발자 모드입니다. 바꾸려면 \"개발자 모드로 바꿔줘\"라고 말씀하세요."
- Existing project and `unset`: MUST NOT ask, save or show a notice; use `developer`. Existing project with a value: use it without a notice.
- At any time, in any project, when asked "개발자 모드로 바꿔줘" or "비개발자 모드로 바꿔줘", run the corresponding `set` and confirm in one Korean line.
- On exit 2 or a refused write, explain why it was not saved and use the answer for this session only. MUST NOT write it to the project's `.railcat/config.yaml` or edit the global file by hand.
- The mode changes explanations and defaults. In `non-developer` mode one combined consent replaces several separate questions. It is not `execution.mode`; MUST NOT lower risk, review, verification, CI, or approval of merge, deploy, cost or data deletion.

## Routing

Mode change request: follow Audience mode above; do not route to a playbook.

Decide the rest in this order:

1. **Explicit command** (`/railcat:<id>`) wins: it fixes the playbook for its part of the request. Further steps the text explicitly asks for follow the combination rule below. `/railcat:investigate` stays read only: when its text also asks for a change, report first and ask before changing anything. When the command already loaded the playbook body, do not route again or open the copy.
2. **Pipeline request** (the action asked for is in Stage routing below): follow that table. `#N` goes there only when the user asks to work on or implement the issue. A question about an issue or PR goes to `investigate`, a request to review one to `review`.
3. **Anything else about code**: read `references/index.json` in this skill's directory and pick the playbook whose `id`, `aliases` or `description` matches the intent, then follow `references/playbooks/<id>.md`. It is the same text the command loads. `$ARGUMENTS` in it stands for the user's request.

When nothing matches, work normally without a playbook.

- Unclear whether the user wants an answer or a change: start with `investigate` (read only). Ask only when the two readings would differ in scope.
- A request with several parts combines existing playbooks in the order asked, with `blast-radius` before a change. Example: "인증 구조를 조사하고 정리해 PR을 올려줘" runs `investigate`, then `refactor`, then `pr` (`railcat-github` sections 0, 4, which includes review and verification). Each playbook's limits and stop apply to its own step only; the next requested step then runs under its own playbook. A later step does not run while an earlier one has a blocking finding.
- Never add a step the user did not ask for. Without a request for a PR there is no push, issue or PR.

## Playbook rules

These apply to `investigate`, `feature`, `fix`, `refactor`, `optimize`, `test`, `verify`, `review`, `interrogate` and `retro`, from a command or from natural language. The pipeline playbooks keep their own skill rules.

Two steps are never skipped, however small the task: read the playbook itself before you edit (the index is not the playbook), and after the last edit have the change checked by someone else (rule 6).

1. Read `references/index.json`. Apply every principle with `"tier": "core"`, using its `description` as the summary.
2. For a principle with `"tier": "conditional"`, read `references/principles/<id>.md` for the ones the playbook lists in its `principles`. Read any other only when its `when` matches the task, for example when the risk grows.
3. When you take on, or hand a sub-agent, one of the playbook's `roles` (see `references/index.json`), read `references/roles/<role>.md`. Core roles are `researcher`, `worker`, `reviewer` and `verifier`; `architect` and `steward` are add-ons. A role is instructions, never a permission.
4. Read nothing else until the playbook asks for it. All `references/` paths are relative to the `railcat` skill's directory.
5. A playbook never widens what the user approved. Approval, safety and `MUST NOT` rules of the other railcat skills still apply.
6. After your last edit in `feature`, `fix`, `refactor` or `optimize`, read `references/steps/verification.md` and start one sub-agent as the `verifier`, with `references/roles/verifier.md`. These playbooks require that sub-agent, so the user's request covers it. Your own test run does not replace it. Report only after its result, and say in the report that a separate agent checked the change, or that none could be started.
7. In `review`, and in `interrogate` of something you or this conversation wrote, you do not judge. Start a new sub-agent as the `reviewer`, with `references/roles/reviewer.md`, before you report. These playbooks require that sub-agent, so the user's request covers it. Your own reading does not replace it. Report only after its result, and say that a separate agent reviewed it, or that none could be started.
8. The same failure came back (a check failed again after its fix, review rounds ran out, a scheduled run answered `NO_PROGRESS`) → finish or report the task, then offer a retro in one line ("같은 실패가 반복됐습니다. 회고할까요?"). MUST NOT start one unasked.
9. MUST NOT change a global rule (a runtime's settings or instruction file outside the project) or an installed skill in any playbook, unless the user saw the exact change and said yes to it. `references/playbooks/retro.md` says what counts as a yes.

## Goal runs (engine)

When the user asks to pursue a goal over several tasks, resume or hand over a run, or check an unfinished one, and the `railcat` engine binary is installed, keep the state in it. It records; you do the work.

- The installed binary is `~/.railcat/engine/railcat`; it may not be on `PATH`, so `railcat` below means that path. `railcat help <command>` prints the exact arguments: read it before the first call, never guess them.
- `railcat run start --json` reads a plan on stdin: `goal`, `criteria`, `long`, `limits`, `tasks` (`id`, `playbook`, `depends_on`, `worktree`, `role`, `difficulty`). `limits` names exactly the dimensions under `budget:` in `.railcat/config.yaml`.
- `railcat run next|claim|heartbeat|finish|release --run <id>`: claim before you work (pass `--cli <the CLI that will do the work>`, `--provider <yours>` and `--available <provider/model,...>` so an unusable model setting is reported), finish with the observed use. The `model` in the claim is a recommendation to apply; report a refused model setting, never swap it. On `USAGE_LIMIT`, keep finished work, show the user the reset time and the choices, and never switch on your own.
- Before starting another agent CLI, run `railcat model --role <role> --cli <cli>` and show the user the model and reason.
- Before an external action run `railcat run intend`; act only when it returns `OK`, and record the outcome with `railcat run resolve --state DONE` (or `NOT_EXECUTED`) before `finish`. `UNKNOWN_RESULT` means check what really happened, never run it again blindly, then `railcat run resolve`:
  - it happened: `--state DONE`, then `finish` if the task is complete. If work remains, the next owner reads `actions` and does not repeat it.
  - confirmed not executed: `--state NOT_EXECUTED`, `release`, claim again.
  - still unknown: `--state BLOCKED`, `release`. The task stays held.
- `railcat run status` only reports. Use `resume` only when the user chooses to (a registered run: Scheduled runs below); `cancel` stops a run.
- To work on independent tasks at the same time ("병렬로 나눠서 해줘", "swarm으로 해줘", "동시에 진행해줘"), follow `references/strategies/swarm.md`: one worktree per writing task, and a task is done only after its merged result passed the checks again. Issues in parallel stay with `railcat-github` section 6.
- To compare several solutions of the same problem ("여러 안을 비교해줘", "arena로 해줘", "후보를 만들어서 골라줘"), follow `references/strategies/arena.md`, also without the engine: fixed conditions and budget first, candidates that break a must condition are out, a blind judge compares the rest, and the chosen one is measured again after every addition. Swarm divides different tasks; arena repeats one. Without such a request, start it only as section 1 of that file allows.
- For a run started with `long`, pass `--pid <worker process>` to `claim` and keep `railcat run supervise --run <id>` running in the background. Without a background process, heartbeat yourself.

## Scheduled runs (engine)

Continuing a run without the user is off by default. It takes two things that only the user decides: `automation.enabled: true` in `.railcat/config.yaml`, and a registration of that one run.

- Register only when the user asks for it in this conversation, for the run and the command they saw: `railcat automation add --run <id> [--timeout 1h] -- <command>`. MUST NOT turn `automation.enabled` on, register, or add the printed line to cron, launchd or a runtime's scheduler on your own. Show the line and ask who adds it.
- A scheduler calls only `railcat automation run --run <id>`, never the agent command itself. The engine starts the registered command, or refuses and starts nothing. Report a refusal; MUST NOT start the command by hand instead.
- It continues only an active run with a runnable task, free budget and no live worker. A stopped run (`BLOCKED`, `FAILED`, `EXHAUSTED`) or `NO_PROGRESS` (three starts without a finished task) waits for the user: `run resume`, or `automation add` again.
- The command gets a prompt such as `Continue railcat run <id>` and the narrowest tool permissions that do the job. Allow `<engine> help *` and `<engine> run *`, never `<engine> *`: `verify run` executes any command, so allow the exact check instead. MUST NOT add a flag that skips permission prompts or the sandbox.
- Work on a registered run yourself → pass `--pid` to every `claim`, with a process that lives as long as your session: usually the parent of the shell (`ps -o pid=,comm= -p $PPID` must name your runtime). MUST NOT pass `$$`: that shell ends with the command, and you would count as gone. Cannot tell → leave it out. Without it the engine cannot tell that you are gone and answers `WORKER_UNKNOWN` until the user checked and chose `run resume`.

When `RAILCAT_AUTOMATION` is set, you are that command and nobody can answer:

- Work only on the run it names: `run next`, then claim as in Goal runs. Read `actions` first and do not repeat what is recorded. `UNATTENDED` is a no; MUST NOT unset the variable.
- A step that needs an answer or an approval → `finish --status BLOCKED --result "<the question>"`, and go on with an independent task. A registration approves no push, merge, deploy or message.
- `automation.enabled` allows no production data. Only `observability:` on the default branch does (`railcat-observability` section 0), and a yes the user gave for one incident does not reach you.
- Immediately before a step that changes production, run `railcat-observability` `scripts/incident-owner.sh`. Any exit code but 0 → change nothing.

## Full pipeline (`init` flow)

Run these stages in order when starting from scratch or running `/railcat:init`:

Before step 1, follow [Audience mode](#audience-mode); skip when already done in this project start.
In `non-developer` mode follow the order and questions in `references/non-developer.md` instead.

1. **Git/GitHub bootstrap** — `railcat-github` skill section 0.5 (`gh` install, remote setup, first commit). MUST run before any stage.
2. **Docs path** — `railcat-docs` skill section 1.
3. **Level and idea** — `railcat-docs` section 1-1, then Stage A (`docs/idea.md`). At the quick level the single `docs/prd.md` replaces steps 3–5.
4. **PRD** — `railcat-docs` Stage B (`docs/prd.md`), then Stage B-2 (`docs/PRODUCT.md`, `docs/SECURITY.md`).
5. **MVP** — `railcat-docs` Stage C (`docs/mvp.md`).
6. **GitHub issues** — `railcat-github` skill sections 0, 1, 2.
7. **Scaffold** — `railcat-scaffold` skill, only on an empty repo. When the repo already has code, skip scaffolding with a note and ask: `"기존 레포에 railcat 에이전트 규칙(\`AGENTS.md\`, \`docs/conventions/\`, 실행 검증 스킬)을 추가할까요? (프론트엔드 / 백엔드 / 둘 다 / 안 함)"`. On yes, create a setup issue (e.g. `[chore] railcat 에이전트 규칙 추가`, label `chore`, ask first) and branch via `railcat-github`: append `<railcat-scaffold skill dir>/templates/{frontend,backend/nest}/agents/AGENTS.railcat.md` to the matching `AGENTS.md` (for monorepos with both, put `templates/monorepo/AGENTS.md` at root and each app's `AGENTS.railcat.md` in its app dir), copy `<railcat-scaffold skill dir>/templates/{frontend,backend/nest}/agents/docs/conventions/` into `docs/conventions/`, and ensure `CLAUDE.md` contains `@AGENTS.md`, follow `references/verify.md` (verify skill), and follow `railcat-scaffold` `references/verify.md` for the guide table and the `DESIGN.md` location. Rules that are already there are not added twice: when `AGENTS.md` has `BEGIN:railcat`, add only what is missing. Then merge via PR. When the repo has a backend server that is not Rust, also tell the user that `railcat-migrate` (`/railcat:migrate`) moves it to axum; do not start it from this flow.
8. **Deploy setup** — `railcat-deploy` skill sections 2–3. Ask first; skip when the user wants to deploy later.
9. **Implementation** — ask: `"모든 이슈를 병렬로 구현을 시작할까요?"`. On yes, run `railcat-github` section 6 (uses native worktree subagents, manual worktrees, or sequential DAG execution depending on runtime). On no, skip.

Rules:
- An approved PRD without approved `docs/PRODUCT.md` and `docs/SECURITY.md`: skip Stage B, run Stage B-2. Not at the quick level (`level: quick`).
- Skip any stage whose document already exists with `status: approved`, and tell the user it was skipped.
- Each stage MUST pass its approval gate before the next starts.
- After step 9 (if skipped), tell the user in Korean to work issue-by-issue (`railcat-github` sections 3–4, or `/railcat:work #N` → `/railcat:pr`), run all issues (`railcat-github` section 6, or `/railcat:work all`), or deploy (`railcat-deploy`, or `/railcat:deploy`).

## Stage routing

| User intent / command | Sub-skill | Target section |
|---|---|---|
| Idea, PRD, MVP (`/railcat:idea`, `/railcat:prd`, `/railcat:mvp`) | `railcat-docs` | Stage A / B, B-2 / C |
| Write or edit any other document (README, guide, proposal, spec) | `railcat-docs` | Stage D |
| Audit the whole project wiki | `railcat-docs` | Section 1-2 |
| Create issues (`/railcat:issues`) | `railcat-github` | Sections 0, 1, 2 |
| Work on issue `#N` (`/railcat:work #N`) | `railcat-github` | Sections 0, 3 |
| Work all open issues (`/railcat:work all`) | `railcat-github` | Sections 0, 6 |
| Open/merge PR (`/railcat:pr`) | `railcat-github` | Sections 0, 4 |
| Scaffold FE / BE / monorepo (`/railcat:scaffold`) | `railcat-scaffold` | Sections 1–10 |
| Move an existing server, database or infrastructure to another technology (`/railcat:migrate`) | `railcat-migrate` | Guide table, then sections A–E. Node/TS server → Rust axum: `references/axum.md` sections 1–8 |
| Set up or connect an account (GitHub, Vercel, Supabase), an MCP server or environment variables ("깃허브 가입 도와줘", "MCP 설정해줘") | `railcat-accounts` | Sections 0–3 |
| Deploy setup / run / status (`/railcat:deploy`) | `railcat-deploy` | Sections 0–7 |
| Production incident after a deploy that passed ("운영에서 오류 나", "장애 원인 찾아줘"), production logs and errors (`/railcat:deploy logs`) | `railcat-observability` | Sections 0–4 |

## Runtime portability & safety

- **Hooks available (Claude Code, Antigravity)**: `PreToolUse` (`hooks/guard-bash.mjs`) deterministically blocks direct `main`/`master` commits & pushes, `--force`, `--no-verify`, and destructive `docker` volume prunes.
- **Codex plugin**: loads the same `hooks/hooks.json`, but skips it until the user trusts it in `/hooks`, and again after each update. Until then, treat it as unavailable.
- **Cursor**: the plugin points to the same file, but whether Cursor loads it from a plugin is not confirmed. Treat hooks as unavailable.
- **Hooks unavailable (Hermes Agent, Gemini CLI, CLI-only skills)**: Enforce the `MUST NOT` tables in `railcat-github`, `railcat-deploy` and `railcat-observability` strictly in agent reasoning, and rely on `lefthook` (or the existing repo's pre-commit/lint scripts) for pre-commit checks. Never commit `docs/` or `.railcat/` directly to `main`/`master` once an initial commit exists.
- **Permission prompts**: `railcat-github` `references/permissions.md` covers fewer prompts on each runtime and refused commands. Never change the user's permission settings.
- **Interaction**: Use the host runtime's native question tool when available, or ask directly in concise Korean prose.
