# Co-authoring workflow

How every document is written or edited. The method comes from Anthropic's [`doc-coauthoring`](https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md) skill: gather context, build section by section, then test with a reader who knows nothing about the conversation. That skill has no license file of its own, so MUST NOT copy its text into this repo or a user's repo; load it from where it is installed.

## 1. Load the skill

1. `doc-coauthoring` is in the available skills (possibly with a plugin prefix, e.g. `example-skills:doc-coauthoring`) → load it and follow it with the overrides in section 2.
2. Not available, and `.railcat/config.yaml` has no `docs.coauthoring: false` → ask once: "문서 작성을 돕는 Anthropic의 `doc-coauthoring` 스킬을 설치할까요? 설치하지 않아도 railcat의 기본 절차로 작성합니다."
   - Yes → run `npx -y skills add anthropics/skills --skill doc-coauthoring -g -a <agent> -y` (`<agent>`: `claude-code`, `codex`, `cursor`, `gemini-cli`, `antigravity`, `hermes-agent`), then read the installed `SKILL.md` from the path it prints; a running session may not list it yet.
   - No → when the repo has `.railcat/config.yaml`, add `docs.coauthoring: false` and keep every other key. Do not ask again.
3. Declined, install failed, or no user to ask → follow sections 2 and 3 alone. They are enough; never block a document on the skill.

## 2. Overrides

Where the skill and railcat differ, railcat wins.

| The skill | In railcat |
|---|---|
| Offers the workflow and asks whether to use it | Do not ask. State the steps in one line and start. The user can say "바로 써줘" to skip to a draft; the reader test still runs |
| Open questions, then 5–10 clarifying questions | The SKILL.md Stage A round format: numbered, each with a recommended answer, only what files and earlier documents cannot answer. For `idea.md` the Stage A interview **is** this step; do not interview twice |
| Asks for a template and the section list | `idea`, `prd`, `PRODUCT`, `SECURITY`, `mvp`, `adr` use the matching file in `references/`. Do not add, drop or reorder sections |
| Brainstorms 5–20 options for every section | Only for a section with an open decision. A section that follows from an approved document is drafted directly |
| Artifact, or a file in the working directory | The file at its final path, edited in place |
| Final review and tips | The approval gate (SKILL.md section 4) |

## 3. Steps

| Change | Context | Sections | Reader test |
|---|---|---|---|
| New document | Yes | Yes | Yes |
| Edit that changes meaning (requirement, decision, procedure, structure) | Only what the edit leaves open | Changed sections only | Yes, on questions about the changed sections |
| Typo, link, formatting, `status` or `updated` field | No | Edit directly | No |

1. **Context** — settle who reads it, what they must be able to do afterwards, and what is out of scope. For an existing document, read all of it and what it links to first.
2. **Sections** — start with the section that has the most unknowns and leave the summary for last. Show a section with an open decision to the user before moving on. Then read the whole document once: remove repetition, contradictions and sentences that carry nothing.
3. **Reader test** — section 4.

## 4. Reader test

1. Write 5–8 questions the real reader would ask, with the answer you expect. For `prd.md` and `mvp.md` the reader is an agent that implements one issue, e.g. "FR-003이 끝났다는 것을 무엇으로 확인하는가?".
2. Start **one** fresh subagent per document. Give it only the document's path and the questions, MUST NOT include the expected answers, the conversation, or your summary. Documents listed in `related` may be read; nothing else. Ask it to answer from the text with the section it used, to say "문서에 없음" instead of guessing, and to list anything ambiguous, contradictory, or assumed.
3. Compare. A wrong answer, a "문서에 없음", or a real ambiguity is a defect in the document: fix the text, not the question. When the fix needs a decision, ask the user; MUST NOT invent the answer. It may also go under 미결 질문 when the document has that section.
4. After a fix, test again with a new subagent and only the failed questions. At most 2 rounds; report what is still open.
5. No subagent available → reread the document alone and answer the same questions, quoting the sentence that answers each. Report it as "직접 점검", never as a passed reader test.

Report one line with the summary: `독자 테스트: <통과 수>/<질문 수> 통과 — <고친 것 또는 남은 것>`.
