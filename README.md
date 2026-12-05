# railcat

아이디어 → PRD → MVP → GitHub 이슈/PR → 스캐폴딩 → 배포를 잇는 Claude Code 플러그인.

## 설치

```text
/plugin install railcat --marketplace Dobbymin/railcat
```

## 커맨드 (v0.6.0 · M6)

| 커맨드 | 산출물 |
|---|---|
| `/railcat:init [아이디어]` | idea → PRD → MVP → 이슈 → 스캐폴딩 → 배포 설정 순차 진행 |
| `/railcat:idea [아이디어]` | `docs/idea.md` |
| `/railcat:prd` | `docs/prd.md` |
| `/railcat:mvp` | `docs/mvp.md` |
| `/railcat:scaffold` | FE: Vite/Next + Tailwind v4 + shadcn/ui, 4계층/FSD · BE: NestJS + PostgreSQL + Prisma · 둘 다: Turborepo(`apps/frontend`, `apps/backend`, `packages/shared`) · lint·test·e2e 설정 |
| `/railcat:issues` | MVP 기준 부모-자식 GitHub 이슈 |
| `/railcat:work #N` | `{type}/{N}-{slug}` 브랜치 → 구현 → 커밋 |
| `/railcat:pr` | PR → 남은 작업 이슈화 → CI 통과 시 squash merge |
| `/railcat:deploy [setup\|run\|status]` | Docker Compose + Nginx + self-hosted runner 배포, 헬스체크 실패 시 이전 이미지로 롤백 |

문서 경로는 `.railcat/config.yaml`의 `docs.path`를 따르며 기본값은 `docs/`입니다.

## 안전 장치 (hook)

`PreToolUse(Bash)` hook이 다음을 차단합니다: main에서 commit/push, main 직접 push, force push, `--no-verify`, `docker volume prune`, `docker system prune --volumes`, `docker compose down -v`.

```bash
bash hooks/scripts/guard-bash.test.sh
```

운영 `.env`는 서버에만 둡니다 (경로는 repo variable `APP_ENV_FILE`). 레포에는 `.env.prod.example`만 커밋합니다.

GitHub 인증은 `gh auth login`으로 직접 진행하세요. railcat은 토큰을 받지 않습니다.
