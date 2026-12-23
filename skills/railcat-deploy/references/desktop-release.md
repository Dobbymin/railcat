# Desktop release (Tauri, GPUI)

Pushing a `v*` tag builds installers on three systems and attaches them to a **draft** GitHub Release. The installers are not signed with a certificate and the app does not update itself. No secrets are needed.

| System | Runner | File |
|---|---|---|
| macOS, Apple silicon only | `macos-latest` | `.dmg`, app signed ad-hoc |
| Windows x64 | `windows-latest` | `-setup.exe` (NSIS) |
| Linux x64, Ubuntu 24.04 or newer | `ubuntu-24.04` | `.deb` |

Intel Macs, AppImage and rpm are not covered.

## Setup

Needs a repo made by `scaffold-tauri.sh` or `scaffold-gpui.sh`. Use the `railcat-github` flow (issue, branch, PR).

```bash
bash <railcat-deploy dir>/scripts/scaffold-desktop-release.sh .
```

It writes `.github/workflows/desktop-release.yml` and refuses to overwrite one. For GPUI it also adds `[package.metadata.packager]` to `apps/desktop/Cargo.toml`, a placeholder icon `apps/desktop/icons/icon.png`, and the `windows_subsystem` attribute to `main.rs`. Tauri files are not changed: `bundle.active` stays `false`, and `--bundles` turns bundling on for the release only.

Before the first release, replace the `com.example.*` identifier (Tauri: `tauri.conf.json`, GPUI: `apps/desktop/Cargo.toml`) and the placeholder icon.

## Server address

Only for an app with a server in `apps/backend/Cargo.toml`. The address is compiled into the installers, so set the repository variable `API_BASE_URL` to the server's HTTP(S) origin, no path or trailing slash, before tagging (ask first):

```bash
gh variable set API_BASE_URL --body https://api.example.com
```

The workflow passes it to the build as `VITE_API_URL` (Tauri) or `API_BASE_URL` (GPUI), and fails before building if it is not such an origin. It is readable inside the app, so it MUST NOT contain a secret. To change it, release a new version. For Tauri it wins over `apps/frontend/.env.production`, and both the UI build and the CSP in `build.rs` get it. Without a server nothing is passed.

## Release

Every step here publishes something: ask the user first.

1. Set `workspace.package.version` in `Cargo.toml`, run `cargo update --workspace`, and merge both `Cargo.toml` and `Cargo.lock` through a PR.
2. On the merged default branch: `git tag v<version> && git push origin v<version>`. The run fails before building if the tag and the version differ.
3. `gh run watch`, then check the draft release and publish it by hand.

A failed build creates no release. To run a tag again after a release was created, delete that draft first.

## First launch (put this in the release notes)

The files are not signed by a registered developer, so the system warns once. Open only files downloaded from your own release page. Do not turn Gatekeeper or SmartScreen off.

| System | What the user sees | How to open |
|---|---|---|
| macOS | An alert that the app cannot be checked for malicious software, with only **Done** or **Move to Trash** | Copy the app to Applications, try to open it and click **Done**, then System Settings → Privacy & Security → **Open Anyway**, and **Open** ([Apple](https://support.apple.com/en-us/102445)) |
| Windows | "Windows protected your PC" (SmartScreen) | **More info** → **Run anyway** |
| Linux | No warning from the package | `sudo apt install ./<file>.deb` |

A managed computer may not allow these. A GPUI app on a Windows PC without the Microsoft Visual C++ Redistributable may not start: install it from Microsoft.

## GPUI packager

GPUI has no bundler. [cargo-packager](https://github.com/crabnebula-dev/cargo-packager) is pinned in the workflow and gives all three installer types with an ad-hoc signature setting. `cargo-bundle` documents its Windows support as experimental, and a hand-made `.app` or archive is not an installer. The workflow compiles the packager on each run, which adds a few minutes.

## Not verified

Run locally on an Apple silicon Mac, for a Tauri + axum app and a GPUI app: the workflow's macOS commands, the `.dmg`, the ad-hoc signature, the app starting, and a tag/version mismatch failing. The Tauri app also reached the configured server address.

Not tried: what the windows look like, the Windows and Linux builds and their installers, the SmartScreen dialog, the Gatekeeper dialog on a downloaded copy, and a real GitHub Actions run. Check the first draft release on each system.
