
Use the `railcat` skill, section "Playbook rules", with playbook id `verify`.

Request: $ARGUMENTS

# Verify

Preconditions: there is a change or a behavior to check. With an empty request, check the current branch and its uncommitted changes.

1. Find the repo's existing checks and verify skill.
2. Follow the `railcat` skill's `references/steps/verification.md`.
3. Report in Korean: the target, each check with its result, what was not verified.

Required evidence: command output or an observed result for every `PASS`.

Must not:
- Fix what fails. Report it, and change code only when the request asks for it.
- Report a check that did not run as `PASS`.
- Commit, push, open an issue or a PR unless the request asks for it.
