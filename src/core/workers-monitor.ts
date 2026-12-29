import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  watch,
} from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord, type PushEvent } from '../shared/protocol.ts';
import {
  isSubagentUsage,
  isWorkerProgressEvent,
  MAX_WORKER_PROGRESS_EVENTS,
  MAX_WORKER_SUMMARIES,
  REASONING_EFFORTS,
  redactSensitiveText,
  sanitizeWorkerPhase,
  sanitizeWorkerProgressSummary,
  sanitizeWorkerActivity,
  SUBAGENT_PERMISSIONS,
  WORKER_HEARTBEAT_INTERVAL_MS,
  type WorkerSummary,
} from '../shared/subagents.ts';
import { isConversationId } from '../shared/telemetry.ts';
import { acquirePidLock, atomicWrite, createIfMissing, hasCode } from './atomic-fs.ts';

export interface StoredWorker extends WorkerSummary {
  sessionId: string;
  runId: string;
  pid?: number;
  ownerPid?: number | null;
  childPid?: number | null;
  childIdentity?: string;
  error: string | null;
  durationMs: number;
}

const statuses = ['queued', 'running', 'completed', 'failed', 'aborted', 'timeout'];
const scanIntervalMs = WORKER_HEARTBEAT_INTERVAL_MS;
const timeoutGraceMs = 15_000;
const maxRecordBytes = 8 * 1024 * 1024;

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validPid(value: unknown): value is number {
  return count(value) && value > 0;
}

function optionalPid(value: unknown) {
  return value === undefined || value === null || validPid(value);
}

function active(worker: WorkerSummary) {
  return worker.status === 'queued' || worker.status === 'running';
}

function signal(pid: number, kind: NodeJS.Signals | 0) {
  try {
    process.kill(pid, kind);
    return true;
  } catch (error) {
    if (hasCode(error, 'ESRCH')) return false;
    if (hasCode(error, 'EPERM')) return kind === 0;
    throw error;
  }
}

function pidAlive(pid: number | undefined | null) {
  return validPid(pid) && signal(pid, 0);
}

export function validStoredWorkerProgress(value: Record<string, unknown>): boolean {
  return (
    (value.conversationId === undefined || isConversationId(value.conversationId)) &&
    (value.currentPhase === undefined || typeof value.currentPhase === 'string') &&
    (value.progressEvents === undefined ||
      (Array.isArray(value.progressEvents) &&
        value.progressEvents.every((event) => isWorkerProgressEvent(event, maxRecordBytes))))
  );
}

export function workerProgressSummary(worker: WorkerSummary, secrets?: readonly string[]) {
  const { conversationId, currentPhase, progressEvents } = worker;
  const phase = currentPhase && sanitizeWorkerPhase(currentPhase, secrets);
  return {
    ...(isConversationId(conversationId) ? { conversationId } : {}),
    ...(phase ? { currentPhase: phase } : {}),
    ...(progressEvents
      ? {
          progressEvents: progressEvents
            .slice(-MAX_WORKER_PROGRESS_EVENTS)
            .flatMap(({ at, kind, summary }) => {
              const safe = sanitizeWorkerProgressSummary(summary, secrets);
              return safe ? [{ at, kind, summary: safe }] : [];
            }),
        }
      : {}),
  };
}

function readStoredWorker(file: string): StoredWorker | null {
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxRecordBytes) return null;
    const value: unknown = JSON.parse(readFileSync(fd, 'utf8'));
    if (
      !isRecord(value) ||
      !isConversationId(value.sessionId) ||
      value.id !== value.sessionId ||
      basename(file) !== value.sessionId + '.json' ||
      !isConversationId(value.runId) ||
      (value.batchId !== undefined && !isConversationId(value.batchId)) ||
      (value.kind !== 'codex' && value.kind !== 'claude' && value.kind !== 'direct-api') ||
      typeof value.target !== 'string' ||
      (value.role !== undefined && typeof value.role !== 'string') ||
      !statuses.some((status) => status === value.status) ||
      !SUBAGENT_PERMISSIONS.some((permission) => permission === value.permission) ||
      !count(value.createdAt) ||
      (value.finishedAt !== null && !count(value.finishedAt)) ||
      !count(value.durationMs) ||
      (value.error !== null && typeof value.error !== 'string') ||
      (value.pid !== undefined && !validPid(value.pid)) ||
      !optionalPid(value.ownerPid) ||
      !optionalPid(value.childPid) ||
      (value.childIdentity !== undefined && typeof value.childIdentity !== 'string') ||
      (value.heartbeatAt !== undefined && !count(value.heartbeatAt)) ||
      (value.timeoutMs !== undefined && (!count(value.timeoutMs) || value.timeoutMs === 0)) ||
      !validStoredWorkerProgress(value) ||
      (value.lastActivity !== undefined && typeof value.lastActivity !== 'string')
    )
      return null;
    const worker = value as unknown as StoredWorker;
    if (worker.progressEvents)
      worker.progressEvents = worker.progressEvents.slice(-MAX_WORKER_PROGRESS_EVENTS);
    return worker;
  } catch (error) {
    if (error instanceof SyntaxError || hasCode(error, 'ENOENT') || hasCode(error, 'ELOOP'))
      return null;
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Serialize individual writes against the Sidecar and MCP, independently of the manager's
// long-lived session lock. Callbacks run synchronously and never hold this lock across I/O waits.
function withMutation<T>(file: string, update: () => T): T | null {
  const lock = file + '.mutation';
  const owner = String(process.pid);
  if (!createIfMissing(lock, owner)) {
    const recovery = lock + '.recovery';
    let releaseRecovery: () => void;
    try {
      releaseRecovery = acquirePidLock(recovery, pidAlive);
    } catch {
      return null;
    }
    try {
      let pid: number | undefined;
      try {
        pid = Number(readFileSync(lock, 'utf8'));
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error;
      }
      if (pidAlive(pid)) return null;
      if (pid !== undefined) rmSync(lock, { force: true });
      if (!createIfMissing(lock, owner)) return null;
    } finally {
      releaseRecovery();
    }
  }
  try {
    return update();
  } finally {
    rmSync(lock, { force: true });
  }
}

function writeWorker(file: string, worker: StoredWorker) {
  atomicWrite(file, JSON.stringify(worker) + '\n');
}

export function writeManagedWorker<T extends StoredWorker>(file: string, worker: T): T | null {
  return withMutation(file, () => {
    const current = readStoredWorker(file);
    if (current?.runId === worker.runId && !active(current)) return current as T;
    writeWorker(file, worker);
    return worker;
  });
}

function childProcessInfo(pid: number) {
  if (process.platform === 'win32') return null;
  try {
    const info = execFileSync(
      'ps',
      ['-p', String(pid), '-o', 'ppid=', '-o', 'pgid=', '-o', 'lstart='],
      {
        encoding: 'utf8',
        env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
        timeout: 500,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
    const match = /^(\d+)\s+(\d+)\s+(.+)$/.exec(info);
    if (!match || Number(match[2]) !== pid || !match[3]) return null;
    return { parentPid: Number(match[1]), identity: match[3] };
  } catch {
    return null;
  }
}

export function captureWorkerChildIdentity(pid: number) {
  return childProcessInfo(pid)?.identity;
}

function workerSignalTarget(worker: StoredWorker, inspect = childProcessInfo) {
  const pid = worker.childPid;
  if (!validPid(pid) || pid <= 1 || pid === process.pid || !pidAlive(pid)) return null;
  const owner = worker.ownerPid ?? worker.pid;
  if (process.platform === 'win32') return pidAlive(owner) ? pid : null;
  const info = inspect(pid);
  if (!info) return null;
  if (
    worker.childIdentity === undefined
      ? info.parentPid !== owner
      : info.identity !== worker.childIdentity
  )
    return null;
  return -pid;
}

function abnormal(worker: StoredWorker, now: number, managed: boolean) {
  if (!active(worker)) return null;
  if (
    worker.status === 'running' &&
    worker.timeoutMs !== undefined &&
    now - worker.createdAt > worker.timeoutMs + timeoutGraceMs
  ) {
    return { status: 'timeout', error: '外部任务超过超时上限，未正常结束' } as const;
  }
  if (managed) return null;
  const ownerPid = worker.ownerPid ?? worker.pid;
  const ownerDead = validPid(ownerPid) && !pidAlive(ownerPid);
  const childDead = validPid(worker.childPid) && !pidAlive(worker.childPid);
  const heartbeatAge = now - (worker.heartbeatAt ?? worker.createdAt);
  // A live MCP can still be processing a normal child exit and persisting its result.
  const childExitGrace = validPid(ownerPid) && !ownerDead && worker.heartbeatAt !== undefined;
  if (ownerDead || (childDead && (!childExitGrace || heartbeatAge >= scanIntervalMs))) {
    return { status: 'failed', error: '子进程异常退出或 MCP 服务意外中止' } as const;
  }
  return null;
}

export function reconcileWorker<T extends StoredWorker>(
  worker: T,
  file: string,
  managed = false,
  inspect = childProcessInfo,
): T {
  if (!abnormal(worker, Date.now(), managed)) return worker;
  return (
    withMutation(file, () => {
      const current = readStoredWorker(file);
      if (current?.runId !== worker.runId) return worker;
      const now = Date.now();
      const failure = abnormal(current, now, managed);
      if (!failure) return current as T;
      const orphan = workerSignalTarget(current, inspect);
      if (orphan !== null) signal(orphan, 'SIGKILL');
      const result = {
        ...current,
        ...failure,
        finishedAt: now,
        durationMs: Math.max(0, now - current.createdAt),
      };
      writeWorker(file, result);
      return result as T;
    }) ?? worker
  );
}

export function workerObservation(
  worker: StoredWorker,
  { now = Date.now(), managed = false }: { now?: number; managed?: boolean } = {},
) {
  const lastActivity = worker.lastActivity && sanitizeWorkerActivity(worker.lastActivity);
  const ownerPid = worker.ownerPid ?? worker.pid;
  return {
    ...(count(worker.heartbeatAt) ? { heartbeatAt: worker.heartbeatAt } : {}),
    ...(lastActivity ? { lastActivity } : {}),
    ...(count(worker.timeoutMs) && worker.timeoutMs > 0 ? { timeoutMs: worker.timeoutMs } : {}),
    elapsedMs: Math.max(0, (worker.finishedAt ?? now) - worker.createdAt),
    alive:
      active(worker) &&
      (managed || (validPid(worker.childPid) ? pidAlive(worker.childPid) : pidAlive(ownerPid))),
  };
}

export function workerSummary(
  worker: StoredWorker,
  options: { managed?: boolean } = {},
): WorkerSummary {
  const { id, runId, batchId, role, kind, target, status, permission, createdAt, finishedAt } =
    worker;
  return {
    id,
    runId,
    ...(batchId === undefined ? {} : { batchId }),
    ...(role === undefined ? {} : { role: redactSensitiveText(role) }),
    kind,
    target: redactSensitiveText(target),
    status,
    permission,
    createdAt,
    finishedAt,
    ...(worker.reasoningEffort !== undefined && REASONING_EFFORTS.includes(worker.reasoningEffort)
      ? { reasoningEffort: worker.reasoningEffort }
      : {}),
    ...(isSubagentUsage(worker.usage) ? { usage: worker.usage } : {}),
    ...workerObservation(worker, options),
    ...workerProgressSummary(worker),
  };
}

export async function cancelStoredWorker(
  dir: string,
  id: string,
  inspect = childProcessInfo,
): Promise<WorkerSummary | null> {
  if (!isConversationId(id)) throw new Error('Invalid worker session identifier');
  const file = join(dir, id + '.json');
  let result: { worker: StoredWorker; signalTarget: number | null } | false | null = null;
  for (let attempt = 0; attempt < 5 && result === null; attempt++) {
    result = withMutation(file, () => {
      const current = readStoredWorker(file);
      if (!current) return false;
      if (!active(current)) return { worker: current, signalTarget: null };
      const now = Date.now();
      const worker: StoredWorker = {
        ...current,
        status: 'aborted',
        finishedAt: now,
        durationMs: Math.max(0, now - current.createdAt),
        error: '外部任务已中止',
      };
      const signalTarget = workerSignalTarget(current, inspect);
      writeWorker(file, worker);
      if (signalTarget !== null) signal(signalTarget, 'SIGTERM');
      return { worker, signalTarget };
    });
    if (result === null) await delay(20);
  }
  if (result === null) throw new Error('Worker state is being updated');
  if (!result) return null;
  if (result.signalTarget !== null) {
    await delay(180);
    const pid = Math.abs(result.signalTarget);
    if (!pidAlive(pid) || workerSignalTarget(result.worker, inspect) === result.signalTarget)
      signal(result.signalTarget, 'SIGKILL');
  }
  return workerSummary(result.worker);
}

type Notice = Extract<PushEvent, { event: 'runtime:notice' }>['data'];
type WatchDirectory = (
  dir: string,
  onChange: (event: string, file: string | null) => void,
) => { close(): void; on(event: 'error', callback: (error: Error) => void): unknown };

const watchDirectory: WatchDirectory = (dir, onChange) =>
  watch(dir, { persistent: false }, onChange);

interface WorkersMonitorOptions {
  onUpdate?: (workers: WorkerSummary[]) => void;
  onNotice?: (notice: Notice) => void;
  onError?: (error: unknown) => void;
  pollMs?: number;
  inspectChild?: typeof childProcessInfo;
  watchDirectory?: WatchDirectory;
}

export function createWorkersMonitor(
  paths: { workersDir: string },
  {
    onUpdate,
    onNotice,
    onError,
    pollMs = scanIntervalMs,
    inspectChild,
    watchDirectory: openDirectory = watchDirectory,
  }: WorkersMonitorOptions = {},
) {
  const dir = paths.workersDir;
  let closed = false;
  let watcher: ReturnType<WatchDirectory> | undefined;
  let watchedDirectory: string | undefined;
  let refreshTimer: NodeJS.Timeout | undefined;
  let previous = new Map<string, WorkerSummary['status']>();
  let snapshot: WorkerSummary[] = [];
  let fingerprint = '[]';

  function closeWatcher() {
    watcher?.close();
    watcher = undefined;
    watchedDirectory = undefined;
  }

  function openWatcher() {
    if (closed) return;
    try {
      const stat = statSync(dir, { throwIfNoEntry: false });
      const directory = stat?.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined;
      if (directory !== watchedDirectory) closeWatcher();
      if (!directory || watcher) return;
      const handle = openDirectory(dir, (event, file) => {
        if (handle !== watcher) return;
        if (event === 'rename' && !file) closeWatcher();
        if (file && !file.endsWith('.json')) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refresh, 25);
      });
      watcher = handle;
      watchedDirectory = directory;
      handle.on('error', (error) => {
        if (handle !== watcher) return;
        closeWatcher();
        if (!hasCode(error, 'ENOENT')) onError?.(error);
      });
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) onError?.(error);
    }
  }

  function refresh() {
    if (closed) return snapshot;
    openWatcher();
    const next = new Map<string, WorkerSummary['status']>();
    const workers: WorkerSummary[] = [];
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) {
        onError?.(error);
        return snapshot;
      }
      closeWatcher();
      files = [];
    }
    for (const name of files) {
      if (!name.endsWith('.json') || !isConversationId(name.slice(0, -5))) continue;
      const file = join(dir, name);
      try {
        const original = readStoredWorker(file);
        if (!original) continue;
        const worker = reconcileWorker(original, file, false, inspectChild);
        const old = previous.get(worker.runId) ?? original.status;
        next.set(worker.runId, worker.status);
        const item = workerSummary(worker);
        workers.push(item);
        if (old === 'running' && (worker.status === 'failed' || worker.status === 'timeout')) {
          const backend = { codex: 'Codex', claude: 'Claude', 'direct-api': 'Direct API' }[
            item.kind
          ];
          const timeout = worker.status === 'timeout';
          const reason = sanitizeWorkerActivity(worker.error ?? '');
          onNotice?.({
            tone: timeout ? 'warning' : 'error',
            message: `外部任务 ${backend}${item.role ? `（${item.role}）` : ''}${timeout ? ' 已超时' : ' 异常中断'}${reason ? `：${reason}` : ''}`,
          });
        }
      } catch (error) {
        onError?.(error);
      }
    }
    previous = next;
    workers.sort(
      (a, b) =>
        Number(b.status === 'running') - Number(a.status === 'running') ||
        Number(active(b)) - Number(active(a)) ||
        (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt) ||
        a.id.localeCompare(b.id),
    );
    snapshot = workers.slice(0, MAX_WORKER_SUMMARIES);
    const key = JSON.stringify(snapshot.map(({ elapsedMs: _elapsedMs, ...rest }) => rest));
    if (key !== fingerprint) {
      fingerprint = key;
      onUpdate?.(snapshot);
    }
    return snapshot;
  }

  const interval = setInterval(refresh, pollMs);
  interval.unref();
  refresh();
  return {
    listWorkers: refresh,
    async cancelWorker(id: string) {
      if (closed) throw new Error('Workers monitor is closed');
      const worker = await cancelStoredWorker(dir, id, inspectChild);
      refresh();
      return worker;
    },
    close() {
      closed = true;
      clearInterval(interval);
      clearTimeout(refreshTimer);
      closeWatcher();
    },
  };
}
