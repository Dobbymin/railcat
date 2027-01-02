# SQLite mode

Use only for a frontend-only single-app repo, never a monorepo. Run `scaffold-frontend.sh <vite|next> <four-layer|fsd> <target> sqlite` when `frontend.db` is `sqlite-prisma`.

The mode generates a root `server/` with Prisma 7 and better-sqlite3, Nitro for Vite or route handlers for Next.js, a Memo sample, and `docs/conventions/database.md`. Git ignores `data/app.db`. Lint includes a check for types and queries that differ between SQLite and Postgres.

`bun run dev` and `bun run start` apply migrations. `bun run db:migrate` creates a migration.

For optional username and password login, see [login.md](login.md).

Run the checks in section 4 of SKILL.md. Also POST a memo, stop the server, start it again, and GET the memo to confirm it remains. Use the separate verification database described in [verify.md](verify.md).

Data stays on this computer. Before publishing, move it to a hosted Postgres. The app refuses to run on Vercel until then.
