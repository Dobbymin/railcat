# 안전장치

[README로 돌아가기](../README.md)

## Safety

`PreToolUse` 훅(`hooks/guard-bash.mjs`)이 다음 명령을 실행 전에 차단합니다.

- main에서 commit/push, main 직접 push, force push, `--no-verify`
- `docker volume prune`, `docker system prune --volumes`, `docker compose down -v`

`&&` 등으로 이은 명령도 하나씩 나눠 판정합니다. 변수 값, git alias, 스크립트 파일 내용은 확인하지 않습니다.

Codex에서는 `/hooks`에서 railcat 훅을 신뢰해야 실행됩니다. 훅 파일이 바뀐 업데이트 뒤에는 다시 승인해야 합니다. [업데이트 안내](installation.md#이전-버전에서-업데이트)를 확인하세요. Cursor, Gemini CLI, Hermes Agent에서는 이 훅이 동작한다고 볼 수 없으므로 스킬의 금지 규칙과 `lefthook` git hook이 대신합니다.

**운영 서버**: 에이전트는 서버 셸에 접속하지 않으며 운영 `.env`는 서버에만 둡니다. 레포에는 `.env.prod.example`만 커밋합니다.

**운영 로그(선택)**: 로그만 읽을 수 있는 전용 SSH 키를 등록하고 `main`의 `.railcat/config.yaml`에서 허용하면 에이전트가 운영 로그를 확인할 수 있습니다. 허용하지 않은 저장소에서는 `deploy/logs.sh`가 서버에 접속하지 않고 끝납니다. **로그 내용은 사용하는 AI 모델로 전달됩니다.** 비밀번호, 토큰, 이메일은 서버에서 가리지만 완전하지 않습니다. 설정 방법과 Sentry 연결: [운영 로그](../skills/railcat-observability/references/logs.md)

### 권한 확인 줄이기

`/railcat:work all`처럼 오래 걸리는 작업은 명령마다 확인하는 대신, 각 도구의 자동 검토 기능을 켜 두면 덜 멈춥니다. 모든 확인을 끄는 모드(`--dangerously-skip-permissions`, `--yolo` 등)는 권하지 않습니다. railcat은 권한 설정을 직접 바꾸지 않습니다.

| 도구 | 설정 |
|---|---|
| Claude Code | `Shift+Tab`이나 앱의 모드 메뉴에서 [auto mode](https://code.claude.com/docs/en/permission-modes) 선택 (v2.1.283부터 터미널과 VS Code의 기본값) |
| Codex | `~/.codex/config.toml`에 `approval_policy = "on-request"`, `approvals_reviewer = "auto_review"` ([Auto-review](https://learn.chatgpt.com/docs/sandboxing/auto-review)) |
| Cursor | Settings > Agents > Approvals & Execution에서 [Auto-review](https://cursor.com/docs/agent/security/run-modes) |
| Antigravity | 권한 프리셋 [Auto](https://antigravity.google/docs/permissions) (개인 계정) |
| Hermes Agent | 기본값 `approvals.mode: smart` 유지 ([보안 설정](https://hermesagent.com/docs/user-guide/security)) |
| Gemini CLI | `--approval-mode auto_edit`은 파일 수정만 자동 승인. 셸 명령은 계속 확인 |

- Claude Code의 auto mode는 `main` push를 기본으로 허용합니다. railcat 훅은 auto mode에서도 이를 차단합니다.
- 반대로 사람이 승인하지 않은 PR의 머지는, 사용자가 분명히 허락하지 않으면 막을 수 있습니다. 그래서 `/railcat:work all`은 시작할 때 "사람 리뷰 없이" 머지해도 되는지 묻습니다. 그래도 막히면 우회하지 않고 PR을 열어 둔 채 다시 묻습니다.
- 막힌 명령은 Claude Code 터미널의 `/permissions` > Recently blocked에서 확인하고 허용할 수 있습니다.

