---
id: init
description: railcat 전체 흐름을 순서대로 진행한다 (idea → PRD → MVP → 이슈 → 스캐폴딩 → 배포 설정 → 병렬 구현)
argument-hint: "[quick|standard|deep] [아이디어 한 줄]"
aliases: []
principles: []
roles: []
adapters: [claude]
---

Run the `railcat` skill full pipeline (steps 1–9) in order:

Before step 1, follow the `railcat` skill Audience mode section; skip when already done in this project start.
In `non-developer` mode follow the order and questions in the `railcat` skill's `references/non-developer.md` instead.

1. Git/GitHub bootstrap — `railcat-github` skill section 0.5 (gh 설치, 원격 연동, 첫 커밋). Do it before any stage.
2. Resolve the docs path (`railcat-docs` skill section 1).
3. Settle the planning level (`railcat-docs` section 1-1). `quick`: write only `prd.md`, then go to step 6. Otherwise `railcat-docs` Stage A — idea. Initial idea: $ARGUMENTS
4. Stage B — PRD, then Stage B-2 — `docs/PRODUCT.md` and `docs/SECURITY.md`. Run B-2 also when only the PRD is approved, except at the quick level.
5. Stage C — MVP.
6. GitHub issues — `railcat-github` skill sections 0, 1, 2.
7. Scaffold (frontend, backend, or a monorepo with both) — `railcat-scaffold` skill, only on an empty repo. When the repo already has code, skip scaffolding with a note and ask: "기존 레포에 railcat 에이전트 규칙(`AGENTS.md`, `docs/conventions/`, 실행 검증 스킬)을 추가할까요? (프론트엔드 / 백엔드 / 둘 다 / 안 함)". On yes, append the matching `<railcat-scaffold skill dir>/templates/{frontend,backend/nest}/agents/AGENTS.railcat.md` to `AGENTS.md`, copy its `docs/conventions/`, and ensure `CLAUDE.md` contains `@AGENTS.md`, follow `references/verify.md` of `railcat` (verify skill) and of `railcat-scaffold` (guide table, `DESIGN.md` location), adding only what is missing, through the `railcat-github` flow. When it has a backend server that is not Rust, also tell the user that `/railcat:migrate` moves it to axum; do not start it here.
8. Deploy setup — `railcat-deploy` skill sections 2–3. Ask first; skip when the user wants to deploy later.
9. Parallel implementation — ask: "모든 이슈를 병렬로 구현을 시작할까요?". On yes, run `railcat-github` section 6. On no, skip.

For each stage, skip it if its document already exists with `status: approved`, and tell the user it was skipped.
Each stage MUST pass its approval gate before the next starts. The user can stop after any stage and resume later with `/railcat:init` or the stage command.

When step 9 was skipped, tell the user (in Korean) to start each task with `/railcat:work #N` and finish with `/railcat:pr`, or run all of them in parallel with `/railcat:work all`. Deploy with `/railcat:deploy`.
