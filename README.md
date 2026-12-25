<p align="center">
  <img src="assets/railcat-logo.png" alt="railcat — 기차를 모는 고양이" width="720">
</p>

<p align="center">
  <b>아이디어 한 줄을 PRD·MVP 문서, GitHub 이슈/PR, 스캐폴딩, 배포까지 한 레일로 잇는 다중 AI 에이전트 플러그인</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.13.0-orange" alt="version 0.13.0">
  <img src="https://img.shields.io/badge/Multi_Agent-Claude%20%7C%20Antigravity%20%7C%20Codex%20%7C%20Hermes-D97757" alt="Multi-Agent plugin">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

## Why

| railcat 없이 | railcat과 함께 |
|---|---|
| 아이디어가 채팅에 흩어지고 에이전트가 매번 맥락을 다시 묻는다 | `idea.md` → `prd.md` → `mvp.md`가 승인 단계를 거쳐 레포에 남는다 |
| 이슈·브랜치·커밋 규칙이 세션마다 달라진다 | MVP 기준 부모-자식 이슈, `{type}/{N}-{slug}` 브랜치, 실행 검증과 CI 통과 시 squash merge |
| 테스트만 통과하면 앱을 켜 보지 않고 머지된다 | `verify` 스킬이 앱을 켜서 바뀐 기능을 써 보고, 실패하거나 실행하지 못하면 자동 머지를 막는다 |
| 코드를 쓴 에이전트가 자기 코드를 검토한다 | 구현 과정을 모르는 `railcat-reviewer`가 머지 전에 리뷰하고, 차단 지적이나 PR 코멘트가 남으면 자동 머지를 막는다 |
| 스캐폴딩·lint·테스트·배포 설정을 매번 손으로 맞춘다 | 검증된 템플릿(Vite/Next, NestJS, axum, Turborepo, Tauri, GPUI, Docker Compose)을 한 번에 생성 |
| 에이전트가 main에 push하거나 DB 볼륨을 지울 수 있다 | `PreToolUse` hook이 위험한 명령을 실행 전에 차단 |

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
- **Codex**: `.codex-plugin/plugin.json`, `.agents/plugins/marketplace.json`
- **Cursor**: `.cursor-plugin/plugin.json`, `hooks/hooks.json`
- **Gemini CLI**: `gemini-extension.json` (`skills/railcat/SKILL.md`)

### 3. Hermes Agent 및 범용 스킬 설치 (`install.sh` / `scripts/install.mjs`)

`skills/` 아래 6개 스킬(`railcat`, `railcat-docs`, `railcat-github`, `railcat-scaffold`, `railcat-migrate`, `railcat-deploy`)은 템플릿을 내부에 포함해 단독 설치에서도 바로 동작합니다.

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

설치 후 바로 시작합니다 (`commands/` 미지원 런타임에서는 `railcat` 스킬로 자연어 호출).

```text
/railcat:init 동네 중고 책 교환 앱
```

## Skills & Commands

| 커맨드 | 이렇게 말해도 발동 | 산출물 |
|---|---|---|
| `/railcat:init [아이디어]` | — | idea → PRD → MVP → 이슈 → 스캐폴딩 → 배포 설정 → 병렬 구현을 순서대로, 단계마다 승인 |
| `/railcat:idea [아이디어]` | "아이디어 정리해줘" | `docs/idea.md` |
| `/railcat:prd` | "PRD 써줘" | `docs/prd.md`, `docs/PRODUCT.md`(제품 원칙), `docs/SECURITY.md`(지킬 것과 감수할 위험) |
| `/railcat:mvp` | "MVP 범위 잡아줘" | `docs/mvp.md` |
| — | "README 고쳐줘", "가이드 문서 써줘" | 그 밖의 문서 작성·수정. 맥락 질문 → 섹션별 작성 → 독자 테스트 |
| `/railcat:issues` | "MVP로 이슈 만들어줘" | MVP 기준 부모-자식 GitHub 이슈 |
| `/railcat:scaffold` | "프론트엔드/백엔드 세팅해줘" | FE: Vite/Next + Tailwind v4 + shadcn/ui, 4계층/FSD · BE: NestJS + PostgreSQL + Prisma 또는 Rust axum + PostgreSQL + sqlx · 둘 다: Turborepo(`apps/frontend`, `apps/backend`, NestJS는 `packages/shared`, axum은 OpenAPI 생성 타입) · lint·test·e2e 설정, `verify` 스킬, `docs/DESIGN.md` · 데스크톱 앱: Tauri v2(`apps/frontend`, `apps/desktop`, `crates/core`, 선택 시 axum `apps/backend`) 또는 GPUI(`gpui-kit`, Rust, 선택 시 axum 서버 포함) |
| `/railcat:migrate [서버 경로]` | "이 서버 Rust로 전환해줘" | 기존 백엔드(NestJS 등 Node/TS + PostgreSQL)를 axum + sqlx로 전환. [rust-anything](https://github.com/erkamyaman/rust-anything)으로 원본 응답·DB 상태를 기록하고, 포팅할 때마다 비교 |
| `/railcat:work #N` | "#N 작업 시작해줘" | `{type}/{N}-{slug}` 브랜치 → 구현 → diff 검토 → 커밋 |
| `/railcat:work all` | "모든 이슈 병렬로 진행해줘" | 의존 순서대로 이슈마다 worktree 워커가 구현 → PR → 자동 머지 (동시 최대 4). Claude 데스크톱 앱은 이슈마다 세션 생성, 그 외는 서브에이전트 |
| `/railcat:pr` | "PR 올려줘" | 별도 리뷰 → 실행 검증 → PR → 남은 작업 이슈화 → CI 통과 시 squash merge |
| `/railcat:deploy [setup\|run\|status\|logs]` | "배포 설정해줘", "배포 상태 봐줘", "운영 로그 봐줘" | Docker Compose + Nginx + self-hosted runner 배포(NestJS 모노레포, axum 단독, Vite/Next + axum), 헬스체크 실패 시 이전 이미지로 롤백 · 운영 로그를 읽기 전용으로 확인(선택: Sentry 서버 오류 추적) · 데스크톱 앱(Tauri, GPUI): `v*` 태그로 서명 없는 설치 파일을 GitHub Release 초안에 업로드 |

상위 오케스트레이터: `railcat`. 내부 스킬: `railcat-docs`, `railcat-github`, `railcat-scaffold`, `railcat-migrate`, `railcat-deploy`. 내부 에이전트: `railcat-worker` (병렬 모드), `railcat-reviewer` (머지 전 리뷰).

### 문서 작성 방식

기획 문서와 README, 가이드 같은 일반 문서는 Anthropic의 [`doc-coauthoring`](https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md) 스킬 절차로 쓰고 고칩니다. 마지막에는 대화 내용을 모르는 서브에이전트가 문서만 읽고 질문에 답하는 독자 테스트를 하고, 답하지 못한 부분을 보완합니다. 서브에이전트가 없는 런타임에서는 직접 점검으로 대신합니다. 오탈자 같은 작은 수정은 바로 고칩니다.

스킬이 없으면 railcat 프로젝트(`.railcat/config.yaml`이 있는 저장소)에서 설치할지 한 번 물어봅니다. 설치하지 않아도 railcat에 포함된 같은 단계의 기본 절차로 진행합니다. 직접 설치하려면 다음 명령을 실행합니다.

```bash
npx skills add anthropics/skills --skill doc-coauthoring -g
```

## Safety Hooks

Node.js 22+ 기반 `PreToolUse` 훅(`hooks/guard-bash.mjs`, Claude Code/Cursor `hooks/hooks.json` 및 Antigravity 루트 `hooks.json`)이 다음 명령을 차단합니다.

- main에서 commit/push, main 직접 push, force push, `--no-verify`
- `docker volume prune`, `docker system prune --volumes`, `docker compose down -v`

복합 명령은 하나씩 나눠 판정하고, 같은 명령 안의 `git switch`/`git checkout`/`cd`도 반영합니다. 변수 값, git alias, 스크립트 파일 내용은 확인하지 않습니다.

Codex 플러그인도 같은 훅을 쓰지만, `/hooks`에서 신뢰해야 실행됩니다. 플러그인을 업데이트하면 다시 신뢰해야 합니다.

> Hermes Agent, Gemini CLI, 스킬만 설치한 환경처럼 `PreToolUse` 훅이 없는 곳에서는 스킬 규칙(`MUST NOT`)과 `lefthook` git hook이 안전 가드를 보완합니다.

### 권한 확인 줄이기

`/railcat:work all`처럼 오래 걸리는 작업은 명령마다 확인하는 대신, 각 도구의 자동 검토 기능을 켜 두면 덜 멈춥니다. 모든 확인을 끄는 모드(`--dangerously-skip-permissions`, `--yolo` 등)는 권하지 않습니다. railcat은 묻지 않고 권한 설정을 바꾸지 않습니다.

| 도구 | 설정 |
|---|---|
| Claude Code | `Shift+Tab`이나 앱의 모드 메뉴에서 [auto mode](https://code.claude.com/docs/en/permission-modes) 선택 (v2.1.283부터 터미널과 VS Code의 기본값) |
| Codex | `~/.codex/config.toml`에 `approval_policy = "on-request"`, `approvals_reviewer = "auto_review"` ([Auto-review](https://learn.chatgpt.com/docs/sandboxing/auto-review)) |
| Cursor | Settings > Agents > Approvals & Execution에서 [Auto-review](https://cursor.com/docs/agent/security/run-modes) |
| Antigravity | 권한 프리셋 [Auto](https://antigravity.google/docs/permissions) (개인 계정) |
| Hermes Agent | 기본값 `approvals.mode: smart` 유지 ([보안 설정](https://hermesagent.com/docs/user-guide/security)) |
| Gemini CLI | `--approval-mode auto_edit`은 파일 수정만 자동 승인. 셸 명령은 계속 확인 |

- Claude Code의 auto mode는 `main` push를 기본으로 허용합니다. railcat 훅은 auto mode에서도 이를 차단합니다.
- 반대로 사람이 승인하지 않은 PR의 머지는 기본으로 막습니다. 그래서 `/railcat:work all`은 처음에 머지 허용 규칙을 저장할지 묻고, 동의하면 `~/.claude/settings.json`의 `autoMode.allow`에 추가합니다. 규칙은 해당 저장소에서 railcat이 만든 PR에만 적용되고, 검사 우회(`--admin` 등)는 포함하지 않습니다. 되돌리려면 "railcat 머지 허용 규칙 지워줘"라고 하면 됩니다.
- 규칙을 저장해도 auto mode가 머지를 막을 수 있습니다. 그때는 우회하지 않고 PR을 열어 둔 채 다시 묻습니다.
- 막힌 명령은 Claude Code 터미널의 `/permissions` > Recently blocked에서 확인하고 허용할 수 있습니다.

```bash
npm run check
```

스캐폴드를 바꿨다면 프로젝트를 실제로 만들고 빌드해 봅니다. GitHub 저장소와 서버는 쓰지 않으며, 패키지는 내려받습니다.

```bash
npm run test:local -- --list            # 조합 목록 (NestJS, axum, Tauri, GPUI)
npm run test:local -- --only axum,gpui  # 생략하면 전체 실행
```

## Workflow

<p align="center">
  <img src="assets/demo.gif" alt="/railcat:init 실행 데모 — idea.md → prd.md → mvp.md 승인 흐름" width="720">
</p>

```text
docs/
├── idea.md        # 문제·타깃·핵심 가설 (status: approved)
├── prd.md         # 요구사항 + 수용 기준
├── PRODUCT.md     # 제품 판단 원칙
├── SECURITY.md    # 지킬 것, 막을 위협, 감수할 위험
├── DESIGN.md      # 디자인 토큰과 규칙 (스캐폴딩 때 작성)
└── mvp.md         # 범위·태스크
.claude/skills/verify  # 앱을 켜서 확인하는 절차
GitHub             # [E-01] 에픽 이슈 + [T-001] 태스크 이슈
apps/frontend      # 스캐폴딩 (선택)
apps/backend
.github/workflows  # CI·배포
```

이후 이슈마다 `/railcat:work #N`으로 시작하고 `/railcat:pr`로 마칩니다. `/railcat:work all`은 의존 이슈가 닫힌 이슈부터 worktree에서 병렬로 구현하고, 별도 리뷰, 실행 검증, CI가 통과하면 머지한 뒤 다음 웨이브로 넘어갑니다. 브랜치 보호에 필수 검사가 등록되어 있어야 합니다(쓸 수 없는 요금제는 예외).

GitHub의 auto-merge는 쓰지 않습니다. CI가 끝날 때까지 에이전트가 기다렸다가 리뷰, 실행 검증, PR 코멘트를 다시 확인하고 직접 머지합니다. 그래서 세션이 먼저 끝나면 PR은 열린 채로 남고, `/railcat:pr`을 다시 실행하면 이어집니다. 마지막 확인과 머지 사이의 몇 초 안에 달린 코멘트는 놓칠 수 있습니다.

## Requirements

| 항목 | 용도 |
|---|---|
| Node.js 22+ | 훅(`guard-bash.mjs`, `session-start.mjs`) 및 `install.mjs` 실행 |
| `gh` CLI + `gh auth login` | 이슈·PR. railcat은 토큰을 받지 않습니다. |
| `bun` ([설치](https://bun.sh/docs/installation)) | `/railcat:scaffold` |
| `cargo`·`rustup` ([설치](https://rustup.rs)) | `/railcat:scaffold`의 axum 백엔드 및 데스크톱 앱(Tauri, GPUI) |
| `cargo`·`rustup`, Docker, `rust-anything` 6.3.0 (설치 전에 물어봅니다) | `/railcat:migrate` |
| Docker + 배포 서버의 self-hosted runner | `/railcat:deploy` |

운영 `.env`는 서버에만 둡니다 (경로는 repo variable `APP_ENV_FILE`). 레포에는 `.env.prod.example`만 커밋합니다.

에이전트는 서버에 접속하지 않습니다. 원하면 로그만 읽을 수 있는 전용 SSH 키를 등록해 `deploy/logs.sh`로 운영 로그를 보게 할 수 있습니다. 비밀번호·토큰·이메일은 서버에서 가리지만 완전하지 않으며, 로그 내용은 사용하는 AI 모델로 전달됩니다. 설정 방법: `skills/railcat-deploy/references/observability.md`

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

- 문서 작성 규칙(`MUST`/`MUST NOT`): `skills/railcat-docs/SKILL.md`, 작성 절차와 독자 테스트: `skills/railcat-docs/references/coauthoring.md`
- `doc-coauthoring` 설치 질문 끄기: `docs: { path: docs, coauthoring: false }`
- 끄기: `/plugin disable railcat` (hook 포함 전체 비활성화)

## License

MIT
