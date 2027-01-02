# Environment variables

An environment variable is a value the program reads from outside its code, such as an address or key, so it is not in GitHub. Local values go in `.env.local` in the app folder, created by the user in their editor; Next.js and Vite both read it. Public settings are Vercel project > Settings > Environment Variables. [Vercel docs](https://vercel.com/docs/environment-variables), [CLI docs](https://vercel.com/docs/cli/env). Recorded 2027-01-02.

| Vercel environment | Meaning |
|---|---|
| Production | Public site |
| Preview | Test address per branch |
| Development | Pulled to a computer |

Local and public values differ on purpose. Never put the live database address in `.env.local`. Names beginning `NEXT_PUBLIC_` or `VITE_` reach every visitor's browser: never put a key, password or database address there, except values the service calls publishable. Commit `.env.example` with names and empty values only.

## Steps

1. Add ignore rules `.env*` and `!.env.example` if needed, with approval; run `node <this skill dir>/scripts/env-check.mjs [folder]` first and fix its findings. It checks the backup name too if it exists. Never open, print or grep an env file; use this check. It prints no values, and only the names listed in `.env.example`; it counts the rest, so add a missing name to `.env.example` first.
2. User creates `.env.local` in the app folder and types values in their editor; run the check again. For Vercel, user adds name, value, environment and Secret type in project Settings > Environment Variables. Alternatively user runs `vercel env add NAME` in their terminal and answers prompts. MUST NOT use `--value` or `echo value |`.
3. `vercel env list` shows names; MUST NOT use `--json`, which prints readable values. A changed public setting needs a new deployment and separate approval.
4. `vercel env pull` writes Development values to `.env.local` and may overwrite it. Only after the check passes, show this effect and ask. Keep a copy of an existing file as `.env.local.backup` only if the check covers it. Secret values may return as placeholders. Run the check again.

Undo: user deletes a variable in the dashboard or runs `vercel env remove NAME`. Revoke an exposed value at its service first; removal from Git history does not make it secret again. For a tracked env file use `git rm --cached <file>`, commit, and replace every value it contained.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Git에 올라가 있음 or Git 제외 안 됨 | Follow the check's ignore and tracked-file guidance, then check again. https://vercel.com/docs/environment-variables |
| Missing value after pull | Secret values may be placeholders; user checks the dashboard. https://vercel.com/docs/cli/env |
| Public setting unchanged | New deployment requires its own approval. https://vercel.com/docs/environment-variables |
