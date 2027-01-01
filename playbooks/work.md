---
id: work
description: 이슈 번호로 브랜치를 만들고 구현·커밋한다 (all이면 모든 이슈를 병렬로 구현·머지)
argument-hint: "#<이슈 번호> | all"
aliases: []
principles: []
roles: [worker, reviewer, verifier]
adapters: [claude]
---

Use the `railcat-github` skill: section 0 (preflight), then section 3 for issue $ARGUMENTS.

If `$ARGUMENTS` is `all`, run section 0, then section 6 (parallel implementation) instead.

If `$ARGUMENTS` is empty, list open issues with `gh issue list` and ask which one to work on.
