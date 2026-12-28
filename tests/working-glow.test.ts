import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createWorkingGlow } from '../src/injected/working-glow.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  ACTIVITY_HOLD_MS,
  ACTIVITY_REST_MS,
  ACTIVITY_SLEEP_MS,
  APPROVAL_GLOW_PALETTE,
  COMPOSER_GLOW_THEMES,
  SIDEBAR_GLOW_STYLES,
} from '../src/shared/effects.ts';
import type { TelemetrySnapshot } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const state: RendererState = { config: DEFAULT_CONFIG, assets: {} };

function fixture() {
  const dom = rendererDom();
  Object.assign(dom.window, { getComputedStyle: () => ({ position: 'static' }) });
  dom.window.history.replaceState({}, '', '/c/one');
  const conversation = dom.doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  const card = dom.doc.createElement('section');
  card.className = 'surface-composer-card';
  const composer = dom.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  const cancel = dom.doc.createElement('button');
  cancel.setAttribute('data-testid', 'input-cancel-button');
  composer.append(cancel);
  card.append(composer);
  conversation.append(card);
  dom.doc.body.append(conversation);

  function row(id: string, type: 'sidebar' | 'history') {
    const node = dom.doc.createElement('a');
    node.setAttribute('data-testid', `conversation-row-${type}`);
    node.setAttribute('href', `/c/${id}`);
    node.setAttribute('data-status', 'running');
    dom.doc.body.append(node);
    return node;
  }
  const running = row('one', 'sidebar');
  const background = row('two', 'history');
  const activity = createActivitySignal(dom.document);
  const glow = createWorkingGlow(dom.document, activity);
  glow.mount(state, { document: dom.document } as RendererContext);
  return {
    ...dom,
    conversation,
    card,
    composer,
    cancel,
    running,
    background,
    activity,
    glow,
    sheet: () => dom.doc.querySelector('[data-aether-ui="working-glow"]'),
    close() {
      glow.unmount();
      activity.dispose();
    },
  };
}

test('uses the rounded 2.35.1 composer shell and draws above its card', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const shell = f.doc.createElement('div');
  shell.id = 'antigravity.agentSidePanelInputBox';
  shell.className = 'surface-composer relative flex flex-col p-px rounded-2xl bg-card-border';
  f.card.className = 'surface-composer-card relative z-[1] bg-card';
  f.conversation.append(f.composer);
  f.composer.append(shell);
  shell.append(f.card);
  f.card.append(f.cancel);
  shell.setAttribute('data-aether-git-anchor', '');
  Object.assign(f.window, {
    getComputedStyle: () => ({ position: 'relative' }),
  });
  f.window.dispatchEvent(new Event('popstate'));

  assert.equal(f.activity.getSnapshot().composer, shell);
  assert.equal(shell.getAttribute('data-aether-composer-glow'), 'aurora');
  shell.removeAttribute('data-aether-git-anchor');
  assert.equal(shell.getAttribute('data-aether-glow-anchor'), '');
  assert.equal(f.composer.getAttribute('data-aether-composer-glow'), null);
  assert.equal(f.card.getAttribute('data-aether-composer-glow'), null);
  const css = f.sheet()?.textContent ?? '';
  assert.match(
    css,
    /\[data-aether-composer-glow\]::before \{[^}]*inset:-2px;[^}]*z-index:0;[^}]*0 0 18px[^}]*48%/,
  );
  assert.match(
    css,
    /\[data-aether-composer-glow\]::after \{[^}]*inset:-1\.5px;[^}]*z-index:2;[^}]*padding:1\.5px/,
  );
  assert.match(css, /mask-clip:content-box, border-box;/);
  assert.match(css, /-webkit-mask-composite:xor;/);
  assert.match(css, /mask-composite:exclude;/);
  assert.match(css, /\[data-aether-sidebar-glow\]::after \{[^}]*z-index:2;/);
  assert.match(
    css,
    /\[data-aether-sidebar-style="sweep"\]::after \{[^}]*inset:auto 8% 0;[^}]*height:2px;/,
  );

  shell.remove();
  f.composer.append(f.card);
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.activity.getSnapshot().composer, f.card);
});

test('recognizes 2.35.1 sidebar indicators and the active conversation phase', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const row = (id: string) => {
    const node = f.doc.createElement('div');
    node.setAttribute('data-testid', 'conversation-row-sidebar');
    node.setAttribute('data-cascade-id', id);
    f.doc.body.append(node);
    return node;
  };
  const spinner = f.doc.createElement('span');
  spinner.setAttribute('data-testid', 'status-loading-spinner');
  spinner.setAttribute('aria-hidden', 'true');
  const dot = f.doc.createElement('span');
  dot.setAttribute('data-agent-state-dot', '');
  spinner.append(dot);
  const stop = (label: string) => {
    const button = f.doc.createElement('button');
    button.setAttribute('aria-label', label);
    return button;
  };
  const current = row('one');
  current.setAttribute('data-selected', 'true');
  current.append(spinner, stop('Stop execution'));
  const spinnerOnly = row('spinner');
  spinnerOnly.append(spinner.cloneNode());
  const dotOnly = row('dot');
  dot.setAttribute('aria-hidden', 'true');
  dotOnly.append(dot.cloneNode());
  const english = row('english');
  english.append(stop('sToP ExEcUtIoN'));
  const chinese = row('chinese');
  chinese.append(stop('停止执行'));
  const disabled = row('disabled');
  const disabledStop = stop('Stop execution');
  disabledStop.setAttribute('disabled', '');
  const ariaDisabledStop = stop('停止执行');
  ariaDisabledStop.setAttribute('aria-disabled', 'true');
  disabled.append(disabledStop, ariaDisabledStop);
  const hidden = row('hidden');
  const hiddenSpinner = spinner.cloneNode();
  hiddenSpinner.setAttribute('hidden', '');
  const inert = f.doc.createElement('div');
  inert.setAttribute('inert', '');
  inert.append(dot.cloneNode());
  const hiddenClass = f.doc.createElement('div');
  hiddenClass.className = 'hidden';
  hiddenClass.append(stop('Stop execution'));
  hidden.append(hiddenSpinner, inert, hiddenClass);

  f.window.dispatchEvent(new Event('popstate'));
  const sidebar = () => f.activity.getSnapshot().sidebarStates;
  for (const visible of [current, spinnerOnly, dotOnly, english, chinese])
    assert.equal(sidebar().get(visible as unknown as Element), 'running');
  for (const inactive of [disabled, hidden])
    assert.equal(sidebar().has(inactive as unknown as Element), false);

  current.replaceChildren();
  current.removeAttribute('data-selected');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(current.getAttribute('data-aether-sidebar-glow'), 'running');

  f.window.history.pushState({}, '', '/workspace');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(sidebar().has(current as unknown as Element), false);
  current.setAttribute('data-selected', 'true');
  f.mutation({ type: 'attributes', target: current, attributeName: 'data-selected' });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(sidebar().get(current as unknown as Element), 'running');
  for (const phase of ['tool_running', 'streaming', 'waiting_approval'] as const) {
    f.conversation.setAttribute('data-status', phase);
    f.window.dispatchEvent(new Event('popstate'));
    assert.equal(f.activity.getSnapshot().phase, phase);
    assert.equal(
      sidebar().get(current as unknown as Element),
      phase === 'waiting_approval' ? 'approval' : 'running',
    );
  }
});

test('composer and active sidebar row breathe amber only for scoped approval and fade for 600 ms', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const sheet = f.sheet();
  assert.ok(sheet);
  for (const theme of Object.keys(COMPOSER_GLOW_THEMES))
    assert.match(sheet.textContent, new RegExp(`"${theme}"`));
  for (const style of SIDEBAR_GLOW_STYLES)
    assert.match(sheet.textContent, new RegExp(`"${style}"`));
  for (const amber of APPROVAL_GLOW_PALETTE) assert.ok(sheet.textContent.includes(amber));
  assert.match(sheet.textContent, /pointer-events:none/);
  assert.equal(f.card.getAttribute('data-aether-composer-glow'), 'aurora');
  assert.equal(f.card.getAttribute('data-aether-glow-state'), 'running');
  assert.equal(f.running.getAttribute('data-aether-sidebar-glow'), 'running');

  const run = f.doc.createElement('button');
  run.textContent = 'Run';
  f.conversation.append(run);
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [run] });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().phase, 'thinking');

  const prompt = f.doc.createElement('div');
  prompt.setAttribute('data-testid', 'approval-toolbar');
  prompt.append(run);
  f.conversation.append(prompt);
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [prompt] });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().phase, 'waiting_approval');
  assert.equal(f.card.getAttribute('data-aether-glow-state'), 'approval');
  assert.equal(f.running.getAttribute('data-aether-sidebar-glow'), 'approval');
  assert.equal(f.background.getAttribute('data-aether-sidebar-glow'), 'running');

  prompt.remove();
  f.cancel.remove();
  f.running.removeAttribute('data-status');
  f.background.removeAttribute('data-status');
  f.mutation({ type: 'childList', target: f.conversation, removedNodes: [prompt, f.cancel] });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
  assert.equal(f.card.getAttribute('data-aether-glow-state'), 'fading');
  assert.equal(f.running.getAttribute('data-aether-glow-state'), 'fading');
  t.mock.timers.tick(599);
  assert.equal(f.card.getAttribute('data-aether-glow-state'), 'fading');
  t.mock.timers.tick(1);
  assert.equal(f.card.attributes.size, 0);
  assert.equal(f.running.getAttribute('data-aether-sidebar-glow'), null);
  assert.equal(f.background.getAttribute('data-aether-sidebar-glow'), null);
});

test('Antigravity 2.43.1 background attention dot takes precedence and fades amber', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const glow = 'data-aether-sidebar-glow';
  f.background.setAttribute('data-testid', 'conversation-row-sidebar');
  f.glow.update({
    ...state,
    workers: [
      {
        id: 'worker-two',
        conversationId: 'two',
        kind: 'codex',
        target: 'gpt',
        status: 'running',
        permission: 'read-only',
        createdAt: 0,
        finishedAt: null,
      },
    ],
  });
  const refresh = () => f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.background.getAttribute(glow), 'running');
  const attention = f.doc.createElement('span');
  attention.setAttribute('data-testid', 'attention-dot');
  attention.setAttribute('aria-hidden', 'true');
  f.background.append(attention);
  refresh();
  assert.equal(f.background.getAttribute(glow), 'approval');
  assert.equal(f.running.getAttribute(glow), 'running');
  assert.equal(f.activity.getSnapshot().phase, 'thinking');

  f.background.removeAttribute('data-status');
  refresh();
  assert.equal(f.background.getAttribute(glow), 'approval');
  attention.remove();
  refresh();
  assert.equal(f.background.getAttribute(glow), 'subagent');
  f.background.append(attention);
  refresh();
  assert.equal(f.background.getAttribute(glow), 'approval');
  f.glow.update(state);
  attention.remove();
  refresh();
  assert.equal(f.background.getAttribute('data-aether-glow-state'), 'fading');
  t.mock.timers.tick(599);
  assert.equal(f.background.getAttribute(glow), 'approval');
  t.mock.timers.tick(1);
  assert.equal(f.background.getAttribute(glow), null);

  const blocked = f.doc.createElement('span');
  f.background.append(blocked);
  blocked.setAttribute('data-status-kind', 'blocked');
  f.mutation({ type: 'attributes', target: blocked, attributeName: 'data-status-kind' });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.background.getAttribute(glow), 'approval');
  blocked.removeAttribute('data-status-kind');
  blocked.setAttribute('data-testid', 'status-blocked');
  refresh();
  assert.equal(f.background.getAttribute(glow), 'approval');
});

test('Antigravity 2.43.1 permission and question cards share the amber waiting state', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const prompt = f.doc.createElement('section');
  const action = f.doc.createElement('button');
  const header = f.doc.createElement('div');
  const refresh = () => f.window.dispatchEvent(new Event('popstate'));
  function waiting(expected: boolean) {
    assert.equal(f.activity.getSnapshot().phase, expected ? 'waiting_approval' : 'thinking');
    assert.equal(f.card.getAttribute('data-aether-glow-state'), expected ? 'approval' : 'running');
    assert.equal(
      f.running.getAttribute('data-aether-sidebar-glow'),
      expected ? 'approval' : 'running',
    );
  }
  function cardState(value: string) {
    prompt.setAttribute('data-inline-card-state', value);
    f.mutation({ type: 'attributes', target: prompt, attributeName: 'data-inline-card-state' });
    f.deliver();
    t.mock.timers.tick(32);
  }

  prompt.setAttribute('data-testid', 'inline-permission-card');
  action.setAttribute('disabled', '');
  prompt.append(action);
  f.conversation.append(prompt);
  refresh();
  waiting(true);
  cardState('settled');
  waiting(false);

  prompt.removeAttribute('data-inline-card-state');
  prompt.setAttribute('data-testid', 'inline-card');
  action.removeAttribute('disabled');
  action.setAttribute('data-testid', 'ask-question-option');
  refresh();
  waiting(true);
  prompt.append(header);
  header.setAttribute('data-testid', 'ask-question-header-text');
  action.setAttribute('disabled', '');
  refresh();
  waiting(false);

  action.remove();
  refresh();
  waiting(true);
  for (const terminal of ['expired', 'settled', 'dismissed']) {
    cardState(terminal);
    waiting(false);
  }
  header.remove();
  cardState('pending');
  waiting(true);
  prompt.setAttribute('hidden', '');
  refresh();
  waiting(false);
  prompt.removeAttribute('hidden');
  prompt.removeAttribute('data-inline-card-state');
  const writein = f.doc.createElement('textarea');
  writein.setAttribute('data-testid', 'ask-question-writein');
  prompt.append(writein);
  refresh();
  waiting(true);
  writein.setAttribute('aria-disabled', 'true');
  refresh();
  waiting(false);
});

test('suspension, style changes, individual toggles and teardown clean owned glow state', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const style = f.sheet();
  f.glow.update({
    ...state,
    config: {
      ...state.config,
      effects: {
        ...state.config.effects,
        composerGlowStyle: 'cobalt',
        composerGlowSpeed: 2,
        sidebarGlowStyle: 'outer-pulse',
      },
    },
  });
  assert.equal(f.sheet(), style);
  assert.equal(f.card.getAttribute('data-aether-composer-glow'), 'cobalt');
  assert.equal(f.running.getAttribute('data-aether-sidebar-style'), 'outer-pulse');
  assert.match(style?.textContent ?? '', /aether-composer-flow 1\.8s/);
  f.setReducedMotion(true);
  assert.doesNotMatch(style?.textContent ?? '', /animation:/);
  assert.equal(f.card.getAttribute('data-aether-glow-state'), 'running');
  f.setFocus(false);
  assert.equal(f.sheet(), null);
  assert.equal(f.card.attributes.size, 0);
  f.setFocus(true);
  assert.ok(f.sheet());

  f.glow.update({
    ...state,
    config: {
      ...state.config,
      effects: { ...state.config.effects, sidebarGlow: false },
    },
  });
  assert.equal(f.running.getAttribute('data-aether-sidebar-glow'), null);
  assert.ok(f.card.getAttribute('data-aether-composer-glow'));
  f.glow.unmount();
  assert.equal(f.sheet(), null);
  assert.equal(f.card.attributes.size, 0);
  assert.equal(f.running.getAttribute('data-aether-glow-anchor'), null);
});

test('activity ignores injected-only records and uses same-conversation telemetry revisions', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const junk = f.doc.createElement('div');
  junk.setAttribute('data-aether-ui', 'other-module');
  f.conversation.append(junk);
  f.cancel.remove();
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [junk] });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().phase, 'thinking');

  f.conversation.setAttribute('data-status', 'generating');
  f.mutation({ type: 'attributes', target: f.conversation, attributeName: 'data-status' });
  f.deliver();
  const baseline: TelemetrySnapshot = {
    conversationId: 'one',
    model: null,
    contextUsedTokens: 0,
    contextMaxTokens: 0,
    contextPercent: 0,
    contextCategories: [],
    compactions: 0,
    inputTokens: 1,
    cacheReadTokens: 0,
    outputTokens: 2,
    totalTokens: 3,
    cacheHitRate: 0,
    speedTokensPerSec: null,
    latestTtftMs: null,
    turns: [],
  };
  f.activity.notifyTelemetry(baseline, 1);
  f.activity.notifyTelemetry({ ...baseline, outputTokens: 3 }, 2);
  assert.equal(f.activity.getSnapshot().phase, 'streaming');
  f.activity.notifyTelemetry({ ...baseline, outputTokens: 500 }, 1);
  f.activity.notifyTelemetry({ ...baseline, conversationId: 'elsewhere', outputTokens: 500 }, 3);
  t.mock.timers.tick(1000);
  assert.equal(f.activity.getSnapshot().phase, 'thinking');

  f.activity.notifyTelemetry(baseline, 4);
  f.activity.notifyTelemetry(
    {
      ...baseline,
      turns: [
        {
          stepIndex: 2,
          inputTokens: 1,
          cacheReadTokens: 0,
          outputTokens: 2,
          totalTokens: 3,
          durationMs: 500,
          cacheHitRate: 0,
          toolCalls: 0,
          subagentTokens: 0,
        },
      ],
    },
    5,
  );
  f.conversation.removeAttribute('data-status');
  // A mixed batch must retain the host record beside the injected insert.
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [junk] });
  f.mutation({ type: 'attributes', target: f.conversation, attributeName: 'data-status' });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().phase, 'completed');
  t.mock.timers.tick(ACTIVITY_HOLD_MS);
  assert.equal(f.activity.getSnapshot().phase, 'resting');
  t.mock.timers.tick(ACTIVITY_REST_MS);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
  t.mock.timers.tick(ACTIVITY_SLEEP_MS);
  assert.equal(f.activity.getSnapshot().phase, 'sleeping');
  f.close();
  assert.equal(
    f.observers.some(({ active }) => active),
    false,
  );
});

test('updates ring thickness, sidebar palette and sidebar animation speed', (t) => {
  const f = fixture();
  t.after(f.close);
  const css = () => f.sheet()?.textContent ?? '';
  const set = (effects: Partial<RendererState['config']['effects']>) =>
    f.glow.update({
      ...state,
      config: { ...state.config, effects: { ...state.config.effects, ...effects } },
    });

  assert.match(
    css(),
    /\[data-aether-sidebar-glow\] \{ --aether-glow-accent:light-dark\(#4f46c8, #a09aff\)/,
  );
  set({
    composerGlowStyle: 'emerald',
    sidebarGlowColor: 'sync',
    composerGlowThickness: 3,
    sidebarGlowSpeed: 2,
  });
  assert.match(css(), /\[data-aether-composer-glow\]::after \{[^}]*inset:-3px;[^}]*padding:3px;/);
  assert.match(
    css(),
    /\[data-aether-sidebar-glow\] \{ --aether-glow-accent:light-dark\(#007c65, #5ce3a9\)/,
  );
  assert.match(css(), /aether-sidebar-sweep 1\.2s .* aether-glow-breathe 1\.2s/);
  assert.match(css(), /aether-glow-breathe 1\.05s/);

  set({
    composerGlowStyle: 'emerald',
    sidebarGlowColor: 'mono',
    composerGlowThickness: 1,
    sidebarGlowSpeed: 0.25,
  });
  assert.equal(f.card.getAttribute('data-aether-composer-glow'), 'emerald');
  assert.match(css(), /\[data-aether-composer-glow\]::after \{[^}]*inset:-1px;[^}]*padding:1px;/);
  assert.match(
    css(),
    /\[data-aether-sidebar-glow\] \{ --aether-glow-accent:light-dark\(#485268, #bbc7e1\)/,
  );
  assert.match(css(), /aether-sidebar-sweep 9\.6s .* aether-glow-breathe 9\.6s/);
  assert.match(css(), /aether-glow-breathe 8\.4s/);
  assert.match(
    css(),
    /\[data-aether-sidebar-glow="approval"\][^{]*\{\s*--aether-glow-accent:light-dark\(#b46b09, #ffc164\)/,
  );
});

test('spinner suppression is scoped to running rows and clears on toggle or teardown', (t) => {
  const f = fixture();
  t.after(f.close);
  const spinner = f.doc.createElement('svg');
  spinner.className = 'animate-spin';
  spinner.setAttribute('data-testid', 'status-loading-spinner');
  f.running.append(spinner);
  const hideRule = () =>
    (f.sheet()?.textContent ?? '').match(/([^{}]+)\{\s*display:none !important;\s*\}/)?.[1]?.trim();
  const set = (effects: Partial<RendererState['config']['effects']>) =>
    f.glow.update({
      ...state,
      config: { ...state.config, effects: { ...state.config.effects, ...effects } },
    });

  const selector = hideRule();
  assert.ok(
    selector?.startsWith(
      '[data-aether-sidebar-glow="running"]:not([data-aether-glow-state="fading"]) ',
    ),
  );
  assert.ok(
    selector?.includes(
      ":is(.animate-spin, [data-testid='status-loading-spinner'], [aria-label*='loading' i])",
    ),
  );
  assert.match(
    selector ?? '',
    /:not\(:is\([^)]*approval[^)]*error[^)]*\), :is\([^)]*\) \*, :has\(/,
  );
  assert.ok(selector?.includes('[data-aether-ui="sidebar-status-icon"]'));

  f.conversation.setAttribute('data-status', 'waiting_approval');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.running.getAttribute('data-aether-sidebar-glow'), 'approval');
  assert.equal(f.background.getAttribute('data-aether-sidebar-glow'), 'running');
  assert.equal(hideRule(), selector);

  set({ sidebarHideNativeSpinner: false });
  assert.equal(hideRule(), undefined);
  assert.equal(f.background.getAttribute('data-aether-sidebar-glow'), 'running');
  set({ sidebarGlow: false });
  assert.equal(hideRule(), undefined);
  assert.equal(f.background.getAttribute('data-aether-sidebar-glow'), null);
  set({});
  assert.equal(hideRule(), selector);
  f.glow.unmount();
  assert.equal(hideRule(), undefined);
  assert.equal(f.sheet(), null);
  assert.equal(f.running.getAttribute('data-aether-sidebar-glow'), null);
  assert.equal(f.running.getAttribute('data-aether-sidebar-style'), null);
  assert.equal(spinner.getAttribute('data-testid'), 'status-loading-spinner');
  assert.equal(spinner.className, 'animate-spin');
});

test('sidebar worker glow yields to host activity and keeps its color through fade', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const glow = 'data-aether-sidebar-glow';
  const worker = {
    id: 'worker-a',
    conversationId: 'one',
    kind: 'codex',
    target: 'gpt',
    status: 'running',
    permission: 'read-only',
    createdAt: 0,
    finishedAt: null,
  } as const;
  const workers = [
    worker,
    { ...worker, id: 'worker-b' },
    { ...worker, id: 'completed', conversationId: 'two', status: 'completed' as const },
  ];
  const active = { ...state, workers };
  f.glow.update(active);
  assert.equal(f.running.getAttribute(glow), 'running');

  f.conversation.setAttribute('data-status', 'waiting_approval');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.running.getAttribute(glow), 'approval');

  f.conversation.removeAttribute('data-status');
  f.cancel.remove();
  f.running.removeAttribute('data-status');
  f.background.removeAttribute('data-status');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.running.getAttribute(glow), 'subagent');
  t.mock.timers.tick(600);
  assert.equal(f.background.getAttribute(glow), null);
  assert.equal(f.card.getAttribute('data-aether-composer-glow'), null);
  const css = f.sheet()?.textContent ?? '';
  assert.match(
    css,
    /sidebar-glow="subagent"\], \[data-aether-fade-color="subagent"\] \{\s*--aether-glow-accent:light-dark\(#007c96, #57dcf7\)/,
  );
  const animationSelectors = css.match(
    /:is\(\[data-aether-sidebar-glow="running"\], \[data-aether-sidebar-glow="subagent"\]\)[^\n]*::after/g,
  );
  assert.equal(animationSelectors?.length, 2);

  const writes = t.mock.method(f.running, 'setAttribute');
  f.glow.update({ ...state, workers: [{ ...worker, heartbeatAt: 10 }] });
  assert.equal(writes.mock.callCount(), 0);

  const replacement = f.doc.createElement('div');
  replacement.setAttribute('data-testid', 'conversation-row-sidebar');
  replacement.setAttribute('data-conversation-id', 'one');
  f.running.remove();
  f.doc.body.append(replacement);
  f.mutation({
    type: 'childList',
    target: f.doc.body,
    addedNodes: [replacement],
    removedNodes: [f.running],
  });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(replacement.getAttribute(glow), 'subagent');
  assert.equal(f.running.getAttribute(glow), null);

  f.setReducedMotion(true);
  assert.equal(replacement.getAttribute(glow), 'subagent');
  assert.doesNotMatch(f.sheet()?.textContent ?? '', /animation:/);
  f.setReducedMotion(false);
  f.setHidden(true);
  assert.equal(replacement.getAttribute(glow), null);
  assert.equal(f.sheet(), null);
  f.setHidden(false);
  f.setFocus(false);
  assert.equal(replacement.getAttribute(glow), null);
  assert.equal(f.sheet(), null);
  f.setFocus(true);
  assert.equal(replacement.getAttribute(glow), 'subagent');

  f.glow.update({
    ...active,
    config: { ...state.config, effects: { ...state.config.effects, sidebarGlow: false } },
  });
  assert.equal(replacement.getAttribute(glow), null);
  f.glow.update(active);
  assert.equal(replacement.getAttribute(glow), 'subagent');

  f.glow.update(state);
  assert.equal(replacement.getAttribute('data-aether-glow-state'), 'fading');
  assert.equal(replacement.getAttribute('data-aether-fade-color'), 'subagent');
  t.mock.timers.tick(599);
  assert.equal(replacement.getAttribute(glow), 'subagent');
  t.mock.timers.tick(1);
  assert.equal(replacement.getAttribute(glow), null);
  assert.equal(replacement.getAttribute('data-aether-fade-color'), null);
});
