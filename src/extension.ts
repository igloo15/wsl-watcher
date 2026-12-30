import { promises as fs } from 'fs';
import * as vscode from 'vscode';
import { Batch, Batcher } from './batcher';
import { DocumentRefresher } from './documents';
import { PathFilter } from './filter';
import { FolderWatcher, Mode } from './folderWatcher';
import { isWindowsDrive, parseMounts } from './mounts';
import { SourceControlRefresher } from './scm';
import { FolderStatus, StatusView } from './statusView';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('WSL Watcher');
  const log = (message: string) => output.appendLine(`${new Date().toLocaleTimeString()} ${message}`);
  const documents = new DocumentRefresher(log);
  const sourceControl = new SourceControlRefresher(log);
  const view = new StatusView();
  let running: { folder: FolderWatcher; batcher: Batcher }[] = [];
  let generation = 0;

  const stop = () => {
    for (const { folder, batcher } of running) {
      folder.dispose();
      batcher.dispose();
    }
    running = [];
  };

  const watch = (folder: vscode.WorkspaceFolder, realRoot: string, status: FolderStatus) => {
    const config = vscode.workspace.getConfiguration('wslWatcher', folder.uri);
    const excludes = {
      ...vscode.workspace.getConfiguration('files', folder.uri).get<Record<string, boolean>>('watcherExclude'),
      ...config.get<Record<string, boolean>>('exclude'),
    };
    const filter = new PathFilter(realRoot, Object.keys(excludes).filter((pattern) => excludes[pattern]));
    const prefix = `${folder.uri.fsPath.replace(/\/$/, '')}/`;

    /** Open documents inside this folder, keyed by path relative to it. */
    const openDocuments = () =>
      new Map(
        vscode.workspace.textDocuments
          .filter((document) => document.uri.scheme === folder.uri.scheme && document.uri.fsPath.startsWith(prefix))
          .map((document) => [document.uri.fsPath.slice(prefix.length), document]),
      );

    const apply = ({ changes, overflow }: Batch) => {
      const open = openDocuments();
      let explorer = overflow;
      let git = overflow;
      if (overflow) {
        open.forEach((document) => documents.check(document));
      }
      for (const { kind, path } of changes) {
        const type = filter.classify(path);
        if (type === 'git') {
          git ||= !(path.endsWith('.git/index') && sourceControl.isOwnIndexWrite());
        } else if (type === 'workspace') {
          git = true;
          explorer ||= kind !== 'changed';
          const document = open.get(path);
          if (document) {
            documents.check(document);
          } else if (kind === 'created') {
            // Windows reports only the folder when one is renamed or moved into
            // place, so recheck any open files inside it.
            for (const [openPath, inside] of open) {
              if (openPath.startsWith(`${path}/`)) {
                documents.check(inside);
              }
            }
          }
        }
      }
      if (explorer) {
        view.refreshExplorer();
      }
      if (git) {
        sourceControl.request();
      }
    };

    const batcher = new Batcher(apply);
    const watcher = new FolderWatcher(
      {
        root: realRoot,
        mode: config.get<Mode>('mode', 'auto'),
        filter,
        interval: config.get<number>('pollingInterval', 2000),
        hotFiles: () => [...openDocuments().keys()],
        isFocused: () => vscode.window.state.focused,
        log,
        status: (backend) => view.update(status, backend),
      },
      {
        // Ignored paths are dropped here so that a busy excluded folder cannot keep delaying a batch.
        change: (change) => filter.classify(change.path) !== 'ignore' && batcher.add(change),
        overflow: () => batcher.overflow(),
      },
    );
    running.push({ folder: watcher, batcher });
  };

  const restart = async () => {
    const current = ++generation;
    stop();
    const found: { folder: vscode.WorkspaceFolder; realRoot: string }[] = [];
    if (vscode.workspace.getConfiguration('wslWatcher').get('enabled', true)) {
      const mounts = parseMounts(await fs.readFile('/proc/mounts', 'utf8').catch(() => ''));
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        if (folder.uri.scheme !== 'file' && folder.uri.scheme !== 'vscode-remote') {
          continue;
        }
        const realRoot = await fs.realpath(folder.uri.fsPath).catch(() => folder.uri.fsPath);
        if (isWindowsDrive(realRoot, mounts)) {
          found.push({ folder, realRoot });
        } else {
          log(`${folder.uri.fsPath} is not on a Windows drive; VS Code watches it itself.`);
        }
      }
    }
    if (current !== generation) {
      return; // A newer restart took over while we were waiting.
    }
    await vscode.commands.executeCommand('setContext', 'wslWatcher.active', found.length > 0);
    if (current !== generation) {
      return;
    }
    const statuses = found.map(({ folder }): FolderStatus => ({ name: folder.name, backend: 'starting' }));
    view.set(statuses);
    found.forEach(({ folder, realRoot }, index) => watch(folder, realRoot, statuses[index]));

    // Explorer refresh depends on the section being expanded. Do this once per
    // workspace, so that collapsing it afterwards is respected.
    if (found.length > 0 && !context.workspaceState.get('statusRevealed')) {
      try {
        if (await view.reveal()) {
          await context.workspaceState.update('statusRevealed', true);
        }
      } catch (error) {
        log(`Could not expand the WSL Watcher section: ${error}`);
      }
    }
  };

  context.subscriptions.push(
    output,
    documents,
    sourceControl,
    view,
    { dispose: () => (generation++, stop()) },
    vscode.commands.registerCommand('wslWatcher.restart', restart),
    vscode.commands.registerCommand('wslWatcher.showLog', () => output.show()),
    vscode.commands.registerCommand('wslWatcher.refreshTree', () => view.refreshNow()),
    vscode.workspace.onDidChangeWorkspaceFolders(restart),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('wslWatcher') || event.affectsConfiguration('files.watcherExclude')) {
        void restart();
      }
    }),
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) {
        running.forEach(({ folder }) => folder.poke());
      }
    }),
  );

  await restart();
}
