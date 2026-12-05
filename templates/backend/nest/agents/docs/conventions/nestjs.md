---
type: convention
status: approved
version: 1
related: [eslint.boundaries.js]
updated: YYYY-MM-DD
---

# NestJS architecture (기능·모듈 구조)

```text
src/
├── main.ts            # bootstrap, global prefix /api
├── app.module.ts      # root module assembly
├── core/              # app-wide infra, initialized once (config, database, logger)
├── common/            # domain-free: decorators, filters, guards, interceptors, pipes, utils
├── integrations/      # (optional) external API clients: payment, S3, mail, LLM
└── modules/<domain>/  # business domains
test/                  # E2E only
```

Folders are created when first needed. MUST NOT create empty folders in advance.

## Dependency rules
| From | May import |
|---|---|
| `modules/<a>` | `core`, `common`, `integrations`, files of `modules/<a>`, `*.module.ts` / `*.service.ts` of other modules |
| `integrations/<x>` | `core`, `common`, files of `integrations/<x>` |
| `core` | `core`, `common` |
| `common` | `common` |

Enforced by `eslint.boundaries.js` (`pnpm lint`).

## Responsibilities
| Unit | MUST | MUST NOT |
|---|---|---|
| Controller | Parse request, validate, return response | Business logic, Prisma calls |
| Service | Business logic, transaction boundary | HTTP concerns |
| Repository (`<domain>.repository.ts`) | Long or reused Prisma queries | — create only when a service's queries get long |
| Module | List providers; `exports` only the services other modules may use | Export repositories |

## Files in a module
| File | When |
|---|---|
| `<domain>.module.ts`, `.controller.ts`, `.service.ts` | Always |
| `<domain>.service.spec.ts` | Next to the file it tests |
| `<domain>.dto.ts` | 1–2 DTOs |
| `dto/<name>.dto.ts` | 3 or more DTOs |
| `<domain>.repository.ts` | Queries become long |

## Cross-module use
1. Module B lists the service in `exports`.
2. Module A adds B to `imports` and injects the service.
3. Circular need → move shared logic to an orchestration module or emit an event. `forwardRef()` is forbidden.

## Monorepo
Request/response DTO types and validation schemas shared with the frontend live in `packages/shared`; `modules/<domain>/` reuses or extends them.
