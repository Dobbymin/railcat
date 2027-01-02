# Username and password login

Use `frontend.auth: username-password` with `frontend.db: sqlite-prisma` for a new frontend-only SQLite app. Run `scaffold-frontend.sh <vite|next> <four-layer|fsd> <target> sqlite login`. Existing apps cannot add login automatically.

The template uses Better Auth 1.7 with the username plugin. It generates `/signup`, `/login`, and protected `/memos`; the API provides POST `/api/auth/sign-up`, `/api/auth/sign-in`, `/api/auth/sign-out`, GET `/api/auth/session`, GET/POST `/api/memos`, and PATCH `/api/memos/:id`. The server fills an internal `<uuid>@users.invalid` email, never sends mail or exposes it in responses or screens. Sessions last seven days. Sign-up and sign-in each allow five attempts per 60 seconds, shared by all visitors on this computer.

There is no password recovery: a forgotten password cannot be recovered. The scaffold creates `BETTER_AUTH_SECRET` in `.env.local`; without it the server rejects login requests. Create a new secret on a newly cloned computer. For account, MCP and environment variable guidance, see [railcat-accounts](../../railcat-accounts/SKILL.md).

Verify sign-up, sign-out and sign-in, then create a memo, restart and confirm it remains. Confirm a second user cannot see the first user's memo. Use the separate verification database in [verify.md](verify.md).

Before hosting, configure trusted IP headers, `BETTER_AUTH_URL`, and a secure secret; review the shared rate limit. SQLite deployment is not yet supported. Switching back to a template without login does not delete existing account data.
