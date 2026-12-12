import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type { Transport } from '../src/cdp/cdp-client.ts';
import type { Target } from '../src/cdp/port-discovery.ts';
import { createTargetFsm } from '../src/cdp/target-fsm.ts';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { BINDING, VERSION } from '../src/shared/protocol.ts';
import { startSidecar } from '../src/sidecar/main.ts';
import { fail, tempDir, until } from './helpers.ts';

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
    this.methods.push(method);
    if (method === 'Runtime.enable') this.context(1);
    if (method === 'Page.getFrameTree')
      return { frameTree: { frame: { id: 'main', url: this.url } } };
    if (method === 'Runtime.evaluate') this.evaluations.push(String(params.expression));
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
  const socket = new MockTransport();
  const stop = startSidecar(
    paths,
    file,
    async () => [target],
    async () => socket,
  );
  t.after(stop);
  await until(() => socket.evaluations.length > 0);
  assert.ok(existsSync(paths.pid));
  const window: { __aether?: { version: string } } = {};
  runInNewContext(socket.evaluations[0] ?? '', { window });
  assert.equal(window.__aether?.version, VERSION);
  socket.request({ method: 'config:patch', id: 1, params: { customCssEnabled: true } });
  await until(() => socket.evaluations.some((e) => e.includes('config:updated')));
  assert.equal(JSON.parse(readFileSync(paths.config, 'utf8')).customCssEnabled, true);
  assert.ok(existsSync(join(paths.dataDir, 'custom.css')));
  socket.request({ method: 'runtime:status', id: 2 });
  await until(() => socket.evaluations.some((e) => e.includes('connected')));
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
