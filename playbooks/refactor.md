---
id: refactor
description: 관측 가능한 동작을 유지하면서 코드 구조를 정리한다
argument-hint: "<대상>"
aliases: [refactoring, restructure, 리팩토링, 리팩터링, 코드 정리, 구조 개선]
principles: [subtract-before-adding, migrate-then-delete, test-behavior]
roles: [researcher, architect, worker, reviewer, verifier]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `refactor`.

Request: $ARGUMENTS

# Refactor

Preconditions: the target is named, and its current behavior can be checked.

1. Follow the `railcat` skill's `references/steps/blast-radius.md`: fix the list of callers and external contracts before editing.
2. Pin the current behavior with tests that pass now. Add characterization tests where there are none. Type check and lint alone do not count.
3. Remove what is unused, then restructure in small steps, running the pin after each.
4. Move every caller before deleting the old path.
5. Follow the `railcat` skill's `references/steps/verification.md`, with the unchanged behavior as the criteria.
6. Report in Korean: what moved, the results before and after, what was not checked.

Required evidence: the same pin passing before and after.

Must not:
- Change behavior or a public contract. Report a bug you find and leave it unless the request includes fixing it.
- Add features.
- Commit, push, open an issue or a PR unless the request asks for it.
