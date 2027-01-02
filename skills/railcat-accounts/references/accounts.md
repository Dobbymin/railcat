# Accounts

Recorded checks 2027-01-02. The user performs every sign-up, consent and login; the agent checks exit codes without reporting account names.

## GitHub

1. User opens https://github.com/signup ([guide](https://docs.github.com/en/get-started/start-your-journey/creating-an-account-on-github)), uses email or Continue with Google / Apple and verifies email during sign-up. Check: user opens https://github.com/settings/emails and sees no Unverified mark on the address. `gh` default scopes cannot verify this. Undo: account settings.
2. Strongly recommend 2FA: user follows https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa/configuring-two-factor-authentication and https://github.com/settings/security; check on that screen. Save recovery codes outside the computer, never in chat or the repository. Undo: security settings.
3. Check `git --version`. Missing: macOS `xcode-select --install` (the user confirms the system window), Windows `winget install --id Git.Git -e --source winget`, other OS https://git-scm.com/install; open a new terminal window and check again.
4. Check `gh --version`. With approval install on macOS using `brew install gh` only when `brew --version` works. Without Homebrew offer https://brew.sh for the user to install, or https://github.com/cli/cli/releases/latest; the official macOS .pkg is not signed, so macOS may warn. Windows `winget install --id GitHub.cli --source winget`, then open a NEW terminal window, not a tab. Other OS https://cli.github.com. Check `gh --version`; undo with the chosen installer's removal procedure. Sources [macOS](https://github.com/cli/cli/blob/trunk/docs/install_macos.md), [Windows](https://github.com/cli/cli/blob/trunk/docs/install_windows.md); Windows commands confirmed in docs only, not run.
5. User runs `gh auth login --web` in their terminal, selects GitHub.com and HTTPS, copies the one-time code from terminal to the browser and approves. Check `gh auth status` by exit code. MUST NOT use `--show-token`. Undo `gh auth logout`.

## Vercel

1. User opens https://vercel.com/signup ([guide](https://vercel.com/docs/accounts)); recommend Continue with GitHub, or email with a six-digit code. Hobby is personal, non-commercial only: ask whether the service makes money and point to https://vercel.com/docs/plans/hobby before terms. Check the signed-in dashboard screen; undo in account settings.
2. Check `vercel --version` ([CLI docs](https://vercel.com/docs/cli)). With approval, macOS/Linux `curl -fsSL https://vercel.com/setup.sh | bash`, or `npm i -g vercel` with Node 22 or newer; Windows `npm i -g vercel`. Recommend npm when Node is present as it shows what it installs; undo `npm rm -g vercel`. Check `vercel --version`. `vercel env ... --environment` needs 64.6.0; `vercel env set` needs 69.0.0. Offer an update for older versions, never update silently.
3. User runs `vercel login` and approves in browser. Check `vercel whoami` by exit code without reporting its output. Undo `vercel logout`.
4. Optional [official agent skills](https://vercel.com/docs/agent-resources/skills): user first reads contents with `npx skills add vercel-labs/agent-skills --list`. After approval install `npx skills add vercel-labs/agent-skills --skill deploy-to-vercel` and `npx skills add vercel/vercel --skill vercel-cli`. Check `npx skills list`. Undo `npx skills remove deploy-to-vercel` / `npx skills remove vercel-cli`. This is not consent to deploy.

## Supabase through Vercel Marketplace

Requires a Vercel account and project. The user follows https://supabase.com/docs/guides/integrations/vercel-marketplace, opens https://vercel.com/marketplace/supabase, presses Install, reads and accepts terms, chooses the free plan and a region near the functions (Vercel default iad1), creates a project and connects it to the Vercel project. Billing goes through Vercel; never choose a paid plan for them. Supabase sign-in uses the Vercel account, without a separate password. Connect ONLY Production: default Preview and Development connections would expose live data to previews and local work. Free projects can pause after about a week of low use; an owner resumes them in the dashboard.

Check names only in Vercel project Settings > Environment Variables: `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`, `SUPABASE_URL` and others have Production as the only environment. Moving data and the Data API check are outside this skill. Undo: disconnect the project from the resource in Vercel Storage; data remains. Deleting a Supabase project permanently deletes data and requires a separate yes, never cleanup.

## Troubleshooting

| Symptom | One fix at a time |
|---|---|
| GitHub "This email can't be used" | Other browser, disable extensions, other address, then wait. https://github.com/signup |
| `gh` not found after install | Open a new terminal window. https://cli.github.com |
| `gh auth status` fails after login | Run login again, check GitHub.com and HTTPS. https://cli.github.com |
| npm EACCES | Follow https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally; never use `sudo`. |
| Vercel "The specified token is not valid" | User runs `vercel login` again. https://vercel.com/docs/cli |
