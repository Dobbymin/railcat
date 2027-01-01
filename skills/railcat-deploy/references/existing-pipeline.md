# A project that already deploys

The existing pipeline stays the way to deploy. MUST NOT add Docker Compose next to it, replace it or change its trigger, unless the user asks for a move (then: issue, PR, and the old path stays until the user says the new one is stable).

## 1. Find out

Read the repository and ask only what it does not show. MUST NOT read secret values.

| Item | Where |
|---|---|
| Target and environments | deploy workflows, `vercel.json`, `netlify.toml`, `fly.toml`, `render.yaml`, `wrangler.*`, `Procfile`, Kubernetes or Terraform files; `gh api repos/{owner}/{repo}/deployments --jq '.[:10][] | {environment, sha, creator: .creator.login}'` |
| What starts it | the workflow's `on:`, or the service's own GitHub connection |
| Who approves | `gh api repos/{owner}/{repo}/environments`; `pr.sh deploys` of `railcat-github` tells whether a merge deploys without an approver |
| How to see the result | the run, the service's status command, the health address |
| Main behavior to check | one or two read-only requests or screens that show that the app works |
| Recovery | what the pipeline does by itself when a deploy fails, and the command that returns to the previous version |
| Data | how migrations run, and whether the previous version works after them |

Show the table to the user in Korean. Ask once: "배포가 실패하면 어떤 복구까지 맡길까요? 1. 실패할 때마다 물어보기 (권장) 2. 위의 복구 명령은 묻지 않고 실행". Write the answers, without secrets, to `docs/deploy.md` through an issue and a PR, and `deploy: { mode: existing, trigger: <on-merge|manual> }` to `.railcat/config.yaml`.

Platforms have no tested guide here: say that the result is best-effort, and use the platform's current official documentation for its commands.

## 2. Deploy

SKILL.md section 4, with the project's own command in place of `gh workflow run deploy.yml`. The same approval rules hold. After the deploy passed and the main behavior was checked, later problems belong to `railcat-observability`; the recovery allowed in `docs/deploy.md` is for failed deploys only.

## 3. When it fails

1. Stop: no second deploy, no promotion to the next environment.
2. Read the failed run without application output: start with the failed step (`gh run view <id>`). Its log may hold production logs: without `production_logs: true` (`railcat-observability` section 0) ask the user for the error lines instead. Look at what serves users now: version, health, main behavior.
3. The pipeline recovered by itself → check the result as in step 5.
4. Otherwise recover only with the command in `docs/deploy.md`, and only when the user allowed it there or says yes now. No such command, no earlier version, or a migration ran and nobody can say that the earlier version works with the data → MUST NOT recover. Report and ask.
5. A recovery is finished when the earlier version is the one that serves, its health is good and the main behavior works. Report all three, or what could not be checked. A command that ended without an error is not enough.
