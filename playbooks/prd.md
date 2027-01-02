---
id: prd
description: 승인된 idea.md를 바탕으로 prd.md를 작성하고, 이어서 제품·보안 원칙 문서를 작성한다 (quick은 prd.md 하나로 통합)
argument-hint: "[quick|standard|deep] [바꿀 내용]"
aliases: []
principles: []
roles: []
adapters: [claude]
---

Request: $ARGUMENTS

Use the `railcat-docs` skill. Start with audience mode (section 0), then settle the planning level (section 1-1); a leading `quick`, `standard` or `deep` is the level of a new plan. An existing PRD keeps its own.

- **quick plan** (new, or `level: quick` in `prd.md`): write or update the single `prd.md`, without `idea.md` and without Stage B-2. Finish with the approval gate.
- **A change to an approved PRD**: follow "Changing an approved document" (section 4) and ask again only about the affected items.
- **Otherwise**: Stage B (PRD). Check that `idea.md` is approved before writing. Finish with the approval gate. After approval continue with Stage B-2 (`docs/PRODUCT.md`, `docs/SECURITY.md`) and its approval gate. When the PRD is already approved and only those files are missing, run Stage B-2 alone.
