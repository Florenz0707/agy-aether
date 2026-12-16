import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { hasCode } from '../core/atomic-fs.ts';
import type { WorkerStatus } from '../shared/subagents.ts';

const MAX_LOG_BYTES = 1024 * 1024;
const MAX_PENDING_LINES = 128;
const PID_LIMIT = 0x7fffffff;
type ServerEvent = 'server_start' | 'server_stop' | 'shutdown_timeout';
type WorkerEvent = 'worker_start' | 'worker_spawn' | 'worker_finish';

interface WorkerMetrics {
  sessionId: string;
  kind: 'codex' | 'claude' | 'direct-api';
  childPid: number | null;
  status: WorkerStatus;
  durationMs: number;
  activeWorkers: number;
}

function toMb(bytes: number) {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

async function atomicWrite(path: string, content: Buffer | string, exclusive = false) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
    if (exclusive) await link(temp, path);
    else await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function openRead(path: string) {
  return open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
}

async function readLog(path: string) {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await openRead(path);
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Expected a regular diagnostics file');
    const length = Math.min(stat.size, MAX_LOG_BYTES);
    const start = stat.size - length;
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, start);
    const contents = buffer.subarray(0, bytesRead);
    const newline = contents.indexOf(10);
    const firstLine = start > 0 ? (newline < 0 ? contents.length : newline + 1) : 0;
    return { contents: contents.subarray(firstLine), oversized: start > 0 };
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
    return { contents: Buffer.alloc(0), oversized: false };
  } finally {
    await file?.close();
  }
}

async function createLock(path: string, owner: string) {
  try {
    await atomicWrite(path, owner, true);
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
    throw error;
  }
}

async function staleLock(path: string) {
  const file = await openRead(path);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 10) return false;
    const pid = Number(await file.readFile('utf8'));
    if (!Number.isInteger(pid) || pid < 1 || pid > PID_LIMIT) return false;
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return hasCode(error, 'ESRCH');
    }
  } finally {
    await file.close();
  }
}

async function claimLock(path: string) {
  const owner = String(process.pid);
  if (await createLock(path, owner)) return true;
  try {
    if (!(await staleLock(path))) return false;
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return createLock(path, owner);
    throw error;
  }
  const recovery = path + '.recovery';
  if (!(await createLock(recovery, owner))) return false;
  try {
    try {
      if (!(await staleLock(path))) return false;
      await rm(path);
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
    }
    return await createLock(path, owner);
  } finally {
    await rm(recovery, { force: true });
  }
}

export function createMcpDiagnostics(path: string) {
  const lock = path + '.lock';
  const queue: Buffer[] = [];
  let pending: Promise<void> | undefined;

  async function writeBatch(lines: Buffer[]) {
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      if (!(await claimLock(lock))) return;
      try {
        const { contents, oversized } = await readLog(path);
        let previous: Buffer[] | undefined = oversized ? [contents] : undefined;
        let parts: Buffer[] = oversized ? [] : [contents];
        let size = oversized ? 0 : contents.length;
        for (const line of lines) {
          if (size + line.length > MAX_LOG_BYTES) {
            previous = parts;
            parts = [];
            size = 0;
          }
          parts.push(line);
          size += line.length;
        }
        if (previous) await atomicWrite(path + '.prev', Buffer.concat(previous));
        await atomicWrite(path, Buffer.concat(parts, size));
      } finally {
        await rm(lock, { force: true });
      }
    } catch {
      // Diagnostics remain best-effort when storage is absent or unavailable.
    }
  }

  async function drain() {
    while (queue.length > 0) await writeBatch(queue.splice(0));
  }

  function schedule() {
    pending ??= Promise.resolve()
      .then(drain)
      .finally(() => {
        pending = undefined;
        if (queue.length > 0) schedule();
      });
  }

  function write(event: ServerEvent | WorkerEvent, metrics: object) {
    const line = Buffer.from(
      JSON.stringify({ time: new Date().toISOString(), event, ...metrics }) + '\n',
    );
    if (line.length > MAX_LOG_BYTES) return;
    if (queue.length === MAX_PENDING_LINES) queue.shift();
    queue.push(line);
    schedule();
  }

  function memory() {
    const { rss, external, heapUsed } = process.memoryUsage();
    return { rssMb: toMb(rss), heapUsedMb: toMb(heapUsed), externalMb: toMb(external) };
  }

  return {
    async flush() {
      while (pending) await pending;
    },
    server(event: ServerEvent) {
      write(event, { pid: process.pid, ppid: process.ppid, ...memory() });
    },
    worker(event: WorkerEvent, metrics: WorkerMetrics) {
      const { sessionId, kind, childPid, status, durationMs, activeWorkers } = metrics;
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(sessionId)) return;
      const { rssMb, externalMb } = memory();
      write(event, {
        sessionId,
        kind,
        childPid,
        status,
        durationMs,
        activeWorkers,
        rssMb,
        externalMb,
      });
    },
  };
}
