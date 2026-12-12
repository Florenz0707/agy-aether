import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  watch,
  watchFile as pollFile,
  unwatchFile,
  writeFileSync,
} from 'node:fs';
import { basename, dirname } from 'node:path';

export function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

export function atomicWrite(path: string, content: string, mode = 0o600, exclusive = false) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, content, { flag: 'wx', mode });
    if (exclusive) linkSync(temp, path);
    else renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function createIfMissing(path: string, content: string) {
  try {
    atomicWrite(path, content, 0o600, true);
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
    throw error;
  }
}

export function watchFile(
  path: string,
  update: () => void,
  onError: (error: unknown) => void,
  delay = 100,
) {
  let timer: NodeJS.Timeout | undefined;
  // Watch the directory so editor saves that replace the inode keep working.
  let watcher: ReturnType<typeof watch> | undefined;
  let closed = false;
  function changed() {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        update();
      } catch (error) {
        onError(error);
      }
    }, delay);
  }
  function fallback() {
    watcher?.close();
    watcher = undefined;
    if (!closed) {
      pollFile(path, { interval: 250 }, changed);
      changed();
    }
  }
  try {
    watcher = watch(dirname(path), (_, name) => {
      if (!name || name === basename(path)) changed();
    });
    watcher.once('error', fallback);
  } catch {
    fallback();
  }
  return () => {
    closed = true;
    clearTimeout(timer);
    if (watcher) watcher.close();
    else unwatchFile(path, changed);
  };
}

function isSidecar(pid: number) {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
  } catch (error) {
    return !hasCode(error, 'ESRCH');
  }
  if (process.platform === 'win32') return true;
  try {
    const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 2000,
    });
    return /(?:^|\/)sidecar\/main\.(?:mjs|ts)["']?(?:\s|$)/.test(command);
  } catch {
    return true;
  }
}

export function acquirePidLock(path: string, active = isSidecar) {
  const owner = String(process.pid);
  if (!createIfMissing(path, owner)) {
    const previous = readFileSync(path, 'utf8');
    const pid = Number(previous);
    if (Number.isSafeInteger(pid) && pid > 0 && active(pid))
      throw new Error('Sidecar already running');
    if (readFileSync(path, 'utf8') !== previous) throw new Error('Sidecar lock changed');
    rmSync(path);
    if (!createIfMissing(path, owner)) throw new Error('Sidecar lock taken');
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      if (readFileSync(path, 'utf8') === owner) rmSync(path);
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
    }
  };
}
