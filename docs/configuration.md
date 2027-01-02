# 설정

[README로 돌아가기](../README.md)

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

선택 설정인 `execution.mode`, `budget`, `models`, `automation`은 [실행 엔진](engine.md#실행-엔진-선택)과 [기획 수준](workflow.md#commands)에서 설명합니다. `packs`와 `observability`는 [Supported Stacks](stacks-and-deploy.md#supported-stacks)와 [운영 장애](stacks-and-deploy.md#운영-장애)를 확인하세요.

- 외부 위키: `docs.path`에 저장소 밖 경로(`~/vault/my-app`처럼 절대 경로나 `~/`)를 적으면 기획 문서는 그 위치에만 둡니다. 바뀐 문서와 그 문서를 가리키는 링크, 색인 줄만 고칩니다. 위키에 색인 생성기가 있으면 그것을 씁니다. 전체 점검은 "위키 전체 점검해줘"라고 할 때만 하며 결과만 보고합니다.
- 위키에 접근할 수 없으면 문서 작업을 멈추고 이유를 알립니다. 저장소에 대신 쓰지 않으므로 저장하지 못한 내용은 답변에만 남습니다. `docs/PRODUCT.md`, `docs/SECURITY.md`, `docs/DESIGN.md`는 항상 저장소에 둡니다.
- 문서 작성 규칙: [railcat-docs](../skills/railcat-docs/SKILL.md)
- `doc-coauthoring` 설치 질문 끄기: `docs: { path: docs, coauthoring: false }`
- 플러그인 끄기: `/plugin disable railcat` (훅 포함 전체 비활성화)

