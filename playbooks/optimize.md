---
id: optimize
description: 측정한 기준선과 비교해 성능을 개선한다
argument-hint: "<대상과 지표>"
aliases: [optimization, performance, perf, 최적화, 성능 개선]
principles: [explain-the-number, test-behavior]
roles: [researcher, worker, reviewer, verifier]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `optimize`.

Request: $ARGUMENTS

# Optimize

Preconditions: there is a metric and a way to measure it. If neither the request nor the project gives one, ask.

1. Measure the baseline with a repeatable command, more than once.
2. Find where the cost is by measuring, not by guessing.
3. Follow the `railcat` skill's `references/steps/blast-radius.md` for the code you are about to change.
4. Change one thing, measure again under the same conditions. Undo a change that does not help.
5. Run the existing tests, then follow the `railcat` skill's `references/steps/verification.md`. Report in Korean: before, after, command, environment, repeat count, what was not measured.

Required evidence: baseline and result from the same command, and passing tests.

Must not:
- Report an improvement that was not measured.
- Change observable behavior to get a better number.
- Commit, push, open an issue or a PR unless the request asks for it.
