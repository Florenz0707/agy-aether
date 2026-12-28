import { build } from 'esbuild';
import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { aggregateTurnTools, createTelemetryUi } from '../src/injected/telemetry-ui.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import type { WorkerSummary } from '../src/shared/subagents.ts';
import {
  EMPTY_QUOTA,
  type QuotaSnapshot,
  type TelemetrySnapshot,
  type TurnToolCall,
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
    const content = dom.doc.createElement('p');
    content.textContent = 'Native response';
    item.append(content);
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
        getModuleHealth: () => [],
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
const timing = "[data-aether-ui='turn-timing']";
const toolList = "[data-aether-ui='turn-timing-list']";
const workerTrigger = "[data-aether-ui='telemetry-workers-trigger']";
const workerCard = "[data-aether-ui='telemetry-workers']";

function worker(overrides: Partial<WorkerSummary> = {}): WorkerSummary {
  return {
    id: 'worker-1',
    role: '审校',
    conversationId: 'chat-a',
    kind: 'codex',
    target: 'codex',
    status: 'running',
    permission: 'read-only',
    createdAt: 0,
    finishedAt: null,
    heartbeatAt: 9_000,
    elapsedMs: 10_000,
    timeoutMs: 120_000,
    alive: true,
    lastActivity: '正在检查配置 [REDACTED]',
    ...overrides,
  };
}

test('keeps the telemetry dashboard and composer free of worker controls', (t) => {
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  f.ui.update({ ...f.state, workers: [worker(), worker({ id: 'worker-2', kind: 'claude' })] });

  const toolbar = f.toolbar();
  assert.ok(toolbar);
  assert.equal(toolbar.querySelector(workerTrigger), null);
  toolbar.querySelector('button')?.click();

  const dashboard = f.popover();
  assert.ok(dashboard);
  assert.match(dashboard.innerText, /遥测概览/);
  assert.equal(dashboard.querySelector(workerCard), null);
  assert.doesNotMatch(dashboard.innerText, /外部子智能体|正在检查配置/);
});

function toolCall(name: string, durationMs: number | null): TurnToolCall {
  return { name, status: 'done', durationMs, summary: null };
}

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
  assert.match(details.innerText, /1K \/ 200K Token/);
  assert.doesNotMatch(details.innerText, /暂无会话数据/);
  f.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.requests.length, 3);
});

test('renders flat metrics, a sectioned dashboard, and correctly keyed turn footers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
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
  assert.match(first.querySelector(footer)?.innerText ?? '', /250 Token · 2 秒 · 缓存 66\.7%/);
  assert.match(
    second.querySelector(footer)?.innerText ?? '',
    /984 Token · 4 秒 · 缓存 82\.4% · 子智能体 35 Token/,
  );
  const metricsFooter = second.querySelector(footer);
  const metricsLabel = metricsFooter?.querySelector('[data-aether-ui="turn-metrics-label"]');
  assert.ok(metricsFooter && metricsLabel);
  assert.equal(metricsFooter.title, '');
  assert.equal(metricsLabel.title, '');
  assert.equal(metricsFooter.getAttribute('tabindex'), null);
  assert.equal(metricsLabel.getAttribute('tabindex'), '0');
  metricsLabel.rect = { left: 20, top: 400, right: 220, bottom: 416, width: 200, height: 16 };
  metricsLabel.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  const metricsTip = f.doc.querySelector('[role="tooltip"]');
  assert.match(
    metricsTip?.innerText ?? '',
    /新输入 150 · 缓存读取 700 · 输出 134 · 合计 984 · TTFT — · 模型/,
  );
  assert.equal(metricsTip?.getAttribute('data-side'), 'top');
  metricsLabel.dispatchEvent(new Event('mouseleave'));
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  assert.equal(nonTurn.querySelector(footer), null);
  assert.equal(first.querySelector('p')?.textContent, 'Native response');

  const toolbar = f.toolbar();
  assert.ok(toolbar);
  const button = toolbar.querySelector('button');
  const metrics = toolbar.querySelector('.aether-telemetry-metrics');
  assert.ok(button && metrics);
  assert.deepEqual(toolbar.children, [metrics, button]);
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
  const sections = details.querySelectorAll('.aether-telemetry-section');
  assert.equal(sections.length, 4);
  assert.deepEqual(details.children, sections);
  assert.equal(details.querySelector('.aether-telemetry-card'), null);
  const [header, quotas, context, performance] = sections;
  assert.ok(header && quotas && context && performance);
  assert.equal(header.children[0]?.children[0]?.innerText, '遥测概览');
  assert.equal(header.querySelector('.aether-telemetry-status')?.innerText, '离线缓存');
  assert.equal(quotas.children[0]?.innerText, '模型配额');
  const alert = quotas.querySelector('.aether-telemetry-note[data-tone="warning"]');
  assert.ok(alert);
  assert.equal(quotas.querySelector('.aether-alert'), null);
  assert.match(alert.innerText, /配额服务离线，正在显示最近缓存的数据。/);

  const quotaRows = quotas.querySelectorAll('.aether-telemetry-quota-row');
  assert.equal(quotaRows.length, 2);
  assert.deepEqual(
    quotaRows.map((node) => node.children.length),
    [3, 3],
  );
  assert.match(quotaRows[0]?.innerText ?? '', /Claude5h65%· \d+m周40%/);
  assert.match(quotaRows[1]?.innerText ?? '', /Gemini5h90%周—/);
  assert.equal(context.children[0]?.children[0]?.innerText, '上下文窗口');
  assert.match(context.innerText, /1K \/ 200K Token · 压缩 2 次系统700用户0助手300工具0/);
  const stats = performance.querySelector('.aether-telemetry-kpis');
  assert.ok(stats);
  assert.deepEqual(
    stats.children.map((node) => node.innerText),
    ['42 tok/s生成速率', '600ms首字耗时', '80%缓存命中', '1.2K2 轮 · 6s'],
  );
  assert.equal(stats.children[1]?.querySelector('.aether-progress'), null);
  assert.equal(stats.children[0]?.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
  assert.doesNotMatch(details.innerText, /实际模型/);
  assert.equal(details.querySelector(workerCard), null);
  for (const [section, labels, values] of [
    [context, ['系统', '用户', '助手', '工具'], ['700', '0', '300', '0']],
    [performance, ['输入', '缓存', '输出'], ['200', '800', '234']],
  ] as const) {
    const legend = section.querySelector('.aether-telemetry-legend');
    assert.ok(legend);
    assert.equal(legend.children.length, labels.length);
    for (const [index, item] of legend.children.entries()) {
      assert.equal(item.className, 'aether-telemetry-legend-item');
      const [dot, label, value] = item.children;
      assert.equal(item.children.length, 3);
      assert.equal(dot?.className, 'aether-telemetry-dot');
      assert.ok(dot?.style.background);
      assert.equal(label?.innerText, labels[index]);
      assert.equal(value?.innerText, values[index]);
    }
  }
  const css = f.doc.querySelector("[data-aether-ui='telemetry-styles']")?.textContent ?? '';
  const legendItemCss = css.match(/\.aether-telemetry-legend-item\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(legendItemCss, /display: inline-flex/);
  assert.match(legendItemCss, /gap: 4px/);
  assert.match(legendItemCss, /white-space: nowrap/);
  assert.doesNotMatch(legendItemCss, /space-between/);
  assert.equal(details.querySelectorAll('progress').length, 0);
  assert.deepEqual(
    details
      .querySelectorAll('[role="progressbar"]')
      .map((node) => node.getAttribute('aria-valuenow')),
    ['65', '40', '90', '0'],
  );
  const bars = details.querySelectorAll('.aether-stacked-bar');
  assert.equal(bars.length, 2);
  assert.match(bars[0]?.getAttribute('aria-label') ?? '', /系统 700.*助手 300.*可用 199K/);
  assert.match(bars[1]?.getAttribute('aria-label') ?? '', /输入 200.*缓存读取 800.*输出 234/);
  assert.match(details.querySelector('path')?.getAttribute('d') ?? '', /^M2 3 C41 3 41 21 80 21$/);
  const cachedQuota = f.state.quota;
  assert.ok(cachedQuota);
  f.ui.update({
    ...f.state,
    quota: {
      ...cachedQuota,
      groups: [...cachedQuota.groups, { id: 'other', label: 'Other', buckets: [] }],
    },
  });
  assert.equal(quotas.isConnected, false);
  assert.equal(details.querySelectorAll('.aether-telemetry-quota-row').length, 3);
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
  assert.equal(second.querySelector(timing)?.innerText, '4 工具');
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
  const css = f.doc.querySelector("[data-aether-ui='telemetry-styles']")?.textContent ?? '';
  assert.match(
    css,
    /\.aether-telemetry\.aether-telemetry-popover\s*\{\s*position: fixed; z-index: 2147483640;[^}]*width: min\(476px, calc\(100vw - 16px\)\);/,
  );
  assert.match(
    css,
    /\.aether-telemetry-section \+ \.aether-telemetry-section \{\s*border-block-start: 1px solid var\(--aether-telemetry-quiet\);/,
  );
  details.rect = { left: 0, top: 0, right: 476, bottom: 275, width: 476, height: 275 };
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(details.style.left, '652px');
  assert.equal(details.style.bottom, '148px');

  button.rect = { ...button.rect, left: 1180, right: 1208 };
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(details.style.left, '716px');
  assert.equal(details.style.bottom, '148px');

  f.window.innerWidth = 640;
  f.window.innerHeight = 720;
  button.rect = { left: 40, top: 600, right: 68, bottom: 628, width: 28, height: 28 };
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(details.style.left, '8px');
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

  button.rect = { left: 40, top: 30, right: 68, bottom: 58, width: 28, height: 28 };
  f.window.dispatchEvent(new Event('scroll'));
  assert.equal(details.style.bottom, '379px');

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
    ...DEFAULT_CONFIG.telemetry,
    enabled: true,
    showQuota5h: false,
    showQuotaWeekly: false,
    showSpeed: false,
    showCacheHit: false,
    showContext: false,
    showTurnFooter: false,
    showTurnTiming: false,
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
  assert.equal(details.querySelectorAll('.aether-telemetry-section').length, 4);
  assert.ok(details.querySelector('.aether-telemetry-kpis'));
  assert.equal(details.querySelector('.aether-telemetry-card'), null);
});

test('updates reset countdowns and uses a baseline with fewer than two usable turns', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_000 });
  const f = fixture();
  t.after(f.close);
  f.attach();
  f.mount();
  const snapshot = telemetry();
  f.ui.update({
    ...f.state,
    telemetry: { ...snapshot, compactions: 0, turns: snapshot.turns.slice(0, 1) },
  });
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  toolbar.querySelector('button')?.click();
  const details = f.popover();
  assert.ok(details);
  assert.equal(details.querySelector('svg[data-empty]')?.getAttribute('data-empty'), '');
  assert.equal(details.querySelector('path')?.getAttribute('d'), 'M2 12H80');
  assert.doesNotMatch(details.innerText, /压缩 0 次/);
  assert.match(details.innerText, /5h65%· 8m/);
  t.mock.timers.tick(60_000);
  assert.match(details.innerText, /5h65%· 7m/);
  t.mock.timers.tick(7 * 60_000);
  assert.match(details.innerText, /5h65%· 待重置/);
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
        showTurnTiming: false,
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
  assert.equal(response.querySelector('p')?.textContent, 'Native response');
});

test('tail-aligns partially visible response lists and ignores new streaming and thinking placeholders', async (t) => {
  const f = fixture();
  t.after(f.close);
  const first = f.response();
  f.attach();
  f.mount();
  f.reply(f.activate('chat-a'), telemetry());
  await Promise.resolve();
  assert.match(first.querySelector(footer)?.innerText ?? '', /984 Token/);

  const second = f.response();
  const stream = f.response();
  stream.replaceChildren();
  stream.setAttribute('data-streaming', 'true');
  const thinking = f.response();
  thinking.firstElementChild?.setAttribute('data-testid', 'thinking-block');
  const own = f.response();
  own.setAttribute('data-aether-ui', 'other-module');
  f.mutation({
    type: 'childList',
    target: f.conversation,
    addedNodes: [second, stream, thinking, own],
  });
  f.deliver();
  assert.match(first.querySelector(footer)?.innerText ?? '', /250 Token/);
  assert.match(second.querySelector(footer)?.innerText ?? '', /984 Token/);
  for (const root of [stream, thinking, own]) assert.equal(root.querySelector(footer), null);
});

test('reserves exact step matches before ordinal matches and bounds positional fallback', (t) => {
  const f = fixture();
  t.after(f.close);
  const first = f.response();
  const duplicateOrdinal = f.response();
  duplicateOrdinal.setAttribute('data-turn-index', '1');
  const exact = f.response(7);
  exact.setAttribute('data-turn-index', '0');
  f.attach();
  f.mount();
  f.push(telemetry());
  assert.match(first.querySelector(footer)?.innerText ?? '', /250 Token/);
  assert.match(exact.querySelector(footer)?.innerText ?? '', /984 Token/);
  assert.equal(duplicateOrdinal.querySelector(footer), null);
});

test('ticks only the active footer and stops on blur, visibility, completion, settings and navigation', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 10_000 });
  const f = fixture();
  t.after(f.close);
  const first = f.response(3);
  const second = f.response(7);
  f.attach();
  f.mount();
  const live = telemetry();
  const turn = live.turns[1]!;
  turn.durationMs = null;
  f.push(live);
  const label = () => second.querySelector(footer)?.innerText ?? '';
  assert.match(label(), /984 Token · 0 秒/);
  t.mock.timers.tick(2_000);
  assert.match(label(), /984 Token · 2 秒/);
  assert.match(first.querySelector(footer)?.innerText ?? '', /250 Token · 2 秒/);
  f.setFocus(false);
  t.mock.timers.tick(3_000);
  assert.match(label(), /984 Token · 2 秒/);
  f.setFocus(true);
  assert.match(label(), /984 Token · 5 秒/);
  f.setHidden(true);
  t.mock.timers.tick(3_000);
  assert.match(label(), /984 Token · 5 秒/);
  f.setHidden(false);
  assert.match(label(), /984 Token · 8 秒/);
  const complete = structuredClone(live);
  complete.turns[1]!.durationMs = 62_000;
  f.push(complete);
  t.mock.timers.tick(3_000);
  assert.match(label(), /984 Token · 1 分 2 秒/);
  f.ui.update({
    ...f.state,
    telemetry: live,
    config: {
      ...f.state.config,
      telemetry: { ...f.state.config.telemetry, showTurnFooter: false },
    },
  });
  t.mock.timers.tick(2_000);
  assert.equal(label(), '');
  assert.equal(second.querySelector(timing)?.innerText, '2 工具');
  f.window.history.pushState(null, '', '/c/chat-b');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(label(), '');
  assert.equal(second.querySelector(timing), null);
  f.ui.unmount();
  t.mock.timers.tick(1_000);
  assert.equal(label(), '');
});

test('starts a clock for a streaming reply before its first telemetry update', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 10_000 });
  const f = fixture();
  t.after(f.close);
  const previous = f.response(3);
  const user = f.doc.createElement('div');
  user.setAttribute('data-testid', 'user-input-step');
  f.conversation.append(user);
  const response = f.response(7);
  response.setAttribute('data-streaming', 'true');
  f.attach();
  f.mount();
  assert.equal(previous.querySelector(footer), null);
  assert.equal(response.querySelector(footer)?.innerText, '0 秒');
  t.mock.timers.tick(2_000);
  assert.equal(response.querySelector(footer)?.innerText, '2 秒');
  const snapshot = telemetry();
  snapshot.turns[1]!.durationMs = null;
  f.push(snapshot);
  assert.match(response.querySelector(footer)?.innerText ?? '', /984 Token · 2 秒/);
  response.removeAttribute('data-streaming');
  f.push(telemetry());
  t.mock.timers.tick(8_000);
  assert.match(response.querySelector(footer)?.innerText ?? '', /984 Token · 4 秒/);
});

test('aggregates adjacent tool calls without changing their input', () => {
  const calls = [
    toolCall('command', null),
    toolCall('command', 500),
    toolCall('command', 1000),
    toolCall('check', null),
    toolCall('check', null),
    toolCall('command', 0),
  ];
  const original = structuredClone(calls);
  assert.deepEqual(aggregateTurnTools(calls), [
    { name: 'command', count: 3, durationMs: 1500 },
    { name: 'check', count: 2, durationMs: null },
    { name: 'command', count: 1, durationMs: 0 },
  ]);
  assert.deepEqual(calls, original);
  assert.deepEqual(aggregateTurnTools([]), []);
});

test('formats tool totals and uses a static summary when details are unavailable', (t) => {
  const f = fixture();
  t.after(f.close);
  const response = f.response(7);
  f.attach();
  f.mount();
  const snapshot = telemetry();
  const turn = snapshot.turns[1]!;
  turn.toolCalls = 3;
  for (const [duration, label] of [
    [null, '3 工具'],
    [0, '3 工具 总用时 <1 秒'],
    [999, '3 工具 总用时 <1 秒'],
    [1000, '3 工具 总用时 1 秒'],
    [1999, '3 工具 总用时 1 秒'],
    [60000, '3 工具 总用时 1 分钟 0 秒'],
  ] as const) {
    turn.tools = [toolCall('command', duration)];
    f.push(structuredClone(snapshot));
    assert.equal(
      response.querySelector(timing)?.querySelector('button')?.getAttribute('aria-label'),
      label,
    );
  }
  for (const details of [[], undefined]) {
    if (details) turn.tools = details;
    else delete turn.tools;
    f.push(structuredClone(snapshot));
    const header = response.querySelector(timing);
    assert.ok(header);
    assert.equal(header.innerText, '3 工具');
    assert.equal(header.querySelector('button'), null);
    assert.equal(response.querySelector(toolList), null);
  }
});

test('mounts tools before the reply and keeps metrics after late native actions and timestamp', (t) => {
  const f = fixture();
  t.after(f.close);
  const second = f.response(7);
  const body = second.firstChild;
  f.attach();
  f.mount();
  const snapshot = telemetry();
  const turn = snapshot.turns[1]!;
  turn.tools = [
    { ...toolCall('command', 500), summary: '参数：query（值已隐藏）' },
    toolCall('command', null),
    toolCall('command', 1000),
    { ...toolCall('<check>', null), status: 'pending' },
    toolCall('<check>', null),
    toolCall('read', 1000),
    toolCall('write', 1500),
    { ...toolCall('build', 65_000), status: 'error' },
    toolCall('command', 500),
    ...Array.from({ length: 7 }, (_, index) => toolCall(`Tool ${index + 1}`, 100)),
  ];
  const refresh = (showTurnTiming = true, enabled = true) =>
    f.ui.update({
      ...f.state,
      telemetry: structuredClone(snapshot),
      config: {
        ...f.state.config,
        telemetry: { ...f.state.config.telemetry, showTurnTiming, enabled },
      },
    });
  refresh();
  const strip = second.querySelector(footer);
  const header = second.querySelector(timing);
  const button = header?.querySelector('button');
  const list = second.querySelector(toolList);
  assert.ok(strip && header && button && list);
  assert.equal(second.firstChild, header);
  assert.equal(header.nextSibling, list);
  assert.equal(list.nextSibling, body);
  assert.equal(strip.parentElement, second);
  assert.equal(strip.querySelector('button'), null);
  assert.equal(button.getAttribute('aria-label'), '16 工具 总用时 1 分钟 10 秒');
  assert.match(button.innerText, / ▸$/);
  const toolbar = f.doc.createElement('div');
  toolbar.className = 'flex';
  toolbar.setAttribute('data-testid', 'response-actions');
  const copy = f.doc.createElement('button');
  copy.setAttribute('aria-label', 'Copy');
  const branch = f.doc.createElement('button');
  branch.setAttribute('data-aether-ui', 'branch-action');
  toolbar.append(copy, branch);
  f.conversation.append(toolbar);
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [toolbar] });
  f.deliver();
  assert.equal(strip.parentElement, toolbar);
  assert.equal(strip.previousSibling, branch);
  assert.equal(strip.hasAttribute('data-after-meta'), false);
  assert.equal(list.previousSibling, header);

  const row = f.doc.createElement('div');
  row.className = 'flex';
  const meta = f.doc.createElement('div');
  meta.className = 'flex ml-auto';
  const timestamp = f.doc.createElement('span');
  timestamp.textContent = '3 分钟前';
  meta.append(timestamp);
  row.append(toolbar, meta);
  f.conversation.append(row);
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [row] });
  f.deliver();
  assert.equal(strip.parentElement, meta);
  assert.equal(strip.previousSibling, timestamp);
  assert.equal(strip.getAttribute('data-after-meta'), '');
  assert.equal(strip.querySelector('button'), null);
  assert.equal(list.previousSibling, header);

  const css = f.doc.querySelector("[data-aether-ui='telemetry-styles']")?.textContent ?? '';
  assert.match(
    css,
    /data-aether-ui='turn-metrics'\] \{[^}]*font: 12px\/1\.45 system-ui, sans-serif; font-weight: 400;/,
  );
  for (const role of ['turn-metrics', 'turn-timing', 'turn-timing-list']) {
    assert.match(css, new RegExp(`data-aether-ui='${role}'[^}]*font-weight: 400`));
  }
  assert.match(css, /turn-timing-list'\] \.aether-button \{[^}]*font-weight: 400/);
  assert.match(css, /\.aether-telemetry-tool-actions \{ display: flex; gap: 8px; \}/);
  assert.match(
    css,
    /aria-expanded="true".*aether-telemetry-chevron \{\s*transform: rotate\(90deg\)/,
  );
  assert.equal(button.getAttribute('aria-controls'), list.id);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(list.hidden, true);
  button.click();
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(list.hidden, false);
  const items = list.querySelectorAll('.aether-telemetry-tool');
  assert.equal(items.length, 10);
  assert.deepEqual(
    items.slice(0, 6).map((item) => item.children.map((child) => child.textContent)),
    [
      ['command *3', '1.5s'],
      ['<check> *2'],
      ['read', '1s'],
      ['write', '1.5s'],
      ['build', '1 分 5 秒'],
      ['command', '<1s'],
    ],
  );
  for (const surface of [header, strip, list]) assert.equal(surface.querySelector('strong'), null);
  assert.equal(list.querySelector('[data-status]'), null);
  assert.doesNotMatch(list.innerText, /参数/);
  const [collapse, more] = list.querySelectorAll('button');
  assert.ok(collapse && more);
  assert.equal(collapse.parentElement?.tag, 'li');
  assert.equal(collapse.nextSibling, more);
  assert.equal(collapse.innerText, '收起');
  assert.equal(more.innerText, '展开其余 3 条');
  for (const action of [collapse, more]) assert.equal(action.getAttribute('data-variant'), 'ghost');
  more.click();
  assert.equal(list.querySelectorAll('.aether-telemetry-tool').length, 13);
  assert.equal(more.innerText, '仅显示前 10 条');
  turn.tools[3] = toolCall('<check>', 620);
  refresh();
  assert.equal(header.querySelector('button'), button);
  assert.equal(strip.previousSibling, timestamp);
  assert.equal(list.querySelectorAll('.aether-telemetry-tool').length, 13);
  assert.match(list.innerText, /<check> \*2<1s/);
  more.click();
  assert.equal(list.querySelectorAll('.aether-telemetry-tool').length, 10);
  more.click();
  collapse.click();
  assert.equal(list.hidden, true);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(f.doc.activeElement, button);
  button.click();
  assert.equal(list.querySelectorAll('.aether-telemetry-tool').length, 10);

  for (const removed of [header, list]) {
    removed.remove();
    f.mutation({ type: 'childList', target: second, removedNodes: [removed] });
    f.deliver();
    assert.equal(second.firstChild, header);
    assert.equal(list.previousSibling, header);
    assert.equal(list.nextSibling, body);
    assert.equal(list.hidden, false);
  }
  refresh(false);
  assert.equal(f.doc.querySelector(timing), null);
  assert.equal(f.doc.querySelector(toolList), null);
  assert.equal(meta.querySelector(footer), strip);
  refresh();
  assert.equal(second.querySelector(toolList)?.hidden, true);
  second.querySelector(timing)?.querySelector('button')?.click();
  refresh(true, false);
  assert.equal(f.doc.querySelector(timing), null);
  assert.equal(f.doc.querySelector(toolList), null);
  assert.equal(f.doc.querySelector(footer), null);
  refresh();
  assert.equal(second.querySelector(toolList)?.hidden, true);
  f.ui.unmount();
  assert.equal(f.doc.querySelector(timing), null);
  assert.equal(f.doc.querySelector(toolList), null);
  assert.equal(f.doc.querySelector(footer), null);
});

test('updates footer fields, token units and quota style across all telemetry surfaces', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const response = f.response(7);
  f.attach();
  f.mount();
  const snapshot = telemetry();
  snapshot.totalTokens = 18_200;
  snapshot.contextUsedTokens = 18_200;
  snapshot.speedTokensPerSec = 2_500;
  const turn = snapshot.turns[1];
  assert.ok(turn);
  turn.totalTokens = 18_200;
  turn.model = 'MODEL_GEMINI_FLASH';
  turn.ttftMs = 610;
  const toolbar = f.toolbar();
  assert.ok(toolbar);
  toolbar.querySelector('button')?.click();
  const dashboard = f.popover();
  assert.ok(dashboard);
  const toolbarStyles = t.mock.method(toolbar.style, 'setProperty');
  const popoverStyles = t.mock.method(dashboard.style, 'setProperty');
  const { telemetry: defaults } = f.state.config;
  const update = (flags: Partial<typeof defaults>) =>
    f.ui.update({
      ...f.state,
      telemetry: snapshot,
      config: { ...f.state.config, telemetry: { ...defaults, ...flags } },
    });
  update({});
  assert.match(toolbar.innerText, /速度 2\.5K tok\/s/);
  assert.match(
    response.querySelector(footer)?.innerText ?? '',
    /18\.2K Token · 4 秒 · 缓存 82\.4% · GEMINI FLASH · 子智能体 35 Token/,
  );
  assert.match(dashboard.innerText, /18\.2K2 轮 · 6s/);
  const css = f.doc.querySelector('[data-aether-ui="telemetry-styles"]')?.textContent ?? '';
  for (const [tone, fallback] of Object.entries({
    healthy: 'success',
    normal: 'accent',
    warning: 'warning',
    critical: 'danger',
  })) {
    assert.ok(
      css.includes(`--telemetry-tone: var(--aether-quota-${tone}, var(--aether-ui-${fallback}));`),
    );
  }
  assert.match(css, /metric strong \{ color: var\(--telemetry-tone,/);
  assert.match(css, /meter\[data-tone\] strong \{ color: var\(--telemetry-tone\)/);
  assert.match(
    css,
    /meter\[data-tone\] \.aether-progress-fill \{ background: var\(--telemetry-tone\)/,
  );
  assert.match(css, /:not\(\[data-quota\], \[data-tone="critical"\]\)/);
  assert.doesNotMatch(css, /--aether-quota-\w+-safe/);
  const quotaSelector = '[data-quota][data-tone="normal"]';
  assert.equal(toolbar.querySelectorAll(quotaSelector).length, 2);
  update({
    tokenUnit: 'zh',
    indicatorTone: 'muted',
    quotaThresholds: { healthy: 80, warning: 60, critical: 45 },
    quotaColors: { ...defaults.quotaColors, normal: '#abcdef', critical: '#184769' },
    turnFooterFields: {
      tokens: true,
      cacheHit: false,
      duration: false,
      model: true,
      subagent: false,
    },
  });
  assert.equal(toolbar.getAttribute('data-indicator-tone'), 'muted');
  assert.match(toolbar.innerText, /速度 2,500 tok\/s/);
  assert.match(dashboard.innerText, /1\.8万 \/ 20万 Token.*1\.8万2 轮 · 6s/);
  assert.equal(response.querySelector(footer)?.innerText, '1.8万 Token · GEMINI FLASH');
  assert.equal(toolbar.querySelectorAll(quotaSelector).length, 1);
  assert.equal(toolbar.querySelector('[data-quota][data-tone="critical"]')?.innerText, '40%');
  assert.match(
    dashboard.querySelector('[data-quota][data-tone="critical"]')?.innerText ?? '',
    /周40%/,
  );
  for (const styles of [toolbarStyles, popoverStyles]) {
    const calls = styles.mock.calls.map(({ arguments: args }) => args);
    assert.ok(calls.some((args) => JSON.stringify(args) === '["--aether-quota-normal","#abcdef"]'));
    assert.ok(
      calls.some((args) => JSON.stringify(args) === '["--aether-quota-critical","#184769"]'),
    );
  }
  response
    .querySelector('[data-aether-ui="turn-metrics-label"]')
    ?.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(350);
  assert.match(
    f.doc.querySelector('[role="tooltip"]')?.innerText ?? '',
    /新输入 150.*合计 1\.8万 · TTFT 610 ms.*模型 GEMINI FLASH/,
  );
  update({
    turnFooterFields: {
      tokens: false,
      cacheHit: false,
      duration: false,
      model: false,
      subagent: false,
    },
  });
  assert.equal(response.querySelector(footer), null);
  assert.equal(response.querySelector(timing)?.innerText, '2 工具');
  update({
    showTurnTiming: false,
    turnFooterFields: {
      tokens: false,
      cacheHit: false,
      duration: false,
      model: false,
      subagent: false,
    },
  });
  assert.equal(response.querySelector(footer), null);
  assert.equal(toolbar.getAttribute('data-indicator-tone'), 'semantic');
  assert.equal(toolbar.querySelectorAll(quotaSelector).length, 2);
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  f.ui.unmount();
  assert.equal(f.toolbar(), null);
  assert.equal(f.popover(), null);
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

test('renderer reactivation restores shared telemetry from RPC across reload and conversation switch', async (t) => {
  const { outputFiles } = await build({
    entryPoints: ['src/injected/index.ts'],
    bundle: true,
    write: false,
    format: 'iife',
  });
  const code = outputFiles[0]?.text;
  assert.ok(code);
  const dom = rendererDom();
  const conversation = dom.doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  conversation.setAttribute('data-conversation-id', 'chat-a');
  const response = dom.doc.createElement('div');
  response.setAttribute('data-testid', 'agent-response');
  response.setAttribute('data-step-index', '7');
  const content = dom.doc.createElement('p');
  content.textContent = 'reply';
  response.append(content);
  conversation.append(response);
  const composer = dom.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-toolbar');
  dom.doc.body.append(conversation, composer);
  const config = structuredClone(DEFAULT_CONFIG);
  config.telemetry.enabled = true;
  config.telemetry.showQuota5h = false;
  config.telemetry.showQuotaWeekly = false;
  const requests: RpcRequest[] = [];
  const host = Object.assign(dom.window, {
    document: dom.document,
    crypto,
    [BINDING](payload: string) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
      if (request.method === 'config:get') reply(request, config);
    },
  }) as unknown as Window;
  t.after(() => host.__aether?.teardown());
  function reply(request: RpcRequest, result: unknown) {
    host.__aether?.dispatch({ id: request.id, ok: true, result });
  }
  const activations = () => requests.filter(({ method }) => method === 'telemetry:setActive');
  const workerRequests = () => requests.filter(({ method }) => method === 'subagents:listWorkers');
  const badge = () => dom.doc.querySelector("[data-aether-ui='worker-progress-trigger']");
  const footer = () => dom.doc.querySelector('[data-aether-ui="turn-metrics"]');
  const start = () =>
    runInNewContext(code, {
      window: host,
      document: dom.document,
      URL,
      URLSearchParams,
      AbortController,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    });
  const snapshot = telemetry();
  const last = snapshot.turns.at(-1);
  assert.ok(last);
  last.tools = [{ name: 'persisted tool', status: 'done', durationMs: 2000, summary: null }];

  start();
  await flush();
  const initial = activations()[0];
  assert.deepEqual(initial?.params, { conversationId: 'chat-a' });
  const initialWorkers = workerRequests()[0];
  assert.ok(initialWorkers);
  reply(initialWorkers, [worker()]);
  await flush();
  assert.match(badge()?.innerText ?? '', /Codex.*运行中/);
  host.__aether?.dispatch({ event: 'subagents:workersUpdated', data: [] });
  assert.equal(badge(), null);
  assert.equal(footer(), null);
  reply(initial!, snapshot);
  await flush();
  assert.ok(footer());

  start();
  await flush();
  assert.equal(footer(), null);
  assert.equal(activations().length, 2);
  assert.equal(workerRequests().length, 2);
  const reloadedWorkers = workerRequests()[1];
  assert.ok(reloadedWorkers);
  host.__aether?.dispatch({
    event: 'subagents:workersUpdated',
    data: [worker({ kind: 'claude' })],
  });
  reply(reloadedWorkers, []);
  await flush();
  assert.match(badge()?.innerText ?? '', /Claude.*运行中/);
  const reloaded = activations()[1];
  assert.deepEqual(reloaded?.params, { conversationId: 'chat-a' });
  reply(reloaded!, snapshot);
  await flush();
  assert.ok(footer());

  conversation.setAttribute('data-conversation-id', 'chat-b');
  dom.window.dispatchEvent(new Event('hashchange'));
  assert.equal(footer(), null);
  const switched = activations()[2];
  assert.deepEqual(switched?.params, { conversationId: 'chat-b' });
  host.__aether?.dispatch({ event: 'telemetry:updated', data: snapshot });
  host.__aether?.dispatch({
    event: 'telemetry:updated',
    data: { ...snapshot, conversationId: 'chat-b', turns: [] },
  });
  reply(switched!, { ...snapshot, conversationId: 'chat-b' });
  await flush();
  assert.equal(footer(), null);

  conversation.removeAttribute('data-conversation-id');
  const user = dom.doc.createElement('div');
  user.setAttribute('data-testid', 'user-input-step');
  conversation.append(user);
  dom.window.dispatchEvent(new Event('hashchange'));
  assert.equal(activations().length, 4);
  const unknown = activations()[3];
  assert.deepEqual(unknown?.params, { conversationId: null });
  reply(unknown!, snapshot);
  await flush();
  assert.equal(footer(), null);
  assert.match(
    dom.doc
      .querySelector('[data-aether-ui="telemetry"]')
      ?.querySelector('.aether-telemetry-metrics')?.innerText ?? '',
    /上下文 0\.5%/,
  );
});

test('keeps anomaly and metric tooltips exclusive during hover and removes badges on disable', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const first = f.response(3);
  const second = f.response(7);
  f.attach();
  f.mount();
  const snapshot = telemetry();
  const [dropped, compacted] = snapshot.turns;
  assert.ok(dropped && compacted);
  dropped.cacheHitRate = 0.12;
  dropped.cacheDropped = true;
  dropped.anomalyDetail = { prevCacheHitRate: 0.89, gapMs: 78_000 };
  compacted.compacted = true;
  compacted.anomalyDetail = { prevContextTokens: 142_000, afterContextTokens: 38_000 };
  f.push(snapshot);

  const cacheFooter = first.querySelector(footer);
  const cache = cacheFooter?.lastChild;
  const compressionFooter = second.querySelector(footer);
  const compression = compressionFooter?.lastChild;
  const label = compressionFooter?.querySelector('[data-aether-ui="turn-metrics-label"]');
  assert.ok(cacheFooter && compressionFooter && label);
  assert.equal(cache?.getAttribute('data-aether-ui'), 'turn-anomaly-cache-dropped');
  assert.equal(cache?.innerText, '掉缓存');
  assert.equal(compression?.getAttribute('data-aether-ui'), 'turn-anomaly-compacted');
  assert.equal(compression?.innerText, '已压缩');
  assert.deepEqual(compressionFooter.children, [label, compression]);
  const tooltips = () => f.doc.querySelectorAll('[role="tooltip"]').map((tip) => tip.innerText);

  cacheFooter.dispatchEvent(new Event('mouseenter'));
  cache.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.deepEqual(tooltips(), ['短间隔掉缓存：距上轮 1m18s，缓存命中率 89% → 12%']);
  cache.dispatchEvent(new Event('mouseleave'));

  compressionFooter.dispatchEvent(new Event('mouseenter'));
  label.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(tooltips().length, 1);
  assert.match(tooltips()[0] ?? '', /新输入 150 · 缓存读取 700/);
  label.dispatchEvent(new Event('mouseleave'));
  assert.deepEqual(tooltips(), []);
  compression.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.deepEqual(tooltips(), ['本轮触发上下文压缩：142K → 38K Token']);
  compression.dispatchEvent(new Event('mouseleave'));

  label.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(350);
  assert.equal(tooltips().length, 1);
  compression.dispatchEvent(new Event('mouseenter'));
  assert.deepEqual(tooltips(), []);
  t.mock.timers.tick(350);
  assert.deepEqual(tooltips(), ['本轮触发上下文压缩：142K → 38K Token']);
  label.dispatchEvent(new Event('blur'));

  const manual = structuredClone(snapshot);
  const manualTurn = manual.turns[1];
  assert.ok(manualTurn);
  manualTurn.anomalyDetail = { ...manualTurn.anomalyDetail, manualCompaction: true };
  f.push(manual);
  assert.equal(second.querySelector(footer)?.lastChild, compression);
  assert.deepEqual(tooltips(), ['手动触发上下文压缩：142K → 38K Token']);

  f.ui.update({
    ...f.state,
    telemetry: snapshot,
    telemetryRevision: 2,
    config: {
      ...f.state.config,
      telemetry: { ...f.state.config.telemetry, showTurnAnomalyBadges: false },
    },
  });
  assert.ok(first.querySelector(footer));
  assert.ok(second.querySelector(footer));
  assert.equal(cache.isConnected, false);
  assert.equal(compression.isConnected, false);
  assert.equal(cache.getAttribute('aria-describedby'), null);
  assert.equal(compression.getAttribute('aria-describedby'), null);
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  cache.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);

  const noComparison = structuredClone(snapshot);
  const last = noComparison.turns[1];
  assert.ok(last);
  delete last.anomalyDetail;
  f.push(noComparison);
  const badge = second.querySelector('[data-aether-ui="turn-anomaly-compacted"]');
  assert.ok(badge);
  badge.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector('[role="tooltip"]')?.innerText, '本轮触发上下文压缩');
  const manualNoComparison = structuredClone(noComparison);
  const lastManual = manualNoComparison.turns[1];
  assert.ok(lastManual);
  lastManual.anomalyDetail = { manualCompaction: true };
  f.push(manualNoComparison);
  assert.equal(f.doc.querySelector('[role="tooltip"]')?.innerText, '手动触发上下文压缩');
  f.ui.update({
    ...f.state,
    telemetry: noComparison,
    config: {
      ...f.state.config,
      telemetry: { ...f.state.config.telemetry, showTurnFooter: false },
    },
  });
  assert.equal(second.querySelector(footer), null);
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
});
