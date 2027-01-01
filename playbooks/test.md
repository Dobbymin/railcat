---
id: test
description: 지정한 동작을 확인하는 테스트를 작성하고 실패와 통과를 확인한다
argument-hint: "<대상 동작>"
aliases: [write tests, add tests, tdd, 테스트, 테스트 작성, 테스트 추가]
principles: [test-behavior]
roles: [researcher, worker, verifier]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `test`.

Request: $ARGUMENTS

# Test

Preconditions: the behavior to test is clear. If the request is only "run the tests", run them and report; write nothing.

1. Find the existing test runner, layout and helpers, and use them.
2. Write checks on observable behavior: the normal case, and the failures and edges that matter.
3. Show that each new test can fail: break the behavior or run it before the fix, then restore.
4. Follow the `railcat` skill's `references/steps/verification.md`.
5. Report in Korean: the tests added, commands with results, what is not covered.

Required evidence: each new test failing on a wrong behavior and passing on the right one.

Must not:
- Change product code to make a test pass. Report the defect.
- Weaken, skip or delete an existing test.
- Commit, push, open an issue or a PR unless the request asks for it.
