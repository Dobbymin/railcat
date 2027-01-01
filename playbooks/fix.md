---
id: fix
description: 재현 가능한 결함의 원인을 찾아 고치고 회귀를 확인한다
argument-hint: "<증상>"
aliases: [bugfix, bug fix, debug, 버그 수정, 오류 수정, 버그 고치기]
principles: [boundary-discipline, test-behavior, encode-lessons]
roles: [researcher, worker, reviewer, verifier]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `fix`.

Request: $ARGUMENTS

# Fix

Preconditions: there is a concrete symptom. If it is unclear what is wrong, ask for the input, expected and actual result.

1. Reproduce the failure. If you cannot, report what you tried and stop before editing.
2. Trace back to the first wrong value or decision.
3. Follow the `railcat` skill's `references/steps/blast-radius.md` for the code you are about to change.
4. Add a check that fails now, then fix the root cause.
5. Run that check and the existing tests, then follow the `railcat` skill's `references/steps/verification.md`. Report in Korean: cause, change, results, what was not checked.

Required evidence: the reproduction failing before the change and passing after it.

Must not:
- Patch the symptom while the cause is known to be elsewhere.
- Weaken, skip or delete a test to make it pass.
- Change unrelated code.
- Commit, push, open an issue or a PR unless the request asks for it.
