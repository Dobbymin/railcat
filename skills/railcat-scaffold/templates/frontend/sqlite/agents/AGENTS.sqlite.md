<!-- BEGIN:railcat-sqlite -->
# SQLite rules (railcat)

## Commands
| Purpose | Command |
|---|---|
| Apply migrations and run locally | `bun run dev` |
| Apply migrations and serve the build | `bun run start` |
| Create a migration | `bun run db:migrate --name <name>` |
| Lint (incl. DB checks) | `bun run lint` |

## MUST
- Follow `docs/conventions/database.md`. Use only portable types.
- Keep server code in `server/`. Route handlers call it through relative imports.
- Keep secrets on the server. Create a new migration for every schema change.

## MUST NOT
- Import server code from `src/` or a client component.
- Prefix secrets with `VITE_` or `NEXT_PUBLIC_`.
- Commit data from `data/`. Keep only `data/.gitkeep` in Git.
- Edit an applied migration.
<!-- END:railcat-sqlite -->
