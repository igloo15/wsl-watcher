# Changelog

## 0.3.0

### Added

- `wslWatcher.notifyTools` (off by default): lets dev servers and test watchers running in WSL see file changes.

## 0.2.0

### Added

- A status bar item that shows the watcher is running, and says when the file tree is out of date. Click it to refresh.
- Files shown in a split without focus now update, without moving your cursor or scroll position. Setting: `wslWatcher.refreshUnfocusedEditors`.
- Markdown previews now update. Setting: `wslWatcher.refreshPreviews`.
- An extension icon.

## 0.1.0

First release: watches folders on Windows drives from WSL2 and refreshes the Explorer, open files and Source Control.
