# WSL Watcher

A VS Code extension for working on folders that live on Windows drives (`/mnt/c/...`, `/mnt/d/...`) from WSL2, where VS Code does not notice file changes.

When files change it:

- refreshes the Explorer when files are added, removed or renamed
- reloads open files that have no unsaved changes
- refreshes Source Control

Folders inside the Linux filesystem are left to VS Code.

![Files created, edited and renamed from a terminal showing up in VS Code](images/demo.gif)

Documentation: <https://igloo15.github.io/wsl-watcher/>

## Install

Open the Extensions view in a VS Code window connected to WSL, search for **WSL Watcher** and select **Install in WSL**.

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
| `wslWatcher.refreshPreviews` | `true` | Update Markdown previews. The file's text editor flashes briefly while this happens. |

## Limitations

- **Keep the WSL Watcher section expanded.** VS Code's refresh command also opens the Explorer, and extensions cannot ask whether the Explorer is on screen. The extension uses its own section in the Explorer to tell, so that it never pulls you away from Search or Source Control. The section is expanded for you the first time you open a workspace. **If you collapse it, the file tree stops refreshing** until you expand it again or click the status bar item. Open files and Source Control keep updating.
- **Background tabs reload when you select them.** A file in a split without focus updates right away: a blank tab appears over it for an instant.
- **Markdown previews flash when they update.** VS Code cannot reload a file behind a preview, so its text editor is opened for a fraction of a second.
- **Unsaved files are never reloaded.** VS Code reports the conflict when you save.
- **Other tools are not fixed.** This updates the VS Code window. Language servers, bundlers and test watchers that rely on Linux file events still will not see changes.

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
