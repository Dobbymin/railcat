---
id: migrate
description: 기존 서버, DB, 인프라를 원본과 비교하며 다른 기술로 옮긴다 (Node/TS 서버는 Rust axum 전용 가이드 제공)
argument-hint: "[서버 경로 또는 옮길 대상]"
aliases: []
principles: []
roles: []
adapters: [claude]
---

Use the `railcat-migrate` skill. What to move: $ARGUMENTS (empty → find the server folder, then confirm). Start with the guide table. A Node/TypeScript server going to Rust axum: follow `references/axum.md` from section 1 (preconditions); when the parent issue `백엔드 Rust 전환` already exists, continue with its first open child issue instead. Anything else: sections A–E of the skill. Moving data or infrastructure stays blocked until its recovery gate passes.
