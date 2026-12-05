---
description: railcat 전체 흐름을 순서대로 진행한다 (현재 M1 - idea → PRD → MVP)
argument-hint: "[아이디어 한 줄]"
---

Run the railcat flow in order, using the `railcat-docs` skill:

1. Resolve the docs path (skill section 1).
2. Stage A — idea. Initial idea: $ARGUMENTS
3. Stage B — PRD.
4. Stage C — MVP.

For each stage, skip it if its document already exists with `status: approved`, and tell the user it was skipped.
Each stage MUST pass its approval gate before the next starts. The user can stop after any stage and resume later with `/railcat:init` or the stage command.

After MVP approval, tell the user (in Korean) that GitHub issue creation, scaffolding, and deploy are not available in this version yet.
