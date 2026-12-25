---
name: railcat-docs
description: Write and edit documents. Turns a raw product idea into AI-agent-readable documents — idea, PRD, product and security principles, MVP — through a round-based interview and staged approval, and co-authors any other document (README, guide, proposal, spec, report) with the doc-coauthoring workflow and a fresh-reader test. Use when the user runs /railcat:idea, /railcat:prd, /railcat:mvp, /railcat:init, asks to refine an idea, write a PRD, write product principles or a threat model, or plan an MVP, or asks to write, draft, rewrite, revise or restructure any document ("문서 써줘", "README 고쳐줘", "가이드 정리해줘").
---

# railcat-docs

Produce `idea.md` → `prd.md` → `PRODUCT.md` + `SECURITY.md` → `mvp.md`. Each stage reads the previous stage's approved document. Any other document is Stage D.

Before writing or editing any document, read `references/coauthoring.md` and follow it: it sorts edits by size, loads the `doc-coauthoring` skill when available, and defines the reader test.

## Output language

All questions to the user, and all documents of Stages A–C and ADRs, MUST be written in Korean. A new Stage D document uses the language the user asked for, else the language of the repo's documents, else Korean. Keep code, paths, symbols, and `MUST` / `MUST NOT` / `SHOULD` keywords as-is.

## 1. Resolve the docs path

Skip this section for Stage D, which never creates the config.

1. If `.railcat/config.yaml` exists and has `docs.path`, use it.
2. Otherwise ask the user once: "문서를 저장할 경로가 있나요? (기본: `docs/`)". An Obsidian vault path is allowed.
3. Write the answer to `.railcat/config.yaml`:
   ```yaml
   version: 1
   docs: { path: docs }
   ```
   If the file exists, update only `docs.path` and keep every other key.

Paths below are relative to the resolved docs path (`<docs>`).

## 2. Writing rules (Stages A–C and ADR)

| Rule | Requirement |
|---|---|
| Frontmatter | MUST start with the schema below. `updated` = today (YYYY-MM-DD). |
| Structure | Conditions/specs → table. Ordered steps → numbered list. Flows/states → Mermaid. Prose paragraphs SHOULD be at most 3 sentences. |
| Strength | Replace vague adjectives ("fast", "clean", "appropriate") with `MUST` / `MUST NOT` / `SHOULD` and a measurable value. |
| Precision | Paths, files, functions, types, commands in backticks. MUST NOT write "the auth hook" when the symbol is known. |
| Acceptance | Every requirement or task MUST have `- [ ]` acceptance criteria that a command or observable check can verify. |

Frontmatter schema:

```yaml
type: idea | prd | principles | mvp | adr
status: draft | approved | superseded
version: 1
related: []        # paths of related docs or code
updated: YYYY-MM-DD
```

## 3. Stages

### Stage A — idea (`<docs>/idea.md`)

Run a round-based interview, then write the doc from `references/idea.md`.

Interview protocol:
1. Keep a design tree: every decision branches into dependent sub-decisions.
2. Each round asks the whole **frontier**: every question whose prerequisites are already answered. A question that depends on an open question waits for the next round.
3. Number each question and give a recommended answer, so a plain "응" accepts all recommendations.
4. MUST NOT ask facts you can find yourself (files, repo, docs, the web). Only decisions and trade-offs go to the user.
5. Stop when the frontier is empty and the user confirms shared understanding. No round limit.

Round format:

```markdown
❓ **Q1** - **<제목>**: <질문과 선택지>

➡️ **권장 답변**: <구체적 결정>
```

Minimum branches to cover: 문제, 대상 사용자, 핵심 가치, 주요 기능, 제약(기간, 예산, 플랫폼), 성공 지표, 범위 밖.

### Stage B — PRD (`<docs>/prd.md`)

Precondition: `idea.md` has `status: approved`. If not, stop and tell the user to finish `/railcat:idea`.

Write from `references/prd.md`. Sections in this order:
1. 문제 정의
2. 대상 사용자
3. 사용자 스토리 (Given/When/Then)
4. 기능 요구사항 표 (`FR-001`…, MUST/SHOULD)
5. 비기능 요구사항 표 (`NFR-001`…)
6. 범위 밖 (MUST NOT)
7. 미결 질문

If a requirement cannot be derived from `idea.md`, ask the user (same round format). MUST NOT invent requirements.

### Stage B-2 — principles (`docs/PRODUCT.md`, `docs/SECURITY.md`)

Runs right after the PRD is approved, as part of the same command. Also run it when an approved PRD exists but either file is missing.

1. These two files MUST be in the repo's own `docs/`, even when `docs.path` points elsewhere (e.g. an Obsidian vault): agents working on an issue read them from the checkout.
2. Draft both from `prd.md`, using `references/product.md` and `references/security.md`. In a repo that already has code, also read how it handles auth, input, and secrets now.
3. Ask in one round (Stage A format, with recommended answers) only what the PRD does not answer: which value wins when two conflict, what must be protected, which attackers matter, which risks are accepted. MUST NOT record a risk as accepted without the user's answer.
4. `PRODUCT.md` holds principles for choosing, not features. A new requirement goes to `prd.md`. When they conflict, `prd.md` wins; tell the user.
5. `SECURITY.md` MUST NOT describe an unfixed vulnerability or contain a secret. GitHub shows `docs/SECURITY.md` of a public repo as its security policy: in a public repo, tell the user this before the approval gate.
6. One approval gate (section 4) covers both files. A file the user already wrote is kept: propose additions instead of replacing it.

`docs/DESIGN.md` is written later, by `railcat-scaffold` section 6.

### Stage C — MVP (`<docs>/mvp.md`)

Precondition: `prd.md` has `status: approved`, and `docs/PRODUCT.md` and `docs/SECURITY.md` exist and are approved. Missing or draft → run Stage B-2 first.

Write from `references/mvp.md`:
- Epic = one user-facing feature = a future parent GitHub issue. Every Epic MUST have a `priority` (`HIGH` / `MEDIUM` / `LOW`).
- Task = one PR-sized unit = a future child issue. One task maps to exactly one issue.
- Every task MUST have: ID (`T-001`), depends-on task IDs, PRD requirement IDs, related paths, acceptance criteria.
- Dependencies MUST form a DAG. Include a Mermaid graph of task dependencies.
- Every threat in `docs/SECURITY.md` 막을 위협 MUST be handled in the acceptance criteria of the task it concerns.
- Every `MUST` FR in the PRD MUST be covered by at least one task, or listed under 범위 밖 with a reason.

### Stage D — any other document

README, guide, proposal, spec, report, or an edit to a document railcat did not write. No precondition; does not need `idea.md` or `.railcat/config.yaml`.

1. New document: agree on the reader, the path (recommend `docs.path` when the config has it, else `docs/`) and the section list in the first round. Existing document: keep its format, language, tone and frontmatter; section 2 does not apply to it.
2. Follow `references/coauthoring.md`.
3. Check every command, path and symbol you write against the repo. MUST NOT describe behavior you did not confirm.
4. Finish with the path and, when it ran, the reader test result. No approval gate, and MUST NOT write railcat's `status` values into a document of another schema. A document that has the section 2 frontmatter (its `type`, `version`, and `status` values) is not Stage D: edit it under its own stage, with the gate.

Not covered: issue and PR bodies and commit messages (`railcat-github` templates), code comments, agent files (`AGENTS.md`, `CLAUDE.md`, `SKILL.md`, `docs/conventions/`), and `docs/DESIGN.md` (`railcat-scaffold` section 6).

### Documents changed while working on an issue

The issue is the settled context: no install question and no interview. Run the reader test when `references/coauthoring.md` section 1 asks for it. Parallel mode (worker) has no user, so there is also no approval gate:
- A point the issue leaves open goes under 가정 or 남은 작업 in the PR body, not into the document as a fact.
- A new or draft railcat document stays `status: draft`; list it under 남은 작업 for approval.
- Beyond a small edit, an approved document (section 2 frontmatter) may change only as the issue spells out: bump `version`, keep `status: approved` (unless the issue explicitly says to set `superseded`), and say so in the PR body. When it needs any other change in meaning, stop and report `failed`.

### ADR (`<docs>/adr/NNNN-<slug>.md`)

When a stage settles an architecture decision with real trade-offs, write an ADR from `references/adr.md`. `NNNN` = next 4-digit number.

An ADR the user asks for directly works the same way, with the approval gate. Without `.railcat/config.yaml`, use `docs/adr/` and do not create the config.

In either case, when the repo already keeps ADRs in another format, that is Stage D: follow their folder, numbering and format.

## 4. Approval gate

After writing each document (Stage B-2: both files together):
1. Run the reader test (`references/coauthoring.md` section 5) and fix what it finds.
2. Show the user a short summary: path, section list, open items, reader test result.
3. Ask: "이 문서를 승인할까요?" and end your turn to wait for explicit user approval.
4. On approval set `status: approved`. On change requests edit, bump nothing, repeat the reader test for the changed sections only, ask again.
5. MUST NOT start the next stage before approval.

Resuming a `status: draft` document: do not overwrite it silently; ask whether to review/approve the existing draft or revise it. Editing the meaning of an approved document: bump `version`, set `status: draft`, re-run the gate. A small edit (`references/coauthoring.md` section 1) changes neither and needs no gate. Downstream documents built from the old version SHOULD be re-checked.
