import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createWorkerProgressUi } from '../src/injected/worker-progress-ui.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import type { WorkerProgressKind, WorkerSummary } from '../src/shared/subagents.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function worker(overrides: Partial<WorkerSummary> = {}): WorkerSummary {
  return {
    id: 'worker-a',
    kind: 'codex',
    target: 'gpt',
    role: '实现',
    status: 'running',
    permission: 'read-only',
    createdAt: 8_000,
    heartbeatAt: 77_000,
    finishedAt: null,
    ...overrides,
  };
}

function fixture(workers: WorkerSummary[]) {
  const dom = rendererDom();
  const navigation = new EventTarget();
  Object.assign(dom.window, { navigation });
  const view = dom.doc.createElement('div');
  view.setAttribute('data-testid', 'conversation-view');
  view.setAttribute('data-conversation-id', 'chat-a');
  const toolbar = dom.doc.createElement('div');
  toolbar.setAttribute('data-testid', 'agent-input-toolbar');
  view.append(toolbar);
  dom.doc.body.append(view);
  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  });
  const ui = createWorkerProgressUi(dom.document);
  const state: RendererState = { config: DEFAULT_CONFIG, assets: {}, workers };
  ui.mount(state, {
    document: dom.document,
    bridge,
    listFonts: async () => [],
    refreshAssets: async () => {},
    getModuleHealth: () => [],
    refreshQuota: async () => {
      throw new Error('Unexpected quota request');
    },
  });
  function find(name: string) {
    return dom.doc.querySelector(`[data-aether-ui="worker-progress-${name}"]`);
  }
  function switchTo(id: string) {
    view.setAttribute('data-conversation-id', id);
    dom.mutation({ type: 'attributes', target: view, attributeName: 'data-conversation-id' });
    dom.deliver();
  }
  function unmount() {
    ui.unmount();
    bridge.dispose();
  }
  return { ...dom, ui, bridge, state, toolbar, navigation, requests, find, switchTo, unmount };
}

test('the trigger and portal belong to the current conversation, including while the host switches', (t) => {
  const f = fixture([
    worker({ conversationId: 'chat-a', currentPhase: '改文件' }),
    worker({ id: 'orphan' }),
  ]);
  t.after(f.unmount);
  const trigger = f.find('trigger');
  assert.equal(trigger?.parentNode, f.toolbar);
  assert.match(trigger?.innerText ?? '', /Codex · 运行中 .* · 改文件/);
  trigger?.click();
  assert.ok(f.find('popover'));
  f.find('cancel')?.click();
  assert.ok(f.find('confirm'));
  f.switchTo('chat-b');
  assert.equal(f.find('confirm'), null);
  assert.equal(f.requests.length, 0);
  assert.equal(f.find('trigger'), null);
  assert.equal(f.find('popover'), null);
  f.switchTo('chat-a');
  assert.ok(f.find('trigger'));
  assert.equal(f.find('popover'), null);

  f.window.history.pushState(null, '', '/conversation/chat-b');
  f.navigation.dispatchEvent(new Event('currententrychange'));
  assert.equal(f.find('trigger'), null, 'the route takes precedence over stale conversation DOM');
  f.window.history.replaceState(null, '', '/conversation/chat-a');
  f.window.dispatchEvent(new Event('hashchange'));
  assert.ok(f.find('trigger'));

  f.ui.update({ ...f.state, workers: [worker({ id: 'orphan' })] });
  assert.equal(f.find('trigger'), null);
});

test('renders the latest 20 events and confirms cancellation for the selected worker', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 80_000 });
  const kinds: WorkerProgressKind[] = [
    'read',
    'edit',
    'command',
    'thinking',
    'tool',
    'output',
    'error',
    'phase',
  ];
  const events = Array.from({ length: 24 }, (_, index) => ({
    at: 55_000 + index * 1_000,
    kind: kinds[index % kinds.length]!,
    summary: `动态 ${index}`,
  }));
  const f = fixture([
    worker({ conversationId: 'chat-a', progressEvents: events, timeoutMs: 120_000 }),
    worker({
      id: 'worker-b',
      conversationId: 'chat-a',
      kind: 'claude',
      role: '审查',
      target: 'sonnet',
      lastActivity: '检查变更',
    }),
  ]);
  t.after(f.unmount);
  const trigger = f.find('trigger');
  assert.equal(trigger?.innerText, '2 个子任务运行中 · 1m12s');
  trigger?.click();
  assert.equal(f.find('popover')?.parentNode, f.doc.body);
  const css = f.find('style')?.textContent ?? '';
  assert.match(
    css,
    /\[data-aether-ui="worker-progress-popover"\] \{\s*position: fixed; z-index: 9999;/,
  );
  assert.doesNotMatch(css, /mascot-rig/);
  const activeMeta = f.find('meta')?.innerText ?? '';
  assert.equal(activeMeta, '已运行 1m12s · 活跃中');
  assert.doesNotMatch(activeMeta, /超时上限/);
  f.state.workers = [
    worker({
      conversationId: 'chat-a',
      progressEvents: events,
      timeoutMs: 120_000,
      heartbeatAt: 74_000,
    }),
    worker({
      id: 'worker-b',
      conversationId: 'chat-a',
      kind: 'claude',
      role: '审查',
      target: 'sonnet',
      lastActivity: '检查变更',
      alive: false,
      heartbeatAt: 78_000,
    }),
  ];
  f.ui.update(f.state);
  const staleMeta = f.find('meta')?.innerText ?? '';
  assert.equal(staleMeta, '已运行 1m12s · 6s 前活跃');
  assert.doesNotMatch(staleMeta, /超时上限/);
  const timeline = f.find('timeline');
  assert.equal(timeline?.children.length, 20);
  assert.match(timeline?.children[0]?.innerText ?? '', /动态 4/);
  assert.match(timeline?.children.at(-1)?.innerText ?? '', /动态 23/);
  assert.deepEqual(
    new Set(timeline?.children.map((row) => row.getAttribute('data-kind'))),
    new Set(kinds),
  );

  const tabs = f.find('tabs')?.children;
  assert.equal(tabs?.length, 2);
  tabs?.[1]?.click();
  assert.equal(tabs?.[1]?.getAttribute('aria-pressed'), 'true');
  assert.match(f.find('task')?.innerText ?? '', /Claude · 审查 · sonnet/);
  assert.equal(f.find('timeline')?.innerText, '检查变更');
  f.find('cancel')?.click();
  assert.equal(f.requests.length, 0);
  const confirm = f.find('confirm');
  assert.ok(confirm);
  confirm.querySelector('button[data-variant="danger"]')?.click();
  assert.equal(
    confirm.querySelector('button[data-variant="danger"]')?.getAttribute('data-loading'),
    'true',
  );
  assert.equal(f.requests[0]?.method, 'subagents:cancelWorker');
  assert.deepEqual(f.requests[0]?.params, { sessionId: 'worker-b' });
  f.bridge.handleDownstream({
    id: f.requests[0]?.id,
    ok: true,
    result: { ...f.state.workers?.[1], status: 'aborted', finishedAt: 80_000 },
  });
  await flush();
  assert.equal(f.find('confirm'), null);
  f.key({ key: 'Escape' });
  assert.equal(f.find('popover'), null);
  assert.equal(f.doc.activeElement, trigger);
  trigger?.click();
  f.pointer(f.doc.body, 'pointerdown');
  assert.equal(f.find('popover'), null);
});

test('the elapsed clock pauses on blur, hidden tabs and reduced motion and tears down cleanly', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 80_000 });
  const start = t.mock.method(globalThis, 'setInterval');
  const stop = t.mock.method(globalThis, 'clearInterval');
  const f = fixture([worker({ conversationId: 'chat-a' })]);
  t.after(f.unmount);
  const lastTimer = () => start.mock.calls.at(-1)?.result;
  const assertStopped = (timer: unknown) => {
    assert.ok(stop.mock.calls.some((call) => call.arguments[0] === timer));
    const before = start.mock.callCount();
    t.mock.timers.tick(5_000);
    assert.equal(start.mock.callCount(), before);
  };
  assert.equal(start.mock.callCount(), 1);
  t.mock.timers.tick(1_000);
  assert.match(f.find('trigger')?.innerText ?? '', /1m13s/);

  let timer = lastTimer();
  f.setFocus(false);
  assertStopped(timer);
  assert.match(f.find('trigger')?.innerText ?? '', /1m13s/);
  f.setFocus(true);
  timer = lastTimer();
  f.setHidden(true);
  assertStopped(timer);
  f.setHidden(false);
  timer = lastTimer();
  f.setReducedMotion(true);
  assertStopped(timer);
  f.setReducedMotion(false);
  timer = lastTimer();
  f.switchTo('chat-b');
  assertStopped(timer);
  assert.equal(f.find('trigger'), null);
  f.switchTo('chat-a');
  timer = lastTimer();
  f.ui.update({ ...f.state, workers: [] });
  assertStopped(timer);
  f.ui.update(f.state);
  timer = lastTimer();
  f.find('trigger')?.click();
  f.find('cancel')?.click();
  f.unmount();
  assertStopped(timer);
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.ok(f.observers.every((observer) => !observer.active));
});
