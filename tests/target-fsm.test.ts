import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as flushTasks } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import type { Transport } from '../src/cdp/cdp-client.ts';
import type { Target } from '../src/cdp/port-discovery.ts';
import { createTargetFsm } from '../src/cdp/target-fsm.ts';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import {
  BINDING,
  VERSION,
  isRpcResult,
  type Downstream,
  type RpcResults,
} from '../src/shared/protocol.ts';
import { EMPTY_PARTITIONS, type ProjectPartitionsState } from '../src/shared/telemetry.ts';
import { startSidecar } from '../src/sidecar/main.ts';
import { fail, settleWatch, tempDir, until } from './helpers.ts';

const target: Target = {
  type: 'page',
  id: '1',
  url: 'http://localhost:5000/',
  title: 'Antigravity',
  webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/1',
};
const bundle = { code: 'first', bundleHash: 'a' };

class MockTransport implements Transport {
  listeners = new Map<string, (params: Record<string, unknown>) => void>();
  methods: string[] = [];
  evaluations: string[] = [];
  downstream: Downstream[] = [];
  menuProbes: Record<string, unknown>[] = [];
  menuAnchorReady = false;
  closed = false;
  url = target.url;
  on(method: string, callback: (params: Record<string, unknown>) => void) {
    this.listeners.set(method, callback);
    return () => this.listeners.delete(method);
  }
  emit(method: string, params: Record<string, unknown> = {}) {
    this.listeners.get(method)?.(params);
  }
  context(id: number) {
    this.emit('Runtime.executionContextCreated', {
      context: { id, auxData: { frameId: 'main', isDefault: true } },
    });
  }
  request(request: unknown, id = 1) {
    this.emit('Runtime.bindingCalled', {
      name: BINDING,
      executionContextId: id,
      payload: JSON.stringify(request),
    });
  }
  async send(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    if (
      typeof params.objectGroup === 'string' &&
      params.objectGroup.startsWith('aether-native-menu-')
    ) {
      if (method !== 'Runtime.evaluate') return {};
      const expression = String(params.expression);
      if (expression === 'globalThis.__aetherNativeMenuTrampoline')
        return { result: { objectId: 'trampoline' } };
      if (expression.includes('/__aether_menu_probe')) {
        this.emit('Debugger.paused', {
          hitBreakpoints: ['probe'],
          callFrames: [
            {
              callFrameId: 'frame',
              location: { scriptId: 'menu-script' },
              scopeChain: [{ type: 'closure', object: { objectId: 'paused-closure' } }],
            },
          ],
        });
        return {};
      }
      this.menuProbes.push(params);
      if (this.menuAnchorReady) return { result: { type: 'function', objectId: 'anchor' } };
      return {};
    }
    if (method === 'Runtime.getProperties')
      return params.objectId === 'anchor'
        ? {
            internalProperties: [
              {
                name: '[[FunctionLocation]]',
                value: { value: { scriptId: 'menu-script', lineNumber: 0, columnNumber: 0 } },
              },
              { name: '[[Scopes]]', value: { objectId: 'scopes' } },
            ],
          }
        : { result: [{ name: '0', value: { description: 'Closure', objectId: 'closure' } }] };
    if (method === 'Runtime.callFunctionOn')
      return {
        result: {
          value:
            params.objectId === 'anchor'
              ? {
                  variableName: 'e',
                  scopeType: 'closure',
                  scopeIndex: 0,
                  detail: 'function(arity=1)',
                }
              : params.objectId === 'paused-closure',
        },
      };
    if (method === 'Debugger.setBreakpoint') return { breakpointId: 'probe' };
    if (
      method === 'Runtime.evaluate' &&
      String(params.expression).startsWith('delete globalThis.__aetherNativeMenuOriginal;')
    )
      return { result: { value: true } };
    this.methods.push(method);
    if (method === 'Runtime.enable') this.context(1);
    if (method === 'Page.getFrameTree')
      return { frameTree: { frame: { id: 'main', url: this.url } } };
    if (method === 'Runtime.evaluate') {
      const expression = String(params.expression);
      this.evaluations.push(expression);
      if (expression.startsWith('window.__aether?.dispatch('))
        runInNewContext(expression, {
          window: {
            __aether: {
              dispatch: (message: Downstream) => this.downstream.push(structuredClone(message)),
              teardown() {},
            },
          },
        });
    }
    return {};
  }
  close = () => {
    this.closed = true;
    this.emit('close');
  };
}

test('attach, reload, hash replacement, disconnect recovery and idempotent teardown', async () => {
  let socket = new MockTransport();
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => null,
    fail,
  );
  assert.equal(fsm.state, 'DISCONNECTED');
  await fsm.attach(bundle);
  assert.equal(fsm.state, 'ACTIVE');
  assert.deepEqual(socket.methods.slice(0, 3), [
    'Page.enable',
    'Runtime.enable',
    'Runtime.addBinding',
  ]);
  await fsm.update(bundle);
  assert.deepEqual(socket.evaluations, ['first']);
  socket.emit('Runtime.executionContextsCleared');
  socket.context(2);
  socket.emit('Page.loadEventFired');
  await until(() => socket.evaluations.length === 2);
  const next = { code: 'second', bundleHash: 'b' };
  await fsm.update(next);
  assert.match(socket.evaluations[2] ?? '', /runtime:teardown.*teardown\(/);
  assert.equal(socket.evaluations[3], 'second');
  socket.close();
  assert.equal(fsm.state, 'DISCONNECTED');
  socket = new MockTransport();
  await fsm.attach(next);
  assert.deepEqual(socket.evaluations, ['second']);
  await Promise.all([fsm.teardown(), fsm.teardown()]);
  assert.equal(socket.methods.at(-1), 'Runtime.removeBinding');
  assert.equal(socket.evaluations.length, 2);
  assert.ok(socket.closed);
  assert.equal(fsm.state, 'DISCONNECTED');
});

test('enters ACTIVE while a native menu probe is pending and does not repeat it on bundle updates', async () => {
  const socket = new MockTransport();
  const send = socket.send.bind(socket);
  let releaseProbe: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    releaseProbe = resolve;
  });
  socket.send = async (method, params) => {
    const result = await send(method, params);
    if (socket.menuProbes.includes(params ?? {})) await blocked;
    return result;
  };
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => null,
    fail,
  );
  try {
    await fsm.attach(bundle);
    assert.equal(fsm.state, 'ACTIVE');
    assert.equal(socket.menuProbes.length, 1);
    await fsm.update({ code: 'next', bundleHash: 'b' });
    assert.equal(socket.menuProbes.length, 1);
    assert.equal(fsm.state, 'ACTIVE');
    releaseProbe();
    await until(() => socket.menuProbes.length === 2);
    assert.equal(fsm.state, 'ACTIVE');
  } finally {
    releaseProbe();
    await fsm.teardown();
  }
});

test('retries a missing native menu anchor after startup and logs success once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const socket = new MockTransport();
  const info: string[] = [];
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => null,
    fail,
    (line) => info.push(line),
  );
  await fsm.attach(bundle);
  await flushTasks();
  assert.equal(socket.menuProbes.length, 2);
  assert.deepEqual(info, []);
  t.mock.timers.tick(500);
  await flushTasks();
  assert.equal(socket.menuProbes.length, 4);
  socket.menuAnchorReady = true;
  t.mock.timers.tick(499);
  assert.equal(socket.menuProbes.length, 4);
  t.mock.timers.tick(1);
  await flushTasks();
  assert.equal(socket.menuProbes.length, 5);
  assert.deepEqual(info, [
    'Native menu hook: ok (var=e, scope=0, method=setVar, sig=function(arity=1))',
  ]);
  await fsm.update({ code: 'updated', bundleHash: 'b' });
  t.mock.timers.tick(5000);
  await flushTasks();
  assert.equal(socket.menuProbes.length, 5);
  await fsm.teardown();
});

test('stops after eight native menu retries and logs the final reason once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const socket = new MockTransport();
  const info: string[] = [];
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => null,
    fail,
    (line) => info.push(line),
  );
  await fsm.attach(bundle);
  await flushTasks();
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(info, []);
    t.mock.timers.tick(500);
    await flushTasks();
  }
  assert.equal(socket.menuProbes.length, 18);
  assert.deepEqual(info, ['Native menu hook: anchor_missing']);
  await fsm.update({ code: 'updated', bundleHash: 'b' });
  t.mock.timers.tick(5000);
  await flushTasks();
  assert.equal(socket.menuProbes.length, 18);
  await fsm.teardown();
});

for (const event of ['teardown', 'close', 'destroyed', 'cleared'] as const) {
  test(`cancels the pending native menu retry on ${event}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const socket = new MockTransport();
    const info: string[] = [];
    const fsm = createTargetFsm(
      target,
      async () => socket,
      async () => null,
      fail,
      (line) => info.push(line),
    );
    await fsm.attach(bundle);
    await flushTasks();
    assert.equal(socket.menuProbes.length, 2);
    if (event === 'teardown') await fsm.teardown();
    if (event === 'close') socket.close();
    if (event === 'destroyed')
      socket.emit('Runtime.executionContextDestroyed', { executionContextId: 1 });
    if (event === 'cleared') socket.emit('Runtime.executionContextsCleared');
    t.mock.timers.tick(5000);
    await flushTasks();
    assert.equal(socket.menuProbes.length, 2);
    assert.deepEqual(info, []);
    await fsm.teardown();
  });
}

test('iframe requests are ignored and navigation to an ineligible frame blocks reinjection', async () => {
  const socket = new MockTransport();
  let calls = 0;
  const errors: unknown[] = [];
  const fsm = createTargetFsm(
    target,
    async () => socket,
    async () => {
      calls++;
      return null;
    },
    (error) => errors.push(error),
  );
  await fsm.attach(bundle);
  socket.request({ id: 1, method: 'config:reset' }, 42);
  socket.request({ id: 1, method: 'invalid' });
  assert.equal(calls, 0);
  socket.url = 'https://example.org';
  socket.emit('Page.loadEventFired');
  await until(() => socket.closed);
  assert.equal(errors.length, 1);
  assert.deepEqual(socket.evaluations, ['first']);
});

test('sidecar dispatch, bundle watcher, master disable and shutdown in a temporary home', async (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const file = join(paths.dataDir, 'bundle.js');
  const code = readFileSync(new URL('../dist/injected/bundle.js', import.meta.url), 'utf8');
  atomicWrite(file, code);
  atomicWrite(paths.hooks, readFileSync(new URL('../hooks.json', import.meta.url), 'utf8'));
  atomicWrite(paths.relaunch, JSON.stringify({ lastRelaunch: Date.now(), consecutiveFailures: 2 }));
  const socket = new MockTransport();
  const stop = startSidecar(
    paths,
    file,
    async () => [target],
    async () => socket,
    { env: {} },
  );
  t.after(stop);
  await until(() => socket.evaluations.length > 0);
  assert.ok(existsSync(paths.pid));
  assert.deepEqual(JSON.parse(readFileSync(paths.relaunch, 'utf8')), {
    lastRelaunch: 0,
    consecutiveFailures: 0,
  });
  const window: { __aether?: { version: string } } = {};
  runInNewContext(socket.evaluations[0] ?? '', { window });
  assert.equal(window.__aether?.version, VERSION);
  socket.request({ method: 'config:patch', id: 1, params: { customCssEnabled: true } });
  await until(() => socket.evaluations.some((e) => e.includes('config:updated')));
  assert.equal(JSON.parse(readFileSync(paths.config, 'utf8')).customCssEnabled, true);
  assert.ok(existsSync(join(paths.dataDir, 'custom.css')));
  socket.request({ method: 'runtime:status', id: 2 });
  await until(() => socket.evaluations.some((e) => e.includes('connected')));
  socket.request({ method: 'subagents:wakeupStatus', id: 'wakeup' });
  await until(() => socket.evaluations.some((e) => e.includes('preToolHookConfigured\\":true')));
  atomicWrite(file, code + '\n// changed');
  await until(() => socket.evaluations.some((e) => e.endsWith('// changed')));
  socket.request({ method: 'config:patch', id: 3, params: { enabled: false } });
  await until(() => socket.closed);
  runInNewContext(socket.evaluations.at(-1) ?? '', { window });
  assert.equal(window.__aether, undefined);
  await stop();
  assert.equal(existsSync(paths.pid), false);
  assert.match(readFileSync(paths.log, 'utf8'), /Sidecar stopped/);
});

test('sidecar stops gracefully when its own bundle content changes', async (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const bundleFile = join(paths.dataDir, 'bundle.js');
  const selfFile = join(paths.dataDir, 'main.mjs');
  atomicWrite(bundleFile, '/* renderer fixture */');
  atomicWrite(selfFile, '/* sidecar v1 */');
  const socket = new MockTransport();
  const stop = startSidecar(
    paths,
    bundleFile,
    async () => [target],
    async () => socket,
    { env: {} },
    selfFile,
    { exit() {} },
  );
  t.after(stop);
  await until(() => socket.evaluations.length > 0);

  atomicWrite(selfFile, '/* sidecar v1 */');
  await settleWatch(200);
  assert.ok(existsSync(paths.pid));
  atomicWrite(selfFile, '');
  await settleWatch(200);
  assert.ok(existsSync(paths.pid));

  atomicWrite(selfFile, '/* sidecar v2 */');
  await until(() => !existsSync(paths.pid));
  assert.ok(socket.closed);
  assert.equal(socket.methods.at(-1), 'Runtime.removeBinding');
  assert.match(socket.evaluations.at(-1) ?? '', /runtime:teardown/);
  const log = readFileSync(paths.log, 'utf8');
  assert.match(log, /Sidecar bundle changed, restarting\n[^\n]*Sidecar stopped/);
});

test('sidecar keeps transcript windows independent while quota refresh and partition updates run', async (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const file = join(paths.dataDir, 'bundle.js');
  atomicWrite(file, '/* renderer fixture */');
  const response = {
    type: 'PLANNER_RESPONSE',
    step_index: 2,
    created_at: '2026-12-10T10:00:03.000Z',
    model: 'gemini-3.1-pro',
    input_tokens: 100,
    cache_read_tokens: 50,
    output_tokens: 20,
    tool_calls: [],
  };
  const logPath = (id: string) =>
    join(paths.brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
  atomicWrite(logPath('conversation-a'), JSON.stringify(response) + '\n');
  atomicWrite(logPath('conversation-b'), JSON.stringify({ ...response, input_tokens: 200 }) + '\n');
  const source: ProjectPartitionsState = {
    partitions: [{ id: 'trim', name: 'triminfo', collapsed: false }],
    projectToPartition: { 'file:///tmp/project': 'trim' },
    expandedProjects: ['file:///tmp/project'],
  };
  const prism = JSON.stringify(source);
  atomicWrite(paths.prismPartitions, prism);

  const first = new MockTransport();
  const second = new MockTransport();
  const secondTarget = {
    ...target,
    id: '2',
    webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/2',
  };
  let releaseQuota: () => void = () => {};
  const quotaPending = new Promise<void>((resolve) => {
    releaseQuota = resolve;
  });
  let fraction = 0.5;
  let lsCalls = 0;
  const stop = startSidecar(
    paths,
    file,
    async () => [target, secondTarget],
    async (url) => (url === target.webSocketDebuggerUrl ? first : second),
    {
      env: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999',
        ANTIGRAVITY_CSRF_TOKEN: 'fixture',
      },
      async fetch(_url, init) {
        lsCalls++;
        assert.equal(new Headers(init?.headers).get('x-codeium-csrf-token'), 'fixture');
        await quotaPending;
        return Response.json({
          userStatus: {
            quotaGroups: [
              {
                id: 'gemini',
                label: 'Gemini',
                buckets: [
                  { window: '5h', remainingFraction: fraction, resetAt: 1_700_000_000_000 },
                ],
              },
            ],
          },
        });
      },
    },
  );
  t.after(releaseQuota);
  t.after(stop);
  await until(() => first.evaluations.length > 0 && second.evaluations.length > 0);

  let requestId = 0;
  async function rpc<M extends keyof RpcResults>(
    socket: MockTransport,
    method: M,
    params?: unknown,
  ): Promise<RpcResults[M]> {
    const id = ++requestId;
    socket.request({ id, method, params });
    const find = () => socket.downstream.find((message) => 'id' in message && message.id === id);
    await until(() => !!find());
    const reply = find();
    assert.ok(reply && 'id' in reply && reply.ok, method);
    assert.ok(isRpcResult(method, reply.result), method);
    return reply.result;
  }

  assert.equal(lsCalls, 0);
  const active = await rpc(first, 'telemetry:setActive', { conversationId: 'conversation-a' });
  assert.equal(active?.contextUsedTokens, 150);
  const latest = await rpc(second, 'telemetry:setActive', { conversationId: null });
  assert.equal(latest?.conversationId, 'conversation-b');
  assert.equal((await rpc(first, 'telemetry:get'))?.conversationId, 'conversation-a');
  assert.equal((await rpc(first, 'quota:get')).offline, true);
  releaseQuota();
  assert.equal((await rpc(first, 'quota:refresh')).groups[0]?.buckets[0]?.remainingFraction, 0.5);
  const quotaEvents = () =>
    first.downstream.filter((message) => 'event' in message && message.event === 'quota:updated')
      .length;
  assert.equal(quotaEvents(), 1);
  await rpc(first, 'quota:refresh');
  assert.equal(quotaEvents(), 1);
  fraction = 0.75;
  await rpc(first, 'quota:refresh');
  assert.equal(quotaEvents(), 2);
  const previousQuota = await rpc(first, 'quota:get');
  const reported = {
    groups: [
      {
        id: 'renderer',
        label: 'Gemini from renderer',
        buckets: [{ window: 'weekly', remainingFraction: 0.3, resetAt: null }],
      },
    ],
    updatedAt: (previousQuota.updatedAt ?? 0) + 1,
    stale: false,
    offline: false,
  };
  assert.deepEqual(await rpc(first, 'quota:report', reported), reported);
  assert.deepEqual(await rpc(second, 'quota:get'), reported);
  assert.deepEqual(JSON.parse(readFileSync(paths.quotaCache, 'utf8')), reported);
  assert.deepEqual(second.downstream.at(-2), { event: 'quota:updated', data: reported });
  assert.equal(quotaEvents(), 3);

  assert.deepEqual(await rpc(first, 'partitions:get'), EMPTY_PARTITIONS);
  assert.deepEqual(await rpc(first, 'partitions:prismStatus'), {
    status: 'available',
    partitionCount: 1,
    projectCount: 1,
    sourcePath: paths.prismPartitions,
  });
  const imported = await rpc(first, 'partitions:migratePrism');
  assert.deepEqual(imported, { state: source, importedPartitions: 1, importedProjects: 1 });
  assert.equal(readFileSync(paths.prismPartitions, 'utf8'), prism);
  const rearranged: ProjectPartitionsState = {
    ...source,
    partitions: [{ id: 'trim', name: 'triminfo', collapsed: true }],
  };
  assert.deepEqual(await rpc(second, 'partitions:save', rearranged), rearranged);
  atomicWrite(paths.partitions, JSON.stringify(source));
  await until(
    () =>
      first.downstream.filter(
        (message) => 'event' in message && message.event === 'partitions:updated',
      ).length === 3,
  );
  assert.deepEqual(await rpc(second, 'partitions:get'), source);

  const content = JSON.stringify({
    sidebar: { groups: [{ id: 'local', name: 'Local', projects: ['project-id'] }] },
  });
  const local = await rpc(first, 'partitions:importPrismJson', { content });
  assert.deepEqual(local, {
    state: {
      partitions: [...source.partitions, { id: 'local', name: 'Local', collapsed: false }],
      projectToPartition: { ...source.projectToPartition, 'project-id': 'local' },
      expandedProjects: source.expandedProjects,
    },
    importedPartitions: 1,
    importedProjects: 1,
  });
  await until(() =>
    second.downstream.some(
      (message) =>
        'event' in message &&
        message.event === 'partitions:updated' &&
        message.data.projectToPartition['project-id'] === 'local',
    ),
  );
  assert.deepEqual(await rpc(second, 'partitions:importPrismJson', { content }), {
    state: local.state,
    importedPartitions: 0,
    importedProjects: 0,
  });

  function telemetryPushes(socket: MockTransport) {
    return socket.downstream.flatMap((message) =>
      'event' in message && message.event === 'telemetry:updated' ? [message.data] : [],
    );
  }
  appendFileSync(
    logPath('conversation-a'),
    JSON.stringify({
      ...response,
      step_index: 3,
      input_tokens: 300,
    }) + '\n',
  );
  // The second renderer pins its own selection before the latest-transcript cache expires.
  await rpc(second, 'telemetry:setActive', { conversationId: 'conversation-b' });
  await until(() => telemetryPushes(first).length === 1);
  assert.equal(telemetryPushes(first)[0]?.contextUsedTokens, 350);
  assert.equal(telemetryPushes(first)[0]?.conversationId, 'conversation-a');
  assert.deepEqual(telemetryPushes(second), []);
  await settleWatch(1600);
  assert.equal(telemetryPushes(first).length, 1);
  await stop();
});
