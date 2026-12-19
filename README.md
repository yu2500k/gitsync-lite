# GitSync Lite

A lightweight Obsidian plugin that syncs your vault with a GitHub repository using your local `git` command.

> **Desktop only.** GitSync Lite runs the `git` CLI, so it works on Windows, macOS, and Linux desktops. It is not available on iOS or Android.

## Features

- **Push** — runs `git add -A`, commits the changes, and runs `git push --force origin <branch>`.
- **Pull** — runs `git fetch origin`, `git reset --hard origin/<branch>`, and `git clean -fd`.
- **Pull and Push buttons** — floating buttons in the lower-right corner, ribbon icons, status bar, and command palette.
- **Repository URL and token fields** — enter the repository URL and a GitHub personal access token directly in the plugin settings, or leave the token empty to use Git Credential Manager.
- **Change summary** — after each Push or Pull, shows the number of changed files and added/removed lines.
- **Ctrl/Cmd+S to Push** — optional (enabled by default).

## Requirements

- Obsidian 1.4.0 or later (desktop).
- `git` installed and available on your `PATH`.
- A GitHub repository to use as the sync target.

## Installation

### Using BRAT

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin in Obsidian.
2. Open BRAT and choose **Add Beta plugin**.
3. Enter `yu2500k/gitsync-lite`.
4. Install and enable **GitSync Lite**.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest release.
2. Copy the three files into `<your-vault>/.obsidian/plugins/gitsync-lite/`.
3. Restart Obsidian (or reload community plugins) and enable **GitSync Lite**.

## Setup

1. Open **Settings → GitSync Lite**.
2. Enter your **Repository URL**, for example `https://github.com/owner/repo`.
3. Optionally enter a **Token (PAT)** with *Contents: Read and write* permission for that repository. If you leave it empty, Git uses Git Credential Manager instead.
4. Set the **Branch** (default `main`).
5. Press **Test** to check the connection.

## Usage

| Action | How to run it |
| --- | --- |
| Push | Click the **Push** floating button, the ribbon icon, or run **GitSync Lite: Push** from the command palette. |
| Pull | Click the **Pull** floating button, the ribbon icon, or run **GitSync Lite: Pull** from the command palette. |
| Full sync | Run **GitSync Lite: 完全同期 (Pull → Push)** from the command palette. |
| Quick push | Press `Ctrl+S` (`Cmd+S` on macOS), if enabled in settings. |

Push runs:

```sh
git add -A
git commit -m "vault update"
git push --force origin main
```

Pull runs:

```sh
git fetch origin
git reset --hard origin/main
git clean -fd
```

## Notes and warnings

- **Pull is destructive.** `git reset --hard` and `git clean -fd` discard local changes and delete untracked files that are not on GitHub. Save your work before pulling.
- The plugin is desktop only (`isDesktopOnly: true`) because it executes the local `git` command.
- The token is stored in the plugin's local `data.json` and is not synchronized.
- Repository credentials are only passed to the individual `git` command and are not written to `.git/config`.

## Development

```sh
npm install
npm run build
npm test
npm run typecheck
```

## License

MIT
