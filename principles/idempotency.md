---
id: idempotency
description: 재시도해도 중복 효과가 없게 한다
tier: conditional
when: 경계, 상태, 외부 입력
---

Assume any step can run twice. Check the current state before writing.
