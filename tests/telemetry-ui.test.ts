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
  let quotaRefreshes = 0;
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
    quotaRefreshes: () => quotaRefreshes,
    toolbar: () => dom.doc.querySelector("[data-aether-ui='telemetry']"),
    popover: () => dom.doc.querySelector("[data-aether-ui='telemetry-popover']"),
    mount: () =>
      ui.mount(state, {
        document: dom.document,
        bridge,
        listFonts: async () => [],
        refreshAssets: async () => {},
        refreshQuota: async () => {
          quotaRefreshes++;
          return EMPTY_QUOTA;
        },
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
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  const button = toolbar.querySelector('button');
  assert.ok(button);
  const placementQueries = t.mock.method(f.doc, 'querySelector');
  const queriedComposer = () =>
    placementQueries.mock.calls.some(({ arguments: [selector] }) =>
      selector.includes('agent-input-toolbar'),
    );

  toolbar.setAttribute('data-testid', 'toolbar');
  button.setAttribute('aria-selected', 'true');
  f.mutation({ type: 'attributes', target: toolbar, attributeName: 'data-testid' });
  f.mutation({ type: 'attributes', target: button, attributeName: 'aria-selected' });
  f.deliver();
  assert.equal(queriedComposer(), false);

  f.composer.setAttribute('aria-selected', 'true');
  f.mutation({ type: 'attributes', target: f.composer, attributeName: 'aria-selected' });
  f.deliver();
  assert.equal(queriedComposer(), true);
});

test('mounts beside the native model selector and leaves the toolbar in place on repeated sync', (t) => {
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
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  assert.equal(wrapper.nextSibling, toolbar);
  assert.equal(toolbar.nextSibling, send);
  assert.equal(insertion.mock.callCount(), 1);

  f.mutation({ type: 'attributes', target: model, attributeName: 'data-testid' });
  f.deliver();
  assert.equal(insertion.mock.callCount(), 1);

  row.append(toolbar);
  f.mutation({ type: 'attributes', target: model, attributeName: 'data-testid' });
  f.deliver();
  assert.equal(wrapper.nextSibling, toolbar);
  assert.equal(toolbar.nextSibling, send);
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
    f.toolbar()?.querySelector('.aether-telemetry-metrics')?.innerText ?? '',
    /上下文 0\.5%/,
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
    f.toolbar()?.querySelector('.aether-telemetry-metrics')?.innerText ?? '',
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
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  const button = toolbar.querySelector('button');
  assert.ok(button);

  toolbar.dispatchEvent(new Event('pointerenter'));
  assert.equal(f.popover(), null);
  assert.equal(f.requests.length, 1);
  button.click();
  const details = f.popover();
  assert.ok(details);
  assert.match(details.innerText, /暂无会话数据/);
  assert.equal(f.requests.length, 2);
  const popoverRetry = f.activate('chat-a');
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

test('renders flat metrics, the three dashboard cards, and correctly keyed turn footers', async (t) => {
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

  const toolbar = f.toolbar();
  assert.ok(toolbar);
  const button = toolbar.querySelector('button');
  const metrics = toolbar.querySelector('.aether-telemetry-metrics');
  assert.ok(button && metrics);
  assert.deepEqual(toolbar.children, [button, metrics]);
  assert.equal(button.getAttribute('data-size'), 'icon');
  assert.equal(button.getAttribute('data-variant'), 'ghost');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(button.querySelectorAll('rect').length, 4);
  assert.equal(toolbar.querySelectorAll('circle').length, 0);
  assert.deepEqual(
    metrics.children.map((item) => item.innerText),
    ['速度 42 tok/s', '5h 65% 离线缓存', '周 40%', '命中 80%', '上下文 0.5%'],
  );
  assert.deepEqual(
    metrics.children
      .slice(1, 3)
      .map((item) => item.querySelector('strong')?.getAttribute('data-tone')),
    ['normal', 'normal'],
  );
  assert.equal(metrics.querySelector('.aether-telemetry-dot'), null);

  toolbar.dispatchEvent(new Event('pointerenter'));
  assert.equal(f.popover(), null);
  button.click();
  const details = f.popover();
  assert.ok(details);
  assert.equal(details.hidden, false);
  assert.equal(button.getAttribute('aria-controls'), details.id);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.match(details.innerText, /Aether 遥测仪表盘离线缓存/);
  const quotaCard = details.querySelector('.aether-telemetry-card');
  assert.equal(quotaCard?.firstElementChild?.innerText, '模型配额');
  const alert = quotaCard?.querySelector('.aether-telemetry-note[data-tone="warning"]');
  assert.ok(alert);
  assert.equal(alert.getAttribute('data-tone'), 'warning');
  assert.equal(quotaCard?.querySelector('.aether-alert'), null);
  assert.match(alert.innerText, /配额服务离线，正在显示最近缓存的数据。/);
  assert.deepEqual(
    details
      .querySelectorAll('.aether-telemetry-card')
      .map((node) => node.children[0]?.children[0]?.innerText ?? node.children[0]?.innerText),
    ['模型配额', '上下文窗口', '速率与会话用量'],
  );
  assert.match(details.innerText, /Claude5 小时窗口65%重置 \d+ 分钟一周窗口40%/);
  assert.match(details.innerText, /Gemini5 小时窗口90%一周窗口—/);
  assert.match(
    details.innerText,
    /1,000 \/ 200,000 Token · 压缩 2 次系统700工具0对话历史300本轮输入0/,
  );
  assert.match(
    details.innerText,
    /合计 1,234 Token.*42 tok\/s.*命中率80%.*首字耗时（TTFT）600 ms.*输入200缓存读取800输出234/,
  );
  assert.equal(details.querySelectorAll('progress').length, 0);
  assert.deepEqual(
    details
      .querySelectorAll('[role="progressbar"]')
      .map((node) => node.getAttribute('aria-valuenow')),
    ['65', '40', '90', '0', '80'],
  );
  const bars = details.querySelectorAll('.aether-stacked-bar');
  assert.equal(bars.length, 2);
  assert.match(bars[0]?.getAttribute('aria-label') ?? '', /系统 700.*对话历史 300.*可用 199000/);
  assert.match(bars[1]?.getAttribute('aria-label') ?? '', /输入 200.*缓存读取 800.*输出 234/);
  assert.match(details.querySelector('path')?.getAttribute('d') ?? '', /^M2 3 C41 3 41 21 80 21$/);
  const cachedQuota = f.state.quota;
  assert.ok(cachedQuota);
  f.ui.update({ ...f.state, quota: { ...cachedQuota, stale: true, offline: false } });
  assert.equal(details.querySelector('.aether-telemetry-status')?.innerText, '缓存');
  assert.match(
    details.querySelector('.aether-telemetry-note[data-tone="warning"]')?.innerText ?? '',
    /配额暂未更新，正在显示最近缓存的数据。/,
  );
  assert.equal(toolbar.querySelector('[data-offline]'), null);
  assert.equal(toolbar.querySelector('[data-stale]')?.innerText, '5h 65% 缓存');
  f.ui.update({ ...f.state, quota: { ...cachedQuota, groups: [] } });
  assert.match(
    details.querySelector('.aether-telemetry-note[data-tone="warning"]')?.innerText ?? '',
    /配额服务离线，暂无缓存数据。/,
  );
  f.ui.update({ ...f.state, quota: { ...cachedQuota, stale: false, offline: false } });
  assert.equal(details.querySelector('.aether-telemetry-note[data-tone="warning"]'), null);
  const updated = telemetry();
  const updatedTurn = updated.turns[1];
  assert.ok(updatedTurn);
  updatedTurn.toolCalls = 4;
  f.ui.update({ ...f.state, telemetry: updated });
  assert.match(second.querySelector(footer)?.title ?? '', /工具调用 4/);
  toolbar.dispatchEvent(new Event('pointerleave'));
  assert.equal(details.hidden, false);
  f.pointer(f.conversation, 'pointerdown');
  assert.equal(details.parentNode, null);
  assert.equal(details.querySelector('.aether-telemetry-note[data-tone="warning"]'), null);
  assert.equal(f.doc.documentElement.getAttribute('data-aether-telemetry-open'), null);
  button.click();
  f.pointer(details, 'pointerdown');
  assert.equal(f.popover(), details);
  button.click();
  assert.equal(f.popover(), null);
  button.click();
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, true);
  assert.equal(details.hidden, true);
  assert.equal(f.doc.activeElement, button);
});

test('shows a custom tooltip above the dashboard button and removes it with the composer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  const button = f.toolbar()?.querySelector('button');
  assert.ok(button);
  assert.equal(button.title, '');
  assert.equal(button.getAttribute('aria-label'), 'Aether 遥测仪表盘');
  button.rect = { left: 350, top: 500, right: 378, bottom: 528, width: 28, height: 28 };

  button.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(350);
  const tooltip = f.doc.querySelector('[role="tooltip"]');
  assert.ok(tooltip);
  assert.equal(tooltip.innerText, 'Aether 遥测仪表盘');
  assert.equal(tooltip.getAttribute('data-side'), 'top');
  assert.equal(button.getAttribute('aria-describedby'), tooltip.getAttribute('id'));

  button.click();
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  const details = f.popover();
  assert.ok(details?.querySelector('.aether-telemetry-note[data-tone="warning"]'));
  button.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.ok(f.doc.querySelector('[role="tooltip"]'));

  f.composer.remove();
  f.mutation({ type: 'childList', target: f.doc.body, removedNodes: [f.composer] });
  f.deliver();
  assert.equal(f.toolbar(), null);
  assert.equal(f.popover(), null);
  assert.equal(details?.querySelector('.aether-telemetry-note[data-tone="warning"]'), null);
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  assert.equal(button.getAttribute('aria-describedby'), null);
});

test('portals the dashboard above its button and tracks viewport and ancestor scroll changes', (t) => {
  const f = fixture();
  t.after(f.close);
  f.attach();
  const listeners = t.mock.method(f.window, 'addEventListener');
  f.mount();
  const button = f.toolbar()?.querySelector('button');
  assert.ok(button);
  button.rect = { left: 1100, top: 660, right: 1128, bottom: 688, width: 28, height: 28 };
  assert.equal(f.doc.documentElement.getAttribute('data-aether-telemetry-open'), null);
  button.click();
  const details = f.popover();
  assert.ok(details);
  assert.equal(details.parentNode, f.doc.body);
  assert.equal(details.className, 'aether-ui aether-telemetry aether-telemetry-popover');
  assert.equal(f.doc.documentElement.getAttribute('data-aether-telemetry-open'), '');
  assert.match(
    f.doc.querySelector("[data-aether-ui='telemetry-styles']")?.textContent ?? '',
    /\.aether-telemetry\.aether-telemetry-popover\s*\{\s*position: fixed; z-index: 2147483640;/,
  );
  assert.equal(details.style.left, '792px');
  assert.equal(details.style.bottom, '148px');

  f.window.innerWidth = 640;
  f.window.innerHeight = 720;
  button.rect = { left: 40, top: 600, right: 68, bottom: 628, width: 28, height: 28 };
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(details.style.left, '40px');
  assert.equal(details.style.bottom, '128px');
  assert.ok(
    listeners.mock.calls.some(
      ({ arguments: [type, , options] }) =>
        type === 'scroll' && typeof options === 'object' && options.capture === true,
    ),
  );
  button.rect = { left: -5, top: 570, right: 23, bottom: 598, width: 28, height: 28 };
  f.window.dispatchEvent(new Event('scroll'));
  assert.equal(details.style.left, '8px');
  assert.equal(details.style.bottom, '158px');

  f.ui.unmount();
  assert.equal(f.popover(), null);
  assert.equal(f.doc.documentElement.getAttribute('data-aether-telemetry-open'), null);
});

test('renders each direct telemetry metric independently', (t) => {
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  const disabled = {
    enabled: true,
    showQuota5h: false,
    showQuotaWeekly: false,
    showSpeed: false,
    showCacheHit: false,
    showContext: false,
    showTurnFooter: false,
  };
  const metrics = [
    ['showQuota5h', '5h 65% 离线缓存'],
    ['showQuotaWeekly', '周 40% 离线缓存'],
    ['showSpeed', '速度 42 tok/s'],
    ['showCacheHit', '命中 80%'],
    ['showContext', '上下文 0.5%'],
  ] as const;
  for (const [key, expected] of metrics) {
    f.ui.update({
      ...f.state,
      config: { ...f.state.config, telemetry: { ...disabled, [key]: true } },
      telemetry: telemetry(),
    });
    const items = f.toolbar()?.querySelectorAll('.aether-telemetry-metric') ?? [];
    assert.deepEqual(
      items.map((node) => node.innerText),
      [expected],
    );
  }
  f.ui.update({
    ...f.state,
    config: { ...f.state.config, telemetry: disabled },
    telemetry: telemetry(),
  });
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  assert.equal(toolbar.querySelector('.aether-telemetry-metrics')?.hidden, true);
  toolbar.querySelector('button')?.click();
  assert.equal(f.quotaRefreshes(), 1);
  const details = f.popover();
  assert.ok(details);
  assert.deepEqual(
    details
      .querySelectorAll('.aether-telemetry-card')
      .map((node) => node.children[0]?.children[0]?.innerText ?? node.children[0]?.innerText),
    ['模型配额', '上下文窗口', '速率与会话用量'],
  );
});

test('updates reset countdowns and uses a baseline with fewer than two usable turns', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_000 });
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  const snapshot = telemetry();
  f.ui.update({ ...f.state, telemetry: { ...snapshot, turns: snapshot.turns.slice(0, 1) } });
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  toolbar.querySelector('button')?.click();
  const details = f.popover();
  assert.ok(details);
  assert.equal(details.querySelector('svg[data-empty]')?.getAttribute('data-empty'), '');
  assert.equal(details.querySelector('path')?.getAttribute('d'), 'M2 12H80');
  assert.match(details?.innerText ?? '', /重置 8 分钟/);
  t.mock.timers.tick(60_000);
  assert.match(details?.innerText ?? '', /重置 7 分钟/);
  t.mock.timers.tick(7 * 60_000);
  assert.match(details?.innerText ?? '', /已到重置时间/);
});

test('reacts to late anchors, switches conversations without leaking prior turns, and tears down on toggle', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const initial = f.activate(null);
  assert.equal(f.toolbar(), null);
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
        showQuota5h: false,
        showQuotaWeekly: false,
        showContext: false,
        showTurnFooter: false,
      },
    },
  });
  const toolbar = f.toolbar();
  assert.equal(toolbar?.querySelectorAll('svg').length, 1);
  assert.doesNotMatch(toolbar?.innerText ?? '', /离线/);
  assert.equal(response.querySelector(footer), null);
  toolbar?.querySelector('button')?.click();
  f.ui.update({
    ...f.state,
    config: { ...DEFAULT_CONFIG, telemetry: { ...DEFAULT_CONFIG.telemetry, enabled: false } },
  });
  f.activate(null);
  assert.equal(f.doc.querySelector("[data-aether-ui='telemetry-styles']"), null);
  assert.equal(f.toolbar(), null);
  assert.equal(f.popover(), null);
  assert.equal(f.doc.documentElement.getAttribute('data-aether-telemetry-open'), null);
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
