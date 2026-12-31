---
id: migrate-then-delete
description: 사용처 이전과 검증 뒤에 기존 구현을 지운다
tier: conditional
when: 리팩토링
---

Move every caller, verify the contract, then delete the old path. Do not leave both.
