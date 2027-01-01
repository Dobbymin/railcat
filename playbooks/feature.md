---
id: feature
description: 요청한 동작을 가장 작은 변경으로 추가하고 실행해 확인한다
argument-hint: "<만들 기능>"
aliases: [feature-development, add feature, implement, 기능 추가, 기능 구현, 구현]
principles: [model-the-domain, boundary-discipline, test-behavior]
roles: [researcher, worker, reviewer, verifier]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `feature`.

Request: $ARGUMENTS

# Feature

Preconditions: the wanted behavior and how to check it are clear. Ask only when two readings would change the scope.

1. State the goal and the completion check.
2. Read the code the change touches, then follow the `railcat` skill's `references/steps/blast-radius.md`.
3. Make the smallest change that delivers the behavior, following existing patterns.
4. Add a check for the new behavior and run it with the existing tests.
5. Follow the `railcat` skill's `references/steps/verification.md`.
6. Report in Korean: the change, commands run with results, what was not checked.

Required evidence: output of the check for the new behavior and of the existing tests.

Must not:
- Add behavior, options, input checks or dependencies that were not asked for. Name them in the report instead. Validation that a trust boundary or data safety needs is part of the asked behavior, not an extra.
- Claim done without having run it.
- Commit, push, open an issue or a PR unless the request asks for it.
