---
name: railcat
description: End-to-end railcat orchestrator connecting a raw product idea to PRD, MVP, GitHub issues, project scaffolding, parallel/sequential issue implementation, PRs, and deployment. Use when the user invokes /railcat:init, asks to start a project with railcat ("railcat 시작해줘", "아이디어부터 배포까지"), or wants to route any railcat stage on Claude Code, Antigravity, Codex, Hermes Agent, Cursor, or Gemini CLI.
---

# railcat

Orchestrates the full railcat pipeline across AI agent runtimes.

## Output language

Questions, summaries, and reports MUST be in Korean. Code, file paths, branch names, and commands stay as-is.

## Full pipeline (`init` flow)

Run these stages in order when starting from scratch or running `/railcat:init`:

1. **Git/GitHub bootstrap** — `railcat-github` skill section 0.5 (`gh` install, remote setup, first commit). MUST run before any stage.
2. **Docs path** — `railcat-docs` skill section 1.
3. **Idea** — `railcat-docs` Stage A (`docs/idea.md`).
4. **PRD** — `railcat-docs` Stage B (`docs/prd.md`), then Stage B-2 (`docs/PRODUCT.md`, `docs/SECURITY.md`).
5. **MVP** — `railcat-docs` Stage C (`docs/mvp.md`).
6. **GitHub issues** — `railcat-github` skill sections 0, 1, 2.
7. **Scaffold** — `railcat-scaffold` skill, only on an empty repo. When the repo already has code, skip scaffolding with a note and ask: `"기존 레포에 railcat 에이전트 규칙(\`AGENTS.md\`, \`docs/conventions/\`, 실행 검증 스킬)을 추가할까요? (프론트엔드 / 백엔드 / 둘 다 / 안 함)"`. On yes, create a setup issue (e.g. `[chore] railcat 에이전트 규칙 추가`, label `chore`, ask first) and branch via `railcat-github`: append `<railcat-scaffold skill dir>/templates/{frontend,backend/nest}/agents/AGENTS.railcat.md` to the matching `AGENTS.md` (for monorepos with both, put `templates/monorepo/AGENTS.md` at root and each app's `AGENTS.railcat.md` in its app dir), copy `<railcat-scaffold skill dir>/templates/{frontend,backend/nest}/agents/docs/conventions/` into `docs/conventions/`, and ensure `CLAUDE.md` contains `@AGENTS.md`, and follow `railcat-scaffold` `references/verify.md` (verify skill, guide table, `DESIGN.md` location). Rules that are already there are not added twice: when `AGENTS.md` has `BEGIN:railcat`, add only what is missing. Then merge via PR. When the repo has a backend server that is not Rust, also tell the user that `railcat-migrate` (`/railcat:migrate`) moves it to axum; do not start it from this flow.
8. **Deploy setup** — `railcat-deploy` skill sections 2–3. Ask first; skip when the user wants to deploy later.
9. **Implementation** — ask: `"모든 이슈를 병렬로 구현을 시작할까요?"`. On yes, run `railcat-github` section 6 (uses native worktree subagents, manual worktrees, or sequential DAG execution depending on runtime). On no, skip.

Rules:
- An approved PRD without approved `docs/PRODUCT.md` and `docs/SECURITY.md`: skip Stage B, run Stage B-2.
- Skip any stage whose document already exists with `status: approved`, and tell the user it was skipped.
- Each stage MUST pass its approval gate before the next starts.
- After step 9 (if skipped), tell the user in Korean to work issue-by-issue (`railcat-github` sections 3–4, or `/railcat:work #N` → `/railcat:pr`), run all issues (`railcat-github` section 6, or `/railcat:work all`), or deploy (`railcat-deploy`, or `/railcat:deploy`).

## Stage routing

| User intent / command | Sub-skill | Target section |
|---|---|---|
| Idea, PRD, MVP (`/railcat:idea`, `/railcat:prd`, `/railcat:mvp`) | `railcat-docs` | Stage A / B, B-2 / C |
| Write or edit any other document (README, guide, proposal, spec) | `railcat-docs` | Stage D |
| Create issues (`/railcat:issues`) | `railcat-github` | Sections 0, 1, 2 |
| Work on issue `#N` (`/railcat:work #N`) | `railcat-github` | Sections 0, 3 |
| Work all open issues (`/railcat:work all`) | `railcat-github` | Sections 0, 6 |
| Open/merge PR (`/railcat:pr`) | `railcat-github` | Sections 0, 4 |
| Scaffold FE / BE / monorepo (`/railcat:scaffold`) | `railcat-scaffold` | Sections 1–9 |
| Move an existing server to Rust (`/railcat:migrate`) | `railcat-migrate` | Sections 1–8 |
| Deploy setup / run / status (`/railcat:deploy`) | `railcat-deploy` | Sections 0–7 |
| Production logs and errors (`/railcat:deploy logs`) | `railcat-deploy` | `references/observability.md` |

## Runtime portability & safety

- **Hooks available (Claude Code, Antigravity, Cursor)**: `PreToolUse` (`hooks/guard-bash.mjs`) deterministically blocks direct `main`/`master` commits & pushes, `--force`, `--no-verify`, and destructive `docker` volume prunes.
- **Codex plugin**: loads the same `hooks/hooks.json`, but skips it until the user trusts it in `/hooks`, and again after each update. Until then, treat it as unavailable.
- **Hooks unavailable (Hermes Agent, Gemini CLI, CLI-only skills)**: Enforce the `MUST NOT` tables in `railcat-github` and `railcat-deploy` strictly in agent reasoning, and rely on `lefthook` (or the existing repo's pre-commit/lint scripts) for pre-commit checks. Never commit `docs/` or `.railcat/` directly to `main`/`master` once an initial commit exists.
- **Permission prompts**: `railcat-github` `references/permissions.md` covers fewer prompts on each runtime and refused commands. Never change the user's permission settings.
- **Interaction**: Use the host runtime's native question tool when available, or ask directly in concise Korean prose.
