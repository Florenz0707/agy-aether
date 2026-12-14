import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createTelemetryUi } from '../src/injected/telemetry-ui.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import {
  EMPTY_QUOTA,
  type QuotaSnapshot,
  type TelemetrySnapshot,
} from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function telemetry(conversationId = 'chat-a'): TelemetrySnapshot {
  return {
    conversationId,
    model: 'claude-sonnet',
    contextUsedTokens: 1_000,
    contextMaxTokens: 200_000,
    contextPercent: 0.5,
    contextCategories: [
      { kind: 'system', tokens: 700 },
      { kind: 'history', tokens: 300 },
    ],
    compactions: 2,
    inputTokens: 200,
    cacheReadTokens: 800,
    outputTokens: 234,
    totalTokens: 1_234,
    cacheHitRate: 0.8,
    speedTokensPerSec: 42,
    latestTtftMs: 600,
    turns: [
      {
        stepIndex: 3,
        inputTokens: 50,
        cacheReadTokens: 100,
        outputTokens: 100,
        totalTokens: 250,
        durationMs: 2_000,
        cacheHitRate: 2 / 3,
        toolCalls: 1,
        subagentTokens: 0,
      },
      {
        stepIndex: 7,
        inputTokens: 150,
        cacheReadTokens: 700,
        outputTokens: 134,
        totalTokens: 984,
        durationMs: 4_000,
        cacheHitRate: 700 / 850,
        toolCalls: 2,
        subagentTokens: 35,
      },
    ],
  };
}

function quota(): QuotaSnapshot {
  return {
    updatedAt: Date.now() - 60_000,
    stale: true,
    offline: true,
    groups: [
      {
        id: 'claude',
        label: 'Claude',
        buckets: [
          { window: '5h', remainingFraction: 0.65, resetAt: Date.now() + 8 * 60_000 },
          { window: 'weekly', remainingFraction: 0.4, resetAt: null },
        ],
      },
      {
        id: 'gemini',
        label: 'Gemini',
        buckets: [{ window: '5h', remainingFraction: 0.9, resetAt: null }],
      },
    ],
  };
}

function fixture() {
  const dom = rendererDom();
  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  });
  const ui = createTelemetryUi(dom.document);
  const state: RendererState = {
    config: structuredClone(DEFAULT_CONFIG),
    assets: {},
    quota: quota(),
  };
  let telemetryRevision = 0;
  bridge.subscribe((message) => {
    if (message.event === 'telemetry:updated') {
      ui.update({ ...state, telemetry: message.data, telemetryRevision: ++telemetryRevision });
    }
  });
  const composer = dom.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-toolbar');
  const conversation = dom.doc.createElement('div');
  conversation.setAttribute('data-testid', 'conversation-view');
  conversation.setAttribute('data-conversation-id', 'chat-a');
  function response(step?: number) {
    const item = dom.doc.createElement('div');
    item.setAttribute('data-testid', 'agent-response');
    if (step !== undefined) item.setAttribute('data-step-index', String(step));
    item.textContent = 'Native response';
    conversation.append(item);
    return item;
  }
  function attach() {
    dom.doc.body.append(conversation, composer);
  }
  function activate(id: string | null) {
    const request = requests.at(-1);
    assert.equal(request?.method, 'telemetry:setActive');
    assert.deepEqual(request.params, { conversationId: id });
    return request;
  }
  return {
    ...dom,
    ui,
    state,
    response,
    composer,
    conversation,
    requests,
    attach,
    activate,
    capsule: () => dom.doc.querySelector("[data-aether-ui='telemetry']"),
    mount: () =>
      ui.mount(state, {
        document: dom.document,
        bridge,
        listFonts: async () => [],
        refreshAssets: async () => {},
        refreshQuota: async () => EMPTY_QUOTA,
      }),
    reply(request: RpcRequest, value: TelemetrySnapshot | null) {
      bridge.handleDownstream({ id: request.id, ok: true, result: value });
    },
    reject(request: RpcRequest) {
      bridge.handleDownstream({ id: request.id, ok: false, error: 'Sidecar unavailable' });
    },
    push(value: TelemetrySnapshot | null) {
      bridge.handleDownstream({ event: 'telemetry:updated', data: value });
    },
    close() {
      ui.unmount();
      bridge.dispose();
    },
  };
}

const footer = "[data-aether-ui='turn-metrics']";

test('ignores observed attributes inside Aether UI while still syncing host attributes', (t) => {
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  const capsule = f.capsule();
  assert.ok(capsule);
  const button = capsule.querySelector('button');
  assert.ok(button);
  const placementQueries = t.mock.method(f.doc, 'querySelector');
  const queriedComposer = () =>
    placementQueries.mock.calls.some(({ arguments: [selector] }) =>
      selector.includes('agent-input-toolbar'),
    );

  capsule.setAttribute('data-testid', 'capsule');
  button.setAttribute('aria-selected', 'true');
  f.mutation({ type: 'attributes', target: capsule, attributeName: 'data-testid' });
  f.mutation({ type: 'attributes', target: button, attributeName: 'aria-selected' });
  f.deliver();
  assert.equal(queriedComposer(), false);

  f.composer.setAttribute('aria-selected', 'true');
  f.mutation({ type: 'attributes', target: f.composer, attributeName: 'aria-selected' });
  f.deliver();
  assert.equal(queriedComposer(), true);
});

test('mounts beside the native model selector and leaves the capsule in place on repeated sync', (t) => {
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.composer.removeAttribute('data-testid');
  f.composer.className = 'surface-composer-card';
  const row = f.doc.createElement('div');
  const wrapper = f.doc.createElement('div');
  const model = f.doc.createElement('button');
  model.setAttribute('data-testid', 'model-selector-trigger');
  const send = f.doc.createElement('button');
  wrapper.append(model);
  row.append(wrapper, send);
  f.composer.append(row);
  Object.assign(f.window, {
    getComputedStyle: (node: typeof row) => ({ display: node === row ? 'flex' : 'block' }),
  });
  const insertion = t.mock.method(row, 'insertBefore');

  f.mount();
  const capsule = f.capsule();
  assert.ok(capsule);
  assert.equal(wrapper.nextSibling, capsule);
  assert.equal(capsule.nextSibling, send);
  assert.equal(insertion.mock.callCount(), 1);

  f.mutation({ type: 'attributes', target: model, attributeName: 'data-testid' });
  f.deliver();
  assert.equal(insertion.mock.callCount(), 1);

  row.append(capsule);
  f.mutation({ type: 'attributes', target: model, attributeName: 'data-testid' });
  f.deliver();
  assert.equal(wrapper.nextSibling, capsule);
  assert.equal(capsule.nextSibling, send);
  assert.equal(insertion.mock.callCount(), 3);
});

test('retries a failed activation on the next visible route tick with a stable URL', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.window.history.replaceState(null, '', '/c/chat-a');
  f.mount();
  f.reject(f.activate('chat-a'));
  await new Promise(setImmediate);

  t.mock.timers.tick(1000);
  assert.equal(f.requests.length, 2);
  const retry = f.activate('chat-a');
  t.mock.timers.tick(2000);
  assert.equal(f.requests.length, 2);
  f.reply(retry, telemetry());
  await Promise.resolve();
  assert.match(
    f.capsule()?.querySelector('button')?.getAttribute('aria-label') ?? '',
    /上下文 0.5%/,
  );
});

test('keeps a newer activation pending when an earlier conversation request rejects', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  const first = f.activate('chat-a');
  f.window.history.replaceState(null, '', '/c/chat-b');
  f.window.dispatchEvent(new Event('popstate'));
  const latest = f.activate('chat-b');

  f.reject(first);
  await new Promise(setImmediate);
  t.mock.timers.tick(1000);
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.requests.length, 2);
  f.reply(latest, telemetry('chat-b'));
  await Promise.resolve();
  assert.match(
    f.capsule()?.querySelector('button')?.getAttribute('aria-label') ?? '',
    /上下文 0\.5%/,
  );
});

test('retries an empty activation once on popover open and once on tab return', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  f.reply(f.activate('chat-a'), null);
  await Promise.resolve();
  const capsule = f.capsule();
  assert.ok(capsule);
  const button = capsule.querySelector('button');
  const details = capsule.querySelector("[role='region']");
  assert.ok(button && details);

  capsule.dispatchEvent(new Event('pointerenter'));
  assert.match(details.innerText, /暂无会话数据/);
  assert.equal(f.requests.length, 2);
  const popoverRetry = f.activate('chat-a');
  button.click();
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.requests.length, 2);
  f.reply(popoverRetry, null);
  await Promise.resolve();

  f.doc.hidden = true;
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.requests.length, 2);
  f.doc.hidden = false;
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.requests.length, 3);
  f.reply(f.activate('chat-a'), telemetry());
  await Promise.resolve();
  assert.match(details.innerText, /1,000 \/ 200,000 Token/);
  assert.doesNotMatch(details.innerText, /暂无会话数据/);
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.requests.length, 3);
});

test('renders dual quota and context rings, cache/speed details, and correctly keyed turn footers', async (t) => {
  const f = fixture();
  t.after(f.close);
  const second = f.response(7);
  const first = f.response(3);
  const nonTurn = f.response(8);
  f.attach();
  f.mount();
  const request = f.activate('chat-a');
  assert.equal(f.conversation.querySelector(footer), null);
  f.reply(request, telemetry());
  await Promise.resolve();
  assert.match(first.querySelector(footer)?.innerText ?? '', /250 Token · 2 s · 缓存 66\.7%/);
  assert.match(
    second.querySelector(footer)?.innerText ?? '',
    /984 Token · 4 s · 缓存 82\.4% · 子智能体 35 Token/,
  );
  assert.match(
    second.querySelector(footer)?.title ?? '',
    /输入 150 · 缓存读取 700 · 输出 134 · 工具调用 2/,
  );
  assert.equal(nonTurn.querySelector(footer), null);
  assert.equal(first.textContent, 'Native response');

  const capsule = f.capsule();
  assert.ok(capsule);
  const button = capsule.querySelector('button');
  const details = capsule.querySelector("[role='region']");
  assert.ok(button && details);
  assert.equal(details.hidden, true);
  const rings = button.querySelectorAll('svg');
  assert.equal(rings.length, 2);
  assert.deepEqual(
    rings[0]
      ?.querySelectorAll('circle')
      .map((ring) => ring.getAttribute('stroke-dasharray'))
      .filter(Boolean),
    ['65 100', '40 100'],
  );
  assert.equal(
    rings[1]?.querySelectorAll('circle').at(-1)?.getAttribute('stroke-dasharray'),
    '0.5 100',
  );
  assert.match(button.innerText, /离线缓存.*42 tok\/s · 缓存 80%/);

  capsule.dispatchEvent(new Event('pointerenter'));
  assert.equal(details.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.match(details.innerText, /Claude.*5 小时剩余 65% · \d+ 分钟.*每周剩余 40%/);
  assert.match(details.innerText, /Gemini.*5 小时剩余 90%/);
  assert.match(details.innerText, /1,000 \/ 200,000 Token · 0\.5%.*压缩 2 次.*系统 · 700 Token/);
  assert.match(details.innerText, /合计 1,234 Token.*缓存读取 800.*首字耗时 600 ms/);
  assert.equal(details.querySelectorAll('progress').length, 2);
  const cachedQuota = f.state.quota;
  assert.ok(cachedQuota);
  f.ui.update({ ...f.state, quota: { ...cachedQuota, stale: true, offline: false } });
  assert.match(details.innerText, /宿主配额缓存/);
  assert.equal(button.querySelector('[data-offline]'), null);
  assert.ok(button.querySelector('[data-stale]'));
  const updated = telemetry();
  const updatedTurn = updated.turns[1];
  assert.ok(updatedTurn);
  updatedTurn.toolCalls = 4;
  f.ui.update({ ...f.state, telemetry: updated });
  assert.match(second.querySelector(footer)?.title ?? '', /工具调用 4/);
  capsule.dispatchEvent(new Event('pointerleave'));
  assert.equal(details.hidden, true);

  button.click();
  capsule.dispatchEvent(new Event('pointerleave'));
  assert.equal(details.hidden, false);
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, true);
  assert.equal(details.hidden, true);
});

test('reacts to late anchors, switches conversations without leaking prior turns, and tears down on toggle', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const initial = f.activate(null);
  assert.equal(f.capsule(), null);
  const response = f.response(7);
  f.attach();
  f.mutation({ type: 'childList', target: f.doc.body, addedNodes: [f.conversation, f.composer] });
  f.deliver();
  const firstRequest = f.activate('chat-a');
  f.reply(initial, telemetry('old-chat'));
  await Promise.resolve();
  assert.equal(response.querySelector(footer), null);
  f.reply(firstRequest, telemetry());
  await Promise.resolve();
  assert.match(response.querySelector(footer)?.innerText ?? '', /984 Token/);

  f.conversation.setAttribute('data-conversation-id', 'chat-b');
  f.mutation({ type: 'attributes', target: f.conversation, attributeName: 'data-conversation-id' });
  f.deliver();
  const secondRequest = f.activate('chat-b');
  assert.equal(response.querySelector(footer), null);
  const newTelemetry = { ...telemetry('chat-b'), latestTtftMs: 300 };
  f.ui.update({ ...f.state, telemetry: newTelemetry });
  f.reply(secondRequest, null);
  await Promise.resolve();
  assert.ok(response.querySelector(footer));

  f.ui.update({
    ...f.state,
    telemetry: newTelemetry,
    config: {
      ...DEFAULT_CONFIG,
      telemetry: {
        ...DEFAULT_CONFIG.telemetry,
        showQuotaRing: false,
        showContextRing: false,
        showTurnFooter: false,
      },
    },
  });
  const capsule = f.capsule();
  assert.equal(capsule?.querySelectorAll('svg').length, 0);
  assert.doesNotMatch(capsule?.innerText ?? '', /离线/);
  assert.equal(response.querySelector(footer), null);
  capsule?.querySelector('button')?.click();
  f.ui.update({
    ...f.state,
    config: { ...DEFAULT_CONFIG, telemetry: { ...DEFAULT_CONFIG.telemetry, enabled: false } },
  });
  f.activate(null);
  assert.equal(f.doc.querySelector("[data-aether-ui='telemetry-styles']"), null);
  assert.equal(f.capsule(), null);
  assert.ok(f.observers.every(({ active }) => !active));
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, false);
  assert.equal(response.textContent, 'Native response');
});

test('uses positional alignment for unmarked response lists only when all turns are present', async (t) => {
  const f = fixture();
  t.after(f.close);
  const first = f.response();
  f.attach();
  f.mount();
  f.reply(f.activate('chat-a'), telemetry());
  await Promise.resolve();
  assert.equal(first.querySelector(footer), null);

  const second = f.response();
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [second] });
  f.deliver();
  assert.match(first.querySelector(footer)?.innerText ?? '', /250 Token/);
  assert.match(second.querySelector(footer)?.innerText ?? '', /984 Token/);
});

test('detects pushState, replaceState, mutation, hash and visibility navigation and stops checking on unmount', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.window.history.pushState(null, '', '/c/initial');
  f.mount();
  f.activate('initial');
  assert.equal(f.requests.length, 1);

  f.window.history.pushState(null, '', '/c/pushed');
  t.mock.timers.tick(999);
  assert.equal(f.requests.length, 1);
  t.mock.timers.tick(1);
  f.activate('pushed');
  assert.equal(f.requests.length, 2);

  f.window.history.replaceState(null, '', '/c/replaced');
  f.mutation({
    type: 'childList',
    target: f.doc.body,
    addedNodes: [f.doc.createTextNode('native')],
  });
  f.deliver();
  f.activate('replaced');
  assert.equal(f.requests.length, 3);

  f.doc.hidden = true;
  f.window.history.pushState(null, '', '/c/hidden-tab');
  t.mock.timers.tick(2000);
  assert.equal(f.requests.length, 3);
  f.doc.hidden = false;
  f.doc.dispatchEvent(new Event('visibilitychange'));
  f.activate('hidden-tab');

  f.window.history.replaceState(null, '', '/#/c/hashed');
  f.window.dispatchEvent(new Event('hashchange'));
  f.activate('hashed');
  f.window.history.replaceState(null, '', '/c/back');
  f.window.dispatchEvent(new Event('popstate'));
  f.activate('back');
  f.ui.unmount();
  f.activate(null);
  const count = f.requests.length;
  f.window.history.pushState(null, '', '/c/unmounted');
  t.mock.timers.tick(1000);
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.requests.length, count);
});

test('accepts the matching activation reply when telemetry:updated arrives in flight', async (t) => {
  const f = fixture();
  t.after(f.close);
  const response = f.response(7);
  f.attach();
  f.mount();
  const request = f.activate('chat-a');

  f.push(telemetry('old-chat'));
  assert.equal(response.querySelector(footer), null);
  f.push({ ...telemetry(), turns: [] });
  f.push(null);
  assert.equal(response.querySelector(footer), null);

  f.reply(request, telemetry());
  await Promise.resolve();
  assert.match(response.querySelector(footer)?.innerText ?? '', /984 Token/);
  f.push(null);
  assert.equal(response.querySelector(footer), null);
  f.push(telemetry());
  f.push(telemetry('old-chat'));
  assert.match(response.querySelector(footer)?.innerText ?? '', /984 Token/);
  f.push(null);
  assert.equal(response.querySelector(footer), null);
});
