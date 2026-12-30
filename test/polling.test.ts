import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PathFilter } from '../src/filter';
import { PollingWatcher } from '../src/pollingWatcher';
import { Change } from '../src/types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('reports creations, edits and deletions, skipping excluded folders', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'wslw-'));
  await fs.mkdir(join(root, 'node_modules'));
  await fs.writeFile(join(root, 'edit.txt'), 'a');
  await fs.writeFile(join(root, 'remove.txt'), 'a');
  const seen: string[] = [];
  const watcher = new PollingWatcher(
    { root, filter: new PathFilter(root, ['**/node_modules/**']), interval: 50 },
    { change: (c: Change) => seen.push(`${c.kind} ${c.path}`), overflow: () => {} },
  );
  try {
    await sleep(200);
    await fs.appendFile(join(root, 'edit.txt'), 'more');
    await fs.unlink(join(root, 'remove.txt'));
    await fs.writeFile(join(root, 'new.txt'), 'a');
    await fs.writeFile(join(root, 'node_modules', 'ignored.js'), 'a');
    await sleep(400);
    assert.deepEqual(seen.sort(), ['changed edit.txt', 'created new.txt', 'deleted remove.txt']);
  } finally {
    watcher.dispose();
    await fs.rm(root, { recursive: true, force: true });
  }
});
