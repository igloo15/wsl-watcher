import { promises as fs } from 'fs';
import { basename } from 'path';
import * as vscode from 'vscode';
import { Log } from './types';

/** An empty read-only document, used to hide an editor for an instant. */
const BLANK = 'wslwatcher-blank';

/**
 * Reloads open files from disk. A document with unsaved changes is never
 * touched. VS Code can only revert the active editor, so other files are
 * remembered and reloaded when they become active.
 *
 * Two cases are on screen but cannot be reverted, and are refreshed by making
 * VS Code open the editor again, which reads the file:
 * - a split without focus: a blank tab is shown over it for a moment;
 * - a Markdown preview: the file's text editor is opened for a moment.
 */
export class DocumentRefresher implements vscode.Disposable {
  private readonly stale = new Set<string>();
  /** Contents last tried per file, so one that will not update cannot flash forever. */
  private readonly attempted = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly log: Log) {
    this.subscriptions = [
      vscode.workspace.registerTextDocumentContentProvider(BLANK, { provideTextDocumentContent: () => '' }),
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

  /** A stale file, or its preview, may have just come into view. */
  private checkStale(): void {
    for (const document of vscode.workspace.textDocuments) {
      if (this.stale.has(document.uri.toString()) && (previewGroup(document) || editorGroup(document))) {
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
      const config = vscode.workspace.getConfiguration('wslWatcher', document.uri);
      const split = config.get('refreshUnfocusedEditors', true) ? editorGroup(document) : undefined;
      const preview = config.get('refreshPreviews', true) ? previewGroup(document) : undefined;
      if ((split || preview) && !document.isDirty && this.attempted.get(key) !== text) {
        this.attempted.set(key, text);
        if (split) {
          await this.reloadUnfocused(document, split);
        } else {
          await this.reloadBehindPreview(document, preview!);
        }
      }
      return;
    }
    this.stale.delete(key);
    await vscode.commands.executeCommand('workbench.action.files.revert');
  }

  /** Covers the editor with a blank tab and shows it again. Focus, cursor and scroll stay put. */
  private async reloadUnfocused(document: vscode.TextDocument, group: vscode.TabGroup): Promise<void> {
    const column = group.viewColumn;
    const preview = group.activeTab!.isPreview;
    const blank = vscode.Uri.from({ scheme: BLANK, path: 'Reloading' });
    const version = document.version;
    const show = (uri: vscode.Uri, keepPreview: boolean) =>
      vscode.window.showTextDocument(uri, { viewColumn: column, preserveFocus: true, preview: keepPreview });
    try {
      await show(blank, false);
      await show(document.uri, preview);
      await changed(document, version);
    } finally {
      const tab = findTextTab(column, blank);
      if (tab) {
        await vscode.window.tabGroups.close(tab, true);
      }
    }
  }

  /**
   * Opens the text editor in the preview's own group without taking focus, waits
   * for the new contents, then closes it, which brings the preview back.
   */
  private async reloadBehindPreview(document: vscode.TextDocument, group: vscode.TabGroup): Promise<void> {
    const column = group.viewColumn;
    const textTab = () => findTextTab(column, document.uri);
    const existing = textTab();
    if (existing?.isPinned) {
      return; // Closing and reopening would unpin it.
    }

    const version = document.version;
    await vscode.window.showTextDocument(document, { viewColumn: column, preserveFocus: true, preview: false });
    await changed(document, version);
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

/** Waits briefly for VS Code to replace the contents. */
async function changed(document: vscode.TextDocument, version: number): Promise<void> {
  for (let waited = 0; document.version === version && waited < 1000; waited += 25) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function isTextTabFor(tab: vscode.Tab | undefined, uri: vscode.Uri): boolean {
  return tab?.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString();
}

function findTextTab(column: vscode.ViewColumn, uri: vscode.Uri): vscode.Tab | undefined {
  const group = vscode.window.tabGroups.all.find((candidate) => candidate.viewColumn === column);
  return group?.tabs.find((tab) => isTextTabFor(tab, uri));
}

/** A group whose visible tab is the text editor of this document, if any. */
function editorGroup(document: vscode.TextDocument): vscode.TabGroup | undefined {
  return vscode.window.tabGroups.all.find((group) => isTextTabFor(group.activeTab, document.uri));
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
