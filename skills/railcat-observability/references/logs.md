# Production logs and errors

Lets the agent see what happens in production. Two independent parts:

| Part | Needs | Shows |
|---|---|---|
| Server logs (sections 1–3) | The deploy of `railcat-deploy` sections 2–3 | stdout and stderr of `backend`, `frontend`, `nginx` since the last deploy |
| Sentry (section 4), optional | A free Sentry account | Server errors with stack traces, kept across deploys |

Ask once: "운영 로그를 에이전트가 읽을 수 있게 할까요? 1. 서버 로그만 (가입 없음, 권장) 2. 서버 로그 + Sentry 오류 추적 (무료 계정 필요) 3. 안 함". Before the answer, tell the user that log lines are sent to the AI model they use, including personal data that the app writes to its logs.

The answer is the permission. Write it to `.railcat/config.yaml` in the same PR as the files, only for the parts the user chose: `observability: { production_logs: true, sentry: true }`. It counts once it is on the default branch; `deploy/logs.sh` refuses before that. To take it away, set the value to `false`, or `packs: { observability: false }` in `.railcat/local.yaml` for one computer.

A deploy of another kind has no `deploy/logs.sh`. With `production_logs: true`, read with the log command that the user named in `docs/operations.md`, and with no other.

## 1. Files

Use the `railcat-github` flow (issue, branch, PR), then:

```bash
bash <this skill dir>/scripts/scaffold-logs.sh .
```

It writes `deploy/logs.sh` (runs on the user's computer), `deploy/logs-server.sh` (runs on the server) and a "Production logs" block in `AGENTS.md`. It refuses to overwrite either script.

A `deploy/logs.sh` without the word `production_logs` is from an earlier version and does not check the permission: MUST NOT run it. On a branch, delete both scripts and the `railcat-ops` block in `AGENTS.md`, run the command again, bring back the project's own changes, and ask the question above.

A `deploy/logs-server.sh` that contains `\b` is from v0.14.0 or earlier. On a server with BSD sed (macOS) it leaves passwords and tokens in the output; Linux servers are not affected. On a branch, delete it together with `deploy/logs.sh` and the `railcat-ops` block, run the command again, bring back the project's own changes, and tell the user to repeat section 2, step 2. Until then MUST NOT read logs from a macOS server.

Then check that failures reach the logs at all. NestJS logs unhandled exceptions by itself. axum logs nothing by itself: where an unexpected error becomes a 5xx, log it once with `eprintln!` (method, route template, error; no request body, header or token).

## 2. Log-only SSH key (**user**, about 10 minutes)

The key can only run `deploy/logs-server.sh`: no shell, file copy or port forwarding. The agent MUST NOT do these steps, read the key, or use the user's normal SSH access. `<app>` is the `name:` in `docker-compose.prod.yml`. `<user>` is the server user that runs Docker. If the server cannot be reached over SSH from this computer (e.g. a home server without port forwarding, seen from outside), skip to section 3, "Without SSH".

1. Make the key on the computer where the agent runs:
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/<app>-logs -N "" -C "<app>-logs"
   ```
2. Install the script on the server, owned by root so that the key cannot replace it:
   ```bash
   scp deploy/logs-server.sh <user>@<서버 주소>:<app>-logs.new
   ssh -t <user>@<서버 주소> 'sudo install -o root -g root -m 755 <app>-logs.new /usr/local/bin/<app>-logs && rm <app>-logs.new'
   ```
   Repeat this step whenever `deploy/logs-server.sh` changes. Deploys do not update it.
3. Register the key for that script only. The `restrict,command=` part is what makes it log-only; a line without it gives full access:
   ```bash
   ssh <user>@<서버 주소> 'umask 077; mkdir -p ~/.ssh; printf "\nrestrict,command=\"/usr/local/bin/<app>-logs\" %s\n" "$(cat)" >> ~/.ssh/authorized_keys' < ~/.ssh/<app>-logs.pub
   ```
4. Create `~/.ssh/<app>-logs.conf` on the same computer. A separate file, not `~/.ssh/config`: a key set there for every host would be tried too and give full access.
   ```
   Host <app>-logs
     HostName <서버 주소>
     User <user>
     IdentityFile ~/.ssh/<app>-logs
     IdentitiesOnly yes
   ```
   Add `Port` when the server does not use 22.
5. Check both, after the PR of section 1 is merged:
   ```bash
   bash deploy/logs.sh status                    # MUST list the services
   ssh -F ~/.ssh/<app>-logs.conf <app>-logs id   # MUST print the "usage:" line
   ```
   If the second command prints a user id, the key is not restricted: remove its line from `~/.ssh/authorized_keys` on the server and repeat step 3.

To take the access away, delete that line on the server.

## 3. Read logs

```bash
bash deploy/logs.sh status            # services and their state
bash deploy/logs.sh backend           # last 200 lines
bash deploy/logs.sh backend 1000 2h   # up to 1000 lines (max 2000) of the last 2 hours
```

| Result | Meaning |
|---|---|
| Exit 77 | The project does not allow it: the value is missing on the default branch, turned off here, or origin cannot be reached. Ask the user |
| Exit 78 | `~/.ssh/<app>-logs.conf` or the key is missing here. Cloud and CI agents never have it. |
| Exit 255 | SSH failed: address, key, or host key not accepted yet (the user runs the second command of section 2 step 5 and accepts it) |
| Exit 64 | Wrong arguments |
| Exit 1 | The service has no container, or Docker does not answer |

- Passwords, tokens, cookies and email addresses are masked on the server, best effort. A value that still gets through MUST NOT be repeated. Tell the user which code logs it and offer to fix that.
- The database log is not available, because it can contain row values.
- Report the time, the error, the code location and the likely cause. Fix it through an issue, branch and PR.
- **Without SSH**: give the user the command from `railcat-deploy` section 5 step 3 to run on the server, and ask them to remove personal data before pasting the output.

## 4. Sentry (optional)

Only when the user chose it. Reading needs `sentry: true` on the default branch, also when the MCP server is signed in. This covers server errors; browser errors are not set up. The free plan and its limits: https://sentry.io/pricing/. Check the current SDK docs (context7 or docs.sentry.io) before writing code. Versions tested: `@sentry/nestjs` 11.29, `sentry` crate 0.49.

### Account and DSN

1. **user** — Create an account and one project (platform: NestJS or Rust) at https://sentry.io.
2. **user** — Add the DSN to the server env file (`APP_ENV_FILE`): `SENTRY_DSN=<DSN>`. MUST NOT commit it.
3. Agent — add an empty `SENTRY_DSN=` line to `.env.prod.example`. Do not set it in local or CI environments. Without it the app MUST start normally and send nothing.

### NestJS

1. `bun add @sentry/nestjs` in `apps/backend`.
2. `apps/backend/src/instrument.ts`:
   ```ts
   import * as Sentry from "@sentry/nestjs"

   // Loaded with `node --import` before the app. Without SENTRY_DSN nothing is sent.
   Sentry.init({
     dsn: process.env.SENTRY_DSN,
     enabled: Boolean(process.env.SENTRY_DSN),
     environment: process.env.NODE_ENV,
     // The SDK collects request data by default: keep personal data out.
     dataCollection: {
       userInfo: false,
       cookies: false,
       httpHeaders: false,
       httpBodies: [],
       urlQueryParams: false,
       databaseQueryData: false,
       stackFrameVariables: false,
       queues: false,
     },
   })
   ```
3. `app.module.ts`: add `SentryModule.forRoot()` as the first import and `{ provide: APP_FILTER, useClass: SentryGlobalFilter }` as the first provider (both classes from `@sentry/nestjs/setup`). With an existing catch-all filter, put `@SentryExceptionCaptured()` on its `catch()` instead.
4. `apps/backend/Dockerfile`: `node dist/main.js` → `node --import ./dist/instrument.js dist/main.js`.

### axum

1. Workspace dependency, used in `apps/backend`. The default features need OpenSSL, which the image does not have:
   ```toml
   sentry = { version = "0.49", default-features = false, features = ["backtrace", "contexts", "panic", "reqwest", "rustls", "tower-axum-matched-path"] }
   ```
2. `apps/backend/Dockerfile`, runtime stage. Without this file the server **panics at startup** as soon as `SENTRY_DSN` is set:
   ```dockerfile
   COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
   ```
3. `main.rs`: replace `#[tokio::main]` with a plain `main` that starts Sentry before the runtime and keeps the guard. Move the old body to `async fn run()`:
   ```rust
   fn main() -> Result<(), Box<dyn Error>> {
       // Without SENTRY_DSN nothing is sent.
       let _sentry = env::var("SENTRY_DSN")
           .ok()
           .filter(|dsn| !dsn.is_empty())
           .map(|dsn| {
               sentry::init((
                   dsn,
                   sentry::ClientOptions::new()
                       .maybe_release(sentry::release_name!())
                       .send_default_pii(false)
                       .before_send(|mut event| {
                           // these may hold tokens or personal data
                           if let Some(request) = event.request.as_mut() {
                               request.headers.clear();
                               request.cookies = None;
                               request.data = None;
                               request.query_string = None;
                               if let Some(url) = request.url.as_mut() {
                                   url.set_query(None);
                               }
                           }
                           Some(event)
                       }),
               ))
           });
       tokio::runtime::Builder::new_multi_thread()
           .enable_all()
           .build()?
           .block_on(run())
   }
   ```
4. Add to the router, in this order: `.layer(SentryHttpLayer::new()).layer(NewSentryLayer::<Request<Body>>::new_from_top())` (from `sentry::integrations::tower`).
5. Panics are reported by themselves. A 5xx response is not: call `sentry::capture_error(&error)` next to the log line of section 1.

### Let the agent read the errors

1. **user** — Register the MCP server in the project folder. The default scope is `local`: it is saved in the user's home, not in the repo. Other runtimes: add the same URL to that runtime's own user-level MCP settings.
   ```bash
   claude mcp add --transport http sentry "https://mcp.sentry.dev/mcp/<조직 slug>/<프로젝트 slug>?access=inspect"
   ```
2. **user** — Run `/mcp` in Claude Code, pick `sentry` and sign in. On the approval page keep only the access that reads issues and events (Inspect) and untick the rest.
3. MUST NOT put a Sentry token in `.mcp.json`, `.env*` or a command. Sign-in needs none.
4. Read only. Resolving, assigning or changing anything in Sentry needs the user's request in chat, also when a write tool is available.

### Prove it

After the deploy, ask the user before causing one test error in production, or wait for a real one. Confirm that it appears in Sentry and that the event has no cookie, header, body or query string. Error messages are sent as written, so they MUST NOT contain personal data.
