export type ChangeKind = 'created' | 'deleted' | 'changed';

export interface Change {
  kind: ChangeKind;
  /** Path relative to the watched root, using forward slashes. */
  path: string;
}

export interface WatcherEvents {
  change(change: Change): void;
  /** Events were lost; everything may be stale. */
  overflow(): void;
}

export interface Watcher {
  dispose(): void;
}

export type Log = (message: string) => void;
