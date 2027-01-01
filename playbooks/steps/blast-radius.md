---
id: blast-radius
description: 변경 전후의 호출부와 외부 소비자를 찾는 공통 조사 절차
---

# Blast radius (shared step, read only)

1. Name what changes or would change: functions, types, files, data formats, endpoints, commands, config keys.
2. Search the repository for every caller, importer, test, fixture, config entry and document that uses each one.
3. List consumers outside the repository: published API, CLI flags, file and database formats, other services. Say which you could not check.
4. For each consumer, give the evidence (`file:line` or command output) and whether the change breaks it.

Running code proves more than reading it: where a command that writes nothing can confirm a claim, run it.
