# 설정

[README로 돌아가기](../README.md)

## 개발자 모드와 비개발자 모드

새 프로젝트를 처음 시작할 때 개발 경험을 한 번 묻고 개발자 모드나 비개발자 모드로 정합니다. 선택은 `~/.railcat/config.yaml`의 `audience`에 저장되고 모든 프로젝트에 적용됩니다. 다음 새 프로젝트부터는 다시 묻지 않고 현재 모드와 바꾸는 방법만 한 줄로 알립니다. "개발자 모드로 바꿔줘" 또는 "비개발자 모드로 바꿔줘"라고 말하면 바꿀 수 있습니다. 기존 프로젝트에 저장된 선택이 없으면 묻지 않고 개발자 모드로 진행합니다. 선택을 지우려면 전역 설정에서 `audience` 줄을 삭제하세요. 모드를 바꿔도 리뷰나 배포 승인 기준은 완화되지 않습니다.

비개발자 모드에서는 기획 확인, 가입과 로그인, 공개 배포, 되돌릴 수 없는 작업만 묻습니다. 기획을 정할 때는 누가 어떻게 쓸지 한 번에 하나씩 묻고 답변 예시를 보여줍니다. 필요한 프로그램은 한꺼번에 설치해도 되는지 묻고, 로그인은 사용자가 직접 합니다.

기획과 GitHub 작업에 함께 "네"라고 답하면 비공개 저장소를 만들거나 안내한 기존 저장소를 씁니다. 첫 커밋과 자동 검사 설정부터 이슈, 브랜치, PR까지 railcat이 알아서 처리합니다. 다른 AI가 코드를 검토하고, 검토와 실행 검증, 자동 검사를 통과한 변경만 사람 리뷰 없이 완성본에 합칩니다.

인터넷에 공개하거나 배포가 시작되는 변경을 합칠 때는 따로 묻습니다. 결제, 유료 서비스 이용, 데이터 삭제, 저장소 공개 범위 변경, 기획에 없던 기능도 별도 동의가 필요합니다. 기획에만 동의하면 GitHub 작업은 시작하지 않습니다. "개발자 모드로 바꿔줘"라고 말하면 다음 질문부터 개발자 모드로 돌아갑니다.

## 계정, MCP, 환경 변수

[계정 안내 스킬](../skills/railcat-accounts/SKILL.md)은 필요한 시점에 가입과 연결, 환경 변수 설정을 한 단계씩 안내합니다. "깃허브 가입 도와줘", "MCP 설정해줘", "환경 변수가 뭐야"처럼 요청하세요. 비밀번호나 키 등 비밀값은 채팅에 입력하지 않습니다. Antigravity의 Vercel MCP 로그인과 Windows 실행은 미확인이므로 안내에서 확인 범위를 살펴보세요.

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

프론트엔드 단독 앱에서 데이터를 로컬에 저장하려면 `frontend.db: sqlite-prisma`를 설정합니다. 서버에 저장할 데이터가 없으면 `frontend.db`를 생략합니다. 모노레포와 별도 백엔드에는 적용하지 않습니다. SQLite 앱의 배포는 아직 지원하지 않습니다.

선택 설정인 `execution.mode`, `budget`, `models`, `automation`은 [실행 엔진](engine.md#실행-엔진-선택)과 [기획 수준](workflow.md#commands)에서 설명합니다. `packs`와 `observability`는 [Supported Stacks](stacks-and-deploy.md#supported-stacks)와 [운영 장애](stacks-and-deploy.md#운영-장애)를 확인하세요.

- 외부 위키: `docs.path`에 저장소 밖 경로(`~/vault/my-app`처럼 절대 경로나 `~/`)를 적으면 기획 문서는 그 위치에만 둡니다. 바뀐 문서와 그 문서를 가리키는 링크, 색인 줄만 고칩니다. 위키에 색인 생성기가 있으면 그것을 씁니다. 전체 점검은 "위키 전체 점검해줘"라고 할 때만 하며 결과만 보고합니다.
- 위키에 접근할 수 없으면 문서 작업을 멈추고 이유를 알립니다. 저장소에 대신 쓰지 않으므로 저장하지 못한 내용은 답변에만 남습니다. `docs/PRODUCT.md`, `docs/SECURITY.md`, `docs/DESIGN.md`는 항상 저장소에 둡니다.
- 문서 작성 규칙: [railcat-docs](../skills/railcat-docs/SKILL.md)
- `doc-coauthoring` 설치 질문 끄기: `docs: { path: docs, coauthoring: false }`
- 플러그인 끄기: `/plugin disable railcat` (훅 포함 전체 비활성화)

