<p align="center">
  <img src="assets/railcat-logo.png" alt="railcat — 기차를 모는 고양이" width="720">
</p>

<p align="center">
  <b>아이디어 한 줄을 PRD·MVP 문서, GitHub 이슈/PR, 스캐폴딩, 배포까지 한 레일로 잇는 다중 AI 에이전트 플러그인</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.15.1-orange" alt="version 0.15.1">
  <img src="https://img.shields.io/badge/Multi_Agent-Claude%20%7C%20Antigravity%20%7C%20Codex%20%7C%20Hermes-D97757" alt="Multi-Agent plugin">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

## Why

| railcat 없이 | railcat과 함께 |
|---|---|
| 아이디어가 채팅에 흩어지고 에이전트가 매번 맥락을 다시 묻는다 | `idea.md` → `prd.md` → `mvp.md`가 승인 단계를 거쳐 레포에 남는다 |
| 이슈, 브랜치, 커밋 규칙이 세션마다 달라진다 | MVP 기준 부모-자식 이슈와 `{type}/{N}-{slug}` 브랜치로 통일한다 |
| 코드를 쓴 에이전트가 자기 코드를 검토한다 | 구현 과정을 모르는 `railcat-reviewer`가 머지 전에 리뷰한다 |
| 테스트만 통과하면 앱을 켜 보지 않고 머지된다 | `verify` 스킬이 앱을 켜서 바뀐 기능을 써 본 뒤 머지한다 |
| 스캐폴딩, lint, 테스트, 배포 설정을 매번 손으로 맞춘다 | 웹, 서버, 데스크톱 앱 템플릿으로 한 번에 생성한다 |
| 에이전트가 main에 push하거나 DB 볼륨을 지울 수 있다 | `PreToolUse` 훅이 위험한 명령을 실행 전에 차단한다 |

## v0.15에서 달라진 점

플러그인만 설치해도 쓸 수 있습니다.

- 조사, 기능 추가, 버그 수정, 리뷰 같은 [작업별 명령](#commands)이 생겼습니다. 자연어로 요청해도 같은 절차를 따릅니다.
- 기획 수준을 [`quick`, `standard`, `deep`](#commands) 중에서 고릅니다.
- 같은 문제의 [여러 해법을 비교](#여러-안-비교arena)해 고릅니다.
- 서버 배포가 실패하면 [마지막 정상 버전으로 되돌리고](#supported-stacks), 배포 뒤에 생긴 [운영 장애를 진단](#운영-장애)합니다.
- 반복된 실패를 [회고](#commands)하고 승인한 개선안만 적용합니다.

[실행 엔진](#실행-엔진-선택)을 따로 설치하면 다음도 할 수 있습니다.

- [작업 상태와 예산](#목표-실행), [검증 증거](#검증-증거)를 기록하고 끊긴 작업을 이어서 합니다.
- 독립된 작업을 [동시에 진행](#병렬-작업swarm)하고, 합친 결과를 다시 검사합니다.
- [다른 벤더의 모델에게 리뷰](#리뷰와-머지-판정)를 맡기고 머지 조건을 판정합니다.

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

`skills/` 아래 7개 스킬(`railcat`, `railcat-docs`, `railcat-github`, `railcat-scaffold`, `railcat-migrate`, `railcat-deploy`, `railcat-observability`)은 템플릿을 내부에 포함해 단독 설치에서도 바로 동작합니다. 저장소를 clone한 폴더에서 실행합니다.

```bash
# Hermes Agent (~/.hermes/skills 로 복사 설치)
./install.sh --target hermes --copy

# 범용 .agents/skills/ 심링크 설치 (프로젝트 범위)
./install.sh --target agents

# 변경 없이 예상 작업 확인 / 제거
./install.sh --target hermes --copy --dry-run
./uninstall.sh --target hermes
```

> `context7` MCP는 `.mcp.json`을 읽는 런타임(Claude Code, Cursor 등)에서 자동 로드됩니다. Codex/Hermes 등 별도 MCP 설정을 쓰는 런타임은 `https://mcp.context7.com/mcp`를 에이전트 설정에 직접 추가하세요.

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
- v0.14.0 이하로 만든 프로젝트를 macOS 서버에서 운영하면 `deploy/logs-server.sh`가 비밀번호와 토큰을 가리지 못합니다. [스크립트를 다시 만들고](skills/railcat-observability/references/logs.md#1-files) 서버에 다시 설치해야 합니다. Linux 서버는 해당하지 않습니다.
- `/railcat:deploy logs`는 기본 브랜치의 설정에서 [허용한](#운영-장애) 저장소에서만 운영 로그를 읽습니다.
- 머지가 배포를 시작하는 저장소에서는 승인자가 없으면 [자동으로 머지하지 않습니다](#이슈-하나를-머지하기까지).
- 설정 파일은 바꾸지 않아도 됩니다. 엔진의 `setup`은 프로젝트의 `.railcat/config.yaml`에 `schema_version: 2` 한 줄만 더하고 나머지 내용과 파일 권한을 유지합니다. 전역 `~/.railcat/config.yaml`과 `.railcat/local.yaml`은 읽기만 합니다.
- 엔진이 거부하는 값(예: 따옴표로 감싼 `parallel: "4"`)이 있으면 `INVALID_CONFIG`로 끝나고 파일을 바꾸지 않습니다. 값을 고친 뒤 다시 실행하세요.
- 되돌리려면 `~/.railcat/backups/`에서 내용이 맞는 파일을 찾아 `.railcat/config.yaml`에 덮어씁니다.
- 심볼릭 링크로 설치한 스킬은 다른 폴더의 저장소에서 덮어쓰지 않습니다. 설치했던 폴더에서 설치할 때와 같은 옵션(`--target`, `--scope`, `--dest`)으로 `./uninstall.sh`를 먼저 실행하세요. v0.14.0의 `uninstall.sh`는 새로 생긴 `railcat-observability`를 지우지 못하므로, 이 버전으로 설치한 스킬은 이 버전으로 제거합니다.

## Workflow

<p align="center">
  <img src="assets/demo.gif" alt="/railcat:init 실행 데모: idea.md → prd.md → mvp.md 승인 흐름" width="720">
</p>

`/railcat:init`은 아래 단계를 순서대로 진행하고, 주요 단계에서 승인을 받습니다. 필요한 단계만 따로 실행해도 됩니다.

```text
idea → PRD → MVP → GitHub 이슈 → 스캐폴딩 → 배포 설정 → 이슈별 구현
```

### 이슈 하나를 머지하기까지

`/railcat:work #N`이 브랜치를 만들어 구현하고 커밋합니다. 이어서 `/railcat:pr`을 실행하면 나머지를 진행합니다. `/railcat:init`과 `/railcat:work all`에서는 따로 실행하지 않아도 됩니다.

1. **별도 리뷰**: 코드를 쓰지 않은 `railcat-reviewer`가 변경을 검토합니다.
2. **실행 검증**: `verify` 스킬이 앱을 켜서 바뀐 기능을 확인합니다.
3. **PR**: PR을 만들고, 끝내지 못한 완료 조건은 확인을 받아 후속 이슈로 옮깁니다.
4. **머지**: CI를 기다린 뒤 리뷰, 실행 검증, PR 코멘트를 다시 확인하고 squash merge합니다.

차단 지적이나 처리하지 않은 PR 코멘트가 남아 있거나 실행 검증을 통과하지 못하면 자동으로 머지하지 않고 PR을 열어 둡니다. 문서만 바꾼 PR처럼 해당 없는 단계는 건너뜁니다.

- 자동 머지하려면 브랜치 보호에 필수 검사를 등록해야 합니다. 검사 이름은 `.railcat/config.yaml`의 `requiredChecks`와 같아야 합니다. 브랜치 보호를 쓸 수 없는 요금제에서는 등록 없이도 에이전트가 이 검사의 통과를 확인한 뒤 머지합니다.
- PR은 기본적으로 이슈마다 하나입니다. 서로 필요 없는 변경은 나란히(parallel), 아직 머지되지 않은 PR이 필요한 변경은 그 위에 쌓아(stacked) 올립니다. 쌓은 PR은 아래 PR부터 머지하고, 머지한 뒤에는 강제 푸시 없이 동기화해 리뷰와 실행 검증을 다시 합니다.
- `main`이 바뀌면 최신 `main`을 합치고 실행 검증을 다시 통과해야 머지합니다. 자동으로 풀 수 없는 충돌은 그 PR과 그 위에 쌓은 PR만 멈춥니다.
- 머지가 배포를 시작하는 저장소(`deploy.trigger: on-merge`, `main` push로 배포하는 workflow, Vercel 등)에서는 GitHub environment에 승인자가 있을 때만 자동으로 머지합니다. 없으면 PR을 열어 두고 배포까지 승인하는지 묻습니다. 배포 패키지를 꺼도 적용됩니다. workflow는 글자로 판독하므로 드러나지 않는 배포는 찾지 못합니다.
- GitHub의 auto-merge는 쓰지 않고 에이전트가 직접 머지합니다. 세션이 먼저 끝나면 PR이 열린 채로 남으며, `/railcat:pr`을 다시 실행하면 이어집니다.
- 마지막 확인과 머지 사이의 몇 초 안에 달린 코멘트는 놓칠 수 있습니다.

자세한 규칙: [머지 조건](skills/railcat-github/SKILL.md), [별도 리뷰와 PR 코멘트](skills/railcat-github/references/review.md), [실행 검증](skills/railcat/references/verify.md)

### 여러 이슈를 병렬로

`/railcat:work all`은 의존 이슈가 모두 닫힌 이슈부터 worktree에서 동시에 구현합니다(기본 최대 4개, 설정의 `parallel`로 변경). 이슈마다 위 과정을 거쳐 머지하고, 그 이슈를 기다리던 다음 이슈를 시작합니다. Claude 데스크톱 앱에서는 이슈마다 세션을 만들고, 다른 환경에서는 서브에이전트를 씁니다. 서브에이전트도 없으면 하나씩 진행합니다.

### 레포에 남는 것

```text
docs/
├── idea.md            # 문제, 타깃, 핵심 가설
├── prd.md             # 요구사항과 수용 기준
├── mvp.md             # 범위와 태스크
├── PRODUCT.md         # 제품 판단 원칙
├── SECURITY.md        # 지킬 것, 막을 위협, 감수할 위험
└── DESIGN.md          # 디자인 토큰과 규칙 (스캐폴딩 때 작성)
apps/                  # 스캐폴딩한 앱 (모노레포 기준)
.claude/skills/verify  # 앱을 켜서 확인하는 절차
.github/workflows      # CI와 배포
```

GitHub에는 에픽(`[E-01]`)과 태스크(`[T-001]`) 이슈가 생깁니다.

## Commands

| 커맨드 | 이렇게 말해도 발동 | 하는 일 |
|---|---|---|
| `/railcat:init [수준] [아이디어]` | "railcat 시작해줘" | 아이디어부터 구현까지 전체 단계 진행 |
| `/railcat:idea [수준] [아이디어]` | "아이디어 정리해줘" | 인터뷰로 `docs/idea.md` 작성 |
| `/railcat:prd [수준] [바꿀 내용]` | "PRD 써줘" | `docs/prd.md`, `docs/PRODUCT.md`, `docs/SECURITY.md` 작성 |
| `/railcat:mvp` | "MVP 범위 잡아줘" | `docs/mvp.md` 작성 |
| `/railcat:issues` | "MVP로 이슈 만들어줘" | MVP 기준 부모-자식 GitHub 이슈 생성 |
| `/railcat:scaffold` | "프론트엔드/백엔드 세팅해줘" | 앱 뼈대, lint, 테스트, `verify` 스킬 생성 후 빌드와 실행 확인 |
| `/railcat:migrate [대상]` | "이 서버 Rust로 전환해줘", "DB 이전해줘" | 서버, DB, 인프라를 원본과 비교하며 이전. Node/TS 서버는 axum 전용 가이드 사용 |
| `/railcat:work #N` | "#N 작업 시작해줘" | 브랜치 생성, 구현, diff 검토, 커밋 |
| `/railcat:work all` | "모든 이슈 병렬로 진행해줘" | 열린 이슈를 병렬로 구현하고 머지 |
| `/railcat:pr` | "PR 올려줘" | 리뷰와 실행 검증을 거쳐 PR 생성, 머지 |
| `/railcat:investigate <질문>` | "왜 이렇게 동작해?", "원인 알려줘" | 파일을 바꾸지 않고 동작, 이유, 영향 범위 조사 |
| `/railcat:feature <기능>` | "기능 추가해줘" | 요청한 동작을 추가하고 실행해 확인 |
| `/railcat:fix <증상>` | "버그 고쳐줘" | 재현 후 원인을 고치고 회귀 확인 |
| `/railcat:refactor <대상>` | "인증 코드 정리해줘" | 동작을 유지하며 구조 정리 |
| `/railcat:optimize <대상>` | "성능 개선해줘" | 기준선을 재고 개선 후 다시 측정 |
| `/railcat:test <대상 동작>` | "테스트 작성해줘" | 테스트를 쓰고 실패와 통과를 확인 |
| `/railcat:verify [대상]` | "검증해줘" | 실행해 확인하고 결과와 미확인 범위 기록 |
| `/railcat:review [대상]` | "리뷰해줘" | 별도 에이전트가 P0부터 P3까지 등급을 매겨 검토 |
| `/railcat:interrogate <대상>` | "반례 찾아줘" | 가정을 공격해 반례를 찾아 보고 |
| `/railcat:retro [범위]` | "회고해줘", "반복 실패 정리해줘" | 반복된 실패의 재발 방지안을 제안하고 승인한 것만 적용 |
| `/railcat:deploy [setup\|run\|status\|logs]` | "배포 설정해줘", "운영 로그 봐줘" | 배포 설정과 실행, 상태와 로그 확인 |
| 없음 | "README 고쳐줘", "가이드 문서 써줘" | 그 밖의 문서 작성과 수정 |

`investigate`부터 `retro`까지의 명령과 자연어 요청은 같은 플레이북을 읽습니다. 자연어 요청은 `.railcat/config.yaml`이 있는 프로젝트에서 훅이 플레이북으로 안내합니다. 이 파일이 없으면 연결되지 않을 수 있으니 명령을 쓰세요. 요청하지 않은 push, 이슈, PR은 만들지 않습니다. 원본은 [`playbooks/`](playbooks), [`principles/`](principles)이며 `node scripts/generate.mjs`가 명령과 스킬용 사본을 만듭니다.

기획 수준은 `quick`, `standard`, `deep` 중에서 고릅니다. 지정하지 않으면 규모와 위험도로 정하고 이유를 알려줍니다.

| 수준 | 만드는 문서 |
|---|---|
| `quick` | `docs/prd.md` 하나. 목표, 범위, 성공 조건, 보안, 데이터 처리, 작업 목록을 담습니다 |
| `standard` | 위 "레포에 남는 것"의 문서 |
| `deep` | `standard`에 대안 비교, 단계별 목표, 확장한 위협 모델을 더하고 필요하면 ADR을 씁니다 |

질문은 한 번에 하나씩 권장 답변과 함께 묻고, 구현을 시작할 수 있으면 끝냅니다. 보안과 데이터 처리는 어느 수준에서도 검토합니다. 승인한 문서를 바꾸면 영향을 받는 항목만 다시 승인받습니다. `execution.mode`가 `guided`면 문서마다, `auto`면 요구사항과 범위에서 승인을 받습니다. `autopilot`은 근거가 있는 결정을 기록하고 진행하며, 근거가 없으면 관련 작업을 보류합니다. 기획 승인은 배포나 운영 작업의 승인이 아닙니다.

문서는 맥락 질문, 섹션별 작성, 독자 테스트 순서로 씁니다. 독자 테스트에서는 대화 내용을 모르는 서브에이전트가 문서만 읽고 질문에 답합니다. Anthropic의 [`doc-coauthoring`](https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md) 스킬이 있으면 함께 쓰고, 없어도 같은 순서로 진행합니다. 자세한 절차: [문서 작성 방식](skills/railcat-docs/references/coauthoring.md)

## 실행 엔진 (선택)

플러그인만으로 기본 흐름을 진행할 수 있습니다. 엔진은 작업 상태, 예산, 검증 증거를 기록할 때 사용합니다. Claude Code, Codex, Antigravity에서 같은 CLI를 사용합니다.

### 설치

엔진은 v0.15.0부터 설치할 수 있습니다. v0.14.0 이하는 서명 파일이 없어 거부합니다. `gh auth login`으로 로그인한 GitHub CLI가 필요하며, `gh attestation verify`로 서명을 확인합니다. 저장소를 clone한 폴더에서 실행합니다.

```bash
git clone https://github.com/Dobbymin/railcat.git
cd railcat
./install.sh --engine
```

버전을 생략하면 그 폴더의 `package.json` 버전을 설치합니다. `./install.sh --engine vX.Y.Z`로 버전을 지정할 수 있습니다. 설치 위치는 `~/.railcat/engine/railcat`이며 PATH에 자동으로 추가하지 않습니다. 아래 예시의 `railcat`은 이 파일을 뜻합니다. 현재 셸에 PATH를 추가하려면 다음을 실행합니다.

```bash
export PATH="$HOME/.railcat/engine:$PATH"
```

활성화 진단에 실패하면 이전 바이너리로 돌아갑니다. 설치 중 강제 종료되어 `~/.railcat/engine/.lock`이 남으면 재설치를 거부합니다. 다른 설치가 실행 중이 아닌지 확인한 뒤 `rmdir ~/.railcat/engine/.lock`으로 지웁니다.

### 설정과 정책 판정

```bash
railcat doctor --json
railcat config --json
railcat setup --dry-run
printf '%s\n' '{"action":"edit","target":"auth/session.go","risk":"medium"}' | railcat policy check --json
```

- `doctor`는 설정을 읽고 PATH에서 찾은 실행 파일만 표시합니다. 로그인, 훅 작동, 모델 지원은 확인하지 않습니다.
- 프로젝트 루트에서 `setup`을 실행하면 `.railcat/config.yaml`을 만들거나 기존 설정에 `schema_version: 2`를 적용합니다. 변경 전 원본은 `~/.railcat/backups/`에 보존합니다. 개인 설정 `.railcat/local.yaml`은 Git 추적에서 제외하세요.
- 기본값은 `execution.mode: auto`, `git.workflow: github`, `review.max_rounds: 3`입니다. 전역 `~/.railcat/config.yaml`, 프로젝트, 개인 순으로 읽습니다. Git 권한은 가장 좁은 범위로 제한하고 `risk.high`, `risk.critical` 경로 목록은 합칩니다. 경로는 저장소 기준으로 입력합니다.
- `policy check`는 요청만 판정합니다. 예시 결과는 `ASK`이며 종료 코드는 2입니다. `ALLOW`만 0입니다. 현재 직접 승인 수단이 없어 `critical`은 항상 차단합니다. 실제 명령 실행과 diff 검증은 하지 않습니다.

### 목표 실행

목표 실행은 `run` 명령으로 기록합니다. `run` 명령은 작업, 모델, 외부 명령을 직접 실행하지 않습니다. 프로젝트 예산과 모델 설정은 `.railcat/config.yaml`에 둡니다.

```yaml
budget: {calls: 100}              # 프로젝트 상한. 여러 설정 중 가장 작은 값
models:
  providers: [anthropic]          # 허용 제공자. 여러 설정의 교집합
  roles: {reviewer: anthropic/claude-opus}   # provider/model
```

```bash
railcat run start <<'JSON'
{"run_id":"g1","goal":"로그인 고치기","criteria":["테스트 통과"],"limits":{"calls":10},
 "tasks":[{"id":"a","playbook":"investigate","role":"researcher"},{"id":"b","playbook":"fix","depends_on":["a"]}]}
JSON
railcat run claim --run g1 --task a --owner claude --amount calls=3 --provider anthropic
railcat run finish --run g1 --task a --owner claude --version 1 --status DONE --used calls=2
railcat run status --run g1
```

`next`, `heartbeat`, `release`, `intend`, `resolve`, `resume`, `cancel`, `supervise`와 `railcat model`도 있습니다. 끊긴 실행은 `status`가 알려 줄 뿐이며, 아래처럼 등록하지 않으면 자동으로 재개하지 않습니다. 계획의 `limits`에는 `budget`의 모든 항목을 적습니다. 실행에 적용되는 항목은 시작할 때 정해집니다. 나중에 `budget`에 추가한 항목은 새 실행부터 적용되고, 뺀 항목은 그 항목으로 시작한 실행에 남습니다.

### 예약으로 이어 가기

끊긴 실행을 예약으로 이어 가려면 두 가지를 직접 정합니다. `.railcat/config.yaml`에 `automation: {enabled: true}`를 적고, 이어 갈 실행과 명령을 등록합니다. 둘 중 하나라도 없으면 아무것도 시작하지 않습니다.

```bash
railcat automation add --run g1 --timeout 1h -- claude -p "Continue railcat run g1" --allowedTools "Read,Edit,Skill,Bash(~/.railcat/engine/railcat help *),Bash(~/.railcat/engine/railcat run *)"
railcat automation list
railcat automation remove --run g1
```

`add`는 스케줄러에 넣을 한 줄(`cd ... && ... railcat automation run --run g1`)을 출력합니다. cron, launchd, 에이전트의 예약 기능에는 이 줄만 넣으세요. 엔진은 예약을 직접 등록하지 않습니다. crontab에서는 `%`를 `\%`로 적어야 합니다. `--allowedTools`에 `railcat *` 전체를 허용하면 `verify run`으로 아무 명령이나 실행할 수 있으니, 검사가 필요하면 그 명령까지 적어 허용하세요.

- 진행 중(`ACTIVE`)이고 지금 할 수 있는 작업이 있으며, 예산이 남고, 살아 있는 작업자가 없을 때만 명령을 시작합니다. 맡은 작업의 lease가 끝났어도 `claim`에 `--pid`가 없었다면 작업자가 떠났는지 알 수 없어 `WORKER_UNKNOWN`으로 거부합니다. 확인한 뒤 `run resume`을 실행하면 이어 갈 수 있습니다. 끝난 작업과 사용한 예산은 유지됩니다.
- 막히거나 실패하거나 예산이 소진된 실행은 다시 열지 않습니다. 원인을 확인한 뒤 `run resume`으로 직접 여세요.
- 작업을 하나도 끝내지 못하고 세 번 시작하면 `NO_PROGRESS`로 멈춥니다. `automation add`를 다시 실행하면 풀립니다.
- 같은 실행은 동시에 하나만 시작합니다. 엔진이 강제 종료돼도 시작한 명령과 그 명령이 남긴 백그라운드 프로세스가 끝날 때까지 `ALREADY_RUNNING`입니다. 그동안 다른 세션의 `run claim`과 `run resume`은 `AUTOMATION_RUNNING`으로 거부합니다.
- 시작한 명령에서는 등록한 실행만 진행할 수 있고, 새 실행이나 등록, `resume`, `cancel`은 거부합니다. 환경 변수(`RAILCAT_AUTOMATION`)로 구분하므로 명령이 일부러 지우면 막지 못합니다.
- 등록은 한 실행에 묶입니다. 실행 없이 주기적으로 반복하는 작업은 아직 지원하지 않습니다. 운영 로그 허용(`observability:`)은 별도 설정입니다.

### 병렬 작업(swarm)

독립된 작업은 동시에 진행할 수 있습니다(swarm). 엔진이 없거나 서브에이전트를 쓸 수 없으면 하나씩 진행합니다. "병렬로 나눠서 해줘"처럼 요청하면 메인 세션이 작업마다 worktree를 만들고, 결과를 통합 worktree에 하나씩 합친 뒤 다시 검사합니다. 계획에는 작업별 `worktree`와 통합 위치를 적습니다.

```json
"integration": {"worktree": "../app-integration", "checks": ["test"]}
```

- 동시에 맡을 수 있는 작업 수는 프로젝트 전체에서 `github.parallel`(기본 4)까지입니다. 여러 설정 중 가장 작은 값을 씁니다. 이 제한은 swarm이 아닌 `run`에도 적용됩니다.
- 파일을 고치는 두 작업은 같은 worktree를 동시에 쓸 수 없습니다(`WORKTREE_BUSY`). swarm이 아닌 `run`도 같습니다.
- `integration`이 있는 계획에서는 커밋을 통합 worktree에 합치고, 합친 내용으로 `verify run` 검사를 통과해야 `DONE`이 됩니다.
- 병합이 충돌하면 그 작업과 그 작업을 기다리는 작업만 멈춥니다. 나머지는 계속합니다.
- 엔진은 worktree 생성, 작업 실행, 병합을 하지 않습니다. 에이전트가 한 일을 Git 상태로 확인해 거부하거나 기록합니다.

### 여러 안 비교(arena)

같은 문제의 여러 해법을 비교할 수도 있습니다(arena). 엔진 없이도 쓸 수 있습니다. "여러 안을 비교해줘"처럼 요청하면 설계안을 먼저 비교하고, 설계만으로 판단할 수 없을 때 구현안을 비교합니다.

- 필수 조건, 가중치, 후보 수는 시작 전에 정합니다. 후보 수는 평가와 재측정 몫을 뺀 예산 안에서 정하고, 둘 이상을 감당할 수 없으면 비교하지 않습니다.
- 모든 후보를 같은 시나리오로 측정합니다. 필수 조건을 어긴 후보는 평가 전에 제외합니다.
- 평가자는 작성자, 모델, 브랜치를 모르는 상태에서 익명 후보만 비교합니다.
- 선정안에 다른 후보의 장점을 더하면 다시 측정합니다. 나빠지면 더하기 전 커밋으로 돌아갑니다.
- 최종 선택은 `guided`에서는 사용자가, `auto`에서는 중대한 설계를 제외하고 에이전트가, `autopilot`에서는 허용 범위 안에서 에이전트가 합니다.
- 익명 처리와 측정은 에이전트가 지침에 따라 합니다. 엔진은 예산, 작업 순서, 검사 기록만 강제합니다.

### 검증 증거

검증 증거는 `verify` 명령으로 남깁니다. `run`은 명령을 현재 worktree에서 호출자 권한으로 직접 실행해 종료 코드를 기록하고, `record`는 화면 확인처럼 명령이 없는 검사를 "보고됨"으로 기록합니다.

```bash
railcat verify run --check unit -- go test ./...
railcat verify record --check screen --result SKIPPED --reason "display 없음"
railcat verify status --require unit,screen   # 모두 충족할 때만 종료 코드 0
```

증거는 당시 커밋과 미커밋 내용에 묶여 있어 이후 수정하면 무효가 됩니다. `run finish`의 결과 문구는 검사 통과로 세지 않습니다. 로그는 `~/.railcat/state/<uuid>/evidence/`에 비밀값을 가려 저장하며(완전하지 않습니다) 자동 삭제하거나 업로드하지 않습니다.

### 리뷰와 머지 판정

리뷰와 머지 판정은 `review` 명령으로 남깁니다. `record`는 별도 에이전트가 낸 결과를 "보고됨"으로, `cross`는 엔진이 다른 벤더의 CLI를 읽기 전용으로 직접 실행한 결과를 "관측됨"으로 기록합니다. `cross`는 `models.providers`에 적힌 제공자에게만 코드를 보냅니다. 적혀 있지 않으면 거부합니다. `models.roles.reviewer`가 다른 제공자의 모델이면 바꿔 쓰지 않고 거부하니 `--model`로 지정하세요. `gate`는 판정만 하고 아무것도 머지하지 않습니다.

```bash
railcat review cross --author anthropic --provider openai
railcat review status                                         # 열린 지적과 id
railcat review gate --require unit,screen --author anthropic  # 자동 머지 조건을 모두 충족할 때만 종료 코드 0
```

`gate`는 커밋한 현재 내용에 필수 검사, 별도 리뷰, 열린 P0/P1/계약 위반 P2 없음을 모두 요구합니다. 위험도가 high면 다른 벤더의 관측된 리뷰도 필요하고 critical은 항상 거부합니다. `execution.mode: autopilot`이 아니면 사용자 승인이 필요하다고 답합니다. 머지가 배포를 시작하는 workflow나 설정이 있으면 `DEPLOY_APPROVAL_REQUIRED`로 거부합니다. 검사 이름과 `--author`는 넘긴 값을 믿으며, `record`로만 남긴 PASS는 받지 않습니다. 지적은 같은 파일을 바꾸는 다른 브랜치에도 적용됩니다. 닫은 리뷰의 브랜치에서만 닫히므로, 머지 뒤에도 그 파일을 바꾸는 브랜치는 자기 리뷰에서 한 번 더 닫아야 합니다.

### 반복 실패 모아 보기

`railcat failures`는 이 프로젝트에 기록된 실패한 검사, 리뷰 지적, 멈춘 작업, 실패한 예약 명령을 대상별로 묶어 많은 순서로 보여 줍니다. 기록만 읽습니다. 같은 내용에서 다시 실행한 검사는 커밋이 달라도 한 번으로 세고, 기각한 리뷰 지적은 뺍니다. 커밋하지 않은 변경(버전에 `+`가 붙음)은 나중에 만든 커밋과 따로 셉니다. 원인이 같은지는 `/railcat:retro`가 로그를 대조해 판단합니다. 회고는 제안에서 멈추고, 전역 규칙과 스킬은 바뀔 내용을 본 사용자가 승인해야 바꿉니다. 이 제한은 지침으로 적용되며 엔진이나 훅이 파일 수정을 막지는 않습니다.

### MCP로 판정 받기

`railcat mcp`는 판정 명령 세 개를 MCP 도구로 제공합니다. CLI와 같은 코드를 호출하므로 같은 입력에는 같은 JSON을 돌려줍니다. 플러그인은 이 서버를 자동으로 등록하지 않습니다. 필요할 때 직접 등록하세요.

```bash
claude mcp add railcat -- ~/.railcat/engine/railcat mcp
```

```bash
codex mcp add railcat -- ~/.railcat/engine/railcat mcp
```

| 도구 | CLI | 인자 |
|---|---|---|
| `policy_check` | `policy check` | `dir`, `request` (CLI의 표준 입력과 같은 JSON) |
| `verify_status` | `verify status` | `dir`, `require`, `run`, `task` |
| `review_gate` | `review gate` | `dir`, `author`, `require`, `base`, `risk`, `run`, `task` |

- `dir`은 판정할 worktree의 절대 경로입니다. 서버는 시작한 폴더에 머물기 때문에 매번 적어야 하며, 없거나 잘못되면 판정하지 않고 거부합니다.
- CLI의 종료 코드가 0이 아닌 답은 `isError: true`입니다.
- 명령 실행(`verify run`), 다른 벤더에 코드 전송(`review cross`), 기록과 머지는 MCP로 제공하지 않습니다. CLI를 쓰세요.
- `review gate`는 CLI든 MCP든 저장소의 workflow와 설정만 봅니다. Vercel처럼 workflow 없이 배포하는 서비스는 알지 못하고, 환경 승인자가 있어도 배포 workflow가 있으면 거부합니다. 그래서 `ELIGIBLE`은 머지 허가가 아니며, 머지할 때는 `pr.sh merge`가 배포 승인을 다시 확인합니다.
- `initialize`로 연결하는 MCP 버전(2025-11-25, 2025-06-18, 2024-11-05)을 지원합니다. 2026-07-28 이후 버전만 지원하는 클라이언트는 연결할 수 없습니다.

명령별 인자는 `railcat help [명령]`으로 확인합니다. 잘못된 명령에는 올바른 사용법을 함께 답합니다.

### 확인한 환경과 제한

서명된 엔진의 설치, 업데이트, 이전 버전 복원은 Apple Silicon Mac에서만 확인했습니다. Linux arm64, amd64와 Intel Mac용 파일도 제공합니다. Linux는 빌드와 테스트까지만, Intel Mac은 빌드까지만 확인했습니다. Windows는 지원하지 않습니다.

DB 스키마가 더 오래된 엔진으로 되돌리면 새 DB를 열지 못하며, DB를 이전 스키마로 되돌리는 기능은 없습니다. 새 버전을 다시 설치하면 이어 쓸 수 있습니다. v0.15.0과 v0.15.1은 스키마가 같습니다.

Codex의 `workspace-write` 샌드박스는 홈 폴더 쓰기를 막아 엔진이 상태를 저장하지 못합니다. `~/.codex/config.toml`에 상태 폴더를 추가하세요.

```toml
[sandbox_workspace_write]
writable_roots = ["/Users/<이름>/.railcat"]
```

## Supported Stacks

| 영역 | 선택지 |
|---|---|
| 프론트엔드 | React + Vite 또는 Next.js, Tailwind v4 + shadcn/ui, 4계층 또는 FSD 구조 |
| 백엔드 | NestJS + Prisma 또는 Rust axum + sqlx, DB는 PostgreSQL |
| 프론트엔드 + 백엔드 | Turborepo 모노레포. 타입은 NestJS면 `packages/shared`로 공유하고, axum이면 OpenAPI에서 생성 |
| 데스크톱 앱 | Tauri v2 또는 GPUI(Rust). 둘 다 axum 서버를 함께 만들 수 있음 |
| 서버 전환 | NestJS 등 Node/TS + PostgreSQL 서버를 axum + sqlx로 전환. [rust-anything](https://github.com/erkamyaman/rust-anything)으로 기록한 원본의 응답, DB 상태와 비교 |

표에 없는 스택은 공식 생성 도구로 만들고 공통 규칙만 더합니다. 어떤 스택이든 빌드하고 실제로 실행한 결과를 PR에 남기며, 실행하지 못하면 `미실행`으로 적고 완료로 보지 않습니다. 레포에 있던 `AGENTS.md`, `CLAUDE.md`, `README.md`, `.gitignore`는 덮어쓰지 않습니다. 이 기능을 끄려면 `.railcat/config.yaml`에 `packs: { scaffold: false }`를 적습니다.

배포 방식은 두 가지입니다.

- **서버 배포**: Linux 서버 한 대에 Docker Compose + Nginx + self-hosted runner를 씁니다. NestJS 모노레포, axum 단독, Vite/Next + axum을 지원하며 헬스체크에 실패하면 마지막 정상 이미지로 되돌리고 그 버전이 실제로 동작하는지 확인합니다. 이전 버전과 맞는지 확인하지 않은 DB migration이 있으면 자동으로 되돌리지 않고 멈춥니다. 프론트엔드나 NestJS만 있는 레포는 템플릿을 직접 고쳐야 합니다.
- **데스크톱 앱**: `v*` 태그를 올리면 서명 없는 설치 파일을 GitHub Release 초안에 업로드합니다. 자세한 내용: [데스크톱 릴리스](skills/railcat-deploy/references/desktop-release.md)

이미 배포하고 있는 프로젝트에서는 기존 CI/CD를 그대로 쓰고, 승인과 상태 확인, 복구 방법만 정리합니다. 이 기능을 끄려면 `packs: { deploy: false }`를 적습니다. 끄더라도 머지가 배포를 시작하면 먼저 묻습니다.

### 운영 장애

배포가 검사를 통과한 뒤에 생긴 문제는 `railcat-observability` 스킬이 맡습니다. "운영에서 오류 나", "장애 원인 찾아줘"처럼 요청하면 증상, 최근 변경, 원인 근거, 조치를 정리합니다. 실패했거나 진행 중인 배포의 복구는 배포 쪽에서만 합니다. 복구가 겹치지 않도록 운영을 바꾸기 직전에 배포 실행 상태를 다시 확인합니다.

```yaml
# .railcat/config.yaml (main에 머지된 값만 인정)
observability: { mode: diagnose, production_logs: true, sentry: true }
```

| 항목 | 기본 | 뜻 |
|---|---|---|
| `mode` | `diagnose` | `observe`는 조회와 보고, `diagnose`는 원인과 대안까지, `remediate`는 이슈와 PR까지, `recover`는 `docs/operations.md`에 적어 둔 복구 절차까지 |
| `production_logs` | 허용 안 함 | `deploy/logs.sh`로 운영 로그 읽기 |
| `sentry` | 허용 안 함 | Sentry 오류 읽기 |

끄려면 `packs: { observability: false }`를 적습니다. 이전 버전으로 만든 `deploy/logs.sh`는 허용 여부를 확인하지 않으므로 [다시 만들어야](skills/railcat-observability/references/logs.md#1-files) 합니다.

## Safety

`PreToolUse` 훅(`hooks/guard-bash.mjs`)이 다음 명령을 실행 전에 차단합니다.

- main에서 commit/push, main 직접 push, force push, `--no-verify`
- `docker volume prune`, `docker system prune --volumes`, `docker compose down -v`

`&&` 등으로 이은 명령도 하나씩 나눠 판정합니다. 변수 값, git alias, 스크립트 파일 내용은 확인하지 않습니다.

Codex에서는 `/hooks`에서 railcat 훅을 신뢰해야 실행됩니다. 훅 파일이 바뀐 업데이트 뒤에는 다시 승인해야 합니다. [업데이트 안내](#이전-버전에서-업데이트)를 확인하세요. Cursor, Gemini CLI, Hermes Agent에서는 이 훅이 동작한다고 볼 수 없으므로 스킬의 금지 규칙과 `lefthook` git hook이 대신합니다.

**운영 서버**: 에이전트는 서버 셸에 접속하지 않으며 운영 `.env`는 서버에만 둡니다. 레포에는 `.env.prod.example`만 커밋합니다.

**운영 로그(선택)**: 로그만 읽을 수 있는 전용 SSH 키를 등록하고 `main`의 `.railcat/config.yaml`에서 허용하면 에이전트가 운영 로그를 확인할 수 있습니다. 허용하지 않은 저장소에서는 `deploy/logs.sh`가 서버에 접속하지 않고 끝납니다. **로그 내용은 사용하는 AI 모델로 전달됩니다.** 비밀번호, 토큰, 이메일은 서버에서 가리지만 완전하지 않습니다. 설정 방법과 Sentry 연결: [운영 로그](skills/railcat-observability/references/logs.md)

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

## Requirements

| 항목 | 필요한 곳 |
|---|---|
| Node.js 22+ | 훅과 설치 스크립트 |
| 로그인한 `gh` CLI, macOS 또는 Linux | 선택 사항인 [실행 엔진](#실행-엔진-선택) 설치 |
| `gh` CLI + `gh auth login` | 이슈와 PR. railcat은 토큰을 받지 않습니다. |
| [`bun`](https://bun.sh/docs/installation) | `/railcat:scaffold` |
| [`cargo`, `rustup`](https://rustup.rs) | axum 백엔드, 데스크톱 앱, `/railcat:migrate`의 axum 전환 |
| Docker, `rust-anything` 6.3.0 (설치 전에 물어봅니다) | `/railcat:migrate`의 axum 전환 |
| Docker + 배포 서버의 self-hosted runner | `/railcat:deploy`의 서버 배포 |

## Customization

프로젝트의 `.railcat/config.yaml`에 선택을 저장합니다. 없는 값만 질문합니다.

```yaml
version: 1
docs: { path: docs }                                    # Obsidian vault 경로도 가능
repo: { layout: turborepo, packageManager: bun }
frontend: { stack: vite-react, css: tailwind-shadcn, design: doc, structure: four-layer }
backend: { stack: nestjs, structure: feature-module, db: postgres-prisma }   # 또는 { stack: axum, ..., db: postgres-sqlx }
desktop: null                                           # 데스크톱 앱이면 { stack: tauri } 또는 { stack: gpui }
github: { autoMerge: true, requiredChecks: [lint, typecheck, test], parallel: 4 }
```

선택 설정인 `execution.mode`, `budget`, `models`, `automation`은 [실행 엔진](#실행-엔진-선택)과 [기획 수준](#commands)에서 설명합니다. `packs`와 `observability`는 [Supported Stacks](#supported-stacks)와 [운영 장애](#운영-장애)를 확인하세요.

- 외부 위키: `docs.path`에 저장소 밖 경로(`~/vault/my-app`처럼 절대 경로나 `~/`)를 적으면 기획 문서는 그 위치에만 둡니다. 바뀐 문서와 그 문서를 가리키는 링크, 색인 줄만 고칩니다. 위키에 색인 생성기가 있으면 그것을 씁니다. 전체 점검은 "위키 전체 점검해줘"라고 할 때만 하며 결과만 보고합니다.
- 위키에 접근할 수 없으면 문서 작업을 멈추고 이유를 알립니다. 저장소에 대신 쓰지 않으므로 저장하지 못한 내용은 답변에만 남습니다. `docs/PRODUCT.md`, `docs/SECURITY.md`, `docs/DESIGN.md`는 항상 저장소에 둡니다.
- 문서 작성 규칙: [railcat-docs](skills/railcat-docs/SKILL.md)
- `doc-coauthoring` 설치 질문 끄기: `docs: { path: docs, coauthoring: false }`
- 플러그인 끄기: `/plugin disable railcat` (훅 포함 전체 비활성화)

## Development

엔진 개발에는 Go 1.26.0 이상이 필요합니다(`go.mod` 기준).

```bash
go test ./...                           # 엔진 테스트
go build -o /tmp/railcat-dev ./cmd/railcat  # 엔진 개발 빌드
npm run check                           # 매니페스트 검사와 테스트
npm run test:local -- --list            # 스캐폴드 조합 목록 (NestJS, axum, Tauri, GPUI)
npm run test:local -- --only axum,gpui  # 생략하면 전체 실행
```

스캐폴드를 바꿨다면 `test:local`로 프로젝트를 실제로 만들고 빌드하고 실행해 봅니다. GitHub 저장소와 배포 서버는 쓰지 않지만 패키지와 Playwright 브라우저는 내려받습니다. 서버가 있는 조합은 비어 있는 임시 PostgreSQL 주소를 `E2E_DATABASE_URL`로 넘겨야 합니다. 데스크톱 창은 자동으로 확인하지 않으므로 출력된 실행 파일을 직접 열어 봅니다.

## License

MIT
