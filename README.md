# railcat

아이디어 → PRD → MVP → GitHub 이슈/PR → 스캐폴딩 → 배포를 잇는 Claude Code 플러그인.

## 설치

```text
/plugin install railcat --marketplace Dobbymin/railcat
```

## 커맨드 (v0.1.0 · M1)

| 커맨드 | 산출물 |
|---|---|
| `/railcat:init [아이디어]` | idea → PRD → MVP 순차 진행 |
| `/railcat:idea [아이디어]` | `docs/idea.md` |
| `/railcat:prd` | `docs/prd.md` |
| `/railcat:mvp` | `docs/mvp.md` |

문서 경로는 `.railcat/config.yaml`의 `docs.path`를 따르며 기본값은 `docs/`입니다.
