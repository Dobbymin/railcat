
<!-- BEGIN:railcat -->
# Project rules (railcat)

## Commands
| Purpose | Command |
|---|---|
| Lint (incl. layer boundaries) | `bun run lint` |
| Type check | `bun run typecheck` |
| Unit test (Vitest) | `bun run test` |
| Build | `bun run build` |
| E2E smoke (Playwright, CI) | `bun run e2e` |

Done means all five pass. Git `pre-commit` (lefthook) runs oxlint, prettier, typecheck on staged files.

## MUST
- Follow `docs/conventions/architecture.md` (layers, slices, public API) and `docs/conventions/naming.md`.
- Import other slices only through their `index.ts` using the `@/` alias: `@/features/auth`, never `@/features/auth/api/login`.
- Use named exports (`export const LoginForm = () => …`). Only screens `src/{pages,views}/**/*Page.tsx` use `export default function`; Next route files re-export: `export { HomePage as default } from "@/views/home"`.
- Name event props `on` + what happened, handlers `handle` + event, functions with a verb (`docs/conventions/naming.md`).
- Add shadcn components with `bunx shadcn@latest add <name>`; they land in `src/shared/ui/`. Re-export them from `src/shared/ui/index.ts`.
- Put local env values in `.env.local`; add every new key to `.env.example` without its value.

## MUST NOT
- Import an upper layer from a lower layer, or one slice from another slice of the same layer. `bun run lint` fails on it (`no-restricted-imports`, `boundaries:` message).
- Weaken `oxlint.boundaries.js` or disable `no-restricted-imports`, or commit with `--no-verify`.
- Commit `.env.local` or print secret values.
<!-- END:railcat -->
