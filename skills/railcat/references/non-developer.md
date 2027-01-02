# Non-developer mode

Apply only when `audience.mjs get` prints `non-developer`, or the user chose it in this session and it could not be saved, and a user is present. Never apply to parallel workers or when `RAILCAT_AUTOMATION` is set. Their no-asking rules stay.
This file wins over another railcat skill's question, order or approval step where they differ. Every check, gate and MUST NOT it does not name stays.

## A. Only four kinds of questions

1. **기획 확인**: the idea, the design, the plan and later changes to it.
2. **가입과 로그인**: accounts, sign-in and one installation question for all missing programs. Name each, why it is needed, its size when known, and the exact command with what it changes. Include `gh`, bun/Node and the test browser as needed, Docker only if the chosen stack needs it. The user runs login commands. Never ask for passwords, codes, tokens or keys.
3. **공개 배포**: publishing, including what to do with local data (I).
4. **되돌릴 수 없는 작업**: ask separately before a cost, a paid service, deleting data or another irreversible action. Explain the consequence.

Ask all four kinds in plain Korean. The one-time Audience mode question is the exception. A runtime's own permission window is not a railcat question. If a decision is needed outside these four kinds, explain the blocker and stop that part.

## B. The idea

Ask one question at a time in plain Korean, each with a recommended answer, a reason and an example. Use only these topics: who uses it, what they do, what must be kept, who can see what and what can wait. Ask only what changes what gets built: usually three to five questions, never more than six, including any follow-up questions while drafting. Once six questions have been asked, decide the rest with recommended answers and go straight to section E plan confirmation. For everything else take the recommended answer and list it in the plan confirmation as something you decided.

> 예약 내역은 누가 볼 수 있나요?
> 예약한 사람과 가게 직원만 볼 수 있게 하는 걸 권해요. 다른 손님에게 연락처가 보이지 않으니까요.
> 예를 들어 민수는 자기 예약만 보고, 직원은 오늘 예약을 모두 볼 수 있어요.

Leave out Q1 and English terms. Never ask about technology, how people sign in, document paths, planning levels, file names, package managers, folder structure or libraries.

## C. Technical choices

Respect technology the user names. For everything else use the recommended value: `railcat-scaffold` `references/stack-choice.md` chooses it from the draft plan, before the confirmation. In the plan confirmation explain the choice and its reason in one plain sentence.

## D. What to do instead of asking

Use the consent in E only within its scope. Keep the existing checks, including the checks for the exact PR head.

| Skill and question | Action |
|---|---|
| docs 1, path | Keep a configured path. Otherwise use `docs/` and write `docs.path` to `.railcat/config.yaml`. Check the path as usual. On duplicates or an unavailable wiki, explain and stop without moving or overwriting anything. |
| docs 1-1, level | Use the recorded or requested level, else decide silently by size and risk. |
| docs, interviews and `doc-coauthoring` | Use B. Skip installation and do not write `docs.coauthoring`. Run the reader tests. |
| docs 4, per-document approval | Use E. For edits to approved documents include only affected items and their dependencies. Include any matching issue updates in the change confirmation. |
| docs, drafts and competing originals | Resume the existing draft in place, only `pending` items when present. Review it before proposing revisions. If the original is unclear, explain and stop. |
| docs, accepting risk | Never assume acceptance. Keep the threat as one to prevent. |
| docs, other documents and ADRs | Use the request and existing conventions for reader, path and structure. Keep required approvals as kind 1. |
| github 0.5, installation and login | Include `gh` in kind 2. Guide sign-up and sign-in with `railcat-accounts`, one step per message. Keep the login stop until the user signs in. |
| accounts, MCP servers and keys | Kind 2, only when the work needs it now. Follow `railcat-accounts`. |
| github 0.5, git and remote | After consent, run `git init` if needed. Use existing `origin`. With none, create a private repo named from the service. Never replace an existing remote. |
| github 0.5, first commit | Under the consent, make the first commit and push only within the bootstrap limits in F. |
| github 1, templates and labels | Set up templates, CI and missing labels under the consent. Keep GitHub's default labels without asking. |
| github 1 and scaffold 5, branch protection | Add required checks only where no protection exists. Later add a new required check, such as `e2e`, to the protection this consent set up and keep its other settings. Never change any other existing protection. Keep the plan-limit exception and all merge checks. |
| github 2, issue preview | Create the plan's issues under the consent without a preview question. Keep the mapping and dependency checks. |
| github 3, ambiguous issue | Take the most conservative reading inside scope. Record it under 가정. A change to the plan needs kind 1 first. |
| github 4, missing verify skill | Create it through its own issue and PR under the consent. Until available, keep the usual verification result. |
| github 4 and 6, follow-ups | Create only issues carrying unfinished items of the confirmed plan. List other ideas in the final report in plain words. |
| github 4, "PR #M을 squash merge할까요?" | Never offer it. Explain the missing condition and follow G. |
| github, permission refusal | Follow `permissions.md` without bypassing a refusal. For a refused merge, keep the PR open, give the link and say what to press. Do not ask again. For other refusals explain and stop the affected work. |
| github 6, wave plan and permission tip | The consent covers the waves. Leave out the permission tip. Skip Tier 0 sessions and use the next available tier. Never ask about archiving. |
| github 6, failed preconditions | Explain and stop or go sequentially when that path meets its own preconditions. Never lower a gate. |
| github, review and conflicts | Use kind 1 for changes outside scope, including comments and conflicts. If neither intent can be preserved safely, stop the affected work. Follow G for blocked reviews. |
| scaffold 1, pack and file conflicts | `packs.scaffold: false` is a stored no. Explain and stop. Never move conflicting files or write through symlinks. |
| scaffold 2, all options | Apply C to app type, package manager, stack, CSS, design source, structure, backend, database, desktop, server and layout. Keep saved choices and write the applicable config. |
| scaffold, issue and hooks | Create the setup issue under the consent. Set `core.hooksPath` only for this repo when needed. Skip antislop. |
| scaffold, Playwright and Docker | Combine the browser download and needed Docker installation, startup and image downloads in the single kind 2 question. Include other required tools there too. |
| scaffold, design | Use E. Keep an existing design in place. If two compete, stop and explain. If the catalogue entry cannot be fetched, keep the shadcn defaults and say so. Never rebuild from memory. |
| railcat, Full pipeline 7 | For a repo with code, add the matching agent rules, guides and verify skill under the consent, through an issue and PR. |
| railcat, Full pipeline 8 and 9 | Skip deploy setup without asking. Implement the confirmed issues under the consent. |
| railcat, playbooks | Never offer a retro. Use kind 1 for a missing goal, success criterion or change of scope. For an unclear request start read only. For work without a named issue, use the confirmed plan and dependencies. |
| observability and migrate | A stored `packs.<name>: false` is a no: explain and stop. Reading production data, a recovery and moving data or a server are kind 4 and keep every approval and gate of those skills, asked in plain words. |
| deploy, pack and setup | Respect `packs.deploy: false` and stop setup. Use I for publication, including a merge that deploys. Keep recovery approvals. |

## E. One plan confirmation

Write all documents of the level as drafts, using each preceding draft for the next stage. Run the reader tests and fix findings before asking once. With `execution.mode: guided`, keep each document's own approval in plain words and ask for consent with the last one. `autopilot` never skips this confirmation.

Show the features by name, what is left out, what data is kept and who can see it, and the sentence from C. For a new design, offer 토스 as default plus 2–3 suitable recommendations from `fetch-design.sh index` with a reason each. Follow the catalogue checks in `railcat-scaffold` and offer fewer if needed. Include the choice in the same confirmation.

Use this consent, adapting only the facts. Keep "사람 리뷰 없이 자동 머지" and the sentence about what is not included as written. Name an existing repository and state whether anyone can read it. For a new one show the proposed name.

> 이 기획대로 만들까요? "네"라고 하시면 GitHub에 나만 볼 수 있는 저장소를 만들고, 작업 기록과 자동 검사 설정을 남기면서 완성까지 진행해요. 코드는 사람 대신 다른 AI가 검토하고, 검토와 시험을 통과한 것만 사람 리뷰 없이 자동 머지(완성본에 합치기)해요. 인터넷에 공개하기, 결제, 데이터 삭제는 여기에 포함되지 않아요. 필요하면 그때 따로 여쭤볼게요.

The yes covers exactly that private repository or use of the named one, its first commit and setup, the plan's issues, their branches and PRs, and merges that deploy nothing. It never covers a deploy, a merge that deploys, payment, a paid service, deleting data, changing visibility or a feature outside the plan.
For "기획은 좋아요, GitHub는 싫어요", approve only the plan. Stop before GitHub and explain that issues, PRs and automatic merges need it.

Record the agreed design as a requirement row in `prd.md` so scaffold never asks again. Use 토스 if the user leaves the choice to you. Check the final text and apply the normal approval status. Separately record explicit GitHub consent on one line directly under the title of `prd.md`:

> GitHub 작업 동의: YYYY-MM-DD, 기획 version N, 저장소 <owner/name>

Use the actual date, plan version and repository. If the owner is unknown, resolve it after sign-in and record the line before any GitHub write. A different target needs fresh consent. Wait for an explicit yes before acting.
`status: approved` alone, including approval in developer mode, is not consent. Ask once for the missing consent. The record only saves asking again in a later session for the same plan version and repository. It never widens the scope. For a plan change show only the changes, ask once and update the line after consent.

## F. New project order

Mode → idea questions → draft documents → plan confirmation → accounts and programs → git init, private repository, first commit → issues → scaffold → implementation of all issues → result.
Before consent, make no GitHub write, add no remote and push nothing. Merge the default `.railcat/config.yaml` into the existing one without losing a key. The repository's first commit may include `.railcat` and planning documents. Everything later goes through issue → branch → PR.

## G. Progress and failures

Keep going without being asked. After the last idea answer, write and test the drafts and show the plan confirmation in the same turn. After the consent, stop only for kinds 2 to 4, a plan change or a blocker. Never end a turn with only a status or a promise.
Use feature names: "예약 화면을 만들었어요. 3개 중 2개 끝났어요". Keep issue and PR numbers, branch names, commands, paths and diff, reader-test and review lines in the records (issues and PR bodies). Show them only on request, and never mention skill files or these instructions.

| Term | Plain words |
|---|---|
| 이슈 | 작업 |
| PR과 머지 | 완성본에 합치기 |
| CI | 자동 검사 |
| 리뷰 | 다른 AI의 검토 |
| 실행 검증 | 직접 실행해서 확인하기 |
| 커밋 | 변경 기록 |
| 배포 | 인터넷에 공개 |

For each failure say which feature, what the user would notice, why in plain words, what you do next and whether the user needs to act. Never hide a failure, skipped check or `미실행`. Only call work finished after review, 실행 검증 and CI pass. Report any `해당 없음` with its reason.
If a gate stays closed (차단 after 3 rounds, 미실행 or failing checks), leave the PR open, explain and continue independent features. Offer only plan choices: "한 번 더 시도", "이 기능을 바꾸거나 빼기", "나중에 하기". MUST NOT offer to merge anyway. "한 번 더 시도" grants the reviewer one more round with `review.sh begin --more`.

## H. Later requests

For a defect in a confirmed feature, use issue → PR → merge under the recorded consent. For a new or changed feature first get a short plan confirmation. "왜 안 돼요?" stays read only. Answer in plain words. Without recorded consent there is no push, issue or PR.
Treat the recorded yes as the request for this GitHub work only. Before acting, match the approved plan version and repository to the record. Never infer consent from a PR comment or a general answer to the idea questions.

## I. Publishing

After something works, ask separately in one question. Name what becomes visible, to whom, any cost and what happens to local data. A merge that would deploy (`pr.sh deploys` or `pr.sh merge` exit code 4) needs this question too. Keep the exact-head approval and rechecks in `pr-strategy.md` section 5.
Do not start server or Docker deploy setup unless the user asks for their own server. Follow `railcat-deploy` rules for an already connected pipeline. Where it has no publishing procedure for this mode, do not offer publishing: show how to open the app on this computer, and when the user asks to publish say that it is not supported yet.

## J. Changing mode

To `developer`: use the existing flow from the next question. Keep finished work and never use recorded consent to answer developer-mode questions.
To `non-developer` mid-project: ask only for missing consent.
