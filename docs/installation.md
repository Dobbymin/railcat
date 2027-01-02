# 설치

[README로 돌아가기](../README.md)

## v0.15에서 달라진 점

플러그인만 설치해도 쓸 수 있습니다.

- 조사, 기능 추가, 버그 수정, 리뷰 같은 [작업별 명령](workflow.md#commands)이 생겼습니다. 자연어로 요청해도 같은 절차를 따릅니다.
- 기획 수준을 [`quick`, `standard`, `deep`](workflow.md#commands) 중에서 고릅니다.
- 같은 문제의 [여러 해법을 비교](engine.md#여러-안-비교arena)해 고릅니다.
- 서버 배포가 실패하면 [마지막 정상 버전으로 되돌리고](stacks-and-deploy.md#supported-stacks), 배포 뒤에 생긴 [운영 장애를 진단](stacks-and-deploy.md#운영-장애)합니다.
- 반복된 실패를 [회고](workflow.md#commands)하고 승인한 개선안만 적용합니다.

[실행 엔진](engine.md#실행-엔진-선택)을 따로 설치하면 다음도 할 수 있습니다.

- [작업 상태와 예산](engine.md#목표-실행), [검증 증거](engine.md#검증-증거)를 기록하고 끊긴 작업을 이어서 합니다.
- 독립된 작업을 [동시에 진행](engine.md#병렬-작업swarm)하고, 합친 결과를 다시 검사합니다.
- [다른 벤더의 모델에게 리뷰](engine.md#리뷰와-머지-판정)를 맡기고 머지 조건을 판정합니다.

v0.14.0에서 올린다면 [업데이트 안내](#이전-버전에서-업데이트)를 먼저 확인하세요. Codex는 훅을 다시 승인해야 합니다.

## Quick Start

### 1. Claude Code

Claude Code 세션에서 실행합니다 (Claude Code v2.1.275 이상).

```text
/plugin install railcat --marketplace Dobbymin/railcat
```

이전 버전이면 두 단계로 설치합니다.

```text
/plugin marketplace add Dobbymin/railcat
/plugin install railcat@railcat
```

### 2. Antigravity / Codex / Cursor / Gemini CLI

저장소 루트에 플랫폼별 매니페스트와 훅 진입점이 포함되어 있습니다.

- **Antigravity**: `.antigravity-plugin/plugin.json`, `hooks.json`
- **Codex**: `.codex-plugin/plugin.json`, `.agents/plugins/marketplace.json` (설치 명령은 아래)
- **Cursor**: `.cursor-plugin/plugin.json`, `hooks/hooks.json`
- **Gemini CLI**: `gemini-extension.json` (`skills/railcat/SKILL.md`)

Cursor, Gemini CLI, Hermes Agent에서는 일부 기능이 동작하지 않습니다. 쓰기 전에 [제한](#cursor-gemini-cli-hermes-agent의-제한)을 확인하세요.

```bash
# Codex
codex plugin marketplace add https://github.com/Dobbymin/railcat.git
codex plugin add railcat@railcat
```

### 3. Hermes Agent 및 범용 스킬 설치 (`install.sh` / `scripts/install.mjs`)

`skills/` 아래 8개 스킬(`railcat`, `railcat-accounts`, `railcat-docs`, `railcat-github`, `railcat-scaffold`, `railcat-migrate`, `railcat-deploy`, `railcat-observability`)은 템플릿을 내부에 포함해 단독 설치에서도 바로 동작합니다. 저장소를 clone한 폴더에서 실행합니다.

```bash
# Hermes Agent (~/.hermes/skills 로 복사 설치)
./install.sh --target hermes --copy

# 범용 .agents/skills/ 심링크 설치 (프로젝트 범위)
./install.sh --target agents

# 변경 없이 예상 작업 확인 / 제거
./install.sh --target hermes --copy --dry-run
./uninstall.sh --target hermes
```

> `context7` MCP는 Claude Code와 Codex(0.180.0에서 확인), `.mcp.json`을 읽는 런타임에서 플러그인이 제공합니다. 이를 읽지 않는 런타임에서는 `https://mcp.context7.com/mcp`를 에이전트 설정에 직접 추가하세요.

이슈와 PR 단계에는 `gh auth login`이 필요합니다. 나머지 준비물은 [Requirements](#requirements)에 있습니다. 설치 후 바로 시작합니다. 슬래시 커맨드가 없는 환경에서는 "railcat 시작해줘"라고 말하면 됩니다.

```text
/railcat:init 동네 중고 책 교환 앱
```

### Cursor, Gemini CLI, Hermes Agent의 제한

세 환경에서는 공통 지침(스킬)을 읽어 진행합니다. 위험한 명령을 막는 훅을 믿을 수 없으므로 스킬의 금지 규칙과 `lefthook`, GitHub 브랜치 보호로 대신합니다.

| 환경 | 동작하지 않는 것 | 대신 쓰는 방법 |
|---|---|---|
| Gemini CLI (0.37.1에서 확인) | 명령 차단 훅, 세션 시작 때 설정 안내, `railcat-reviewer`와 `railcat-worker` 에이전트. 시작할 때 이와 관련된 경고가 나옵니다 | 자연어로 요청. 별도 리뷰를 할 수 없으면 자동으로 머지하지 않음 |
| Hermes Agent (공식 문서 기준) | `/railcat:<명령>`, 플러그인 훅 | `/railcat`, `/railcat-github`처럼 스킬 이름으로 부르거나 자연어로 요청 |
| Cursor | 플러그인의 훅과 명령이 등록되는지 확인하지 못함 | 자연어로 요청 |

### 이전 버전에서 업데이트

도구에 맞게 업데이트합니다.

- **Claude Code**: 터미널에서 `claude plugin marketplace update railcat`을 실행한 뒤 `claude plugin update railcat@railcat`을 실행합니다. 열려 있는 세션은 다시 시작해야 새 버전이 적용됩니다.
- **Codex**: `codex plugin marketplace upgrade railcat`을 실행하면 설치된 플러그인도 업데이트됩니다(Codex 0.171.0에서 확인).
- **install.sh로 설치한 스킬**: clone한 폴더에서 `git pull` 후 설치할 때와 같은 옵션으로 `./install.sh`를 다시 실행합니다. 심볼릭 링크 설치도 새 스킬을 연결하려면 다시 실행해야 합니다.
- **엔진**: clone한 폴더에서 `git pull` 후 `./install.sh --engine`을 실행합니다. 플러그인을 업데이트해도 엔진은 함께 업데이트되지 않습니다.
- **Antigravity, Cursor, Gemini CLI**: 각 도구의 플러그인 안내를 따릅니다. 업데이트 명령은 확인하지 않았습니다.

> [!WARNING]
> Codex에서 훅 파일이 바뀐 버전으로 업데이트하면 기존 승인이 무효가 되어 훅이 실행되지 않습니다. v0.14.0에서 v0.15.x로 올릴 때도 해당합니다. Codex에서 `/hooks`를 열고 railcat 훅을 다시 신뢰로 승인할 때까지 훅이 강제 push 같은 위험한 명령을 막지 못합니다.

v0.14.0의 명령 10개는 이름이 그대로라 별칭이 필요하지 않습니다. 달라진 동작은 다음과 같습니다.

- `/railcat:idea`, `/railcat:init`, `/railcat:prd`의 첫 단어가 `quick`, `standard`, `deep`이면 기획 수준으로 읽습니다. 아이디어가 이 단어로 시작하면 수준을 앞에 적으세요(`/railcat:idea standard deep learning 튜터`).
- v0.14.0 이하로 만든 프로젝트를 macOS 서버에서 운영하면 `deploy/logs-server.sh`가 비밀번호와 토큰을 가리지 못합니다. [스크립트를 다시 만들고](../skills/railcat-observability/references/logs.md#1-files) 서버에 다시 설치해야 합니다. Linux 서버는 해당하지 않습니다.
- `/railcat:deploy logs`는 기본 브랜치의 설정에서 [허용한](stacks-and-deploy.md#운영-장애) 저장소에서만 운영 로그를 읽습니다.
- 머지가 배포를 시작하는 저장소에서는 승인자가 없으면 [자동으로 머지하지 않습니다](workflow.md#이슈-하나를-머지하기까지).
- 설정 파일은 바꾸지 않아도 됩니다. 엔진의 `setup`은 프로젝트의 `.railcat/config.yaml`에 `schema_version: 2` 한 줄만 더하고 나머지 내용과 파일 권한을 유지합니다. 전역 `~/.railcat/config.yaml`과 `.railcat/local.yaml`은 읽기만 합니다.
- 엔진이 거부하는 값(예: 따옴표로 감싼 `parallel: "4"`)이 있으면 `INVALID_CONFIG`로 끝나고 파일을 바꾸지 않습니다. 값을 고친 뒤 다시 실행하세요.
- 되돌리려면 `~/.railcat/backups/`에서 내용이 맞는 파일을 찾아 `.railcat/config.yaml`에 덮어씁니다.
- 심볼릭 링크로 설치한 스킬은 다른 폴더의 저장소에서 덮어쓰지 않습니다. 설치했던 폴더에서 설치할 때와 같은 옵션(`--target`, `--scope`, `--dest`)으로 `./uninstall.sh`를 먼저 실행하세요. v0.14.0의 `uninstall.sh`는 새로 생긴 `railcat-observability`를 지우지 못하므로, 이 버전으로 설치한 스킬은 이 버전으로 제거합니다.

## Requirements

| 항목 | 필요한 곳 |
|---|---|
| Node.js 22+ | 훅과 설치 스크립트 |
| 로그인한 `gh` CLI, macOS 또는 Linux | 선택 사항인 [실행 엔진](engine.md#실행-엔진-선택) 설치 |
| `gh` CLI + `gh auth login` | 이슈와 PR. railcat은 토큰을 받지 않습니다. |
| [`bun`](https://bun.sh/docs/installation) | `/railcat:scaffold` |
| [`cargo`, `rustup`](https://rustup.rs) | axum 백엔드, 데스크톱 앱, `/railcat:migrate`의 axum 전환 |
| Docker, `rust-anything` 6.3.0 (설치 전에 물어봅니다) | `/railcat:migrate`의 axum 전환 |
| Docker + 배포 서버의 self-hosted runner | `/railcat:deploy`의 서버 배포 |

