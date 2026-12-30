import * as vscode from 'vscode';
import { Backend } from './folderWatcher';

export interface FolderStatus {
  name: string;
  backend: Backend;
}

/**
 * Besides showing status, this view tells us whether the Explorer is on screen.
 * The Explorer refresh command also *opens* the Explorer, so it is only run
 * while this view is visible. Otherwise the refresh is held back, and the status
 * bar says the tree is out of date.
 */
export class StatusView implements vscode.TreeDataProvider<FolderStatus>, vscode.Disposable {
  private folders: FolderStatus[] = [];
  private pending = false;
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly view: vscode.TreeView<FolderStatus>;
  private readonly bar = vscode.window.createStatusBarItem('wslWatcher.status', vscode.StatusBarAlignment.Left);
  readonly onDidChangeTreeData = this.changed.event;

  constructor() {
    this.view = vscode.window.createTreeView('wslWatcher.status', { treeDataProvider: this });
    this.view.onDidChangeVisibility(() => this.flush());
    this.bar.name = 'WSL Watcher';
    this.bar.command = 'wslWatcher.refreshTree';
  }

  set(folders: FolderStatus[]): void {
    this.folders = folders;
    this.changed.fire();
    this.render();
  }

  update(folder: FolderStatus, backend: Backend): void {
    folder.backend = backend;
    this.changed.fire();
    this.render();
  }

  refreshExplorer(): void {
    this.pending = true;
    this.flush();
  }

  /** Asked for by the user, so opening the Explorer is fine. */
  async refreshNow(): Promise<void> {
    this.pending = true;
    try {
      await this.reveal(); // Expands the section, so later changes show up too.
    } catch {
      // The refresh below still works.
    }
    this.pending = false;
    this.render();
    await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
  }

  /** VS Code starts contributed sections collapsed; this expands ours without taking focus. */
  async reveal(): Promise<boolean> {
    const [first] = this.folders;
    if (!first) {
      return false;
    }
    await this.view.reveal(first, { select: false, focus: false });
    return true;
  }

  /** Required by `reveal`. */
  getParent(): undefined {
    return undefined;
  }

  getTreeItem(folder: FolderStatus): vscode.TreeItem {
    const item = new vscode.TreeItem(folder.name);
    item.description = folder.backend;
    item.iconPath = new vscode.ThemeIcon(folder.backend === 'failed' ? 'warning' : 'eye');
    item.command = { command: 'wslWatcher.showLog', title: 'Show Log' };
    return item;
  }

  getChildren(element?: FolderStatus): FolderStatus[] {
    return element ? [] : this.folders;
  }

  dispose(): void {
    this.bar.dispose();
    this.view.dispose();
    this.changed.dispose();
  }

  private flush(): void {
    if (this.pending && this.view.visible) {
      this.pending = false;
      void vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
    }
    this.render();
  }

  private render(): void {
    if (this.folders.length === 0) {
      this.bar.hide();
      return;
    }
    const failed = this.folders.some((folder) => folder.backend === 'failed');
    this.bar.text = failed
      ? '$(warning) WSL Watcher'
      : this.pending
        ? '$(sync) File tree out of date'
        : '$(eye) WSL Watcher';
    this.bar.tooltip = [
      ...this.folders.map((folder) => `${folder.name}: ${folder.backend}`),
      this.pending ? 'Click to refresh the Explorer.' : 'Click to show and refresh the Explorer.',
    ].join('\n');
    this.bar.show();
  }
}
