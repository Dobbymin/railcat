
<!-- BEGIN:railcat-guides -->
# Project guides (railcat)

| Before you | Read |
|---|---|
| Decide how a feature should behave | `docs/PRODUCT.md` |
| Change UI | `docs/DESIGN.md` |
| Touch auth, input handling, data access, secrets or dependencies | `docs/SECURITY.md`; without it, 보안 and 데이터 처리 in `prd.md` |
| Open or merge a PR, or push a fix to one | `.claude/skills/verify/SKILL.md`, and follow it (every agent, not only Claude) |

`prd.md` decides what to build; the guides decide how to choose where it is silent. When they conflict, follow `prd.md` and tell the user. An accepted risk in `docs/SECURITY.md` never allows committing secrets or skipping checks.
<!-- END:railcat-guides -->
