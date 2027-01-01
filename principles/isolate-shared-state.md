---
id: isolate-shared-state
description: 병렬 작업의 쓰기 공간을 분리한다
tier: conditional
when: 병렬 실행
---

Give each parallel writer its own worktree and files. Serialize what must be shared.
