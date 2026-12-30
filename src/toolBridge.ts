import { constants, promises as fs, Stats } from 'fs';
import { FileHandle } from 'fs/promises';
import { PathFilter } from './filter';
import { Log } from './types';

/**
 * Linux flag for a handle that only refers to a folder. Node does not expose it.
 * It matters here: a normal open would stop Windows renaming or deleting the
 * folder's parents, this does not.
 */
const O_PATH = 0o10000000;
const CONCURRENCY = 4;
const MAX_HELD = 20_000;

interface Held {
  handle: FileHandle;
  inode: number;
}

/**
 * Lets other Linux programs (dev servers, test watchers) see file changes on a
 * Windows drive, in two steps:
 *
 * 1. Hold every folder. Linux forgets unused folders on these drives, and file
 *    watches set on a forgotten folder never fire again.
 * 2. "Poke" changed files by setting their owner to what it already is. That
 *    raises a Linux file event without touching contents or modified time, so
 *    that edits made in Windows are noticed too.
 */
export class ToolBridge {
  private readonly held = new Map<string, Held>();
  private readonly poked = new Map<string, string>();
  private queue: Promise<void>;
  private disposed = false;
  private full = false;

  constructor(
    private readonly root: string,
    private readonly filter: PathFilter,
    private readonly log: Log,
  ) {
    const started = Date.now();
    this.queue = this.holdTree('')
      .then(() => log(`Holding ${this.held.size} folders of ${root} for other tools (${Date.now() - started} ms).`))
      .catch((error) => log(`Could not hold folders of ${root}: ${error}`));
  }

  /** Resolves once the work requested so far is done. */
  ready(): Promise<void> {
    return this.queue;
  }

  get size(): number {
    return this.held.size;
  }

  /** Call with the relative paths that were created, changed or deleted. */
  update(paths: string[]): void {
    this.queue = this.queue
      .then(() => this.apply([...new Set(paths)]))
      .catch((error) => this.log(`Could not notify other tools: ${error}`));
  }

  /** Call when events were lost: picks up any folders that were missed. */
  rescan(): void {
    this.queue = this.queue.then(() => this.holdTree('')).catch((error) => this.log(`Rescan failed: ${error}`));
  }

  dispose(): void {
    this.disposed = true;
    for (const { handle } of this.held.values()) {
      void handle.close().catch(() => {});
    }
    this.held.clear();
  }

  private async apply(paths: string[]): Promise<void> {
    const present: { path: string; stat: Stats }[] = [];
    const gone: string[] = [];
    await pool(paths, async (path) => {
      try {
        present.push({ path, stat: await fs.lstat(this.absolute(path)) });
      } catch {
        gone.push(path);
      }
    });

    // Hold new folders before releasing old ones, so a renamed folder is never unheld.
    for (const { path, stat } of present) {
      if (stat.isDirectory() && !this.filter.isPruned(path)) {
        if (this.held.get(path)?.inode !== stat.ino) {
          this.release(path);
          await this.holdTree(path);
        }
      }
    }

    await pool(present, ({ path, stat }) => this.poke(path, stat));

    // Nothing is left to poke for a deleted file, so poke its folder instead.
    const parents = new Set<string>();
    for (const path of gone) {
      this.release(path);
      this.poked.delete(path);
      parents.add(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
    }
    await pool([...parents], async (path) => {
      try {
        await this.poke(path, await fs.lstat(this.absolute(path)));
      } catch {
        // The folder was deleted too; its own parent is poked for that.
      }
    });
  }

  private async poke(path: string, stat: Stats): Promise<void> {
    // Once per version of a file. Should a poke ever be reported back as a
    // change (drives mounted with "metadata" might), this stops it repeating.
    const version = `${stat.mtimeMs}:${stat.size}`;
    if (this.disposed || this.poked.get(path) === version) {
      return;
    }
    this.poked.set(path, version);
    try {
      await fs.lchown(this.absolute(path), stat.uid, stat.gid);
    } catch (error) {
      this.log(`Could not notify tools about ${path}: ${error}`);
    }
  }

  private async holdTree(start: string): Promise<void> {
    let level = [start];
    while (level.length > 0 && !this.disposed) {
      const next: string[] = [];
      await pool(level, async (folder) => {
        if (!(await this.hold(folder))) {
          return;
        }
        let entries;
        try {
          entries = await fs.readdir(this.absolute(folder), { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const path = folder ? `${folder}/${entry.name}` : entry.name;
          if (entry.isDirectory() && this.filter.classify(path) === 'workspace' && !this.filter.isPruned(path)) {
            next.push(path);
          }
        }
      });
      level = next;
    }
  }

  private async hold(folder: string): Promise<boolean> {
    if (this.held.has(folder)) {
      return true;
    }
    if (this.held.size >= MAX_HELD) {
      this.reportFull(`the limit of ${MAX_HELD} folders was reached`);
      return false;
    }
    try {
      const handle = await fs.open(this.absolute(folder), O_PATH | constants.O_DIRECTORY);
      const { ino } = await handle.stat();
      if (this.disposed) {
        await handle.close();
        return false;
      }
      this.held.set(folder, { handle, inode: ino });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EMFILE') {
        this.reportFull('too many files are open');
      }
      return false;
    }
  }

  private release(folder: string): void {
    for (const [path, { handle }] of this.held) {
      if (path === folder || path.startsWith(`${folder}/`)) {
        this.held.delete(path);
        void handle.close().catch(() => {});
      }
    }
  }

  private reportFull(reason: string): void {
    if (!this.full) {
      this.full = true;
      this.log(`Not all folders are held, because ${reason}. Exclude large folders with wslWatcher.exclude.`);
    }
  }

  private absolute(path: string): string {
    return path ? `${this.root}/${path}` : this.root;
  }
}

async function pool<T>(items: T[], work: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < items.length) {
        await work(items[next++]);
      }
    }),
  );
}
