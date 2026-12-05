---
type: mvp
status: draft
version: 1
related: [<docs>/idea.md, <docs>/prd.md]
updated: YYYY-MM-DD
---

# <서비스 이름> — MVP

## 목표
<MVP로 검증할 가설 한 줄>

## Epic 목록
| Epic | 설명 | PRD 요구사항 | priority |
|---|---|---|---|
| E-01 | | FR-001 | HIGH |

## Task 의존 그래프
```mermaid
flowchart LR
  T-001 --> T-002
```

## Task
### T-001 <제목>
| 항목 | 값 |
|---|---|
| Epic | E-01 |
| 의존 | 없음 |
| PRD | FR-001 |
| 관련 경로 | `src/...` |
| type | feat |
| priority | HIGH |

작업 범위:
- MUST:
- MUST NOT:

완료 조건:
- [ ] <검증 가능한 조건>
- [ ] `<실행 커맨드>` 통과

## 범위 밖
| 항목 | 제외 이유 |
|---|---|
