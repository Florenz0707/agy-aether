import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import type { Transport } from '../src/cdp/cdp-client.ts';
import type { Target } from '../src/cdp/port-discovery.ts';
import { createTargetFsm } from '../src/cdp/target-fsm.ts';
import { atomicWrite, watchFile } from '../src/core/atomic-fs.ts';
import { createConfigStore } from '../src/core/config-store.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { watchMcpEntry } from '../src/mcp/server.ts';
import {
  BINDING,
  isRpcResult,
  VERSION,
  type Downstream,
  type RpcRequest,
} from '../src/shared/protocol.ts';
import { startSidecar } from '../src/sidecar/main.ts';
import { fail, settleWatch, tempDir, until } from './helpers.ts';

test('watchFile reopens the native watcher after the whole parent directory is replaced', async (t) => {
  const root = tempDir(t);
  const dir = join(root, 'current');
  const path = join(dir, 'bundle.js');
  const staged = join(root, 'staged');
  atomicWrite(path, 'original');
  atomicWrite(join(staged, 'bundle.js'), 'replacement');
  const nativeWatch = t.mock.method(fs, 'watch');
  syncBuiltinESMExports();
  t.after(() => {
    nativeWatch.mock.restore();
    syncBuiltinESMExports();
  });
  const values: string[] = [];
  const close = watchFile(path, () => values.push(readFileSync(path, 'utf8')), fail, 10, {
    statIntervalMs: 30,
  });
  t.after(close);

  renameSync(dir, join(root, 'retired'));
  renameSync(staged, dir);
  rmSync(join(root, 'retired'), { recursive: true });
  await until(() => values.includes('replacement'));
  await until(
    () => nativeWatch.mock.calls.filter(({ arguments: [watched] }) => watched === dir).length >= 2,
  );
  atomicWrite(path, 'new edit');
  await until(() => values.includes('new edit'));
  assert.deepEqual(values, ['replacement', 'new edit']);
  close();
  atomicWrite(path, 'after close');
  await settleWatch(50);
  assert.deepEqual(values, ['replacement', 'new edit']);
});

test('watchFile retries transient reads and reports only the exhausted error', async (t) => {
  const path = join(tempDir(t), 'bundle.js');
  atomicWrite(path, 'original');
  const values: string[] = [];
  const errors: unknown[] = [];
  let emptyReads = 0;
  let transientReads = 0;
  const close = watchFile(
    path,
    () => {
      const code = readFileSync(path, 'utf8');
      if (!code) {
        emptyReads++;
        throw new Error('Empty bundle');
      }
      if (code === 'rebuilt' && transientReads++ < 2) throw new Error('Transient read failure');
      values.push(code);
    },
    (error) => errors.push(error),
    10,
    { retryDelaysMs: [40, 80, 120], statIntervalMs: 30 },
  );
  t.after(close);

  writeFileSync(path, '');
  await until(() => emptyReads > 0);
  writeFileSync(path, 'rebuilt');
  await until(() => values.length > 0);
  assert.equal(transientReads, 3);
  assert.deepEqual(values, ['rebuilt']);
  assert.deepEqual(errors, []);

  writeFileSync(path, '');
  await until(() => errors.length > 0);
  assert.deepEqual(errors.map(String), ['Error: Empty bundle']);
});

test('watchFile opens the native watcher when a missing parent appears', async (t) => {
  const dir = join(tempDir(t), 'missing');
  const path = join(dir, 'asset');
  const values: string[] = [];
  t.after(
    watchFile(path, () => values.push(readFileSync(path, 'utf8')), fail, 10, {
      statIntervalMs: 30,
    }),
  );
  mkdirSync(dir);
  writeFileSync(path, 'created');
  await until(() => values.length > 0);
  assert.deepEqual(values, ['created']);
});

test('corrupt external config preserves the last good value and only warns after retries', async (t) => {
  const path = join(tempDir(t), 'config.json');
  atomicWrite(path, '{"fonts":{"latin":"Inter"}}');
  const errors: unknown[] = [];
  const invalid: unknown[] = [];
  const store = createConfigStore(path, (error) => errors.push(error), {
    onReloadInvalid: (error) => invalid.push(error),
  });
  t.after(store.close);
  const values: string[] = [];
  store.subscribe((config) => values.push(config.fonts.latin));

  atomicWrite(path, '{');
  await until(() => invalid.length > 0);
  assert.equal(store.get().fonts.latin, 'Inter');
  assert.equal(readFileSync(path, 'utf8'), '{');
  assert.deepEqual(values, []);
  assert.deepEqual(invalid, errors);
  assert.equal(errors.length, 1);

  atomicWrite(path, '{"fonts":{"latin":"Menlo"}}');
  await until(() => values.length > 0);
  assert.deepEqual(values, ['Menlo']);
});

const target: Target = {
  type: 'page',
  id: '1',
  url: 'http://localhost:5000/',
  title: 'Antigravity',
  webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/1',
};
const firstBundle = { code: 'first renderer', bundleHash: 'first hash' };

class RendererTransport implements Transport {
  listeners = new Map<string, (payload: Record<string, unknown>) => void>();
  evaluations: { expression: string; contextId: unknown }[] = [];
  messages: { message: Downstream; index: number }[] = [];
  closed = false;
  cleanupGate: Promise<void> | undefined;

  on(method: string, listener: (payload: Record<string, unknown>) => void) {
    this.listeners.set(method, listener);
    return () => this.listeners.delete(method);
  }

  emit(method: string, params = {}) {
    this.listeners.get(method)?.(params);
  }

  context(id: number, frameId = 'main', isDefault = true) {
    this.emit('Runtime.executionContextCreated', {
      context: { id, auxData: { frameId, isDefault } },
    });
  }

  request(request: RpcRequest) {
    this.emit('Runtime.bindingCalled', {
      name: BINDING,
      executionContextId: 1,
      payload: JSON.stringify(request),
    });
  }

  async send(method: string, params: Record<string, unknown> = {}) {
    if (method === 'Runtime.enable') this.context(1);
    if (method === 'Page.getFrameTree')
      return { frameTree: { frame: { id: 'main', url: target.url } } };
    if (method !== 'Runtime.evaluate' || typeof params.objectGroup === 'string') return {};
    const expression = String(params.expression);
    const index = this.evaluations.length;
    this.evaluations.push({ expression, contextId: params.contextId });
    if (expression.startsWith('window.__aether?.dispatch(')) {
      runInNewContext(expression, {
        window: {
          __aether: {
            dispatch: (message: Downstream) =>
              this.messages.push({ message: structuredClone(message), index }),
            teardown() {},
          },
        },
      });
    }
    if (expression.includes('runtime:teardown')) await this.cleanupGate;
    return {};
  }

  close() {
    this.closed = true;
    this.emit('close');
  }
}

test('page load waits for the default context of the main frame and injects immediately on arrival', async (t) => {
  const socket = new RendererTransport();
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => null,
    fail,
    undefined,
    {
      contextTimeoutMs: 1000,
    },
  );
  t.after(() => fsm.teardown());
  await fsm.attach(firstBundle);
  socket.emit('Runtime.executionContextsCleared');
  socket.emit('Page.loadEventFired');
  await flush();
  assert.equal(fsm.state, 'INJECTING');
  assert.equal(socket.closed, false);

  socket.context(2, 'iframe');
  socket.context(3, 'main', false);
  await flush();
  const injections = () =>
    socket.evaluations.filter(({ expression }) => expression === firstBundle.code);
  assert.equal(injections().length, 1);
  socket.context(4);
  await flush();
  assert.equal(fsm.state, 'ACTIVE');
  assert.deepEqual(injections()[1], { expression: firstBundle.code, contextId: 4 });
});

test('the context timeout disconnects only if the main context never arrives', async (t) => {
  const socket = new RendererTransport();
  const errors: unknown[] = [];
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => null,
    (error) => errors.push(error),
    undefined,
    {
      contextTimeoutMs: 40,
    },
  );
  t.after(() => fsm.teardown());
  await fsm.attach(firstBundle);
  socket.emit('Runtime.executionContextsCleared');
  socket.emit('Page.loadEventFired');
  await flush();
  assert.equal(socket.closed, false);
  await until(() => socket.closed);
  assert.deepEqual(errors.map(String), ['Error: Missing main context']);
  assert.equal(fsm.state, 'DISCONNECTED');
});

test('Sidecar file changes supersede a concurrent renderer update and force exit if teardown stalls', async (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const bundleFile = join(paths.dataDir, 'bundle.js');
  const selfFile = join(paths.dataDir, 'main.mjs');
  atomicWrite(bundleFile, firstBundle.code);
  atomicWrite(selfFile, 'original Sidecar');
  const socket = new RendererTransport();
  let releaseCleanup = () => {};
  socket.cleanupGate = new Promise<void>((resolve) => {
    releaseCleanup = resolve;
  });
  const exits: number[] = [];
  const stop = startSidecar(
    paths,
    bundleFile,
    async () => [target],
    async () => socket,
    { env: {} },
    selfFile,
    {
      exit: (code) => exits.push(code),
      forceExitMs: 40,
    },
  );
  t.after(async () => {
    releaseCleanup();
    await stop();
  });
  await until(() => socket.evaluations.some(({ expression }) => expression === firstBundle.code));

  atomicWrite(bundleFile, 'renderer changes first');
  atomicWrite(selfFile, 'updated Sidecar');
  await until(() => exits.length > 0);
  assert.deepEqual(exits, [0]);
  assert.ok(existsSync(paths.pid));
  assert.equal(socket.closed, false);
  assert.equal(
    socket.evaluations.some(({ expression }) => expression === 'renderer changes first'),
    false,
  );

  releaseCleanup();
  await stop();
  assert.equal(socket.closed, true);
  assert.equal(existsSync(paths.pid), false);
  assert.deepEqual(exits, [0]);
});

test('Sidecar reports invalid config and acknowledges maintenance before tearing down renderers', async (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const bundleFile = join(paths.dataDir, 'bundle.js');
  atomicWrite(bundleFile, firstBundle.code);
  atomicWrite(paths.config, '{"fonts":{"latin":"Inter"}}');
  const secondTarget = {
    ...target,
    id: '2',
    webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/2',
  };
  const first = new RendererTransport();
  const second = new RendererTransport();
  const exits: number[] = [];
  const stop = startSidecar(
    paths,
    bundleFile,
    async () => [target, secondTarget],
    async (url) => (url === target.webSocketDebuggerUrl ? first : second),
    { env: {} },
    undefined,
    {
      exit: (code) => exits.push(code),
    },
  );
  t.after(stop);
  const evals = (socket: RendererTransport, code: string) =>
    socket.evaluations.filter(({ expression }) => expression === code).length;
  const reply = (id: number) =>
    first.messages.find(({ message }) => 'id' in message && message.id === id);
  await until(() => evals(first, firstBundle.code) === 1 && evals(second, firstBundle.code) === 1);
  atomicWrite(paths.config, '{');
  await until(() =>
    first.messages.some(({ message }) => 'event' in message && message.event === 'runtime:notice'),
  );
  assert.deepEqual(
    first.messages
      .map(({ message }) => message)
      .filter((message) => 'event' in message && message.event !== 'telemetry:updated'),
    [
      {
        event: 'runtime:notice',
        data: { tone: 'warning', message: 'config.json 格式有误，已保留当前生效配置' },
      },
    ],
  );

  const next = 'new renderer';
  const bundleHash = createHash('sha256').update(next).digest('hex');
  atomicWrite(bundleFile, next);
  first.request({ id: 1, method: 'runtime:reloadRenderer' });
  await until(() => evals(first, next) === 1 && evals(second, next) === 1);
  assert.deepEqual(reply(1)?.message, { id: 1, ok: true, result: { reloaded: 2, bundleHash } });
  assert.ok(
    (reply(1)?.index ?? Infinity) <
      first.evaluations.findIndex(({ expression }) => expression.includes('runtime:teardown')),
  );

  first.request({ id: 2, method: 'runtime:reloadRenderer' });
  await until(() => evals(first, next) === 2 && evals(second, next) === 2);
  assert.deepEqual(reply(2)?.message, { id: 2, ok: true, result: { reloaded: 2, bundleHash } });
  first.request({ id: 3, method: 'runtime:status' });
  await until(() => !!reply(3));
  const status = reply(3)?.message;
  assert.ok(status && 'ok' in status && status.ok);
  assert.match(JSON.stringify(status.result), new RegExp(bundleHash));

  first.request({ id: 4, method: 'runtime:restartSidecar' });
  await until(() => exits.length > 0);
  assert.deepEqual(reply(4)?.message, { id: 4, ok: true, result: { restarting: true } });
  assert.ok(
    (reply(4)?.index ?? Infinity) <
      first.evaluations.findLastIndex(({ expression }) => expression.includes('runtime:teardown')),
  );
  assert.deepEqual(exits, [0]);
  assert.ok(first.closed && second.closed);
  assert.equal(existsSync(paths.pid), false);
});

test('Sidecar replays unchanged task progress after manual and bundle reloads', async (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const bundleFile = join(paths.dataDir, 'bundle.js');
  const conversationId = 'restored-chat';
  const transcript = join(
    paths.brainDir,
    conversationId,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  mkdirSync(dirname(transcript), { recursive: true });
  writeFileSync(
    transcript,
    [
      { type: 'USER_INPUT', step_index: 0 },
      { type: 'PLANNER_RESPONSE', step_index: 1, tool_calls: [{ name: 'saved', status: 'done' }] },
    ]
      .map((row) => JSON.stringify(row))
      .join('\n') + '\n',
  );
  atomicWrite(bundleFile, firstBundle.code);
  atomicWrite(paths.config, '{"telemetry":{"enabled":true}}');
  const socket = new RendererTransport();
  const stop = startSidecar(
    paths,
    bundleFile,
    async () => [target],
    async () => socket,
    { env: {} },
  );
  t.after(stop);
  const updates = () =>
    socket.messages.flatMap(({ message, index }) =>
      'event' in message &&
      message.event === 'telemetry:updated' &&
      message.data?.conversationId === conversationId
        ? [{ snapshot: message.data, index }]
        : [],
    );

  await until(() => socket.evaluations.some(({ expression }) => expression === firstBundle.code));
  socket.request({ id: 1, method: 'telemetry:setActive', params: { conversationId } });
  const initialReply = () =>
    socket.messages.find(({ message }) => 'id' in message && message.id === 1)?.message;
  await until(() => !!initialReply());
  const response = initialReply();
  assert.ok(response && 'ok' in response && response.ok);
  const initial = response.result;
  assert.equal(updates().length, 0);

  socket.request({ id: 2, method: 'runtime:reloadRenderer' });
  await until(
    () =>
      socket.evaluations.filter(({ expression }) => expression === firstBundle.code).length === 2,
  );
  socket.request({ id: 3, method: 'telemetry:setActive', params: { conversationId } });
  await until(() => updates().length === 1);
  assert.equal(updates()[0]?.snapshot.turns.at(-1)?.tools?.[0]?.name, 'saved');
  assert.deepEqual(updates()[0]?.snapshot, initial);
  assert.ok(
    updates()[0]!.index >
      socket.evaluations.findLastIndex(({ expression }) => expression === firstBundle.code),
  );

  const next = 'updated telemetry renderer';
  atomicWrite(bundleFile, next);
  await until(() => socket.evaluations.some(({ expression }) => expression === next));
  await until(() => updates().length === 2);
  const reinjected = socket.evaluations.findIndex(({ expression }) => expression === next);
  assert.ok(reinjected >= 0 && updates()[1]!.index > reinjected);
  assert.deepEqual(updates()[1]?.snapshot, initial);
});

test('MCP entry changes shut down an idle server and defer while any tasks are active', async (t) => {
  const root = tempDir(t);
  const idleEntry = join(root, 'idle.mjs');
  atomicWrite(idleEntry, 'original');
  let idleStops = 0;
  t.after(watchMcpEntry(idleEntry, {}, () => idleStops++, fail));
  atomicWrite(idleEntry, 'original');
  await settleWatch(160);
  assert.equal(idleStops, 0);
  atomicWrite(idleEntry, 'updated');
  await until(() => idleStops === 1);

  const busyEntry = join(root, 'busy.mjs');
  atomicWrite(busyEntry, 'original');
  let tasks = 2;
  let checked = false;
  let idleListener: (() => void) | undefined;
  let busyStops = 0;
  t.after(
    watchMcpEntry(
      busyEntry,
      {
        activeCount: () => {
          checked = true;
          return tasks;
        },
        onIdle(listener) {
          idleListener = listener;
          return () => {
            idleListener = undefined;
          };
        },
      },
      () => busyStops++,
      fail,
    ),
  );
  atomicWrite(busyEntry, 'updated');
  await until(() => checked);
  assert.equal(busyStops, 0);
  tasks--;
  assert.equal(busyStops, 0);
  tasks--;
  idleListener?.();
  await until(() => busyStops === 1);
  assert.equal(idleListener, undefined);
});

test('Sidecar sends update feedback before the bundle watcher can restart it', async (t) => {
  const home = tempDir(t);
  const paths = resolvePaths({}, home);
  const assetTag = 'v100.0.0';
  const assetName = `agy-aether-${assetTag}.tar.gz`;
  const out = join(home, 'release');
  const origin = 'https://updates.example.test';
  execFileSync(process.execPath, ['scripts/package-release.mjs', '--out', out, '--tag', assetTag]);
  const oldBundle = join(paths.pluginDir, 'dist/injected/bundle.js');
  const selfFile = join(paths.pluginDir, 'dist/sidecar/main.mjs');
  atomicWrite(oldBundle, firstBundle.code);
  atomicWrite(selfFile, 'export {};');
  atomicWrite(paths.config, '{"runtime":{"autoCheckUpdates":false}}');
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0]) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/releases/latest')) return new Response(null, { status: 404 });
    if (path.endsWith('/releases')) {
      return Response.json([
        {
          tag_name: assetTag,
          draft: false,
          prerelease: false,
          html_url: `${origin}/release`,
          assets: [assetName, 'SHA256SUMS.txt'].map((name) => ({
            name,
            browser_download_url: `${origin}/download/${name}`,
          })),
        },
      ]);
    }
    const name = path.split('/').at(-1);
    assert.ok(name);
    return new Response(new Uint8Array(readFileSync(join(out, name))));
  });

  const socket = new RendererTransport();
  const exits: number[] = [];
  const stop = startSidecar(
    paths,
    oldBundle,
    async () => [target],
    async () => socket,
    { env: {} },
    selfFile,
    { exit: (code) => exits.push(code) },
  );
  t.after(stop);
  const reply = (id: number) =>
    socket.messages.find(({ message }) => 'id' in message && message.id === id);
  await until(() => socket.evaluations.some(({ expression }) => expression === firstBundle.code));
  socket.request({ id: 1, method: 'updater:status' });
  await until(() => !!reply(1));
  const status = reply(1)?.message;
  assert.ok(status && 'ok' in status && status.ok && isRpcResult('updater:status', status.result));
  assert.equal(status.result.currentVersion, VERSION);

  socket.request({ id: 2, method: 'updater:check', params: { force: true } });
  await until(() => !!reply(2));
  const checked = reply(2)?.message;
  assert.ok(
    checked && 'ok' in checked && checked.ok && isRpcResult('updater:check', checked.result),
  );
  assert.equal(checked.result.available?.tag, assetTag);

  socket.request({ id: 3, method: 'updater:install', params: { tag: assetTag } });
  await until(() => !!reply(3));
  const installed = reply(3)?.message;
  assert.ok(
    installed &&
      'ok' in installed &&
      installed.ok &&
      isRpcResult('updater:install', installed.result),
  );
  assert.equal(installed.result.phase, 'restarting', installed.result.error ?? '');
  const progress = socket.messages.find(
    ({ message }) =>
      'event' in message &&
      message.event === 'updater:progress' &&
      message.data.phase === 'restarting',
  );
  assert.ok(progress);
  assert.equal(socket.closed, false);
  assert.deepEqual(exits, []);
  await until(() => exits.length > 0);
  const teardown = socket.evaluations.findIndex(({ expression }) =>
    expression.includes('runtime:teardown'),
  );
  assert.ok(progress.index < teardown && (reply(3)?.index ?? Infinity) < teardown);
  assert.deepEqual(exits, [0]);
  assert.equal(existsSync(paths.pendingUpdate), true);
  assert.equal(existsSync(paths.rollbackDir), true);
  assert.equal(existsSync(paths.pid), false);
});
