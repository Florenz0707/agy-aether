import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createWorkerProgressUi } from '../src/injected/worker-progress-ui.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import {
  MAX_WORKER_PROGRESS_SUMMARY,
  type WorkerProgressKind,
  type WorkerSummary,
} from '../src/shared/subagents.ts';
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
  const state: RendererState = { config: structuredClone(DEFAULT_CONFIG), assets: {}, workers };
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
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 80_000 });
  const f = fixture([
    worker({
      conversationId: 'chat-a',
      currentPhase: '改文件',
      progressEvents: [{ at: 75_000, kind: 'phase', summary: '执行命令' }],
    }),
    worker({ id: 'orphan' }),
  ]);
  t.after(f.unmount);
  const trigger = f.find('trigger');
  assert.equal(trigger?.parentNode, f.toolbar);
  assert.equal(trigger?.innerText, 'Codex · 运行中 1m12s');
  trigger?.click();
  assert.ok(f.find('popover'));
  assert.match(f.find('meta')?.innerText ?? '', / · 改文件$/);
  assert.equal(f.find('kind')?.innerText, '阶段');
  assert.equal(f.find('summary')?.innerText, '执行命令');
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

test('deduplicates the running phase and keeps the capsule after telemetry', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 80_000 });
  const current = worker({ conversationId: 'chat-a', currentPhase: '运行中' });
  const f = fixture([current]);
  t.after(f.unmount);
  const trigger = f.find('trigger');
  assert.equal(trigger?.innerText, 'Codex · 运行中 1m12s');
  f.ui.update({ ...f.state, workers: [{ ...current, currentPhase: ' Running ' }] });
  assert.equal(trigger?.innerText, 'Codex · 运行中 1m12s');
  assert.match(f.find('style')?.textContent ?? '', /margin-inline-start: auto;/);

  const telemetry = f.doc.createElement('div');
  telemetry.setAttribute('data-aether-ui', 'telemetry');
  f.toolbar.append(telemetry);
  f.mutation({ type: 'childList', target: f.toolbar, addedNodes: [telemetry] });
  f.deliver();
  assert.deepEqual(f.toolbar.children, [telemetry, trigger]);

  f.toolbar.removeAttribute('data-testid');
  const model = f.doc.createElement('button');
  model.setAttribute('data-testid', 'model-selector-trigger');
  const send = f.doc.createElement('button');
  f.toolbar.prepend(model);
  f.toolbar.append(send);
  f.ui.update(f.state);
  assert.deepEqual(f.toolbar.children, [model, telemetry, trigger, send]);

  const right = f.doc.createElement('div');
  const permission = f.doc.createElement('button');
  permission.textContent = '本地权限';
  right.append(permission, send);
  f.toolbar.setAttribute('data-testid', 'agent-input-toolbar');
  f.toolbar.append(right);
  f.ui.update(f.state);
  assert.deepEqual(f.toolbar.children, [model, telemetry, right]);
  assert.deepEqual(right.children, [trigger, permission, send]);
  permission.textContent = '自动';
  f.ui.update(f.state);
  assert.deepEqual(right.children, [trigger, permission, send]);
});

test('right-aligns the popover and scrolls to the latest event on open, reopen, tab changes and updates', (t) => {
  const first = worker({ conversationId: 'chat-a' });
  const second = worker({ id: 'worker-b', conversationId: 'chat-a' });
  const f = fixture([first, second]);
  t.after(f.unmount);
  const trigger = f.find('trigger');
  assert.ok(trigger);
  Object.assign(trigger.rect, { left: 980, right: 1100, top: 700, bottom: 730 });
  const append = f.doc.body.append.bind(f.doc.body);
  t.mock.method(f.doc.body, 'append', (...nodes: Parameters<typeof append>) => {
    append(...nodes);
    const timeline = f.find('timeline');
    if (timeline && !('scrollHeight' in timeline)) {
      Object.assign(timeline, { scrollHeight: 240, scrollTop: 0 });
    }
  });

  trigger.click();
  const popover = f.find('popover');
  assert.ok(popover);
  assert.equal(popover.style.left, '700px');
  assert.equal(popover.style.bottom, '108px');
  trigger.rect.right = 1210;
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(popover.style.left, '792px');
  const timeline = f.find('timeline');
  assert.ok(timeline);
  assert.equal(Reflect.get(timeline, 'scrollTop'), 240);
  Object.assign(timeline, { scrollHeight: 260, scrollTop: 0 });
  f.flushFrame();
  assert.equal(Reflect.get(timeline, 'scrollTop'), 260);
  const initialRow = timeline.firstElementChild;

  trigger.click();
  assert.equal(f.find('popover'), null);
  Object.assign(timeline, { scrollTop: 0 });
  trigger.click();
  assert.equal(timeline.firstElementChild, initialRow);
  assert.equal(Reflect.get(timeline, 'scrollTop'), 260);
  Object.assign(timeline, { scrollHeight: 280, scrollTop: 0 });
  f.flushFrame();
  assert.equal(Reflect.get(timeline, 'scrollTop'), 280);

  Object.assign(timeline, { scrollTop: 0 });
  f.find('tabs')?.children[1]?.click();
  assert.equal(Reflect.get(timeline, 'scrollTop'), 280);
  Object.assign(timeline, { scrollHeight: 290, scrollTop: 0 });
  f.ui.update({
    ...f.state,
    workers: [
      first,
      { ...second, progressEvents: [{ kind: 'thinking', at: 80_000, summary: '最新进展' }] },
    ],
  });
  assert.match(timeline.innerText, /最新进展/);
  assert.equal(Reflect.get(timeline, 'scrollTop'), 290);
  trigger.click();
  assert.equal(f.frames.size, 0);
});

test('aligns one-shot updates to the oldest running worker without querying the DOM on each tick', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 80_200 });
  const newer = worker({ conversationId: 'chat-a', createdAt: 79_020 });
  const older = worker({ id: 'oldest', conversationId: 'chat-a', createdAt: 78_450 });
  const f = fixture([newer, older]);
  t.after(f.unmount);
  const label = f.find('label');
  assert.equal(label?.innerText, '2 个子任务运行中 · 1s');
  const queries = t.mock.method(f.doc, 'querySelectorAll');
  t.mock.timers.tick(265);
  assert.equal(label?.innerText, '2 个子任务运行中 · 1s');
  t.mock.timers.tick(1);
  assert.equal(label?.innerText, '2 个子任务运行中 · 2s');
  t.mock.timers.tick(1_000);
  assert.equal(label?.innerText, '2 个子任务运行中 · 3s');
  assert.equal(queries.mock.callCount(), 0);

  f.ui.update({ ...f.state, workers: [newer] });
  assert.equal(label?.innerText, 'Codex · 运行中 2s');
  t.mock.timers.tick(569);
  assert.equal(label?.innerText, 'Codex · 运行中 2s');
  t.mock.timers.tick(1);
  assert.equal(label?.innerText, 'Codex · 运行中 3s');
});

test('renders the latest 20 events and confirms cancellation for the selected worker', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 80_000 });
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
  assert.match(css, /worker-progress-trigger"\]\.aether-button\s*\{[^}]+font-size: 12px;/);
  assert.match(css, /worker-progress-popover"\] h2\s*\{[^}]+white-space: nowrap;/);
  assert.match(css, /worker-progress-task-role"\]\s*\{[^}]+color: var\(--aether-ui-muted\);/);
  assert.match(css, /width: min\(420px, calc\(100vw - 16px\)\)/);
  assert.match(css, /padding: 10px 12px 8px;/);
  assert.match(
    css,
    /worker-progress-timeline"\]\s*\{[^}]+padding-inline-end: 8px; margin: 6px 0 0;[^}]+scrollbar-gutter: stable;/,
  );
  assert.match(css, /worker-progress-cancel"\]\s*\{ margin-top: 8px; \}/);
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
  assert.equal(f.find('title')?.innerText, '执行进度 Claude sonnet');
  assert.equal(f.find('task-role')?.innerText, '审查');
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
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 80_000 });
  const start = t.mock.method(globalThis, 'setTimeout');
  const stop = t.mock.method(globalThis, 'clearTimeout');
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
  t.mock.timers.tick(1_016);
  assert.match(f.find('trigger')?.innerText ?? '', /1m13s/);

  let timer = lastTimer();
  f.setFocus(false);
  assertStopped(timer);
  assert.match(f.find('trigger')?.innerText ?? '', /1m13s/);
  f.setFocus(true);
  assert.match(f.find('trigger')?.innerText ?? '', /1m18s/);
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

test('shows live usage and keeps the most recently finished batch in the current conversation', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 400_000 });
  const start = t.mock.method(globalThis, 'setTimeout');
  const stop = t.mock.method(globalThis, 'clearTimeout');
  const running = worker({
    batchId: 'batch-a',
    conversationId: 'chat-a',
    target: 'codex::gpt-6.2-sol',
    role: '开发',
    reasoningEffort: 'high',
    createdAt: 100_000,
  });
  const older = worker({
    id: 'older',
    conversationId: 'chat-a',
    kind: 'claude',
    status: 'completed',
    createdAt: 300_000,
    finishedAt: 360_000,
  });
  const f = fixture([older, running]);
  t.after(f.unmount);
  f.state.config.subagents.defaultEffort = 'medium';
  f.ui.update(f.state);
  const trigger = f.find('trigger');
  assert.match(trigger?.innerText ?? '', /^Codex · 运行中/);
  trigger?.click();
  assert.equal(f.find('title')?.innerText, '执行进度 Codex gpt-6.2-sol-high');
  assert.equal(f.find('title')?.nextSibling, f.find('task-role'));
  assert.equal(f.find('task-role')?.innerText, '开发');
  assert.equal(f.find('task-role')?.hidden, false);
  assert.equal(f.find('usage')?.innerText, '等待用量统计');
  assert.equal(f.find('tabs')?.children.length, 0);

  const usage = {
    totalTokens: 4_034_300,
    inputTokens: 4_000_000,
    cachedInputTokens: 3_880_000,
    outputTokens: 34_300,
  };
  f.ui.update({ ...f.state, workers: [older, { ...running, usage }] });
  const usageLabel = '输入 4M · 输出 34.3k · 命中 97.0%';
  assert.equal(f.find('usage')?.innerText, usageLabel);
  const withUsage = (inputTokens: number, cachedInputTokens: number) =>
    f.ui.update({
      ...f.state,
      workers: [older, { ...running, usage: { ...usage, inputTokens, cachedInputTokens } }],
    });
  withUsage(10, 20);
  assert.match(f.find('usage')?.innerText ?? '', /命中 100\.0%$/);
  withUsage(0, 0);
  assert.match(f.find('usage')?.innerText ?? '', /命中 0\.0%$/);
  const timer = start.mock.calls[0]?.result;
  assert.ok(timer);
  f.find('cancel')?.click();
  assert.ok(f.find('confirm'));

  const finished = { ...running, status: 'completed' as const, finishedAt: 394_000, usage };
  const peer = worker({
    id: 'peer',
    batchId: 'batch-a',
    conversationId: 'chat-a',
    kind: 'direct-api',
    role: '',
    target: 'provider-x::model-x',
    reasoningEffort: '',
    status: 'timeout',
    finishedAt: 382_000,
  });
  const elsewhere = worker({
    ...finished,
    id: 'other',
    conversationId: 'chat-b',
    kind: 'claude',
    finishedAt: 399_000,
  });
  f.ui.update({ ...f.state, workers: [older, elsewhere, peer, finished] });
  assert.equal(trigger?.innerText, 'Codex · 空闲中');
  assert.equal(f.find('meta')?.innerText, '已完成 · 耗时 4m 54s');
  assert.equal(f.find('usage')?.innerText, usageLabel);
  assert.equal(f.find('cancel'), null);
  assert.equal(f.find('confirm'), null);
  assert.ok(stop.mock.calls.some((call) => call.arguments[0] === timer));
  const tabs = f.find('tabs')?.children;
  assert.equal(tabs?.length, 2);
  assert.equal(tabs?.[1]?.innerText, 'Direct API · model-x-medium');
  tabs?.[1]?.click();
  assert.equal(f.find('task-role')?.hidden, true);
  assert.equal(f.find('meta')?.innerText, '已超时 · 耗时 6m 14s');
  assert.equal(f.find('usage')?.innerText, '暂无用量统计');

  t.mock.timers.tick(60_000);
  f.setFocus(false);
  f.setFocus(true);
  f.switchTo('chat-b');
  assert.equal(f.find('popover'), null);
  assert.equal(trigger?.innerText, 'Claude · 空闲中');
  trigger?.click();
  assert.equal(f.find('tabs')?.children.length, 0);
  f.switchTo('chat-c');
  assert.equal(f.find('trigger'), null);
  assert.equal(start.mock.callCount(), 1);
  assert.equal(f.frames.size, 0);
});

test('the timeline repairs legacy hard cuts and preserves summaries with an ellipsis', (t) => {
  const opening = '已读取任务配置，正在检查会话';
  const legacy = `${opening}；${'中'.repeat(MAX_WORKER_PROGRESS_SUMMARY)}`;
  const f = fixture([
    worker({
      conversationId: 'chat-a',
      progressEvents: [
        { at: 10, kind: 'read', summary: legacy.slice(0, MAX_WORKER_PROGRESS_SUMMARY) },
        { at: 20, kind: 'edit', summary: legacy },
        { at: 30, kind: 'output', summary: '段'.repeat(MAX_WORKER_PROGRESS_SUMMARY - 3) + '...' },
      ],
    }),
  ]);
  t.after(f.unmount);
  f.find('trigger')?.click();
  assert.deepEqual(
    f
      .find('timeline')
      ?.querySelectorAll('[data-aether-ui="worker-progress-summary"]')
      .map((row) => row.innerText),
    [`${opening}...`, `${opening}...`, '段'.repeat(MAX_WORKER_PROGRESS_SUMMARY - 3) + '...'],
  );
});

test('a session with terminal-only history reports status and never starts an elapsed clock', (t) => {
  const start = t.mock.method(globalThis, 'setTimeout');
  const terminal = worker({
    conversationId: 'chat-a',
    status: 'failed',
    elapsedMs: 82_000,
    finishedAt: null,
    usage: { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
  });
  const f = fixture([terminal]);
  t.after(f.unmount);
  f.find('trigger')?.click();
  assert.equal(f.find('meta')?.innerText, '执行失败 · 耗时 1m 22s');
  assert.equal(f.find('usage')?.innerText, '暂无用量统计');
  f.ui.update({ ...f.state, workers: [{ ...terminal, status: 'aborted' }] });
  assert.equal(f.find('meta')?.innerText, '已中止 · 耗时 1m 22s');
  assert.equal(f.find('cancel'), null);
  assert.equal(start.mock.callCount(), 0);
});
