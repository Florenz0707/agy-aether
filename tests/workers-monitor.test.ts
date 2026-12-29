import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import {
  createWorkersMonitor,
  writeManagedWorker,
  type StoredWorker,
} from '../src/core/workers-monitor.ts';
import { decodePushEvent, type PushEvent } from '../src/shared/protocol.ts';
import {
  MAX_WORKER_PROGRESS_SUMMARY,
  MAX_WORKER_SUMMARIES,
  sanitizeWorkerProgressSummary,
  type WorkerProgressEvent,
  type WorkerSummary,
} from '../src/shared/subagents.ts';
import { settleWatch, tempDir, until } from './helpers.ts';

test('long worker summaries truncate at the last usable separator and leave room for an ellipsis', () => {
  const complete = '已检查工作区并定位搜索结果文本重叠原因'.repeat(4);
  const overrun = '待核对'.repeat(60);
  for (const separator of [' ', '\n', ',', '，', ';', '；', '、', '。', '.', ':', '：', '|', '/']) {
    assert.equal(
      sanitizeWorkerProgressSummary(`${complete}${separator}${overrun}`),
      `${complete}...`,
    );
  }
  assert.equal(sanitizeWorkerProgressSummary(`${complete}，； ${overrun}`), `${complete}...`);
  const budget = MAX_WORKER_PROGRESS_SUMMARY - 3;
  assert.equal(sanitizeWorkerProgressSummary(`短词 ${overrun}`), '短词...');
  assert.equal(sanitizeWorkerProgressSummary(overrun), overrun.slice(0, budget) + '...');
  assert.equal(
    sanitizeWorkerProgressSummary(`${'x'.repeat(budget)}/${overrun}`),
    'x'.repeat(budget) + '...',
  );
  const splitEmoji = 'x'.repeat(budget - 1) + '😀more';
  assert.equal(sanitizeWorkerProgressSummary(splitEmoji), 'x'.repeat(budget - 1) + '...');
  assert.equal(sanitizeWorkerProgressSummary(' 简短\n 摘要 '), '简短 摘要');
});

function fixture(
  t: TestContext,
  options: NonNullable<Parameters<typeof createWorkersMonitor>[1]> = {},
) {
  const dir = join(tempDir(t), 'workers');
  mkdirSync(dir);
  const snapshots: WorkerSummary[][] = [];
  const notices: Extract<PushEvent, { event: 'runtime:notice' }>['data'][] = [];
  const monitor = createWorkersMonitor(
    { workersDir: dir },
    {
      pollMs: 60_000,
      onUpdate: (data) => snapshots.push(data),
      onNotice: (notice) => notices.push(notice),
      ...options,
    },
  );
  t.after(monitor.close);
  function put(id: string, fields: Partial<StoredWorker> = {}) {
    const record: StoredWorker = {
      id,
      sessionId: id,
      runId: id + '-run',
      kind: 'codex',
      target: 'codex::fixture',
      role: '检查',
      permission: 'read-only',
      status: 'running',
      ownerPid: process.pid,
      createdAt: Date.now() - 500,
      finishedAt: null,
      durationMs: 0,
      error: null,
      ...fields,
    };
    atomicWrite(file(id), JSON.stringify(record));
    return record;
  }
  function file(id: string) {
    return join(dir, id + '.json');
  }
  function read(id: string): StoredWorker {
    return JSON.parse(readFileSync(file(id), 'utf8')) as StoredWorker;
  }
  return { monitor, notices, snapshots, put, read, file };
}

test('worker monitor watches atomic replacements and publishes a redacted live snapshot', async (t) => {
  const watcher: { notify?: (event: string, file: string | null) => void } = {};
  let closed = 0;
  const { monitor, put, snapshots } = fixture(t, {
    watchDirectory(_, onChange) {
      watcher.notify = onChange;
      return {
        close() {
          closed++;
        },
        on() {},
      };
    },
  });
  assert.ok(watcher.notify);
  const heartbeatAt = Date.now();
  put('running', { heartbeatAt, lastActivity: '正在运行\napi_key=private-value', timeoutMs: 1000 });
  watcher.notify('rename', 'running.json');
  await until(() => (snapshots.at(-1)?.length ?? 0) > 0);
  const running = snapshots.at(-1)?.[0];
  assert.ok(running);
  assert.equal(running.status, 'running');
  assert.equal(running.alive, true);
  assert.equal(running.heartbeatAt, heartbeatAt);
  assert.equal(running.timeoutMs, 1000);
  assert.equal(running.lastActivity, '正在运行 api_key=[redacted]');
  assert.ok((running.elapsedMs ?? 0) >= 500);

  monitor.close();
  assert.equal(closed, 1);
  const count = snapshots.length;
  put('after-close');
  watcher.notify('rename', 'after-close.json');
  await settleWatch();
  assert.equal(snapshots.length, count);
  assert.equal(
    monitor.listWorkers().some((worker) => worker.id === 'after-close'),
    false,
  );
});

test('worker monitor polling still publishes directory changes when fs.watch is unavailable', async (t) => {
  const { put, snapshots } = fixture(t, {
    pollMs: 50,
    watchDirectory() {
      throw Object.assign(new Error('watch unavailable'), { code: 'EMFILE' });
    },
  });
  put('polled');
  await until(() => snapshots.at(-1)?.[0]?.id === 'polled');
});

test('worker monitor reconciles dead children and deadlines and emits one notice per transition', async (t) => {
  const { monitor, notices, put, read, snapshots } = fixture(t, { pollMs: 30 });
  put('crash');
  put('timeout');
  await until(() => snapshots.at(-1)?.length === 2);
  put('crash', { childPid: 2_000_000_000 });
  put('timeout', { createdAt: Date.now() - 20_000, timeoutMs: 1000 });
  await until(() => notices.length === 2);

  assert.equal(read('crash').status, 'failed');
  assert.match(read('crash').error ?? '', /异常退出/);
  assert.ok((read('crash').finishedAt ?? 0) >= read('crash').createdAt);
  assert.ok(read('crash').durationMs >= 500);
  assert.equal(read('timeout').status, 'timeout');
  assert.ok(read('timeout').durationMs >= 20_000);
  assert.ok(
    notices.some(
      ({ tone, message }) => tone === 'error' && /Codex（检查）.*异常中断/.test(message),
    ),
  );
  assert.ok(
    notices.some(
      ({ tone, message }) => tone === 'warning' && /Codex（检查）.*已超时/.test(message),
    ),
  );
  assert.ok(monitor.listWorkers().every((worker) => worker.alive === false));
  assert.equal(notices.length, 2);
});

test('worker monitor includes older conversations within the bounded snapshot and prioritizes running workers', (t) => {
  const { monitor, put } = fixture(t);
  put('older-running', { createdAt: 1 });
  put('older-conversation', {
    status: 'completed',
    createdAt: 2,
    finishedAt: 19,
    conversationId: 'chat-older',
  });
  for (let i = 0; i < 100; i++) {
    put('completed-' + i, { status: 'completed', createdAt: i + 10, finishedAt: i + 20 });
  }
  const snapshot = monitor.listWorkers();
  assert.equal(snapshot.length, 102);
  assert.equal(snapshot[0]?.id, 'older-running');
  assert.equal(snapshot[1]?.id, 'completed-99');
  assert.equal(snapshot.at(-1)?.id, 'older-conversation');
  assert.ok(decodePushEvent({ event: 'subagents:workersUpdated', data: snapshot }));

  for (let i = 100; i < MAX_WORKER_SUMMARIES + 2; i++) {
    put('completed-' + i, { status: 'completed', createdAt: i + 10, finishedAt: i + 20 });
  }
  assert.equal(monitor.listWorkers().length, MAX_WORKER_SUMMARIES);
});

test('worker monitor publishes execution metadata on usage-only changes and in terminal summaries', async (t) => {
  const { monitor, put, snapshots } = fixture(t);
  const initial = put('metadata', {
    reasoningEffort: 'high',
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, totalTokens: 0 },
  });
  assert.equal(monitor.listWorkers()[0]?.reasoningEffort, 'high');
  assert.deepEqual(monitor.listWorkers()[0]?.usage, initial.usage);
  const usage = { inputTokens: 100, cachedInputTokens: 25, outputTokens: 10, totalTokens: 110 };
  put('metadata', { ...initial, usage });
  assert.deepEqual(monitor.listWorkers()[0]?.usage, usage);
  assert.equal(snapshots.length, 2);

  const stopped = await monitor.cancelWorker('metadata');
  assert.equal(stopped?.status, 'aborted');
  assert.equal(stopped?.reasoningEffort, 'high');
  assert.deepEqual(stopped?.usage, usage);
  assert.deepEqual(snapshots.at(-1)?.[0]?.usage, usage);
  assert.ok(decodePushEvent({ event: 'subagents:workersUpdated', data: snapshots.at(-1) }));

  put('legacy');
  put('malformed', { usage: { ...usage, outputTokens: -1 } });
  for (const id of ['legacy', 'malformed']) {
    const summary = monitor.listWorkers().find((worker) => worker.id === id);
    assert.ok(summary);
    assert.equal(Object.hasOwn(summary, 'usage'), false);
    assert.equal(Object.hasOwn(summary, 'reasoningEffort'), false);
  }
});

test('worker monitor cancels a detached child group and preserves the aborted record', async (t) => {
  const child = spawn(
    process.execPath,
    ['-e', 'process.on("SIGTERM", () => {}); console.log("ready"); setTimeout(() => {}, 5000)'],
    { detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  t.after(() => child.kill('SIGKILL'));
  assert.ok(child.pid);
  const exited = once(child, 'exit');
  await once(child.stdout, 'data');
  const identity = 'fixture-child-start';
  const { monitor, notices, put, read, file } = fixture(t, {
    inspectChild: (pid) => (pid === child.pid ? { parentPid: process.pid, identity } : null),
  });
  const running = put('cancelled', {
    childPid: child.pid,
    heartbeatAt: Date.now(),
    childIdentity: identity,
  });
  monitor.listWorkers();
  const cancelled = await monitor.cancelWorker('cancelled');
  assert.equal(cancelled?.status, 'aborted');
  assert.equal(cancelled?.alive, false);
  assert.equal(read('cancelled').status, 'aborted');
  assert.deepEqual(
    monitor.listWorkers().map(({ status }) => status),
    ['aborted'],
  );
  assert.deepEqual(notices, []);
  const [, signal] = await exited;
  assert.equal(signal, process.platform === 'win32' ? 'SIGTERM' : 'SIGKILL');

  const attempted = writeManagedWorker(file('cancelled'), {
    ...running,
    status: 'completed',
    finishedAt: Date.now(),
  });
  assert.equal(attempted?.status, 'aborted');
  assert.equal(await monitor.cancelWorker('missing'), null);
});

test('worker monitor only reaps an orphan group matching the persisted process identity', async (t) => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
    detached: true,
    stdio: 'ignore',
  });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  assert.ok(child.pid);
  const exited = once(child, 'exit');
  const { monitor, put, read } = fixture(t, {
    inspectChild: (pid) =>
      pid === child.pid ? { parentPid: 1, identity: 'current-process-start' } : null,
  });
  const orphan = { ownerPid: 2_000_000_000, childPid: child.pid };
  put('pid-reused', { ...orphan, childIdentity: 'previous-process-start' });
  monitor.listWorkers();
  assert.equal(read('pid-reused').status, 'failed');
  process.kill(child.pid, 0);

  put('verified-orphan', { ...orphan, childIdentity: 'current-process-start' });
  monitor.listWorkers();
  assert.equal(read('verified-orphan').status, 'failed');
  if (process.platform !== 'win32') {
    const [, signal] = await exited;
    assert.equal(signal, 'SIGKILL');
  }
});

test('worker monitor publishes bounded, redacted progress and validates optional fields', async (t) => {
  const watcher: { notify?: (event: string, file: string | null) => void } = {};
  const { put, snapshots } = fixture(t, {
    watchDirectory(_, onChange) {
      watcher.notify = onChange;
      return { close() {}, on() {} };
    },
  });
  const notify = watcher.notify;
  assert.ok(notify);
  const legacy = put('legacy');
  notify('rename', 'legacy.json');
  await until(() => snapshots.at(-1)?.some(({ id }) => id === legacy.id) ?? false);
  assert.equal(snapshots.at(-1)?.[0]?.progressEvents, undefined);
  const progressEvents: WorkerProgressEvent[] = Array.from({ length: 21 }, (_, at) => ({
    at,
    kind: 'read',
    summary: `file-${at} api_key=private-fixture`,
  }));
  put('legacy', {
    ...legacy,
    conversationId: 'conversation-a',
    currentPhase: ' 读文件\n',
    progressEvents,
  });
  put('invalid-owner', { conversationId: '../conversation' });
  put('invalid-event', { progressEvents: [{ at: -1, kind: 'read', summary: 'file' }] });
  notify('rename', 'legacy.json');
  await until(() => snapshots.length === 2);
  const pushed = snapshots.at(-1);
  assert.equal(pushed?.length, 1);
  assert.equal(pushed?.[0]?.conversationId, 'conversation-a');
  assert.equal(pushed?.[0]?.currentPhase, '读文件');
  assert.deepEqual(
    pushed?.[0]?.progressEvents,
    progressEvents.slice(1).map(({ at, kind }) => ({
      at,
      kind,
      summary: `file-${at} api_key=[redacted]`,
    })),
  );
  assert.ok(decodePushEvent({ event: 'subagents:workersUpdated', data: pushed }));

  put('legacy', {
    ...legacy,
    conversationId: 'conversation-a',
    currentPhase: ' 读文件\n',
    progressEvents: [
      ...progressEvents,
      { at: 22, kind: 'read', summary: `new file, ${'x'.repeat(150)}` },
    ],
  });
  notify('rename', 'legacy.json');
  await until(() => snapshots.length === 3);
  assert.equal(snapshots.at(-1)?.[0]?.progressEvents?.at(-1)?.summary, 'new file...');
  assert.ok(decodePushEvent({ event: 'subagents:workersUpdated', data: snapshots.at(-1) }));
});
