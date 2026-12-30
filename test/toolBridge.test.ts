import assert from 'node:assert/strict';
import { promises as fs, watch } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PathFilter } from '../src/filter';
import { ToolBridge } from '../src/toolBridge';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('holds folders, follows changes, and pokes without altering files', { skip: process.platform !== 'linux' }, async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'wslw-'));
  await fs.mkdir(join(root, 'src', 'deep'), { recursive: true });
  await fs.mkdir(join(root, 'node_modules', 'pkg'), { recursive: true });
  await fs.writeFile(join(root, 'src', 'a.txt'), 'a');
  const bridge = new ToolBridge(root, new PathFilter(root, ['**/node_modules/**']), () => {});
  const events: string[] = [];
  const watcher = watch(join(root, 'src'), (_, name) => events.push(String(name)));
  try {
    await bridge.ready();
    assert.equal(bridge.size, 3); // root, src, src/deep

    const before = await fs.stat(join(root, 'src', 'a.txt'));
    bridge.update(['src/a.txt']);
    await bridge.ready();
    await sleep(100);
    assert.deepEqual([...new Set(events)], ['a.txt']);
    assert.equal((await fs.stat(join(root, 'src', 'a.txt'))).mtimeMs, before.mtimeMs);

    events.length = 0;
    bridge.update(['src/a.txt']);
    await bridge.ready();
    await sleep(100);
    assert.equal(events.length, 0, 'an unchanged file is not poked twice');

    await fs.mkdir(join(root, 'src', 'new', 'inner'), { recursive: true });
    bridge.update(['src/new']);
    await bridge.ready();
    assert.equal(bridge.size, 5);

    await fs.rename(join(root, 'src', 'new'), join(root, 'src', 'moved'));
    bridge.update(['src/new', 'src/moved']);
    await bridge.ready();
    assert.equal(bridge.size, 5);

    await fs.rm(join(root, 'src', 'moved'), { recursive: true });
    bridge.update(['src/moved']);
    await bridge.ready();
    assert.equal(bridge.size, 3);
  } finally {
    watcher.close();
    bridge.dispose();
    await fs.rm(root, { recursive: true, force: true });
  }
});
