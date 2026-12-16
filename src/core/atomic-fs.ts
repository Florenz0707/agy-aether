import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  watch,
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
  {
    retryDelaysMs = [50, 150, 300],
    statIntervalMs = 3000,
  }: { retryDelaysMs?: readonly number[]; statIntervalMs?: number } = {},
) {
  const directory = dirname(path);
  const name = basename(path);
  let timer: NodeJS.Timeout | undefined;
  let watcher: ReturnType<typeof watch> | undefined;
  let closed = false;
  let parent = signature(directory, true);
  let file = signature(path);

  function signature(entry: string, directoryOnly = false) {
    try {
      const stat = statSync(entry, { throwIfNoEntry: false });
      if (!stat) return undefined;
      return directoryOnly
        ? `${stat.dev}:${stat.ino}`
        : `${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    } catch {
      // A later stat or file event can recover once the path is accessible.
      return undefined;
    }
  }

  function changed() {
    if (closed) return;
    clearTimeout(timer);
    function read(attempt: number) {
      try {
        update();
      } catch (error) {
        if (closed) return;
        const wait = retryDelaysMs[attempt];
        if (wait === undefined) onError(error);
        else timer = setTimeout(read, wait, attempt + 1);
      }
    }
    timer = setTimeout(read, delay, 0);
  }

  function closeWatcher() {
    watcher?.close();
    watcher = undefined;
  }

  function openWatcher() {
    if (parent === undefined || watcher || closed) return;
    try {
      // Watching the directory also observes editor saves that replace the file inode.
      const current = watch(directory, (_, entry) => {
        if (watcher !== current) return;
        if (signature(directory, true) !== parent) {
          check();
          return;
        }
        if (entry && entry !== name) return;
        file = signature(path);
        changed();
      });
      watcher = current;
      current.on('error', () => {
        if (watcher === current) closeWatcher();
      });
    } catch {
      // Stat polling remains active and retries opening the watcher.
    }
  }

  function check() {
    const nextParent = signature(directory, true);
    if (nextParent !== parent) {
      closeWatcher();
      parent = nextParent;
    }
    openWatcher();
    const nextFile = signature(path);
    if (nextFile !== file) {
      file = nextFile;
      changed();
    }
  }

  // Reconcile after opening to cover changes between the initial stat and watcher setup.
  check();
  const interval = setInterval(check, statIntervalMs);
  return () => {
    closed = true;
    clearTimeout(timer);
    clearInterval(interval);
    closeWatcher();
  };
}

export function isSidecar(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
  } catch (error) {
    return !hasCode(error, 'ESRCH');
  }
  if (process.platform === 'win32') return true;
  try {
    const command = execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    // Match the entry script, since another Node program may pass this path as an argument.
    const args = command
      .trim()
      .match(
        /^(?:\/.*\/)?(?:node(?:js|\d+)?|agy-node|Antigravity Helper)(?:\s+--[\w-]+(?:=\S+)?)*\s+(?!-)(.+)$/,
      )?.[1];
    const script = args?.match(/^["']?(.+?\.(?:[cm]?[jt]s))["']?(?:\s|$)/)?.[1];
    return script !== undefined && /(?:^|\/)sidecar\/main\.(?:mjs|ts)$/.test(script);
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
