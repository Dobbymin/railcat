---
description: railcat 전체 흐름을 순서대로 진행한다 (idea → PRD → MVP → 이슈 → 스캐폴딩 → 배포 설정)
argument-hint: "[아이디어 한 줄]"
---

Run the railcat flow in order:

1. Resolve the docs path (`railcat-docs` skill section 1).
2. `railcat-docs` Stage A — idea. Initial idea: $ARGUMENTS
3. Stage B — PRD.
4. Stage C — MVP.
5. GitHub issues — `railcat-github` skill sections 0, 1, 2.
6. Scaffold (frontend, backend, or a monorepo with both) — `railcat-scaffold` skill, only on an empty repo. When the repo already has code, skip scaffolding with a note and ask: "기존 레포에 railcat 에이전트 규칙(`AGENTS.md`, `docs/conventions/`)을 추가할까요? (프론트엔드 / 백엔드 / 둘 다 / 안 함)". On yes, append the matching `templates/{frontend,backend/nest}/agents/AGENTS.railcat.md` to `AGENTS.md`, copy its `docs/conventions/`, and ensure `CLAUDE.md` contains `@AGENTS.md`, through the `railcat-github` flow.
7. Deploy setup — `railcat-deploy` skill sections 2–3. Ask first; skip when the user wants to deploy later.

For each stage, skip it if its document already exists with `status: approved`, and tell the user it was skipped.
Each stage MUST pass its approval gate before the next starts. The user can stop after any stage and resume later with `/railcat:init` or the stage command.

After issues are created, tell the user (in Korean) to start each task with `/railcat:work #N` and finish with `/railcat:pr`. Deploy with `/railcat:deploy`.
