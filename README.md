# GitSync Lite

Sync an Obsidian vault with a GitHub repository on desktop and mobile using a single personal access token. No git binary, no Node APIs, and no extra sync service — everything goes through Obsidian's `requestUrl` and the GitHub REST API, so it works on iPhone and Android as well.

> The plugin UI is currently in Japanese. An English UI is a planned follow-up.

## Features

- **One-tap save (push)** from the status bar on desktop and a floating button on mobile.
- **Automatic pull** when Obsidian starts and when you return to the app (configurable, 5-second minimum absence, 2-minute cooldown).
- **Minimal traffic**: files are compared by Git blob SHA, so only changed files are downloaded or uploaded.
- **Safe cleanup**: files deleted on GitHub are removed locally only if this device previously synced them.
- **Conflict safe**: a real conflict keeps both versions — the main file plus a `*.conflict-<device>-<timestamp>` copy.
- **Concurrent pushes**: if another device moves the branch, the push is recomputed against the new head and retried.
- **Private repositories** are supported; the token never leaves your device through this plugin.
- **Repository URL setup**: paste `https://github.com/owner/repo` and the owner/repository fields are filled in. The branch is fixed to `main`.

## Installation

### Community plugins

Not listed yet. The repository is prepared for submission to
[obsidian-releases](https://github.com/obsidianmd/obsidian-releases).

### BRAT

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) in Obsidian.
2. Add this repository (`yu2500k/gitsync-lite`).
3. Install and enable **GitSync Lite**.

### Manual

Copy `main.js`, `manifest.json`, and `styles.css` into
`<vault>/.obsidian/plugins/gitsync-lite/` and enable the plugin.

## Setup

1. Create a **private** GitHub repository (for example `obsidian-vault`).
2. Create a **fine-grained personal access token**:
   - Repository access: **Only select repositories** → your vault repository
   - Repository permissions → **Contents: Read and write**
   - Nothing else is required.
3. Enable the plugin, then open **Settings → GitSync Lite**.
4. Paste the repository URL (`https://github.com/<owner>/<repo>`).
5. Paste the token and press **Test**. It verifies read access, write access, and a no-op ref update.
6. Press **Push** (or the save button) to create the initial commit.

A token stays valid until you revoke or expire it, so it only needs to be entered once per device.

## Usage

| Action | Desktop | Mobile |
| --- | --- | --- |
| Pull | Ribbon, command palette, or Shift+click the status bar item | Ribbon or command palette |
| Save (push) | Floating button in the lower right, or the status bar icon | Floating button in the lower right |
| Full sync (pull then push) | Right-click the status bar item, or the command palette | Long-press / context menu on the floating button |

Commands:

- `GitHubから取得 (Pull)`
- `GitHubへ保存 (Push)`
- `GitHubと完全同期 (Pull + Push)`

## Conflicts

Both sides are always preserved.

- **Pull conflict**: the GitHub version becomes the main file; the local version is saved as
  `note.conflict-<device>-<timestamp>.md`.
- **Push conflict**: the local version becomes the main file; the GitHub version is saved as a conflict copy.
- Conflict copies are uploaded on the next save. Review them, merge manually, and delete the ones you no longer need.

## What is synced

- Regular vault files.
- **Not synced**: dot files and dot folders, including `.obsidian` configuration, plugin data, and `.trash`.
- Files matching the exclusion patterns in settings (glob syntax, one per line).

The plugin stores its state, backups, and request log inside
`.obsidian/plugins/gitsync-lite/`, which is never uploaded.

Before overwriting or deleting a file, an optional backup is written to
`.obsidian/plugins/gitsync-lite/backups/<timestamp>/`.

## Network access

This plugin needs network access to sync:

- `https://api.github.com` — reads and writes repository contents using the token you provide.

No other hosts are contacted. The plugin has no telemetry or analytics.

## Security

- The token is stored in the plugin's `data.json` on the device and is excluded from sync.
- The plugin only contacts `https://api.github.com`.
- No telemetry or analytics.
- Recommended: a fine-grained token scoped to the single repository with `Contents: Read and write`.

## Limitations

- The branch is fixed to `main`.
- `.obsidian` configuration is not synced.
- GitHub's 100 MB per-file limit applies; large binaries are not recommended.
- Paths that differ only by case are skipped after the first one (iOS/Windows cannot store both).
- This is not a replacement for a full git client; commits are created through the GitHub API.
- The UI is currently Japanese.

## Development

```sh
npm install
npm test         # vitest: SHA-1, base64, globs, URLs, API, pull/push engines
npm run typecheck
npm run build    # writes main.js/manifest.json/styles.css to the repo root + vault + dist
npm run dev      # watch mode
```

Source layout:

```
src/
  main.ts                plugin lifecycle, settings/state, UI wiring
  settings.ts            settings + defaults
  core/                  base64, SHA-1, path/glob helpers, errors
  github/                GitHub REST client + requestUrl adapter
  sync/                  pull/push engines, state, conflicts, diffing
  fs/                    vault adapter and backups
  ui/                    status button, settings tab
```

`core/`, `github/api.ts`, and `sync/` have no Obsidian imports and are unit tested with Node.

## License

[MIT](LICENSE)
