import { promises as fs } from 'fs';
import { PathFilter } from './filter';
import { Log, Watcher, WatcherEvents } from './types';

const CONCURRENCY = 4;
const HOT_INTERVAL = 1000;
const DIRECTORY = 'dir';

export interface PollingOptions {
  root: string;
  filter: PathFilter;
  interval: number;
  /** Relative paths checked often and cheaply between full scans (open files). */
  hotFiles?: () => string[];
  isFocused?: () => boolean;
  log?: Log;
}

type Snapshot = Map<string, string>;

/**
 * Every stat on a Windows drive is a round trip to Windows, so this keeps the
 * load down: excluded folders are never entered, the pause between scans grows
 * with the time a scan takes, and it backs off while the window is unfocused.
 */
export class PollingWatcher implements Watcher {
  private snapshot: Snapshot | undefined;
  private scanTimer: NodeJS.Timeout | undefined;
  private hotTimer: NodeJS.Timeout | undefined;
  private scanning = false;
  private disposed = false;

  constructor(private readonly options: PollingOptions, private readonly events: WatcherEvents) {
    void this.scan();
    this.scheduleHot();
  }

  /** Scan now, e.g. because the window regained focus. */
  poke(): void {
    if (!this.scanning && !this.disposed) {
      clearTimeout(this.scanTimer);
      void this.scan();
    }
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.scanTimer);
    clearTimeout(this.hotTimer);
  }

  private async scan(): Promise<void> {
    this.scanning = true;
    const started = Date.now();
    try {
      const next = await this.walk();
      if (this.disposed) {
        return;
      }
      if (this.snapshot) {
        this.report(this.snapshot, next);
      } else {
        this.options.log?.(`Polling ${next.size} entries; first scan took ${Date.now() - started} ms.`);
      }
      this.snapshot = next;
    } catch (error) {
      this.options.log?.(`Scan failed: ${error}`);
    } finally {
      this.scanning = false;
    }
    if (!this.disposed) {
      const idle = Math.max(this.options.interval, (Date.now() - started) * 4);
      const focused = this.options.isFocused?.() ?? true;
      this.scanTimer = setTimeout(() => void this.scan(), focused ? idle : idle * 5);
    }
  }

  private report(previous: Snapshot, next: Snapshot): void {
    for (const [path, signature] of next) {
      const old = previous.get(path);
      if (old === undefined) {
        this.events.change({ kind: 'created', path });
      } else if (old !== signature) {
        this.events.change({ kind: 'changed', path });
      }
    }
    for (const path of previous.keys()) {
      if (!next.has(path)) {
        this.events.change({ kind: 'deleted', path });
      }
    }
  }

  private async walk(): Promise<Snapshot> {
    const { root, filter } = this.options;
    const found: Snapshot = new Map();
    const queue: (() => Promise<void>)[] = [];

    const addFile = async (path: string) => {
      try {
        const stat = await fs.lstat(`${root}/${path}`);
        found.set(path, `${stat.mtimeMs}:${stat.size}`);
      } catch (error) {
        this.keepOnError(error, path, found);
      }
    };

    const addFolder = async (folder: string) => {
      let entries;
      try {
        entries = await fs.readdir(folder ? `${root}/${folder}` : root, { withFileTypes: true });
      } catch (error) {
        this.keepOnError(error, folder, found);
        return;
      }
      for (const entry of entries) {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.name === '.git') {
          for (const name of ['HEAD', 'index']) {
            queue.push(() => addFile(`${path}/${name}`));
          }
        } else if (filter.classify(path) === 'ignore') {
          continue;
        } else if (entry.isDirectory()) {
          found.set(path, DIRECTORY);
          if (!filter.isPruned(path)) {
            queue.push(() => addFolder(path));
          }
        } else {
          queue.push(() => addFile(path));
        }
      }
    };

    await new Promise<void>((resolve, reject) => {
      let active = 0;
      const pump = () => {
        if (this.disposed) {
          queue.length = 0;
        }
        while (active < CONCURRENCY && queue.length > 0) {
          active++;
          queue.pop()!().then(() => {
            active--;
            pump();
          }, reject);
        }
        if (active === 0 && queue.length === 0) {
          resolve();
        }
      };
      queue.push(() => addFolder(''));
      pump();
    });
    return found;
  }

  /** A transient read error must not look like a mass deletion. */
  private keepOnError(error: unknown, path: string, found: Snapshot): void {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return;
    }
    if (!path) {
      throw error;
    }
    for (const [known, signature] of this.snapshot ?? []) {
      if (known === path || known.startsWith(`${path}/`)) {
        found.set(known, signature);
      }
    }
  }

  private scheduleHot(): void {
    this.hotTimer = setTimeout(async () => {
      if (this.options.isFocused?.() ?? true) {
        for (const path of this.options.hotFiles?.() ?? []) {
          await this.checkHot(path);
        }
      }
      if (!this.disposed) {
        this.scheduleHot();
      }
    }, HOT_INTERVAL);
  }

  private async checkHot(path: string): Promise<void> {
    const old = this.snapshot?.get(path);
    if (old === undefined || this.scanning) {
      return;
    }
    try {
      const stat = await fs.lstat(`${this.options.root}/${path}`);
      const signature = `${stat.mtimeMs}:${stat.size}`;
      if (signature !== old && !this.disposed && !this.scanning) {
        this.snapshot!.set(path, signature);
        this.events.change({ kind: 'changed', path });
      }
    } catch {
      // Deletions are picked up by the next full scan.
    }
  }
}
