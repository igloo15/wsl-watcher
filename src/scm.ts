import * as vscode from 'vscode';
import { Log } from './types';

interface Repository {
  rootUri: vscode.Uri;
  status(): Promise<void>;
}

const MIN_GAP = 2000;

/**
 * Asks the built-in Git extension to re-read status. Uses its API rather than
 * the `git.refresh` command, which prompts when there are several repositories.
 */
export class SourceControlRefresher implements vscode.Disposable {
  private timer: NodeJS.Timeout | undefined;
  private lastRun = 0;
  private running = false;

  constructor(private readonly log: Log) {}

  /** `git status` may rewrite the index, which must not trigger another refresh. */
  isOwnIndexWrite(): boolean {
    return this.running || Date.now() - this.lastRun < MIN_GAP;
  }

  request(): void {
    this.timer ??= setTimeout(() => void this.run(), Math.max(0, this.lastRun + MIN_GAP - Date.now()));
  }

  dispose(): void {
    clearTimeout(this.timer);
  }

  private async run(): Promise<void> {
    this.running = true;
    try {
      const git = vscode.extensions.getExtension('vscode.git');
      if (git?.isActive && git.exports.enabled) {
        const repositories: Repository[] = git.exports.getAPI(1).repositories;
        await Promise.all(repositories.map((repository) => repository.status()));
      }
    } catch (error) {
      this.log(`Source Control refresh failed: ${error}`);
    } finally {
      this.running = false;
      this.lastRun = Date.now();
      this.timer = undefined;
    }
  }
}
