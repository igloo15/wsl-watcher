# WSL Watcher

[![CI](https://github.com/igloo15/wsl-watcher/actions/workflows/ci.yml/badge.svg)](https://github.com/igloo15/wsl-watcher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/igloo15/wsl-watcher)](https://github.com/igloo15/wsl-watcher/releases/latest)
[![VS Marketplace](https://vsmarketplacebadges.dev/version-short/igloo15.wsl-watcher.svg)](https://marketplace.visualstudio.com/items?itemName=igloo15.wsl-watcher)
[![License: MIT](https://img.shields.io/github/license/igloo15/wsl-watcher)](LICENSE)

A VS Code extension for working on folders that live on Windows drives (`/mnt/c/...`, `/mnt/d/...`) from WSL2, where VS Code does not notice file changes.

When files change it:

- refreshes the Explorer when files are added, removed or renamed
- reloads open files that have no unsaved changes
- refreshes Source Control

Folders inside the Linux filesystem are left to VS Code.

![Files created, edited and renamed from a terminal showing up in VS Code](images/demo.gif)

Documentation: <https://igloo15.github.io/wsl-watcher/>

## Install

Open the Extensions view in a VS Code window connected to WSL, search for **WSL Watcher** and select **Install in WSL**. You can also find it on the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=igloo15.wsl-watcher).

To install by hand instead, download the `.vsix` from the [latest release](https://github.com/igloo15/wsl-watcher/releases/latest) and run:

```sh
code --install-extension wsl-watcher-<version>.vsix
```

## How changes are detected

| Method | When | Cost |
| --- | --- | --- |
| Windows events | Default. A small PowerShell process on the Windows side uses `FileSystemWatcher`. | Nothing while idle; changes show up almost at once. |
| Polling | If PowerShell cannot be run from WSL, or `wslWatcher.mode` is `polling`. | Each scan reads every watched file. Scans are spaced further apart for large folders and while the window is unfocused. Open files are checked every second. |

The status section in the Explorer shows which one is in use. Click it for the log.

The status bar shows **WSL Watcher** while running, or **File tree out of date** when there are changes the Explorer has not picked up yet. Click it to open and refresh the Explorer.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `wslWatcher.enabled` | `true` | Turn the extension off. |
| `wslWatcher.mode` | `auto` | `auto`, `windows` or `polling`. |
| `wslWatcher.exclude` | `{"**/node_modules/**": true}` | Extra glob patterns to ignore, on top of `files.watcherExclude`. |
| `wslWatcher.pollingInterval` | `2000` | Minimum milliseconds between polling scans. |
| `wslWatcher.refreshUnfocusedEditors` | `true` | Update files in a split without focus. |
| `wslWatcher.notifyTools` | `false` | Let dev servers and test watchers in WSL see changes. See below. |
| `wslWatcher.refreshPreviews` | `true` | Update Markdown previews. The file's text editor flashes briefly while this happens. |

## Dev servers and test watchers

Everything above updates VS Code only. Programs such as Vite, webpack, nodemon or a test watcher ask Linux to tell them about changes, and on Windows drives they hear nothing, even for edits made inside WSL. Turn on `wslWatcher.notifyTools` to fix that. The extension then:

1. keeps a lightweight hold on every folder that is not excluded, so that Linux does not forget the watches set on it
2. after a change, sets the file's owner to what it already is, which raises a Linux file event without altering the file

Things to know:

- **Restart tools that were already running** when you turned it on, or when the VS Code window reloaded.
- It works only while VS Code is open on the folder.
- Some changes are still missed. Edits made from WSL inside a newly created folder can go unnoticed until the tool restarts, nodemon can miss renames made in Windows, and `tsc --watch` can miss files added, deleted or renamed in Windows.
- It does not help VS Code's own file watcher.

## Limitations

- **Keep the WSL Watcher section expanded.** VS Code's refresh command also opens the Explorer, and extensions cannot ask whether the Explorer is on screen. The extension uses its own section in the Explorer to tell, so that it never pulls you away from Search or Source Control. The section is expanded for you the first time you open a workspace. **If you collapse it, the file tree stops refreshing** until you expand it again or click the status bar item. Open files and Source Control keep updating.
- **Background tabs reload when you select them.** A file in a split without focus updates right away: a blank tab appears over it for an instant.
- **Markdown previews flash when they update.** VS Code cannot reload a file behind a preview, so its text editor is opened for a fraction of a second.
- **Unsaved files are never reloaded.** VS Code reports the conflict when you save.
- **Other tools are not fixed by default.** See [Dev servers and test watchers](#dev-servers-and-test-watchers).

## Performance

Measured on folders of 1,000, 5,000 and 20,000 small files (20 per folder) on the `C:` drive, using WSL2 (kernel 6.18) on Windows with an AMD Ryzen 9 5950X. Your numbers will depend on the machine, the disk and any antivirus. Changes were made from inside WSL, and the times do not include VS Code redrawing.

### Windows events (default)

| | 1,000 files | 5,000 files | 20,000 files |
| --- | --- | --- | --- |
| Watcher startup | 0.33 s | 0.33 s | 0.36 s |
| Time to detect a change (median) | 3 ms | 3 ms | 3 ms |

- **Idle:** no measurable CPU in the PowerShell process over a minute. It uses about 66 MB of private memory (about 78 MB working set) at every size.
- **Bursts:** 1,000 files created in about 3 s were all reported, within 10 ms of the last write.
- The extension then waits for 150 ms of quiet (1 s at most) so that a burst causes one refresh.

### Polling (fallback)

| | 1,000 files | 5,000 files | 20,000 files |
| --- | --- | --- | --- |
| One full scan | 0.2 s | 1.0 s | 4.2 s |
| CPU while idle (share of one core) | 7% | 16% | 17% |
| Time to detect a change in an open file (median) | 0.4 s | 0.5 s | 0.7 s |
| Time to detect any other change (median) | 1.8 s | 4.7 s | 20 s |

Polling was measured with the window focused; it scans a fifth as often when unfocused. CPU is that of the Linux process only, not the work Windows does to answer it. Excluding large folders makes scans shorter.

### `notifyTools`

| | 1,000 files | 5,000 files | 20,000 files |
| --- | --- | --- | --- |
| Folders held | 54 | 264 | 1,051 |
| Time to hold them at startup | 0.03 s | 0.13 s | 0.51 s |

Notifying tools about changed files took about 2 ms for 1 file, 40 ms for 100 and 0.4 to 0.5 s for 1,000. Idle CPU was negligible.

## Development

```sh
npm install
npm test      # the Windows watcher test runs only in WSL, from a Windows drive
```

Press <kbd>F5</kbd> to run the extension in a new VS Code window.

To release, push a tag. A tag like `1.2.3` creates a GitHub release and publishes that version to the Marketplace:

```sh
git tag 0.2.0
git push origin 0.2.0
```
