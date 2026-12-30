import { PathFilter } from './filter';
import { PollingWatcher } from './pollingWatcher';
import { Log, Watcher, WatcherEvents } from './types';
import { startWindowsWatcher } from './windowsWatcher';

export type Mode = 'auto' | 'windows' | 'polling';
export type Backend = 'starting' | 'Windows events' | 'polling' | 'failed';

export interface FolderOptions {
  root: string;
  mode: Mode;
  filter: PathFilter;
  interval: number;
  hotFiles: () => string[];
  isFocused: () => boolean;
  log: Log;
  status: (backend: Backend) => void;
}

/** Runs the best available watcher for one folder, restarting or falling back as needed. */
export class FolderWatcher implements Watcher {
  private active: Watcher | undefined;
  private restarts: number[] = [];
  private disposed = false;

  constructor(private readonly options: FolderOptions, private readonly events: WatcherEvents) {
    void this.start();
  }

  poke(): void {
    if (this.active instanceof PollingWatcher) {
      this.active.poke();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.active?.dispose();
  }

  private async start(): Promise<void> {
    const { root, mode, log, status } = this.options;
    if (mode !== 'polling') {
      status('starting');
      try {
        const watcher = await startWindowsWatcher(root, this.events, (reason) => this.stopped(reason));
        if (this.disposed) {
          watcher.dispose();
          return;
        }
        this.active = watcher;
        log(`Watching ${root} with Windows events.`);
        status('Windows events');
        return;
      } catch (error) {
        log(`Windows watcher unavailable for ${root}: ${error}`);
        if (mode === 'windows') {
          status('failed');
          return;
        }
      }
    }
    this.poll();
  }

  private stopped(reason: string): void {
    if (this.disposed) {
      return;
    }
    this.options.log(`Windows watcher for ${this.options.root} stopped: ${reason}`);
    this.active = undefined;
    this.events.overflow();
    const now = Date.now();
    this.restarts = [...this.restarts.filter((time) => now - time < 60_000), now];
    if (this.restarts.length <= 2) {
      void this.start();
    } else if (this.options.mode === 'auto') {
      this.poll();
    } else {
      this.options.status('failed');
    }
  }

  private poll(): void {
    if (this.disposed) {
      return;
    }
    const { root, filter, interval, hotFiles, isFocused, log, status } = this.options;
    this.active = new PollingWatcher({ root, filter, interval, hotFiles, isFocused, log }, this.events);
    log(`Watching ${root} by polling.`);
    status('polling');
  }
}
