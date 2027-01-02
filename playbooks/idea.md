---
id: idea
description: 아이디어를 인터뷰로 구체화해 idea.md를 작성한다 (quick은 prd.md 하나로 통합)
argument-hint: "[quick|standard|deep] [아이디어 한 줄]"
aliases: []
principles: []
roles: []
adapters: [claude]
---

Use the `railcat-docs` skill: audience mode first (section 0), then the planning level (section 1-1), then Stage A (idea). At the quick level write `prd.md` instead of `idea.md`.

Initial idea from the user: $ARGUMENTS

A leading `quick`, `standard` or `deep` is the level, not part of the idea. Without an idea, ask first what the user wants to build. Finish with the approval gate.
