import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isWindowsDrive, parseMounts } from '../src/mounts';
import { Change } from '../src/types';
import { startWindowsWatcher } from '../src/windowsWatcher';

// Needs WSL with the repository on a Windows drive; skipped elsewhere, including CI.
const onDrive = process.platform === 'linux' && isWindowsDrive(process.cwd(), parseMounts(readFileSync('/proc/mounts', 'utf8')));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('Windows watcher sees edits from both sides', { skip: !onDrive, timeout: 60_000 }, async () => {
  const root = await fs.mkdtemp(join(process.cwd(), '.watchtest-'));
  const seen = new Set<string>();
  let exited = false;
  const watcher = await startWindowsWatcher(
    root,
    { change: (c: Change) => seen.add(`${c.kind} ${c.path}`), overflow: () => {} },
    () => (exited = true),
  );
  try {
    await fs.writeFile(join(root, 'linux ünï.txt'), 'a');
    execFileSync('cmd.exe', ['/c', 'echo b> windows.txt'], { cwd: root });
    await sleep(1000);
    await fs.rename(join(root, 'windows.txt'), join(root, 'renamed.txt'));
    await sleep(1000);
    for (const expected of ['created linux ünï.txt', 'created windows.txt', 'deleted windows.txt', 'created renamed.txt']) {
      assert.ok(seen.has(expected), `missing "${expected}" in ${[...seen]}`);
    }
    assert.equal(exited, false);
  } finally {
    watcher.dispose();
    await sleep(1500);
    await fs.rm(root, { recursive: true, force: true });
  }
});
