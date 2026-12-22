
<!-- BEGIN:railcat -->
# Project rules (railcat)

## Commands
| Purpose | Command |
|---|---|
| Lint (incl. module boundaries) | `bun run lint` |
| Type check | `bun run typecheck` |
| Unit test (Vitest, `src/**/*.spec.ts`) | `bun run test` |
| Build | `bun run build` |
| E2E (Vitest + supertest, `test/**/*.e2e-spec.ts`) | `bun run e2e` |
| Prisma client | `bunx prisma generate` (runs on install) |
| Local DB | `docker run -d --name app-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17` |

Done means lint, typecheck, test, build, e2e pass. Git `pre-commit` (lefthook) runs oxlint, prettier, typecheck on staged files.

## MUST
- Follow `docs/conventions/nestjs.md`.
- Create new business features under `src/modules/<domain>/`.
- Relative imports end in `.js` (ESM, `module: nodenext`): `import { X } from "./x.service.js"`.
- Validate every new env var in `src/core/config/env.ts` and add it to `.env.example` without its value.
- Put local env values in `.env.local`.

## MUST NOT
- Import `src/modules/**` from `src/core/**` or `src/common/**`. `bun run lint` fails on it.
- Import another module's repository, controller, or DTO. Use the service it exports via DI.
- Use `forwardRef()`. Break cycles with an orchestration module or `@nestjs/event-emitter`.
- Write business logic or Prisma queries in a controller.
- Weaken the boundaries in `oxlint.config.ts`, commit with `--no-verify`, commit `.env.local`, or print secret values.
<!-- END:railcat -->
