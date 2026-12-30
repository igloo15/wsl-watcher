import { promises as fs } from 'fs';
import { basename } from 'path';
import * as vscode from 'vscode';
import { Log } from './types';

/**
 * Reloads open files from disk. A document with unsaved changes is never
 * touched. VS Code can only revert the active editor, so other files are
 * remembered and reloaded when they become active.
 *
 * A Markdown preview is not an editor, so a file shown only as a preview would
 * stay stale. For that case its text editor is opened for a moment, which makes
 * VS Code read the file again.
 */
export class DocumentRefresher implements vscode.Disposable {
  private readonly stale = new Set<string>();
  /** Contents last tried per preview, so a file that will not update cannot flash forever. */
  private readonly attempted = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly log: Log) {
    this.subscriptions = [
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor && this.stale.has(editor.document.uri.toString())) {
          this.check(editor.document);
        }
      }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.checkStale()),
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.stale.delete(document.uri.toString());
        this.attempted.delete(document.uri.toString());
      }),
    ];
  }

  check(document: vscode.TextDocument): void {
    this.queue = this.queue
      .then(() => this.refresh(document))
      .catch((error) => this.log(`Could not reload ${document.uri.fsPath}: ${error}`));
  }

  dispose(): void {
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  /** A preview of a stale file may have just come to the front. */
  private checkStale(): void {
    for (const document of vscode.workspace.textDocuments) {
      if (this.stale.has(document.uri.toString()) && previewGroup(document)) {
        this.check(document);
      }
    }
  }

  private async refresh(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    if (document.isClosed || document.isDirty) {
      this.stale.delete(key);
      return;
    }
    let text: string;
    try {
      text = await fs.readFile(document.uri.fsPath, 'utf8');
    } catch {
      return; // Deleted or briefly locked; VS Code keeps the current contents.
    }
    // Skips our own saves and touches that left the contents alone.
    if (text.replace(/^\uFEFF/, '') === document.getText()) {
      this.stale.delete(key);
      return;
    }
    // Re-checked after the await: revert discards whatever is in the active editor.
    if (vscode.window.activeTextEditor?.document !== document || document.isDirty) {
      this.stale.add(key);
      const group = previewGroup(document);
      const enabled = vscode.workspace.getConfiguration('wslWatcher', document.uri).get('refreshPreviews', true);
      if (group && enabled && !document.isDirty && this.attempted.get(key) !== text) {
        this.attempted.set(key, text);
        await this.reloadBehindPreview(document, group);
      }
      return;
    }
    this.stale.delete(key);
    await vscode.commands.executeCommand('workbench.action.files.revert');
  }

  /**
   * Opens the text editor in the preview's own group without taking focus, waits
   * for the new contents, then closes it, which brings the preview back.
   */
  private async reloadBehindPreview(document: vscode.TextDocument, group: vscode.TabGroup): Promise<void> {
    const column = group.viewColumn;
    const textTab = () =>
      vscode.window.tabGroups.all
        .find((candidate) => candidate.viewColumn === column)
        ?.tabs.find(
          (tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === document.uri.toString(),
        );
    const existing = textTab();
    if (existing?.isPinned) {
      return; // Closing and reopening would unpin it.
    }

    const version = document.version;
    await vscode.window.showTextDocument(document, { viewColumn: column, preserveFocus: true, preview: false });
    for (let waited = 0; document.version === version && waited < 1000; waited += 25) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const opened = textTab();
    if (!opened || document.isDirty) {
      return;
    }
    await vscode.window.tabGroups.close(opened, true);
    // The group already had a tab for this file behind the preview; put it back.
    if (existing) {
      await vscode.commands.executeCommand('vscode.open', document.uri, {
        viewColumn: column,
        background: true,
        preview: false,
      });
    }
  }
}

/** The group whose visible tab is a Markdown preview of this document, if any. */
function previewGroup(document: vscode.TextDocument): vscode.TabGroup | undefined {
  const uri = document.uri.toString();
  const name = basename(document.uri.fsPath);
  return vscode.window.tabGroups.all.find((group) => {
    const input = group.activeTab?.input;
    if (input instanceof vscode.TabInputCustom) {
      return input.uri.toString() === uri && /preview/i.test(input.viewType);
    }
    // Preview panels do not say which file they show; only their title does.
    return (
      input instanceof vscode.TabInputWebview &&
      /markdown.*preview/i.test(input.viewType) &&
      group.activeTab!.label.replace(/^\[|\]$/g, '').endsWith(` ${name}`)
    );
  });
}
