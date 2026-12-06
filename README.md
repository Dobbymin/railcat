<p align="center">
  <img src="assets/railcat-logo.png" alt="railcat — 기차를 모는 고양이" width="560">
</p>

<p align="center">
  <img src="assets/demo.gif" alt="/railcat:init 실행 데모 — idea.md → prd.md → mvp.md 승인 흐름" width="720">
</p>

<p align="center">
  <b>아이디어 한 줄을 PRD·MVP 문서, GitHub 이슈/PR, 스캐폴딩, 배포까지 한 레일로 잇는 Claude Code 플러그인</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.7.0-orange" alt="version 0.7.0">
  <img src="https://img.shields.io/badge/Claude_Code-plugin-D97757" alt="Claude Code plugin">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

## Why

| railcat 없이 | railcat과 함께 |
|---|---|
| 아이디어가 채팅에 흩어지고 에이전트가 매번 맥락을 다시 묻는다 | `idea.md` → `prd.md` → `mvp.md`가 승인 단계를 거쳐 레포에 남는다 |
| 이슈·브랜치·커밋 규칙이 세션마다 달라진다 | MVP 기준 부모-자식 이슈, `{type}/{N}-{slug}` 브랜치, CI 통과 시 squash merge |
| 스캐폴딩·lint·테스트·배포 설정을 매번 손으로 맞춘다 | 검증된 템플릿(Vite/Next, NestJS, Turborepo, Docker Compose)을 한 번에 생성 |
| 에이전트가 main에 push하거나 DB 볼륨을 지울 수 있다 | `PreToolUse` hook이 위험한 명령을 실행 전에 차단 |

## Quick Start

Claude Code 세션에서 실행합니다 (Claude Code v2.1.275 이상).

```text
/plugin install railcat --marketplace Dobbymin/railcat
```

이전 버전이면 두 단계로 설치합니다.

```text
/plugin marketplace add Dobbymin/railcat
/plugin install railcat@railcat
```

설치 후 바로 시작합니다.

```text
/railcat:init 동네 중고 책 교환 앱
```

## Skills & Commands

| 커맨드 | 이렇게 말해도 발동 | 산출물 |
|---|---|---|
| `/railcat:init [아이디어]` | — | idea → PRD → MVP → 이슈 → 스캐폴딩 → 배포 설정 → 병렬 구현을 순서대로, 단계마다 승인 |
| `/railcat:idea [아이디어]` | "아이디어 정리해줘" | `docs/idea.md` |
| `/railcat:prd` | "PRD 써줘" | `docs/prd.md` |
| `/railcat:mvp` | "MVP 범위 잡아줘" | `docs/mvp.md` |
| `/railcat:issues` | "MVP로 이슈 만들어줘" | MVP 기준 부모-자식 GitHub 이슈 |
| `/railcat:scaffold` | "프론트엔드/백엔드 세팅해줘" | FE: Vite/Next + Tailwind v4 + shadcn/ui, 4계층/FSD · BE: NestJS + PostgreSQL + Prisma · 둘 다: Turborepo(`apps/frontend`, `apps/backend`, `packages/shared`) · lint·test·e2e 설정 |
| `/railcat:work #N` | "#N 작업 시작해줘" | `{type}/{N}-{slug}` 브랜치 → 구현 → diff 검토 → 커밋 |
| `/railcat:work all` | "모든 이슈 병렬로 진행해줘" | 의존 순서대로 이슈마다 worktree 워커가 구현 → PR → 자동 머지 (동시 최대 4) |
| `/railcat:pr` | "PR 올려줘" | PR → 남은 작업 이슈화 → CI 통과 시 squash merge |
| `/railcat:deploy [setup\|run\|status]` | "배포 설정해줘", "배포 상태 봐줘" | Docker Compose + Nginx + self-hosted runner 배포, 헬스체크 실패 시 이전 이미지로 롤백 |

내부 스킬: `railcat-docs`, `railcat-github`, `railcat-scaffold`, `railcat-deploy`. 내부 에이전트: `railcat-worker` (병렬 모드).

## Safety Hooks

`PreToolUse(Bash)` hook이 다음 명령을 차단합니다.

- main에서 commit/push, main 직접 push, force push, `--no-verify`
- `docker volume prune`, `docker system prune --volumes`, `docker compose down -v`

```bash
bash hooks/scripts/guard-bash.test.sh
```

## Workflow

```text
/railcat:init 동네 중고 책 교환 앱
```

```text
docs/
├── idea.md        # 문제·타깃·핵심 가설 (status: approved)
├── prd.md         # 요구사항 + 수용 기준
└── mvp.md         # 범위·태스크
GitHub             # [E-01] 에픽 이슈 + [T-001] 태스크 이슈
apps/frontend      # 스캐폴딩 (선택)
apps/backend
.github/workflows  # CI·배포
```

이후 이슈마다 `/railcat:work #N`으로 시작하고 `/railcat:pr`로 마칩니다. `/railcat:work all`은 의존 이슈가 닫힌 이슈부터 worktree에서 병렬로 구현하고, CI가 통과하면 머지한 뒤 다음 웨이브로 넘어갑니다. 브랜치 보호와 auto-merge가 켜져 있어야 합니다.

## Requirements

| 항목 | 용도 |
|---|---|
| Claude Code | 플러그인 실행 |
| `gh` CLI + `gh auth login` | 이슈·PR. railcat은 토큰을 받지 않습니다. |
| `pnpm` (`corepack enable`) | `/railcat:scaffold` |
| Docker + 배포 서버의 self-hosted runner | `/railcat:deploy` |
| `python3` (권장) | hook의 명령 파싱 |

운영 `.env`는 서버에만 둡니다 (경로는 repo variable `APP_ENV_FILE`). 레포에는 `.env.prod.example`만 커밋합니다.

## Customization

프로젝트의 `.railcat/config.yaml`에 선택을 저장합니다. 없는 값만 질문합니다.

```yaml
version: 1
docs: { path: docs }                                    # Obsidian vault 경로도 가능
repo: { layout: turborepo, packageManager: pnpm }
frontend: { stack: vite-react, css: tailwind-shadcn, design: doc, structure: four-layer }
backend: { stack: nestjs, structure: feature-module, db: postgres-prisma }
github: { autoMerge: true, requiredChecks: [lint, typecheck, test], parallel: 4 }
```

- 문서 작성 규칙(`MUST`/`MUST NOT`): `skills/railcat-docs/SKILL.md`
- 끄기: `/plugin disable railcat` (hook 포함 전체 비활성화)

## License

MIT
