---
name: railcat-deploy
description: Set up and run production deploys for a railcat project — Docker Compose + Nginx on the user's own server via a GitHub Actions self-hosted runner, with health-checked rollback to the previous images. Use when the user runs /railcat:deploy or asks to set up deployment, deploy, check deploy status, or diagnose a failed deploy.
---

# railcat-deploy

Tier 1: a railcat Turborepo monorepo (`apps/frontend` Vite or Next, `apps/backend` NestJS + Prisma) deployed to one Linux server with Docker. Templates live in `../../templates/deploy/` (relative to this SKILL.md).

## Output language

Questions, reports, issue/PR text MUST be Korean. Code, paths, commands stay as-is.

## 0. Secrets (every section)

| Rule | Requirement |
|---|---|
| Production env | Lives only on the server, e.g. `/home/<user>/<app>-prod.env`. The repo has only `.env.prod.example`. |
| Local env | `.env.local`, never committed. |
| Agent | MUST NOT print, log, read back, or ask for secret values or runner registration tokens. Give the user the file path or the terminal command to edit it instead. |

## 1. Pick the mode

| State | Go to |
|---|---|
| `deploy/deploy.sh` missing | section 2 (setup) |
| Setup done, user wants to deploy | section 4 |
| User asks status / why it failed | section 5 |

## 2. Setup — files

1. Preconditions: run through the `railcat-github` flow (issue `[deploy] 배포 설정`, type `chore`, ask first; branch; PR). MUST NOT commit to the default branch.
2. Not a railcat monorepo with both apps → section 6 (Tier 2). Stop here for Tier 1.
3. Ask once (numbered, recommended first):
   1. 배포 방식: `docker-compose` + `self-hosted` runner (권장) / `build` 파일 + Nginx / `docker-compose` + GitHub-hosted + GHCR + SSH (저사양 서버용). Not the first → section 6 (Tier 2), stop here.
   2. 배포 트리거: `on-merge` (main에 merge되면 자동 배포 + `workflow_dispatch` 수동, 권장) / `manual` (`workflow_dispatch`만)
   3. 서버 HTTP 포트: `80` (권장)
4. Run:
   ```bash
   bash <this skill dir>/scripts/scaffold-deploy.sh <on-merge|manual> .
   ```
   It writes `apps/backend/Dockerfile`, `apps/frontend/Dockerfile` (Vite → nginx static on 80, Next → `next start` on 3000), `docker-compose.prod.yml` (nginx, frontend, backend, postgres with volume `pgdata`), `nginx/templates/default.conf.template` (`/api/` → backend, `/` → frontend), `deploy/deploy.sh`, `.github/workflows/deploy.yml`, `.dockerignore`, `.env.prod.example`.
5. Record in `.railcat/config.yaml`: `deploy: { mode: docker-compose, runner: self-hosted, trigger: <on-merge|manual> }`.
6. Optional local check (ask first; needs Docker and ~5 GB free disk):
   ```bash
   cp .env.prod.example /tmp/<app>-prod.env   # the user fills POSTGRES_PASSWORD and DATABASE_URL
   APP_ENV_FILE=/tmp/<app>-prod.env HTTP_PORT=8080 bash deploy/deploy.sh
   ```
   Expect `deploy: healthy on port 8080`. Stop it with `docker compose -f docker-compose.prod.yml down` (never `-v`).
7. Commit `chore: 배포 설정 추가 (#N)` and continue with `/railcat:pr`.

### How `deploy/deploy.sh` works

1. Tags running images `:latest` → `:previous`.
2. `docker compose build` → `up -d --remove-orphans`. A failed build restores the tags and leaves running containers untouched.
3. Health loop (up to 90 s): `GET /` 200 and `GET /api/health` contains `"status":"UP"`.
4. Healthy → removes `:previous` and this project's dangling images. Build cache is kept for fast rebuilds.
5. Unhealthy → prints logs, retags `:previous` → `:latest`, `up -d --no-build`, exits 1.
6. The backend container runs `prisma migrate deploy` before `node dist/main.js`. Rollback does not revert migrations: migrations MUST stay backward compatible with the previous release.

## 3. Setup — server and GitHub (guidance + gated commands)

Tell the user, in Korean, each step and who does it. Steps marked **user** MUST NOT be done by the agent.

1. **user** — Server: Linux with Docker Engine + Compose plugin + `curl`. The runner's OS user MUST be in the `docker` group.
2. **user** — Runner: GitHub repo → Settings → Actions → Runners → New self-hosted runner. Run the shown commands on the server and install it as a service (`sudo ./svc.sh install && sudo ./svc.sh start`). The registration token stays in the user's browser and terminal; MUST NOT ask for it.
3. **user** — Env file: on the server,
   ```bash
   install -m 600 /dev/null /home/<user>/<app>-prod.env && nano /home/<user>/<app>-prod.env
   ```
   Keys from `.env.prod.example`. `DATABASE_URL` host is `db`.
4. Agent, ask first — repo variable (a path, not a secret):
   ```bash
   gh variable set APP_ENV_FILE --body /home/<user>/<app>-prod.env
   gh variable set HTTP_PORT --body 80     # only when not 80
   ```
5. Agent, ask first — environment `production`:
   ```bash
   gh api -X PUT repos/{owner}/{repo}/environments/production
   ```
   Ask once: "배포 전에 승인자를 둘까요?" On yes, with the approver's id from `gh api users/<login> --jq .id`:
   ```bash
   echo '{"reviewers":[{"type":"User","id":<id>}]}' | gh api -X PUT repos/{owner}/{repo}/environments/production --input -
   ```
6. Confirm the runner is online: `gh api repos/{owner}/{repo}/actions/runners --jq '.runners[] | {name,status}'`.

## 4. Deploy

1. `on-merge`: merging to main deploys. Otherwise, ask, then:
   ```bash
   gh workflow run deploy.yml --ref main
   gh run list --workflow deploy.yml --limit 1 --json databaseId --jq '.[0].databaseId'
   gh run watch <id> --exit-status
   ```
2. Approver configured → tell the user to approve in the Actions tab.
3. Report the result: run URL, healthy or rolled back.

## 5. Status and diagnosis

1. `gh run list --workflow deploy.yml --limit 5`
2. Failed run → `gh run view <id> --log-failed`. Classify:

   | Log line | Cause | Fix |
   |---|---|---|
   | `APP_ENV_FILE` / `env file not found` | variable or server file missing | section 3 steps 3–4 |
   | `build failed` | Docker build error | reproduce locally: `docker compose -f docker-compose.prod.yml build` |
   | `health check failed` + `rollback: previous version is healthy` | new release broken, old one serving | fix on a branch, PR, redeploy |
   | `no space left on device` | server disk full | tell the user; suggest `docker builder prune -f` (ask; never volume prune) |
   | job queued forever | runner offline | section 3 step 6 |

3. Container logs on the server (user runs): `docker compose -f docker-compose.prod.yml logs --tail=100 backend`.

## 6. Tier 2 (guidance only)

| Case | Guidance |
|---|---|
| Single-app repo (FE or BE only) | Best-effort: adapt the templates by hand (drop the missing service from compose and nginx). |
| Static FE build + host Nginx | Build with `pnpm build`, rsync `dist/` to the server, serve with the host Nginx. |
| GHCR + SSH | Build and push images in GitHub-hosted CI, `ssh` to the server and `docker compose pull && up -d`. Needs an SSH key secret set by the user. |

## 7. MUST NOT

| Action | Reason |
|---|---|
| `docker volume prune`, `docker system prune --volumes`, `docker compose down -v` | Deletes the database volume |
| Print, read back, or commit secrets / runner tokens | Secrets stay on the server |
| Deploy from a branch other than main | Deploys follow merged code only |
| Edit the server by hand to "fix" a deploy | Fix in the repo, PR, redeploy |
