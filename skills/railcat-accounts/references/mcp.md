# MCP

An MCP server is a connector that lets an AI tool read current documents or a service with the user's permission. context7 supplies current library docs; Vercel MCP looks up projects and deployments. Neither is needed to start. Connected servers can read or change what the signed-in account can. Add only official addresses. Never default to the `add-mcp -y` all-tools installer: it changes every detected tool at once.

## Before changing

List first. If the same name exists, do not add it again; show its address and ask if different. `agy mcp add` overwrites an entry with the same name. Check the official pages in the table before giving any command or screen.

Back up an existing config before the first change outside any repository, readable by the user only. Files can contain tokens: never print or commit them. macOS, with Claude Code's file as the example:

```sh
backup=~/.railcat/backups/mcp-$(date +%Y%m%d-%H%M%S)
mkdir -p "$backup" && chmod 700 "$backup"
cp -p ~/.claude.json "$backup/" && chmod 600 "$backup"/.claude.json
```

Windows PowerShell, in a folder only this account can open:

```powershell
$backup = Join-Path $HOME ('.railcat\backups\mcp-' + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Force $backup | Out-Null
icacls $backup /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"
Copy-Item -LiteralPath (Join-Path $HOME '.claude.json') -Destination $backup
```

Files under the home folder (on Windows `$HOME\...`, `-LiteralPath` does not expand `~`): Claude Code `~/.claude.json` (user and local scope), Codex `~/.codex/config.toml`, Antigravity `~/.gemini/config/mcp_config.json`. Undo using remove commands, not a whole-file restore: configs also contain unrelated state. Backup is only for a damaged file.

## Vercel MCP

Vercel's own page, with its address, supported clients and terms: https://vercel.com/docs/agent-resources/vercel-mcp

| Tool and official page | List, add, login, check and undo |
|---|---|
| [Claude Code](https://code.claude.com/docs/en/mcp) | `claude mcp list`, details `claude mcp get <name>`. Add `claude mcp add --scope user --transport http vercel https://mcp.vercel.com`; without user scope only this folder. User logs in with `claude mcp login vercel` or session `/mcp`. Done when list says `✔ Connected`; `! Needs authentication` needs login; `⏸ Pending approval` means run `claude` in that folder and approve. Undo `claude mcp logout vercel`, then `claude mcp remove vercel --scope user`. |
| [Codex](https://learn.chatgpt.com/docs/extend/mcp) | `codex mcp list`, details `codex mcp get <name>`. Add `codex mcp add vercel --url https://mcp.vercel.com`: tell the user it opens a browser for sign-in immediately. Login again `codex mcp login vercel`. Auth must not be `Not logged in`; session `/mcp`. Start a new session. Undo `codex mcp logout vercel`, then `codex mcp remove vercel`. |
| [Antigravity](https://antigravity.google/docs/mcp) | `agy mcp list`; add `agy mcp add vercel https://mcp.vercel.com` (options before name; writes `~/.gemini/config/mcp_config.json`). No `agy mcp login`: in CLI `/mcp`, choose `[Auth Needed]`, Enter, Authenticate; in app Plugins > Installed > MCP Servers > Authenticate. `enabled` alone proves nothing; done when `/mcp` shows `✓` and `[Authed]`. Undo Sign Out there, then `agy mcp remove vercel`. Vercel support is 미확인: its supported client list does not name Antigravity; if refused, remove the entry and use `vercel` instead. |

## context7

https://mcp.context7.com/mcp needs no account. The RailCat plugin already supplies it in Claude Code and Codex (confirmed in empty Codex 0.180.0); list first and add nothing there. Antigravity plugin availability is 미확인: if missing, `agy mcp add context7 https://mcp.context7.com/mcp`. Codex `Not logged in` is fine here; done means a real documentation question receives an answer from context7. Undo with that tool's remove command.

At the limit prefer sign-in to a key, remote https://mcp.context7.com/mcp/oauth: Claude `claude mcp add --scope user --transport http context7-login https://mcp.context7.com/mcp/oauth` then login; Codex `codex mcp add context7-login --url https://mcp.context7.com/mcp/oauth`; Antigravity `agy mcp add context7-login https://mcp.context7.com/mcp/oauth` then `/mcp`. Sign-in combinations confirmed in documents only, not run. Check an actual documentation question; undo logout and remove as above for `context7-login`.

Only if sign-in is impossible, the user creates a key at https://context7.com/dashboard?tab=settings, shown once, and sets `CONTEXT7_API_KEY` as an environment variable outside the repository. Codex add uses `--bearer-token-env-var CONTEXT7_API_KEY`; Claude Code uses a header value `'Bearer ${CONTEXT7_API_KEY}'`, single quoted so the shell keeps the text. Antigravity has no documented variable reference, so use sign-in only. MUST NOT use `--api-key <key>` or literal `--header "Authorization: Bearer <key>"`: shell history retains them. [Official client docs](https://context7.com/docs/resources/all-clients).

After approval, with the variable already set, Codex: `codex mcp add context7-key --url https://mcp.context7.com/mcp --bearer-token-env-var CONTEXT7_API_KEY`. Claude Code: `claude mcp add --scope user --transport http context7-key https://mcp.context7.com/mcp --header 'Authorization: Bearer ${CONTEXT7_API_KEY}'`. Check with a real documentation question; undo by removing `context7-key` and revoking the key at the service.

## Troubleshooting

| Symptom | One fix at a time |
|---|---|
| Needs authentication | User completes login. https://code.claude.com/docs/en/mcp |
| Failed to connect | Check network, address typo, then service status. https://www.vercel-status.com for Vercel, https://vercel.com/docs/agent-resources/vercel-mcp |
| Pending approval | Run `claude` in that folder and approve. https://code.claude.com/docs/en/mcp |
| Same name in two scopes | Inspect each scope, ask which to retain. https://code.claude.com/docs/en/mcp |
| Browser does not open | `claude mcp login` or `codex mcp login` with `--no-browser`; address and code stay in user's terminal. https://learn.chatgpt.com/docs/extend/mcp |
| Tools not visible | Start a new session. https://learn.chatgpt.com/docs/extend/mcp |
| context7 too many requests | Use the sign-in procedure above. https://context7.com/docs/resources/all-clients |

## Confirmation on 2027-01-02

| Scope | Result |
|---|---|
| context7 add/list/remove in empty configs on macOS | Run with Claude Code 2.1.345, Codex 0.180.0, Antigravity 1.6.7 |
| Vercel MCP sign-in on all three; Windows | 미확인, not run |
| Cursor, Gemini CLI, Hermes | 미확인, follow their own docs |
