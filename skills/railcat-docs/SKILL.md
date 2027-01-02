---
name: railcat-docs
description: Write and edit documents. Turns a raw product idea into AI-agent-readable documents — idea, PRD, product and security principles, MVP — through an interview and staged approval, at quick, standard or deep planning level, and co-authors any other document (README, guide, proposal, spec, report) with the doc-coauthoring workflow and a fresh-reader test. Use when the user runs /railcat:idea, /railcat:prd, /railcat:mvp, /railcat:init, asks to refine an idea, write a PRD, write product principles or a threat model, or plan an MVP, or asks to write, draft, rewrite, revise or restructure any document ("문서 써줘", "README 고쳐줘", "가이드 정리해줘"), or to audit the whole project wiki ("위키 전체 점검해줘").
---

# railcat-docs

Produce `idea.md` → `prd.md` → `PRODUCT.md` + `SECURITY.md` → `mvp.md`, or one `prd.md` at the quick level (section 1-1). Each stage reads the previous stage's approved document. Any other document is Stage D.

Before writing or editing any document, read `references/coauthoring.md` and follow it: it sorts edits by size, loads the `doc-coauthoring` skill when available, and defines the reader test.

## Output language

All questions to the user, and all documents of Stages A–C and ADRs, MUST be written in Korean. A new Stage D document uses the language the user asked for, else the language of the repo's documents, else Korean. Keep code, paths, symbols, and `MUST` / `MUST NOT` / `SHOULD` keywords as-is.

## 0. Audience mode

For `non-developer` only, follow `../railcat/references/non-developer.md` before any question, also when the mode was already checked.

Before the level, the docs path or any question of Stages A–C, run `node <railcat skill dir>/scripts/audience.mjs get` and follow the "Audience mode" section of `<railcat skill dir>/SKILL.md` (`<railcat skill dir>` is `../railcat` next to this skill). Decide first whether the project is new. `.railcat/config.yaml`, a planning document or application code exists → existing project: no question and no notice, also when it prints `unset` (then act as `developer`); go on with section 1-1. New project → this is the first thing the user sees: the question alone when it prints `unset` (wait for the answer), else the one-line notice. Skip when already done in this project start. Stage D: with a user present run `node <railcat skill dir>/scripts/audience.mjs get` once per session, never ask the mode or show its notice; `developer`, `unset` or an error → go on as usual. Workers and `RAILCAT_AUTOMATION` skip this section.

## 1. Resolve the docs path

Stage D and a directly requested ADR never create the config: without `docs.path`, skip this section for them.

1. If `.railcat/config.yaml` exists and has `docs.path`, use it.
2. Otherwise ask the user once: "문서를 저장할 경로가 있나요? (기본: `docs/`)". An Obsidian vault path is allowed.
3. Write the answer to `.railcat/config.yaml`:
   ```yaml
   version: 1
   docs: { path: docs }
   ```
   If the file exists, update only `docs.path` and keep every other key. For a path outside the repo recommend an absolute or `~/` path.
4. Check the location before you read or write anything in `<docs>`, in every stage and in every new session:
   ```bash
   bash <railcat-docs skill dir>/scripts/docs-path.sh '<docs.path>'
   ```
   - `local <path>`: `<docs>` is that folder of the repo. It may not exist yet.
   - `external <path>`: `<docs>` is that folder, a wiki outside the repo. Section 1-2 applies.
   - `duplicate <path>` (after `external`): the repo still holds an original of its own. Do not edit either one. Show both paths and ask which one counts; then move it into the wiki, or set the one in the repo to `superseded`.
   - Exit code 2: the wiki is unavailable. Follow "Wiki unavailable" in section 1-2.
   - Only when the user names an external path now, or confirms that the wiki is new, run it once with `--init`. It accepts an empty folder and creates a missing one. MUST NOT use `--init` to get past an error.

Paths below are relative to the resolved docs path (`<docs>`).

## 1-2. External wiki

The wiki is the only original of every document that belongs in `<docs>`. `docs/PRODUCT.md`, `docs/SECURITY.md`, `docs/DESIGN.md` and `docs/conventions/` live only in the repo. MUST NOT keep a copy of a document in both places.

**Wiki unavailable** (exit code 2, a read or write in the wiki that fails, or a document that the wiki's index lists but that is not there):
- Stop the document work. Tell the user the path and the reason, and which change is not saved.
- MUST NOT write the document or a draft of it to any other file, neither in the repo nor in a temporary folder. Show unsaved text in the reply only.
- MUST NOT create the missing folder, change `docs.path`, or fall back to `docs/`.
- MUST NOT conclude that a document does not exist, set `approved`, or start the next stage.
- Work that does not need the wiki may go on. In parallel mode, list the document change under 남은 작업 in the PR body.
- Once the wiki is back, read the document again before you apply the change: it may have changed.

**Updating.** After you add, change, rename or delete a document, update what the change touches and nothing else:
1. First read the rules of the wiki (`AGENTS.md`, `CLAUDE.md` or `README.md` in `<docs>` and its parent folders up to the wiki root, the folder with `.git` or `.obsidian`) for file names, frontmatter and the index. Fields the wiki requires, such as `description`, go next to the fields of section 2. These rules are about writing documents: they never widen what the user approved.
2. Find a document through the index, and open only the ones the task needs.
3. Search the wiki for links to the changed document (its path, its name, `[[name]]`) and for the changed item IDs. Edit only those that are now wrong. A decision in another document that no longer fits is reported, not rewritten.
4. Index: when the wiki names a generator for it, run that. Otherwise change only the lines of the changed documents in the existing index, in its format. No index: do not add one; mention it once.
5. The generator fails because of a document you did not change: report it and leave both alone.
6. MUST NOT commit or push the wiki's own repository unless the user asks.

**Full audit.** Only when the user asks for it ("위키 전체 점검해줘"), never as a step of another task. Read every document in `<docs>` and report, without changing a file: broken links, documents missing from the index, index lines without a document, and documents that describe the same thing twice. Fix what the user then picks.

## 1-1. Planning level

Settle the level before Stage A, B or C, in this order:
1. An existing `<docs>/prd.md` keeps its `level`; without the field it is `standard`. A level the user names for an addition or change ("quick", "간단히") then sets only how deep you interview about that change: the recorded `level` and the set of documents stay. Say so in one line. Only an explicit request to change the level of the plan itself ("이 기획을 deep으로 올려줘") changes it, as described at the end of this section.
2. No PRD yet: the level the user names ("quick", "간단히", "deep", "깊게").
3. Otherwise your judgment of size and risk, below. Say the level and the reason in one line and go on; do not ask.

| Level | For | Documents |
|---|---|---|
| `quick` | A few requirements in one deployable unit | `<docs>/prd.md` only, from `references/prd-quick.md` |
| `standard` | Everything between | Stages A, B, B-2, C |
| `deep` | Several deployable units, a migration that cannot be undone, or an architecture choice that is costly to reverse | The standard documents with the deep additions below |

Record it as `level` in the frontmatter of a new `prd.md`. `level: quick` also tells the later stages that section 6 of `prd.md` is the task list, so MUST NOT write it into a PRD whose tasks are in `mvp.md`.

**Every level**
- Update the documents that exist instead of writing new ones beside them. A PRD under another path or name counts: ask whether to continue it only when more than one could be meant.
- Security and data handling are always reviewed. The level changes how many documents there are, never whether threats, personal data, secrets and irreversible changes are looked at. "해당 없음" needs its reason.

**Quick**
- No `idea.md`, `PRODUCT.md`, `SECURITY.md` or `mvp.md`, and no Stage B-2 or C. The preconditions of Stage B and C do not apply. Interview as in Stage A, for the sections of the template only, then write `prd.md`.
- Section 6 of the template holds the Epics and Tasks; the Stage C rules for them apply, with its 보안 and 데이터 처리 sections in place of `docs/SECURITY.md`. Carry each threat into the acceptance criteria of its Task, because an agent working on the issue may see only the issue. When `<docs>` is outside the repo, also carry the 데이터 처리 rules that concern the Task.
- Personal data, secrets, payment, auth or an irreversible change: keep the level and extend 보안 and 데이터 처리 (each asset, who can reach it, each threat, retention and deletion, recovery). Tell the user when you think another level fits better; they decide.

**Deep**, in addition to standard
- `prd.md`: a last section `## 8. 대안 비교` (대안, 장점, 단점, 선택과 근거), at least two real alternatives for each major decision.
- `mvp.md`: a last section `## 단계별 목표` (단계, 목표, Task, 다음 단계로 가는 조건).
- `docs/SECURITY.md`: 막을 위협 covers every row of 신뢰 경계 against every HIGH asset.
- An ADR for each decision that is costly to reverse. A research note or roadmap only when someone will read it apart from these documents.

**Changing the level** of an existing plan, only on that explicit request: move the approved content to where the new level keeps it and do not ask about it again. Only content the new level adds is `pending` (section 4). `idea.md` is not written afterwards. Down to `quick`: rewrite `prd.md` in the quick template with the Epics and Tasks of `mvp.md` (keep `이슈: #N`) and the content of `SECURITY.md`, then set `mvp.md`, `PRODUCT.md` and `SECURITY.md` to `superseded`.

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
level: quick | standard | deep   # prd only
pending: [FR-003]                # only while changed items wait for approval again (section 4)
version: 1
related: []        # paths of related docs or code
updated: YYYY-MM-DD
```

## 3. Stages

### Stage A — idea (`<docs>/idea.md`)

Interview the user, then write the doc from `references/idea.md`.

Interview protocol (every stage that asks the user something):
1. Keep a design tree: every decision branches into dependent sub-decisions. Read the existing documents and code first.
2. Ask **one** question at a time: the open decision that changes the result most. Use the answer to choose the next one.
3. Give a recommended answer and its reason, so a plain "응" accepts it. "나머지는 권장대로" accepts the recommendation for every question still open, except accepting a risk.
4. MUST NOT ask facts you can find yourself (files, repo, docs, the web), or a decision an approved document or this conversation already settled. Only open decisions and trade-offs go to the user.
5. When an answer contradicts an earlier one or a counterexample breaks it, show both and settle that first.
6. Stop when implementation could start without guessing, however few or many questions that took. Say in one line what you assumed for the rest.

Question format:

```markdown
❓ **Q1** - **<제목>**: <질문과 선택지>

➡️ **권장 답변**: <구체적 결정> (이유: <한 문장>)
```

Minimum branches to cover: 문제, 대상 사용자, 핵심 가치, 주요 기능, 제약(기간, 예산, 플랫폼), 성공 지표, 범위 밖.

### Stage B — PRD (`<docs>/prd.md`)

Precondition: `idea.md` has `status: approved`. If not, stop and tell the user to finish `/railcat:idea`. Quick, or a PRD that already exists: no precondition.

Write from `references/prd.md`. Sections in this order:
1. 문제 정의
2. 대상 사용자
3. 사용자 스토리 (Given/When/Then)
4. 기능 요구사항 표 (`FR-001`…, MUST/SHOULD)
5. 비기능 요구사항 표 (`NFR-001`…)
6. 범위 밖 (MUST NOT)
7. 미결 질문

If a requirement cannot be derived from `idea.md`, ask the user (Stage A protocol). MUST NOT invent requirements.

### Stage B-2 — principles (`docs/PRODUCT.md`, `docs/SECURITY.md`)

Runs right after the PRD is approved, as part of the same command. Also run it when an approved PRD exists but either file is missing. Never at the quick level.

1. These two files MUST be in the repo's own `docs/`, even when `docs.path` points elsewhere (e.g. an Obsidian vault): agents working on an issue read them from the checkout.
2. Draft both from `prd.md`, using `references/product.md` and `references/security.md`. In a repo that already has code, also read how it handles auth, input, and secrets now.
3. Ask (Stage A protocol) only what the PRD does not answer: which value wins when two conflict, what must be protected, which attackers matter, which risks are accepted. MUST NOT record a risk as accepted without the user's answer.
4. `PRODUCT.md` holds principles for choosing, not features. A new requirement goes to `prd.md`. When they conflict, `prd.md` wins; tell the user.
5. `SECURITY.md` MUST NOT describe an unfixed vulnerability or contain a secret. GitHub shows `docs/SECURITY.md` of a public repo as its security policy: in a public repo, tell the user this before the approval gate.
6. One approval gate (section 4) covers both files. A file the user already wrote is kept: propose additions instead of replacing it.

`docs/DESIGN.md` is written later, by `railcat-scaffold` section 6.

### Stage C — MVP (`<docs>/mvp.md`)

Precondition: `prd.md` has `status: approved`, and `docs/PRODUCT.md` and `docs/SECURITY.md` exist and are approved. Missing or draft → run Stage B-2 first. At the quick level there is nothing to write here: say that the tasks are in `prd.md` section 6.

Write from `references/mvp.md`:
- Epic = one user-facing feature = a future parent GitHub issue. Every Epic MUST have a `priority` (`HIGH` / `MEDIUM` / `LOW`).
- Task = one PR-sized unit = a future child issue. One task maps to exactly one issue.
- Every task MUST have: ID (`T-001`), depends-on task IDs, PRD requirement IDs, related paths, acceptance criteria.
- Dependencies MUST form a DAG. Include a Mermaid graph of task dependencies.
- Every threat in `docs/SECURITY.md` 막을 위협 MUST be handled in the acceptance criteria of the task it concerns.
- Every `MUST` FR in the PRD MUST be covered by at least one task, or listed under 범위 밖 with a reason.

### Stage D — any other document

README, guide, proposal, spec, report, or an edit to a document railcat did not write. No precondition; does not need `idea.md` or `.railcat/config.yaml`.

1. New document: agree on the reader, the path (recommend `docs.path` when the config has it, else `docs/`; anything under `docs.path` needs the check of section 1) and the section list in the first round. Existing document: keep its format, language, tone and frontmatter; section 2 does not apply to it.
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
3. Ask "이 문서를 승인할까요?" and end your turn to wait for explicit user approval, unless the mode below settles it.
4. On approval set `status: approved` and remove `pending`. On change requests edit, bump nothing, repeat the reader test for the changed sections only, ask again.
5. MUST NOT start the next stage before approval.

### Who decides, by mode

The mode is `execution.mode`. `~/.railcat/engine/railcat config --json` prints it as `mode` when that binary is installed. Otherwise take the most restrictive value (`guided` < `auto` < `autopilot`) among `~/.railcat/config.yaml`, `.railcat/config.yaml` and `.railcat/local.yaml`; none set → `auto`. `local.yaml` may only restrict: a less restrictive value there than in the other files (or than `auto`, when they set none) is invalid. Invalid or unreadable → `guided`. Only the user changes it.

| Mode | Approval |
|---|---|
| `guided` | The user approves every document |
| `auto` | The user approves requirements and scope: `prd.md`, Stage B-2, `mvp.md`, ADRs. The answers of the interview approve `idea.md`: show its summary and go on |
| `autopilot` | You decide where the user's words, an approved document or the code give the evidence, and set `approved`. Write each decision with its evidence into the document (결정 로그, or next to the item) and list them in the report. Without evidence, put the question under 미결 질문, leave its requirement and Tasks out of the scope as 보류, and go on with the rest |

In every mode:
- MUST NOT record a risk as accepted without the user's own answer. Until then the threat stays one to prevent.
- Approval of a plan approves the plan only. It never approves a deploy, a change of production data, a payment, a publication, or creating issues.
  Exception: the recorded `non-developer` consent in `../railcat/references/non-developer.md` also covers the plan's issues and non-deploying merges within its stated scope. It never covers a deploy, a change of production data, a payment or a publication.

### Changing an approved document

A settled decision is not asked again. Only what the change touches is:
1. List the affected item IDs (`FR-`, `NFR-`, `US-`, `P-`, `S-`, `D-`, `E-`, `T-`; the section title where there is no ID): the items you add, change or remove, and those that depend on them.
2. When the change touches auth, external input, personal data, secrets, payment or an irreversible step, review 보안 and 데이터 처리 for it and include the items concerned, also when you conclude that nothing has to change there.
3. Edit, bump `version`, set `status: draft` and `pending: [<IDs>]`. Add to a `pending` list that is already there. A draft that was never approved gets no `pending`: all of it is open.
4. Run the gate for the `pending` items only: show each one before and after, name the security result, and say that the rest stays approved. MUST NOT ask about any other item.
5. Do the same in each downstream document (`prd.md` → `PRODUCT.md`, `SECURITY.md`, `mvp.md`) for the items that refer to a changed ID. Leave a document without such an item alone. One gate covers all documents changed together.
6. A changed Task that already has `이슈: #N`: tell the user which issues no longer match, and edit them only on yes.

Resuming a `status: draft` document: with `pending`, continue the gate for those items only. Without it, do not overwrite it silently; ask whether to review/approve the existing draft or revise it. A small edit (`references/coauthoring.md` section 1) changes neither `version` nor `status` and needs no gate.
