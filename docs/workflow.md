# 워크플로와 명령

[README로 돌아가기](../README.md)

## Workflow

프로젝트를 시작할 때 적용하는 모드는 [개발자 모드와 비개발자 모드](configuration.md#개발자-모드와-비개발자-모드)에서 확인하세요.

비개발자 모드에서는 먼저 만들 기능과 디자인을 정하고 GitHub 작업에 동의할지 묻습니다. 동의하면 필요한 프로그램과 로그인을 확인한 뒤 저장소를 준비하고 기능을 구현합니다. 다른 AI의 검토와 실행 검증, 자동 검사를 통과한 변경만 완성본에 합칩니다. 다 만들면 이 컴퓨터에서 앱을 여는 방법을 알려줍니다. 인터넷 공개는 이 동의에 포함되지 않습니다.

<p align="center">
  <img src="../assets/demo.gif" alt="/railcat:init 실행 데모: idea.md → prd.md → mvp.md 승인 흐름" width="720">
</p>

개발자 모드에서 `/railcat:init`은 아래 단계를 순서대로 진행하고, 주요 단계에서 승인을 받습니다. 필요한 단계만 따로 실행해도 됩니다.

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

자세한 규칙: [머지 조건](../skills/railcat-github/SKILL.md), [별도 리뷰와 PR 코멘트](../skills/railcat-github/references/review.md), [실행 검증](../skills/railcat/references/verify.md)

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

`investigate`부터 `retro`까지의 명령과 자연어 요청은 같은 플레이북을 읽습니다. 자연어 요청은 `.railcat/config.yaml`이 있는 프로젝트에서 훅이 플레이북으로 안내합니다. 이 파일이 없으면 연결되지 않을 수 있으니 명령을 쓰세요. 개발자 모드에서는 요청하지 않은 push, 이슈, PR은 만들지 않습니다. 비개발자 모드에서는 기록한 동의 범위 안에서만 진행합니다. 원본은 [`playbooks/`](../playbooks), [`principles/`](../principles)이며 `node scripts/generate.mjs`가 명령과 스킬용 사본을 만듭니다.

기획 수준은 `quick`, `standard`, `deep` 중에서 고릅니다. 지정하지 않으면 규모와 위험도로 정하고 개발자 모드에서만 이유를 알려줍니다.

| 수준 | 만드는 문서 |
|---|---|
| `quick` | `docs/prd.md` 하나. 목표, 범위, 성공 조건, 보안, 데이터 처리, 작업 목록을 담습니다 |
| `standard` | 위 "레포에 남는 것"의 문서 |
| `deep` | `standard`에 대안 비교, 단계별 목표, 확장한 위협 모델을 더하고 필요하면 ADR을 씁니다 |

질문은 한 번에 하나씩 권장 답변과 함께 묻고, 구현을 시작할 수 있으면 끝냅니다. 보안과 데이터 처리는 어느 수준에서도 검토합니다. 승인한 문서를 바꾸면 영향을 받는 항목만 다시 승인받습니다. `execution.mode`가 `guided`면 문서마다 승인을 받습니다.

비개발자 모드에서 `guided`면 마지막 문서를 승인받을 때 GitHub 작업 동의도 함께 구합니다. `auto`와 `autopilot`에서는 모든 초안을 검토한 뒤 기획과 GitHub 작업을 한 번에 확인합니다.

개발자 모드에서 `auto`면 요구사항과 범위에서 승인을 받습니다. `autopilot`은 근거가 있는 결정을 기록하고 진행하며, 근거가 없으면 관련 작업을 보류합니다. 기획 승인은 배포나 운영 작업의 승인이 아닙니다.

문서는 맥락 질문, 섹션별 작성, 독자 테스트 순서로 씁니다. 독자 테스트에서는 대화 내용을 모르는 서브에이전트가 문서만 읽고 질문에 답합니다. Anthropic의 [`doc-coauthoring`](https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md) 스킬이 있으면 함께 쓰고, 없어도 같은 순서로 진행합니다. 자세한 절차: [문서 작성 방식](../skills/railcat-docs/references/coauthoring.md)

