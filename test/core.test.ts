import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Batch, Batcher } from '../src/batcher';
import { PathFilter } from '../src/filter';
import { isWindowsDrive, parseMounts } from '../src/mounts';
import { Change } from '../src/types';
import { handleLine } from '../src/windowsWatcher';

const filter = new PathFilter('/mnt/d/app', ['**/node_modules/**', '.git/objects/**', 'dist', '**/*.{log,tmp}', '/mnt/d/app/secret/**']);

test('excludes folder contents but not the folder itself for /** patterns', () => {
  assert.equal(filter.isExcluded('node_modules'), false);
  assert.equal(filter.isExcluded('a/node_modules/x/y.js'), true);
  assert.equal(filter.isPruned('a/node_modules'), true);
  assert.equal(filter.isPruned('src'), false);
});

test('handles plain, brace and absolute patterns', () => {
  assert.equal(filter.isExcluded('dist/main.js'), true);
  assert.equal(filter.isExcluded('src/dist.ts'), false);
  assert.equal(filter.isExcluded('a/b.log'), true);
  assert.equal(filter.isExcluded('b.tmp'), true);
  assert.equal(filter.isExcluded('secret/key'), true);
});

test('separates git metadata', () => {
  assert.equal(filter.classify('.git/HEAD'), 'git');
  assert.equal(filter.classify('sub/.git/refs/heads/main'), 'git');
  assert.equal(filter.classify('.git/index.lock'), 'ignore');
  assert.equal(filter.classify('.git/objects/ab/cd'), 'ignore');
  assert.equal(filter.classify('.gitignore'), 'workspace');
});

test('recognises Windows drive mounts', () => {
  const mounts = parseMounts(
    [
      '/dev/sdd / ext4 rw 0 0',
      'D:\\134 /mnt/d 9p rw,aname=drvfs;path=D:\\;uid=1000 0 0',
      'none /mnt/wsl tmpfs rw 0 0',
    ].join('\n'),
  );
  assert.equal(isWindowsDrive('/mnt/d/project', mounts), true);
  assert.equal(isWindowsDrive('/mnt/dx', mounts), false);
  assert.equal(isWindowsDrive('/home/me', mounts), false);
  assert.equal(isWindowsDrive('/mnt/wsl/x', mounts), false);
});

test('parses the Windows watcher protocol', () => {
  const changes: Change[] = [];
  let lost = 0;
  const events = { change: (c: Change) => changes.push(c), overflow: () => lost++ };
  assert.equal(handleLine('R', events), true);
  for (const line of ['C\tsrc\\a.ts', 'D\tb', 'M\tc d.txt', 'O', 'P', 'garbage']) {
    handleLine(line, events);
  }
  assert.deepEqual(changes, [
    { kind: 'created', path: 'src/a.ts' },
    { kind: 'deleted', path: 'b' },
    { kind: 'changed', path: 'c d.txt' },
  ]);
  assert.equal(lost, 1);
});

test('batches and de-duplicates bursts', async () => {
  const batches: Batch[] = [];
  const batcher = new Batcher((batch) => batches.push(batch), 20, 200);
  batcher.add({ kind: 'changed', path: 'a' });
  batcher.add({ kind: 'changed', path: 'a' });
  batcher.add({ kind: 'created', path: 'b' });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(batches.length, 1);
  assert.equal(batches[0].changes.length, 2);
});
