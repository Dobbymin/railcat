# 지원 스택과 배포

[README로 돌아가기](../README.md)

## Supported Stacks

| 영역 | 선택지 |
|---|---|
| 프론트엔드 | React + Vite 또는 Next.js, Tailwind v4 + shadcn/ui, 4계층 또는 FSD 구조 |
| 백엔드 | NestJS + Prisma 또는 Rust axum + sqlx, DB는 PostgreSQL |
| 프론트엔드 + 백엔드 | Turborepo 모노레포. 타입은 NestJS면 `packages/shared`로 공유하고, axum이면 OpenAPI에서 생성 |
| 데스크톱 앱 | Tauri v2 또는 GPUI(Rust). 둘 다 axum 서버를 함께 만들 수 있음 |
| 서버 전환 | NestJS 등 Node/TS + PostgreSQL 서버를 axum + sqlx로 전환. [rust-anything](https://github.com/erkamyaman/rust-anything)으로 기록한 원본의 응답, DB 상태와 비교 |

표에 없는 스택은 공식 생성 도구로 만들고 공통 규칙만 더합니다. 어떤 스택이든 빌드하고 실제로 실행한 결과를 PR에 남기며, 실행하지 못하면 `미실행`으로 적고 완료로 보지 않습니다. 레포에 있던 `AGENTS.md`, `CLAUDE.md`, `README.md`, `.gitignore`는 덮어쓰지 않습니다. 이 기능을 끄려면 `.railcat/config.yaml`에 `packs: { scaffold: false }`를 적습니다.

## 스택 추천과 로컬 저장

승인된 아이디어나 PRD에서 공개 화면, 서버에 보관할 데이터, 로그인 필요 여부를 확인해 스택을 추천합니다. 공개 화면이 중요하면 Next.js, 아니면 Vite를 추천합니다. 서버에 보관할 데이터나 로그인이 필요한 프론트엔드 단독 앱은 SQLite를 선택할 수 있습니다.

SQLite 앱은 아이디와 비밀번호 회원가입과 로그인을 선택할 수 있습니다. 비밀번호를 잊으면 되찾을 수 없습니다. 설정과 확인 방법은 [로그인 안내](../skills/railcat-scaffold/references/login.md)를 확인하세요.

SQLite 데이터는 이 컴퓨터에 저장됩니다. SQLite 앱의 배포는 아직 지원하지 않습니다. 배포하려면 호스팅된 PostgreSQL로 옮겨야 합니다. 별도 NestJS 또는 axum 서버는 기존 PostgreSQL을 사용합니다.

## 디자인

`frontend.design: doc`의 기본값은 [getdesign.kr의 토스](https://www.getdesign.kr/services/toss/llms.txt)입니다. 프로젝트의 목적과 대상, 분위기에 맞는 항목도 2~3개 골라 추천 이유를 한 줄씩 설명합니다. 답이 없으면 토스를 씁니다.

기존 `docs/DESIGN.md`는 그대로 둡니다. 새로 작성할 때는 [ko-design-md](https://github.com/CaesiumY/ko-design-md) 원문과 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 라이선스, 가져온 날짜와 바꾼 내용을 적습니다.

두 곳 모두에서 자료를 받지 못하면 나중에 적용할지, 기본 shadcn으로 진행할지 묻습니다. 나중에 적용하면 문서 작성은 미루고 후속 이슈로 남깁니다. 기본 shadcn을 고르면 실제 CSS 값을 문서에 적습니다.

## 배포

배포 방식은 두 가지입니다.

- **서버 배포**: Linux 서버 한 대에 Docker Compose + Nginx + self-hosted runner를 씁니다. NestJS 모노레포, axum 단독, Vite/Next + axum을 지원하며 헬스체크에 실패하면 마지막 정상 이미지로 되돌리고 그 버전이 실제로 동작하는지 확인합니다. 이전 버전과 맞는지 확인하지 않은 DB migration이 있으면 자동으로 되돌리지 않고 멈춥니다. 프론트엔드나 NestJS만 있는 레포는 템플릿을 직접 고쳐야 합니다.
- **데스크톱 앱**: `v*` 태그를 올리면 서명 없는 설치 파일을 GitHub Release 초안에 업로드합니다. 자세한 내용: [데스크톱 릴리스](../skills/railcat-deploy/references/desktop-release.md)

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

끄려면 `packs: { observability: false }`를 적습니다. 이전 버전으로 만든 `deploy/logs.sh`는 허용 여부를 확인하지 않으므로 [다시 만들어야](../skills/railcat-observability/references/logs.md#1-files) 합니다.

