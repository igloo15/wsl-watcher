import * as vscode from 'vscode';
import { Backend } from './folderWatcher';

export interface FolderStatus {
  name: string;
  backend: Backend;
}

/**
 * Besides showing status, this view tells us whether the Explorer is on screen.
 * The Explorer refresh command also *opens* the Explorer, so it is only run
 * while this view is visible. Otherwise the refresh is held back.
 */
export class StatusView implements vscode.TreeDataProvider<FolderStatus>, vscode.Disposable {
  private folders: FolderStatus[] = [];
  private pending = false;
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly view: vscode.TreeView<FolderStatus>;
  readonly onDidChangeTreeData = this.changed.event;

  constructor() {
    this.view = vscode.window.createTreeView('wslWatcher.status', { treeDataProvider: this });
    this.view.onDidChangeVisibility(() => this.flush());
  }

  set(folders: FolderStatus[]): void {
    this.folders = folders;
    this.changed.fire();
  }

  update(folder: FolderStatus, backend: Backend): void {
    folder.backend = backend;
    this.changed.fire();
  }

  refreshExplorer(): void {
    this.pending = true;
    this.flush();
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
    this.view.dispose();
    this.changed.dispose();
  }

  private flush(): void {
    if (this.pending && this.view.visible) {
      this.pending = false;
      void vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
    }
  }
}
