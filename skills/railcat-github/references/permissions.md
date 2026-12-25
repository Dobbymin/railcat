# Permission checks and long runs

Runtimes can replace permission prompts with an automatic reviewer (Claude Code auto mode, Codex Auto-review, Cursor Auto-review, Antigravity Auto, Hermes `smart`). It judges each command from what the user said, and can refuse one the user would have allowed. The railcat guard hook is separate and stays on in every mode.

`<dir>` = the `railcat-github` skill folder.

## 1. Rules

- MUST NOT change the user's permission settings, mode, or allow rules, or write a permission into `CLAUDE.md`, `AGENTS.md`, or memory. Show the setting; the user changes it. The only exception is the one rule in section 2 step 2, after the user's yes.
- MUST NOT suggest modes without any check (`bypassPermissions`, `--dangerously-skip-permissions`, `--yolo`, `danger-full-access`, "Run Everything", Turbo).
- A refused command: MUST NOT run it in another form (another tool, `gh api`, a script, a weaker flag). Either do the task without it or follow section 3.

## 2. Before `/railcat:work all`

1. Together with the wave plan, tell the user in one line how to get fewer prompts here, only for the current runtime and only as an option. Leave it out when you can tell that it is already on:

   | Runtime | Line for the user |
   |---|---|
   | Claude Code | `Shift+Tab`(데스크톱 앱은 모드 메뉴)으로 auto mode를 켜면 확인 창이 줄어듭니다. |
   | Codex | `approval_policy = "on-request"`와 `approvals_reviewer = "auto_review"`를 쓰면 확인 창이 줄어듭니다. `/hooks`에서 railcat 훅을 신뢰해야 위험 명령 차단이 동작합니다. |
   | Cursor | Settings > Agents > Approvals & Execution에서 Auto-review를 고르면 확인 창이 줄어듭니다. |
   | Antigravity | 권한 프리셋을 Auto로 두면 확인 창이 줄어듭니다. |
   | Hermes Agent | 기본값인 `approvals.mode: smart`면 추가 설정이 필요 없습니다. |
   | Gemini CLI | `--approval-mode auto_edit`은 파일 수정만 자동 승인합니다. 셸 명령은 계속 확인하므로 자리를 비우기 어렵습니다. |

2. Claude Code only — offer the merge rule. Auto mode refuses to merge a PR that no person approved, and a worker cannot show it the user's yes. Run `node <dir>/scripts/auto-mode-rule.mjs status <owner/repo>`:
   - `saved` or `declined` → do not ask.
   - `missing` → run `show`, give the user the file and the full rule text it prints, and ask: "auto mode가 railcat의 머지를 막지 않도록 이 규칙을 개인 설정에 저장할까요? 이 저장소에서 railcat이 만든 PR에만 적용되고, 지울 때까지 남습니다." This is its own question: a yes to the wave plan is not a yes to this.
     - Yes → `add`. If that is refused, do not retry: the user can add the shown text on the Auto mode tab of `/permissions` (terminal), or to `autoMode.allow` in that file with `"$defaults"` in the list.
     - No → `decline`, and continue without it.
   - The user asks to undo it → `remove`.
3. Every runtime: these PRs merge without a person reviewing them. The section 6 step 3 question MUST say so: put "사람 리뷰 없이" right before "자동 머지할까요?". A yes covers only the issues in that plan, in this run.

## 3. When a command is refused

- Merge refused in a worker: leave the PR open and report `pending` with `사유: 권한 차단 — 머지`. The worker does not try again.
- The orchestrator, which has the user's yes, then runs the same section 4-5 merge step (`pr.sh merge`) inside that worktree. Exit code 75 only means that CI is still running: run it again as section 4-5 says. Do this only when the refused command was the merge alone, or when the worker had already recorded the 실행 검증 and pushed. If the refused command also held the 실행 검증 or the push, do not split it up and finish those steps yourself: leave the PR as it is and ask the user. Every merge gate still applies. MUST NOT do this when the user's yes did not include merging without human review.
- Refused there too, or in `/railcat:pr`: leave the PR open and ask "PR #M을 사람 리뷰 없이 squash merge할까요?". On yes, run the merge step once more. Still refused → give the user the PR link to merge it themselves. In a parallel run, continue with independent issues while waiting.
- Any other refused command that the issue needs: a worker reports `failed` with `사유: 권한 차단 — <command>`; otherwise ask the user, naming the command and its target.
- In the final report, list what was refused. On Claude Code, add that `/permissions` > Recently blocked shows it (terminal only).
