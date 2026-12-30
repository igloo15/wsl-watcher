import { ChildProcessWithoutNullStreams, execFile, spawn } from 'child_process';
import { existsSync } from 'fs';
import { dirname, isAbsolute } from 'path';
import { StringDecoder } from 'string_decoder';
import { promisify } from 'util';
import { Watcher, WatcherEvents } from './types';
import { WINDOWS_SCRIPT } from './windowsScript';

const READY_TIMEOUT = 20_000;

/** Parses one protocol line. Returns true for the "ready" message. */
export function handleLine(line: string, events: WatcherEvents): boolean {
  if (line === 'R') {
    return true;
  }
  if (line === 'O') {
    events.overflow();
  } else if (line[1] === '\t') {
    const kind = line[0] === 'C' ? 'created' : line[0] === 'D' ? 'deleted' : line[0] === 'M' ? 'changed' : undefined;
    if (kind) {
      events.change({ kind, path: line.slice(2).replace(/\\/g, '/') });
    }
  }
  return false;
}

function findPowerShell(): string {
  // PATH may not include Windows folders (appendWindowsPath=false in wsl.conf).
  const known = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
  return existsSync(known) ? known : 'powershell.exe';
}

/**
 * Watches through Windows' own change notifications, which cost nothing while
 * idle. Rejects if the watcher cannot be started; calls `onExit` if it stops
 * later on its own.
 */
export async function startWindowsWatcher(root: string, events: WatcherEvents, onExit: (reason: string) => void): Promise<Watcher> {
  const { stdout } = await promisify(execFile)('wslpath', ['-w', root]);
  const windowsRoot = stdout.trim();
  if (!/^[A-Za-z]:\\/.test(windowsRoot)) {
    throw new Error(`${root} is not on a Windows drive letter (${windowsRoot})`);
  }

  const powershell = findPowerShell();
  const child: ChildProcessWithoutNullStreams = spawn(
    powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64')],
    {
      // Not the watched folder: a Windows process locks its working directory.
      cwd: isAbsolute(powershell) ? dirname(powershell) : '/',
      env: {
        ...process.env,
        WSL_WATCHER_ROOT: windowsRoot,
        WSLENV: [process.env.WSLENV, 'WSL_WATCHER_ROOT'].filter(Boolean).join(':'),
      },
    },
  );

  let disposed = false;
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    child.stdin.end();
    const kill = setTimeout(() => child.kill(), 5000);
    child.once('exit', () => clearTimeout(kill));
  };

  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let pending = '';
    let errors = '';
    let ready = false;
    let finished = false;

    const timeout = setTimeout(() => finish('timed out waiting for PowerShell'), READY_TIMEOUT);
    const finish = (reason: string) => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timeout);
      const expected = disposed;
      dispose();
      if (!ready) {
        reject(new Error(`${reason} ${errors.trim().slice(0, 2000)}`.trim()));
      } else if (!expected) {
        onExit(reason);
      }
    };

    child.stdout.on('data', (data: Buffer) => {
      const lines = (pending + decoder.write(data)).split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        if (!disposed && handleLine(line.replace(/\r$/, ''), events)) {
          ready = true;
          clearTimeout(timeout);
          resolve({ dispose });
        }
      }
    });
    child.stderr.on('data', (data: Buffer) => (errors = (errors + data).slice(-4000)));
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(error.message));
    child.on('close', (code) => finish(`PowerShell exited with code ${code}`));
  });
}
