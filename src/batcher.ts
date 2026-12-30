import { Change } from './types';

export interface Batch {
  changes: Change[];
  overflow: boolean;
}

/** Collects bursts of events: flushes after a quiet period, or after `maxWait` if they never stop. */
export class Batcher {
  private changes = new Map<string, Change>();
  private overflowed = false;
  private quiet: NodeJS.Timeout | undefined;
  private deadline: NodeJS.Timeout | undefined;

  constructor(
    private readonly flushed: (batch: Batch) => void,
    private readonly delay = 150,
    private readonly maxWait = 1000,
  ) {}

  add(change: Change): void {
    // Keyed by kind too, so "deleted then re-created" keeps both facts.
    this.changes.set(`${change.kind}:${change.path}`, change);
    this.schedule();
  }

  overflow(): void {
    this.overflowed = true;
    this.schedule();
  }

  dispose(): void {
    clearTimeout(this.quiet);
    clearTimeout(this.deadline);
    this.quiet = this.deadline = undefined;
    this.changes.clear();
  }

  private schedule(): void {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.flush(), this.delay);
    this.deadline ??= setTimeout(() => this.flush(), this.maxWait);
  }

  private flush(): void {
    const batch = { changes: [...this.changes.values()], overflow: this.overflowed };
    this.dispose();
    this.overflowed = false;
    this.flushed(batch);
  }
}
