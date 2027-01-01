---
id: investigate
description: 동작 방식과 이유, 원인, 영향 범위를 파일 변경 없이 조사한다
argument-hint: "<질문>"
aliases: [how, why, investigation, explain, blast-radius, 조사, 분석, 원인 파악, 영향 조사]
principles: [protect-context]
roles: [researcher]
adapters: [claude]
---

Use the `railcat` skill, section "Playbook rules", with playbook id `investigate`.

Request: $ARGUMENTS

# Investigate (read only)

Preconditions: there is a question to answer. If the request is empty, ask what to investigate.

1. Restate the question and what would count as an answer.
2. Pick the angle the question needs, one or both:
   - How it behaves: follow the flow from the entry point through the code.
   - Why it is this way: read commit history, blame, issues, PR discussions and project documents.
3. For "what would this affect", follow the `railcat` skill's `references/steps/blast-radius.md`.
4. Answer in Korean: conclusion first, then evidence, then what is unconfirmed. For a defect, propose a fix in words and stop.

Required evidence: `file:line`, a commit or a command output for every claim. Mark a guess as a guess.

Must not:
- Create, edit or delete any file.
- Create or change an issue, PR or comment, commit, push, or switch branches.
- Run a command that changes state: installs, generators, formatters, migrations, builds that write into the repository.
- Turn the investigation into a fix, even an obvious one.
