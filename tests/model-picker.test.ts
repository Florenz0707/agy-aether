import assert from 'node:assert/strict';
import test from 'node:test';
import { collectUiDiagnostics } from '../src/injected/file-context-menu.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createModelPicker } from '../src/injected/model-picker.ts';
import {
  findModelSelectorTrigger,
  findNativeModelMenu,
  readNativeModelOptions,
} from '../src/injected/selectors.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  groupModelOptions,
  matchQuotaGroupForModel,
  normalizeEffort,
  parseModelOption,
  resolveEffortForModel,
} from '../src/shared/model-picker.ts';
import { until } from './helpers.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const labels = [
  'Gemini 3 Pro (Low)',
  'Gemini 3 Pro（高）',
  'Gemini 3 Flash (Low)',
  'Claude Sonnet 4.6',
  'Claude Sonnet 4.6 (Thinking)',
  'GPT-5.2 (XHigh)',
  'Orchestrator (Neon)',
];
const options = labels.map((label, index) => ({ label, id: String(index), selected: index === 1 }));
const groups = groupModelOptions(options);
const heliumLabels = [
  'Gemini Helium Low New',
  'Gemini Helium (Medium) New',
  'Gemini Helium High New',
  'Gemini Helium XHigh New',
];

const hiddenMenu = 'data-aether-model-picker-hidden';

test('groups bilingual effort variants without stripping real versions or codenames', () => {
  assert.deepEqual(
    groups.map(({ family }) => family),
    ['gemini', 'claude', 'gpt', 'other'],
  );
  const [pro, flash] = groups[0]?.cards ?? [];
  assert.ok(pro && flash);
  assert.equal(pro.baseName, 'Gemini 3 Pro');
  assert.deepEqual([...pro.variants.keys()], ['low', 'high']);
  assert.equal(pro.activeVariant, options[1]);
  assert.ok(pro.capabilities.includes('高推理'));
  assert.ok(flash.capabilities.includes('极速'));
  const claude = groups[1]?.cards[0];
  assert.equal(claude?.baseName, 'Claude Sonnet 4.6');
  assert.deepEqual([...(claude?.variants.keys() ?? [])], ['off', 'high']);
  assert.equal(groups[2]?.cards[0]?.baseName, 'GPT-5.2');
  assert.equal(groups[3]?.cards[0]?.baseName, 'Orchestrator (Neon)');
  assert.equal(
    parseModelOption({ id: 'carbon', label: 'Orchestrator (Carbon)' }).effort,
    undefined,
  );
  for (const [raw, expected] of [
    ['低', 'low'],
    ['中', 'medium'],
    ['高', 'high'],
    ['(Extra High)', 'xhigh'],
    ['极高', 'xhigh'],
    ['最高', 'max'],
    ['关闭', 'off'],
    ['(No Thinking)', 'off'],
    ['自动', 'auto'],
    ['思考', 'high'],
  ])
    assert.equal(normalizeEffort(raw ?? ''), expected);
});

test('strips trailing badges in sequence before deduplicating effort variants', () => {
  const helium = groupModelOptions([
    ...heliumLabels.map((label, index) => ({ label, id: String(index) })),
    { id: 'neon', label: 'Orchestrator (Neon) Preview' },
  ]);
  assert.equal(helium[0]?.cards.length, 1);
  const card = helium[0]?.cards[0];
  assert.equal(card?.baseName, 'Gemini Helium');
  assert.equal(card?.isNew, true);
  assert.deepEqual([...(card?.variants.keys() ?? [])], ['low', 'medium', 'high', 'xhigh']);
  assert.equal(helium[1]?.cards[0]?.baseName, 'Orchestrator (Neon)');
  assert.equal(helium[1]?.cards[0]?.isNew, false);
  assert.deepEqual(
    parseModelOption({ id: 'test', label: 'Gemini Helium Extra High·bEtA • （Preview） (最新)' }),
    {
      baseName: 'Gemini Helium',
      family: 'gemini',
      effort: 'xhigh',
      isNew: true,
      capabilities: ['深度思考'],
    },
  );
  assert.equal(parseModelOption({ id: 'test', label: 'Claude', badges: ['新'] }).isNew, true);
});

test('resolves nearest enabled effort, breaking ties toward lower effort', () => {
  const pro = groups[0]?.cards[0];
  assert.ok(pro);
  assert.deepEqual(resolveEffortForModel(pro, 'medium'), {
    effort: 'low',
    variant: options[0],
    mapped: true,
  });
  assert.deepEqual(resolveEffortForModel(pro, 'high'), {
    effort: 'high',
    variant: options[1],
    mapped: false,
  });
  const disabled = groupModelOptions([
    { id: 'a', label: 'Gemini (Low)', disabled: true },
    { id: 'b', label: 'Gemini (High)' },
  ]);
  const model = disabled[0]?.cards[0];
  assert.ok(model);
  assert.equal(resolveEffortForModel(model, 'low')?.effort, 'high');
});

const quota: NonNullable<RendererState['quota']> = {
  groups: [
    {
      id: 'gemini',
      label: 'Gemini',
      buckets: [{ window: 'weekly', remainingFraction: 0.3, resetAt: null }],
    },
    {
      id: 'gemini-pro',
      label: 'Gemini Pro',
      buckets: [
        { window: 'weekly', remainingFraction: 0.05, resetAt: null },
        { window: '5h', remainingFraction: 0.42, resetAt: null },
      ],
    },
  ],
  updatedAt: null,
  stale: false,
  offline: false,
};

test('matches quota specificity and prefers the five-hour bucket', () => {
  const [pro, flash] = groups[0]?.cards ?? [];
  assert.ok(pro && flash);
  assert.deepEqual(matchQuotaGroupForModel(pro, quota.groups), {
    group: quota.groups[1],
    fraction: 0.42,
  });
  assert.deepEqual(matchQuotaGroupForModel(flash, quota.groups), {
    group: quota.groups[0],
    fraction: 0.3,
  });
  const claude = groups[1]?.cards[0];
  assert.ok(claude);
  assert.equal(matchQuotaGroupForModel(claude, quota.groups), undefined);
});

function fixture({
  empty = false,
  separate = false,
  modelLabels = labels,
  reopen,
}: {
  empty?: boolean;
  separate?: boolean | 'portal';
  modelLabels?: string[];
  reopen?: 'menu' | 'listbox' | 'plain' | 'keyboard';
} = {}) {
  const dom = rendererDom({ captureElementBlur: true });
  const { doc, document } = dom;
  const composer = doc.createElement('div');
  composer.className = 'surface-composer-card';
  const trigger = doc.createElement('button');
  trigger.setAttribute('data-testid', 'model-selector-trigger');
  trigger.setAttribute('aria-controls', 'host-model-menu');
  const menu = doc.createElement('div');
  menu.id = 'host-model-menu';
  menu.setAttribute('role', 'listbox');
  const chosen: string[] = [];
  let selected = modelLabels[1] ?? '';
  function setTriggerLabel(label: string) {
    const title = doc.createElement('span');
    title.textContent = label;
    trigger.replaceChildren(title);
  }
  setTriggerLabel(selected);
  const setOpen = (open: boolean) => {
    trigger.setAttribute('aria-expanded', String(open));
    if (open) doc.body.append(menu);
    else menu.remove();
  };
  class HostEvent extends Event {
    constructor(type: string, init: PointerEventInit & KeyboardEventInit) {
      super(type, init);
      Object.assign(this, { button: init.button, pointerType: init.pointerType, key: init.key });
    }
  }
  if (reopen) {
    Object.assign(dom.window, {
      PointerEvent: HostEvent,
      MouseEvent: HostEvent,
      KeyboardEvent: HostEvent,
    });
    const create = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
      const node = create(tag);
      if (tag === 'section') {
        const focus = node.focus.bind(node);
        node.focus = () => {
          if (!menu.isConnected) focus();
        };
      }
      return node;
    };
    menu.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Escape') setOpen(false);
    });
  }
  if (reopen === 'menu' || reopen === 'listbox') {
    trigger.setAttribute('aria-haspopup', reopen);
    trigger.addEventListener('pointerdown', (event) => {
      assert.equal((event as PointerEvent).button, 0);
      assert.equal((event as PointerEvent).pointerType, 'mouse');
      setOpen(!menu.isConnected);
    });
  }
  if (reopen === 'keyboard') {
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'ArrowDown') setOpen(true);
    });
  }
  trigger.addEventListener('click', () => {
    if (reopen !== 'keyboard') setOpen(!menu.isConnected);
  });
  const selectionEvents: string[] = [];
  function addOption(label: string) {
    const node = doc.createElement('button');
    node.setAttribute('role', 'option');
    node.setAttribute('data-value', label);
    node.setAttribute('aria-selected', String(label === selected));
    node.textContent = label;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
      node.addEventListener(type, () => selectionEvents.push(type));
    node.addEventListener(reopen === 'menu' ? 'mousedown' : 'click', () => {
      chosen.push(label);
      selected = label;
      setTriggerLabel(label);
      for (const item of menu.children)
        item.setAttribute('aria-selected', String(item.textContent === label));
      setOpen(false);
    });
    menu.append(node);
    return node;
  }
  if (!empty)
    for (const label of separate ? ['Gemini 3 Pro', 'Claude Sonnet 4.6'] : modelLabels)
      addOption(label);
  composer.append(trigger);
  doc.body.append(composer);
  const effort = doc.createElement('div');
  if (separate) {
    selected = 'Gemini 3 Pro';
    setTriggerLabel(selected);
    menu.children[0]?.setAttribute('aria-selected', 'true');
    let effortTrigger: typeof trigger | undefined;
    if (separate === 'portal') {
      effort.id = 'effort-menu';
      effort.setAttribute('role', 'menu');
      effortTrigger = doc.createElement('button');
      effortTrigger.setAttribute('data-testid', 'thinking-effort');
      effortTrigger.setAttribute('aria-controls', effort.id);
      effortTrigger.setAttribute('aria-expanded', 'false');
      effortTrigger.addEventListener('click', () => {
        const open = !effort.isConnected;
        effortTrigger?.setAttribute('aria-expanded', String(open));
        if (open) doc.body.append(effort);
        else effort.remove();
      });
    } else effort.setAttribute('data-testid', 'thinking-effort');
    for (const label of ['低', '极高']) {
      const node = doc.createElement('button');
      node.textContent = label;
      node.setAttribute('aria-selected', String(label === '极高'));
      node.addEventListener('click', () => {
        chosen.push(label);
        for (const item of effort.children)
          item.setAttribute('aria-selected', String(item === node));
      });
      effort.append(node);
    }
    composer.append(effortTrigger ?? effort);
  }

  const state: RendererState = {
    config: {
      ...DEFAULT_CONFIG,
      telemetry: {
        ...DEFAULT_CONFIG.telemetry,
        quotaThresholds: { healthy: 80, warning: 60, critical: 20 },
        quotaColors: { ...DEFAULT_CONFIG.telemetry.quotaColors, warning: '#123abc' },
      },
    },
    assets: {},
    quota,
  };
  const picker = createModelPicker(document);
  const patches: unknown[] = [];
  picker.mount(state, {
    document,
    bridge: {
      call: async (method: string, params: unknown) => {
        assert.equal(method, 'config:patch');
        patches.push(params);
      },
    },
  } as RendererContext);
  const ui = (name: string) =>
    doc.querySelector(`[data-aether-ui="model-picker${name ? '-' + name : ''}"]`);
  function clickTrigger(shiftKey = false) {
    const event = Object.assign(new Event('click', { cancelable: true }), { shiftKey });
    Object.defineProperty(event, 'target', { value: trigger });
    doc.dispatchEvent(event);
    if (!event.defaultPrevented) trigger.click();
    return event;
  }
  async function open() {
    if (reopen && reopen !== 'plain') setOpen(true);
    clickTrigger();
    await until(() => !!ui(''));
    assert.ok(ui(''));
  }
  function click(label: string) {
    const button = ui('')
      ?.querySelectorAll('button')
      .find((node) => (node.getAttribute('aria-label') ?? node.innerText) === label);
    assert.ok(button, label);
    button.click();
  }
  return {
    ...dom,
    composer,
    picker,
    state,
    trigger,
    menu,
    effort,

    chosen,
    selectionEvents,
    patches,
    setOpen,
    setTriggerLabel,
    ui,
    open,
    click,
    clickTrigger,
    addOption,
  };
}

test('filters utility and promo labels and skips footer and separator items in the host menu', () => {
  const f = fixture({ empty: true });
  for (const label of [
    'Refresh plan and quota',
    'View Usage',
    'Google AI Pro Higher limits on AI Ultra Upgrade',
    '查看用量',
  ])
    f.addOption(label);
  for (const tag of ['a', 'footer', 'div']) {
    const container = f.doc.createElement(tag);
    if (tag === 'a') container.setAttribute('href', '#menu');
    if (tag === 'div') container.setAttribute('role', 'separator');
    const action = f.doc.createElement('button');
    action.textContent = 'Footer action';
    container.append(action);
    f.menu.append(container);
  }
  const link = f.doc.createElement('a');
  link.setAttribute('href', '#model');
  link.setAttribute('role', 'menuitemradio');
  link.textContent = 'Gemini Carbon';
  f.menu.append(link);
  f.setOpen(true);
  const menu = findNativeModelMenu(f.document);
  assert.ok(menu);
  const options = readNativeModelOptions(menu);
  assert.equal(options.length, 5);
  assert.deepEqual(
    groupModelOptions(options).flatMap(({ cards }) => cards.map(({ baseName }) => baseName)),
    ['Gemini Carbon'],
  );
  f.picker.unmount();
});

test('matches shared quota labels by clause and recognizes family aliases', () => {
  const cards = groupModelOptions(
    ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'GPT-5'].map((label) => ({ id: label, label })),
  ).flatMap((group) => group.cards);
  const buckets = quota.groups[1]?.buckets ?? [];
  for (const card of cards) {
    const labels =
      card.family === 'claude'
        ? ['Claude / GPT', 'Claude, GPT-OSS', 'Claude & OpenAI', 'Claude Models (Anthropic)']
        : ['Claude / GPT', 'Claude, GPT-OSS', 'Claude & OpenAI'];
    for (const label of labels) {
      const group = { id: 'shared', label, buckets };
      assert.deepEqual(matchQuotaGroupForModel(card, [group]), { group, fraction: 0.42 });
    }
    const group = { id: 'Claude and GPT-OSS', label: 'Shared', buckets };
    assert.deepEqual(matchQuotaGroupForModel(card, [group]), { group, fraction: 0.42 });
  }
});

test('uses a fixed-width borderless composer trigger with hover feedback and a keyboard focus ring', () => {
  const f = fixture();
  const css = f.ui('style')?.textContent ?? '';
  assert.match(
    css,
    /\[data-aether-model-trigger="c3"\] \{[^}]*box-sizing: border-box !important;[^}]*inline-size: 168px !important;[^}]*max-inline-size: 100% !important;[^}]*flex: 0 0 auto !important;/,
  );
  assert.match(
    css,
    /\[data-aether-model-trigger="c3"\] \{[^}]*padding: 3px 6px[^}]*border: 0 !important;[^}]*background: transparent !important;/,
  );
  assert.match(
    css,
    /\[data-aether-model-trigger="c3"\]:hover \{[^}]*border: 0 !important;[^}]*6%, transparent/,
  );
  assert.match(
    css,
    /\[data-aether-model-trigger="c3"\]\[data-aether-model-trigger-open="true"\] \{[^}]*border: 0 !important;/,
  );
  assert.match(css, /\[data-aether-model-trigger="c3"\]:focus-visible \{[^}]*outline: 2px solid/);
});

test('uses a compact responsive panel, full-width model rows, and an inline effort badge', () => {
  const f = fixture();
  const css = f.ui('style')?.textContent ?? '';
  assert.match(css, /button\[data-model-card\] \{[^}]*display: flex;[^}]*inline-size: 100%/);
  assert.match(css, /\.aether-button-label \{[^}]*justify-content: flex-start/);
  assert.match(css, /"model-picker-card"\] \{[^}]*flex: 1;[^}]*inline-size: 100%/);
  assert.match(
    css,
    /"model-picker-family-quota-value"\] \{[^}]*font-variant-numeric: tabular-nums/,
  );
  assert.match(
    css,
    /"model-picker-effort"\] \{[^}]*grid-template-columns: minmax\(0, 1fr\);[^}]*flex: none/,
  );
  assert.doesNotMatch(css, /model-picker-effort-title|@media \(max-width: 320px\)/);
  assert.match(css, /button\[data-model-card\]\[aria-pressed="true"\][^{]*\{[^}]*12%, transparent/);
  assert.match(
    css,
    /"model-picker"\] \{[^}]*box-sizing: border-box;[^}]*inline-size: min\(514px, calc\(100vw - 16px\)\)[^}]*gap: 8px; padding: 10px;/,
  );
  assert.match(css, /"model-picker-grid"\] \{[^}]*gap: 6px 10px;/);
  assert.match(css, /@media \(max-width: 420px\) \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.doesNotMatch(css, /model-picker-search/);
  assert.match(
    css,
    /"model-picker-effort-badge"\] \{[^}]*display: inline-flex;[^}]*white-space: nowrap;[^}]*font-size: inherit;/,
  );
  assert.match(
    css,
    /"model-picker-trigger-view"\] \{[^}]*display: inline-flex;[^}]*font-size: 12px/,
  );
  assert.match(css, /"model-picker-trigger-name"\] \{(?![^}]*font-size:)[^}]*\}/);
  assert.doesNotMatch(css, /"model-picker-effort"\] \.aether-slider-fill \{[^}]*transition:/);
  assert.match(
    css,
    /\.aether-slider\[data-animated="true"\] \.aether-slider-fill \{[^}]*transition: inline-size 220ms/,
  );
  assert.match(css, /\.aether-slider-thumb \{[^}]*inline-size: 13px;[^}]*block-size: 13px/);
  assert.doesNotMatch(css, /"model-picker-effort"\] \.aether-slider-thumb \{[^}]*220ms/);
  assert.match(
    css,
    /\.aether-slider\[data-animated="true"\] \.aether-slider-thumb \{[^}]*transition: inset-inline-start 220ms/,
  );
  assert.match(
    css,
    /\.aether-slider\[data-dragging="true"\] \.aether-slider-fill,[^}]*\.aether-slider\[data-dragging="true"\] \.aether-slider-thumb \{[^}]*transition-duration: 0ms/,
  );
  assert.match(css, /"model-picker-ticks"\] \{[^}]*repeat\(7, minmax\(0, 1fr\)\)/);
  assert.doesNotMatch(css, /"model-picker-ticks"\] \{[^}]*grid-column:/);
  assert.match(css, /"model-picker-ticks"\] button\.aether-button \{[^}]*block-size: 20px/);
  assert.match(css, /"model-picker-ticks"\] \.aether-button-label \{[^}]*white-space: nowrap/);
  assert.match(
    css,
    /button\[data-model-card\] \{[^}]*box-sizing: border-box;[^}]*block-size: 28px/,
  );
  assert.match(
    css,
    /"model-picker-model-name"\] \{[^}]*white-space: nowrap; overflow: hidden; text-overflow: ellipsis/,
  );
  assert.match(css, /"model-picker-status"\]:empty \{ display: none; \}/);
  f.picker.unmount();
});

test('uses visible checks and explicit active attributes to highlight the native selection', async () => {
  for (const mark of ['check', 'aria-current', 'data-active']) {
    const f = fixture({ empty: true });
    const option = f.addOption('Claude Opus 5.5');
    option.setAttribute('data-label', 'Claude Opus 5.5');
    const other = f.addOption('Gemini Neon');
    other.setAttribute('data-label', 'Gemini Neon');
    const hiddenCheck = f.doc.createElement('svg');
    hiddenCheck.className = 'lucide-check';
    hiddenCheck.hidden = true;
    other.append(hiddenCheck);
    if (mark === 'check') {
      const icon = f.doc.createElement('svg');
      icon.className = 'lucide-check';
      icon.setAttribute('aria-hidden', 'true');
      option.append(icon);
    } else option.setAttribute(mark, 'true');
    f.setOpen(true);
    const menu = findNativeModelMenu(f.document);
    assert.ok(menu);
    assert.deepEqual(
      readNativeModelOptions(menu).map(({ selected }) => selected),
      [true, false],
    );
    await f.open();
    assert.equal(
      f.ui('')?.querySelector('[data-model-card][aria-pressed="true"]')?.getAttribute('aria-label'),
      'Claude Opus 5.5',
    );
    f.picker.unmount();
  }
});

test('falls back to an exact or unique trigger match and suppresses duplicate host effort', async () => {
  for (const { trigger, effortBadge, labels, active } of [
    {
      trigger: '✨ Gemini Neon 高 ✎',
      labels: ['Orchestrator Gemini Neon'],
      active: 'Orchestrator Gemini Neon',
    },
    {
      trigger: 'GEMINI HELIUM',
      effortBadge: 'Medium',
      labels: ['Gemini Helium (Medium)', 'Orchestrator Gemini Helium'],
      active: 'Gemini Helium',
    },
    {
      trigger: 'Gemini Neon 极高',
      labels: ['Orchestrator Gemini Neon', 'Gemini Neon Preview Build'],
      active: undefined,
    },
  ]) {
    const f = fixture({ empty: true });
    for (const label of labels) f.addOption(label);
    f.setTriggerLabel(trigger);
    if (effortBadge) {
      const badge = f.doc.createElement('span');
      badge.setAttribute('data-slot', 'badge');
      badge.textContent = effortBadge;
      f.trigger.append(badge);
    }
    await f.open();
    assert.ok(f.ui('trigger-view'));
    assert.ok(f.ui('effort-badge'));
    assert.equal(
      f.ui('')?.querySelector('[data-model-card][aria-pressed="true"]')?.getAttribute('aria-label'),
      active,
    );
    f.picker.unmount();
  }
});

test('discovers the composer trigger, controlled list, labels and option states', () => {
  const f = fixture({ empty: true });
  const option = f.addOption('');
  const title = f.doc.createElement('span');
  title.setAttribute('data-slot', 'label');
  title.textContent = 'Gemini 3 Pro';
  const badge = f.doc.createElement('span');
  badge.textContent = 'New';
  const detail = f.doc.createElement('span');
  detail.setAttribute('data-slot', 'description');
  detail.textContent = 'Long context';
  option.append(title, badge, detail);
  option.setAttribute('aria-disabled', 'true');
  option.setAttribute('aria-checked', 'true');
  f.clickTrigger(true);
  assert.equal(findModelSelectorTrigger(f.document), f.trigger);
  const menu = findNativeModelMenu(f.document);
  assert.equal(menu, f.menu);
  assert.ok(menu);
  const found = readNativeModelOptions(menu)[0];
  assert.equal(found?.label, 'Gemini 3 Pro');
  assert.equal(found?.description, 'Long context');
  assert.deepEqual(found?.badges, ['New']);
  assert.equal(found?.disabled, true);
  assert.equal(found?.selected, true);
  f.picker.unmount();
});

test('refreshes cached effort availability only when committing an effort change', async (t) => {
  const f = fixture({ modelLabels: ['Claude Sonnet 4.6', 'Gemini 3 Pro'] });
  t.after(() => f.picker.unmount());
  const selected = f.menu.children[1];
  assert.ok(selected);
  selected.setAttribute('aria-haspopup', 'menu');
  class HostKey extends Event {
    readonly key: string;
    constructor(type: string, init: KeyboardEventInit) {
      super(type, init);
      this.key = init.key ?? '';
    }
  }
  Object.assign(f.window, { KeyboardEvent: HostKey });
  const focus = t.mock.method(selected, 'focus');
  let probes = 0;
  selected.addEventListener('mouseover', () => probes++);

  const submenu = f.doc.createElement('div');
  submenu.setAttribute('role', 'menu');
  function showEffortMenu(levels: string[], active: string) {
    submenu.replaceChildren();
    for (const level of levels) {
      const item = f.doc.createElement('div');
      item.setAttribute('role', 'menuitem');
      item.setAttribute('aria-checked', String(level === active));
      item.textContent = level;
      submenu.append(item);
    }
    f.doc.body.append(submenu);
  }

  f.clickTrigger();
  await until(() => probes === 1);
  assert.equal(f.ui(''), null);
  showEffortMenu(['Low', 'Medium', 'High'], 'High');
  await until(() => Boolean(f.ui('')));
  submenu.remove();
  f.clickTrigger();
  assert.equal(f.ui(''), null);

  assert.equal(f.clickTrigger().defaultPrevented, true);
  const panel = f.ui('');
  assert.ok(panel);
  assert.equal(f.doc.activeElement, panel);
  assert.equal(f.menu.isConnected, false);
  assert.equal(probes, 1);
  const tick = (label: string) =>
    f
      .ui('ticks')
      ?.querySelectorAll('button')
      .find((button) => button.innerText === label);
  assert.equal(tick('Low')?.disabled, false);
  assert.equal(tick('Max')?.disabled, true);

  selected.addEventListener('mouseover', () => {
    showEffortMenu(['Medium', 'High', 'Max'], 'Medium');
    submenu.children[1]?.addEventListener('click', () => {
      submenu.remove();
      f.setOpen(false);
    });
  });
  tick('Low')?.click();
  await until(() => tick('Max')?.disabled === false);
  assert.equal(probes, 2);
  assert.equal(f.ui(''), panel);
  assert.equal(tick('Low')?.disabled, true);
  assert.equal(tick('Medium')?.getAttribute('aria-pressed'), 'true');
  assert.equal(f.doc.activeElement, panel);
  assert.equal(focus.mock.callCount(), 0);

  f.clickTrigger();
  assert.equal(f.clickTrigger().defaultPrevented, true);
  assert.equal(tick('Max')?.disabled, false);
  assert.equal(tick('Medium')?.getAttribute('aria-pressed'), 'true');
  assert.equal(probes, 2);
});

test('opens from cache synchronously and applies ticks and slider on the current model', async (t) => {
  const f = fixture({ modelLabels: ['Claude Sonnet 4.6', 'Gemini 3 Pro'], reopen: 'plain' });
  t.after(() => f.picker.unmount());
  const model = f.menu.children[1];
  assert.ok(model);
  model.setAttribute('aria-haspopup', 'menu');
  class HostKey extends Event {
    readonly key: string;
    constructor(type: string, init: KeyboardEventInit) {
      super(type, init);
      this.key = init.key ?? '';
    }
  }
  Object.assign(f.window, { KeyboardEvent: HostKey });
  const submenu = f.doc.createElement('div');
  submenu.setAttribute('role', 'menu');
  const low = f.doc.createElement('div');
  const high = f.doc.createElement('div');
  for (const [item, label] of [
    [low, 'Low'],
    [high, 'High'],
  ] as const) {
    item.setAttribute('role', 'menuitem');
    item.setAttribute('aria-checked', String(item === high));
    item.textContent = label;
    submenu.append(item);
  }
  const nativeOpen = t.mock.method(f.trigger, 'click');
  let probes = 0;
  let keyboardOpens = 0;
  let activations = 0;
  model.addEventListener('mouseover', () => {
    if (++probes === 1) f.doc.body.append(submenu);
  });
  model.addEventListener('keydown', (event) => {
    if (!(event instanceof HostKey) || event.key !== 'ArrowRight') return;
    keyboardOpens++;
    f.doc.body.append(submenu);
  });
  low.addEventListener('click', () => {
    activations++;
    low.setAttribute('aria-checked', 'true');
    high.setAttribute('aria-checked', 'false');
    submenu.remove();
    // The host leaves the parent menu open after selecting an item.
  });
  high.addEventListener('click', () => {
    activations++;
    high.setAttribute('aria-checked', 'true');
    low.setAttribute('aria-checked', 'false');
    submenu.remove();
  });
  const tick = (label: string) =>
    f
      .ui('ticks')
      ?.querySelectorAll('button')
      .find((button) => button.innerText === label);

  await f.open();
  assert.equal(tick('High')?.getAttribute('aria-pressed'), 'true');
  submenu.remove();
  f.clickTrigger();
  const pointer = Object.assign(new Event('pointerdown', { cancelable: true }), { button: 0 });
  Object.defineProperty(pointer, 'target', { value: f.trigger });
  f.doc.dispatchEvent(pointer);
  assert.equal(pointer.defaultPrevented, true);
  assert.equal(f.clickTrigger().defaultPrevented, true);
  const panel = f.ui('');
  assert.ok(panel);
  assert.equal(f.doc.activeElement, panel);
  assert.equal(nativeOpen.mock.callCount(), 1);
  assert.equal(probes, 1);
  assert.equal(f.menu.isConnected, false);
  assert.equal(submenu.isConnected, false);

  const lowTick = tick('Low');
  assert.ok(lowTick);
  assert.equal(lowTick.disabled, false);
  lowTick.click();
  await until(() => activations === 1);
  assert.equal(nativeOpen.mock.callCount(), 2);
  assert.equal(probes, 2);
  assert.equal(keyboardOpens, 1);
  assert.equal(low.getAttribute('aria-checked'), 'true');
  assert.deepEqual(f.chosen, []);
  assert.equal(f.ui('effort-badge')?.textContent, 'Low');
  assert.equal(f.ui(''), panel);
  assert.equal(f.menu.isConnected, false);
  assert.equal(f.doc.activeElement, panel);

  f.clickTrigger();
  assert.equal(f.clickTrigger().defaultPrevented, true);
  assert.equal(nativeOpen.mock.callCount(), 2);
  assert.equal(tick('Low')?.getAttribute('aria-pressed'), 'true');
  const range = f.ui('effort')?.querySelector('.aether-slider-range');
  assert.ok(range);
  range.value = '4';
  range.dispatchEvent(new Event('input'));
  await until(() => activations === 2);
  assert.equal(nativeOpen.mock.callCount(), 3);
  assert.equal(f.ui('effort-badge')?.textContent, 'High');
  assert.equal(tick('High')?.getAttribute('aria-pressed'), 'true');
  assert.equal(f.menu.isConnected, false);

  f.clickTrigger();
  assert.equal(f.clickTrigger().defaultPrevented, true);
  assert.equal(nativeOpen.mock.callCount(), 3);
  assert.equal(tick('High')?.getAttribute('aria-pressed'), 'true');
});

test('shows each family’s available quota windows and applies configured colors and thresholds', async () => {
  const f = fixture();
  const state = {
    ...f.state,
    config: DEFAULT_CONFIG,
    quota: {
      ...quota,
      groups: [
        ...quota.groups,
        {
          id: 'anthropic',
          label: 'Anthropic',
          buckets: [{ window: 'weekly', remainingFraction: 0.76, resetAt: null }],
        },
        {
          id: 'openai',
          label: 'OpenAI',
          buckets: [{ window: '5h', remainingFraction: 0, resetAt: null }],
        },
      ] satisfies typeof quota.groups,
    },
  };
  f.picker.update(state);
  await f.open();
  const heading = (family: string) =>
    f.doc
      .querySelector(`[data-family="${family}"]`)
      ?.querySelector('[data-aether-ui="model-picker-family-title"]');
  const value = (window: string) =>
    heading('gemini')
      ?.querySelector(`[data-window="${window}"]`)
      ?.querySelector('[data-aether-ui="model-picker-family-quota-value"]');
  const color = (window: string) => value(window)?.style.getPropertyValue('--picker-quota-text');
  assert.equal(heading('gemini')?.innerText, 'Gemini 5h 42% 周 5%');
  assert.equal(heading('claude')?.innerText, 'Claude 周 76%');
  assert.equal(heading('gpt')?.innerText, 'GPT 5h 0%');
  assert.equal(heading('other')?.innerText, '其他');
  assert.equal(f.ui('family-count'), null);
  for (const card of f.doc.querySelectorAll('[data-model-card]')) {
    assert.equal(card.querySelector('[data-aether-ui="model-picker-quota"]'), null);
  }
  assert.equal(value('5h')?.getAttribute('data-tone'), 'normal');
  assert.equal(color('5h'), 'var(--aether-ui-accent)');
  assert.equal(value('weekly')?.getAttribute('data-tone'), 'critical');
  assert.equal(color('weekly'), 'var(--aether-ui-danger)');

  f.picker.update({ ...state, config: f.state.config });
  assert.equal(value('5h')?.getAttribute('data-tone'), 'warning');
  assert.equal(color('5h'), '#123abc');
  assert.equal(color('weekly'), 'var(--aether-ui-danger)');
  f.picker.update({
    ...state,
    config: {
      ...f.state.config,
      telemetry: {
        ...f.state.config.telemetry,
        indicatorTone: 'muted',
        quotaColors: DEFAULT_CONFIG.telemetry.quotaColors,
      },
    },
  });
  assert.equal(color('5h'), 'var(--aether-ui-warning)');

  f.picker.unmount();
});

test('applies exact native variants and remembers preferred effort across models', async () => {
  const f = fixture();
  assert.equal(f.ui('effort-badge')?.textContent, 'High');
  assert.equal(f.ui('trigger-name')?.textContent, 'Gemini 3 Pro');
  await f.open();
  const slider = f.ui('')?.querySelector('.aether-slider');
  assert.ok(slider);
  assert.equal(slider.querySelector('.aether-slider-range')?.value, '4');
  assert.equal(slider.hasAttribute('data-animated'), false);
  assert.equal(f.menu.hasAttribute(hiddenMenu), true);
  assert.deepEqual(
    f
      .ui('')
      ?.querySelectorAll('[data-family]')
      .map((node) => node.getAttribute('data-family')),
    ['gemini', 'claude', 'gpt', 'other'],
  );
  assert.equal(f.composer.textContent?.includes('%'), false);
  assert.doesNotMatch(f.ui('')?.textContent ?? '', /高推理|极速|长上下文|深度思考/);
  assert.equal(f.ui('')?.querySelector('.aether-slider-value'), null);
  assert.equal(f.ui('new'), null);
  assert.deepEqual(
    f
      .ui('ticks')
      ?.querySelectorAll('button')
      .map((node) => node.innerText),
    ['Auto', 'Off', 'Low', 'Medium', 'High', 'XHigh', 'Max'],
  );
  assert.equal(slider.hasAttribute('data-animated'), false);
  f.click('Gemini 3 Flash');
  assert.equal(slider.getAttribute('data-animated'), 'true');
  await until(() => f.chosen.length === 1);
  assert.deepEqual(f.chosen, ['Gemini 3 Flash (Low)']);
  assert.equal(f.ui('status')?.textContent, '');
  assert.equal(f.ui('trigger-name')?.textContent, 'Gemini 3 Flash');
  assert.equal(f.ui('effort-badge')?.textContent, 'Low');
  f.click('Claude Sonnet 4.6');
  await until(() => f.chosen.length === 2);
  assert.equal(f.chosen[1], 'Claude Sonnet 4.6 (Thinking)');
  assert.equal(f.ui('trigger-name')?.textContent, 'Claude Sonnet 4.6');
  assert.equal(f.ui('trigger-name')?.title, 'Claude Sonnet 4.6');
  assert.equal(f.ui('effort-badge')?.textContent, 'High');
  f.picker.unmount();
});

test('keeps the popover layout when selecting a long model name without effort controls', async () => {
  const name = 'Claude Sonnet 4.6 with an exceptionally long display name';
  const f = fixture({ modelLabels: [...labels, name] });
  await f.open();
  const panel = f.ui('');
  const effort = f.ui('effort');
  const range = effort?.querySelector('.aether-slider-range');
  const ticks = f.ui('ticks')?.querySelectorAll('button');
  const card = panel?.querySelector(`[data-model-card][aria-label="${name}"]`);
  assert.ok(panel && effort && range && ticks && card);
  assert.equal(card.title, name);
  assert.equal(f.ui('effort-title'), null);
  assert.equal(range.getAttribute('aria-label'), '思考强度');
  assert.equal(range.disabled, false);
  assert.equal(ticks.length, 7);

  const layout = () => [
    f.ui(''),
    f.ui('effort'),
    ...panel.querySelectorAll('[data-family], [data-model-card]'),
    ...(f.ui('ticks')?.querySelectorAll('button') ?? []),
  ];
  const initial = layout();
  const checkLayout = () => {
    const actual = layout();
    assert.equal(actual.length, initial.length);
    assert.ok(actual.every((node, index) => node === initial[index]));
    assert.equal(effort.hasAttribute('hidden'), false);
    assert.equal(f.ui('status')?.textContent, '');
  };

  f.click(name);
  assert.equal(card.getAttribute('aria-pressed'), 'true');
  checkLayout();
  await until(() => f.chosen.length === 1);
  checkLayout();
  assert.equal(range.disabled, true);
  assert.ok(ticks.every((tick) => tick.disabled));

  f.click('Gemini 3 Pro');
  checkLayout();
  await until(() => f.chosen.length === 2);
  checkLayout();
  assert.equal(range.disabled, false);
  f.picker.unmount();
});

test('switches among all four Helium efforts under one New model row', async () => {
  const f = fixture({ modelLabels: heliumLabels });
  await f.open();
  assert.equal(f.ui('')?.querySelectorAll('[data-model-card]').length, 1);
  assert.equal(f.ui('model-name')?.textContent, 'Gemini Helium');
  assert.equal(f.ui('new')?.textContent, 'New');
  assert.equal(f.ui('effort-badge')?.textContent, 'Medium');
  const slider = f.ui('')?.querySelector('.aether-slider');
  assert.ok(slider);
  assert.equal(slider.querySelector('.aether-slider-range')?.value, '3');
  assert.equal(slider.hasAttribute('data-animated'), false);
  f.click('Medium');
  assert.equal(slider.hasAttribute('data-animated'), false);
  for (const [index, label] of ['Low', 'High', 'XHigh', 'Medium'].entries()) {
    f.click(label);
    assert.equal(slider.getAttribute('data-animated'), 'true');
    await until(() => f.chosen.length === index + 1);
    assert.equal(f.ui('effort-badge')?.textContent, label);
  }
  assert.deepEqual(f.chosen, [heliumLabels[0], heliumLabels[2], heliumLabels[3], heliumLabels[1]]);
  f.picker.unmount();
});

test('selects Claude directly from a connected native option and reports structural diagnostics', async () => {
  const f = fixture();
  await f.open();
  f.click('Claude Sonnet 4.6');
  await until(() => f.chosen.length === 1);
  assert.equal(f.chosen[0], 'Claude Sonnet 4.6 (Thinking)');
  const diagnostics = collectUiDiagnostics(f.document, f.state.config).modelPicker;
  assert.equal(diagnostics.triggerFound, true);
  assert.equal(diagnostics.triggerHasPopup, false);
  assert.equal(diagnostics.triggerExpanded, false);
  assert.equal(diagnostics.lastOpen?.menuTag, 'div');
  assert.equal(diagnostics.lastOpen?.menuRole, 'listbox');
  assert.equal(diagnostics.lastOpen?.optionCount, 7);
  assert.equal(diagnostics.lastOpen?.cardCount, 5);
  assert.equal(diagnostics.lastOpen?.separateEffortCount, 0);
  assert.equal(diagnostics.lastOpen?.dismissedForFocusTrap, false);
  assert.equal(diagnostics.lastOpen?.optionShapes.length, 7);
  assert.deepEqual(diagnostics.lastApply, {
    usedCached: true,
    reopened: false,
    foundLiveOption: true,
    result: 'ok',
  });
  assert.equal(f.trigger.getAttribute('data-aether-model-trigger'), 'c3');
  assert.doesNotMatch(JSON.stringify(diagnostics), /Gemini|Claude|Thinking/);
  f.key({ key: 'Escape' });
  assert.equal(f.ui(''), null);
  f.picker.update({
    ...f.state,
    config: {
      ...f.state.config,
      workflow: { ...f.state.config.workflow, modelPickerEnhanced: false },
    },
  });
  assert.equal(f.trigger.getAttribute('data-aether-model-trigger'), null);
  const readDiagnostics = () => collectUiDiagnostics(f.document, f.state.config).modelPicker;
  assert.deepEqual(readDiagnostics().lastOpen, diagnostics.lastOpen);
  assert.deepEqual(readDiagnostics().lastApply, diagnostics.lastApply);
  f.picker.unmount();
  assert.equal(readDiagnostics().lastOpen, undefined);
  assert.equal(readDiagnostics().lastApply, undefined);
});

for (const reopen of ['plain', 'menu', 'listbox', 'keyboard'] as const) {
  test(`reopens a ${reopen} trigger after focus trapping and selects Claude`, async () => {
    const f = fixture({ reopen });
    await f.open();
    assert.equal(f.menu.isConnected, false);
    const modelPicker = () => collectUiDiagnostics(f.document, f.state.config).modelPicker;
    assert.equal(modelPicker().lastOpen?.dismissedForFocusTrap, true);
    // A host re-render can change the display label while preserving the option identity.
    const target = f.menu.children[4];
    assert.ok(target);
    if (reopen === 'menu') target.textContent = 'Sonnet (Thinking)';
    f.click('Claude Sonnet 4.6');
    await until(() => f.chosen.length === 1);
    assert.equal(f.chosen[0], 'Claude Sonnet 4.6 (Thinking)');
    assert.deepEqual(modelPicker().lastApply, {
      usedCached: false,
      reopened: true,
      foundLiveOption: true,
      result: 'ok',
    });
    assert.deepEqual(
      f.selectionEvents,
      reopen === 'menu'
        ? ['pointerdown', 'mousedown']
        : ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'],
    );
    f.picker.unmount();
  });
}

test('slider applies variants and a separate host effort control', async () => {
  const f = fixture();
  await f.open();
  const slider = f.ui('')?.querySelector('.aether-slider');
  assert.ok(slider);
  const range = slider.querySelector('.aether-slider-range');
  assert.ok(range);
  range.value = '5';
  range.dispatchEvent(new Event('input'));
  assert.equal(range.value, '4');
  assert.equal(slider.hasAttribute('data-animated'), false);
  range.value = '2';
  range.dispatchEvent(new Event('input'));
  assert.equal(slider.getAttribute('data-animated'), 'true');
  await until(() => f.chosen.length === 1);
  assert.equal(f.chosen[0], 'Gemini 3 Pro (Low)');
  assert.equal(f.ui('effort-badge')?.textContent, 'Low');
  f.picker.unmount();

  const g = fixture({ separate: true });
  await g.open();
  assert.equal(g.ui('effort-badge')?.textContent, 'XHigh');
  g.click('Low');
  await until(() => g.chosen.length === 1);
  assert.deepEqual(g.chosen, ['低']);
  assert.equal(g.ui('effort-badge')?.textContent, 'Low');
  g.click('Claude Sonnet 4.6');
  await until(() => g.chosen.length === 2);
  assert.deepEqual(g.chosen, ['低', 'Claude Sonnet 4.6']);
  assert.equal(g.ui('effort-badge')?.textContent, 'Low');
  assert.equal(g.ui('trigger-view')?.parentElement, g.trigger);
  assert.equal(g.trigger.getAttribute('data-aether-model-trigger'), 'c3');
  g.picker.unmount();
  assert.equal(g.trigger.getAttribute('data-aether-model-trigger'), null);
  assert.equal(g.ui('trigger-view'), null);
});

test('harvests a separate effort popover, then reopens it to apply the desired option', async () => {
  const f = fixture({ separate: 'portal' });
  await f.open();
  await until(() => f.ui('effort-badge')?.textContent === 'XHigh');
  assert.equal(f.effort.isConnected, false);
  assert.equal(f.effort.hasAttribute(hiddenMenu), false);
  f.click('Low');
  await until(() => f.chosen.length === 1);
  assert.deepEqual(f.chosen, ['低']);
  assert.equal(f.ui('effort-badge')?.textContent, 'Low');
  assert.equal(f.effort.isConnected, false);
  assert.equal(f.effort.hasAttribute(hiddenMenu), false);
  f.picker.unmount();
});

test('grid arrows select via Enter and restore focus via Enter or Escape', async () => {
  const f = fixture();
  await f.open();
  const panel = f.ui('');
  assert.ok(panel);
  assert.equal(panel.getAttribute('tabindex'), '-1');
  assert.equal(f.doc.activeElement, panel);
  assert.equal(panel.querySelector('[data-aether-ui="model-picker-search"]'), null);
  f.key({ key: 'ArrowDown' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Pro');
  f.key({ key: 'ArrowDown' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Flash');
  f.key({ key: 'ArrowRight' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Claude Sonnet 4.6');
  f.key({ key: 'ArrowLeft' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Pro');
  f.key({ key: 'ArrowUp' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Pro');
  f.key({ key: 'ArrowRight' });
  f.key({ key: 'Enter' });
  await until(() => !f.ui(''));
  assert.equal(f.chosen[0], 'Claude Sonnet 4.6 (Thinking)');
  assert.equal(f.doc.activeElement, f.trigger);
  await f.open();
  f.key({ key: 'Escape' });
  assert.equal(f.ui(''), null);
  assert.equal(f.doc.activeElement, f.trigger);
  f.picker.unmount();
});

test('navigates across families with up and down arrows in single-column mode', async () => {
  const f = fixture();
  f.window.innerWidth = 420;
  await f.open();
  for (const name of ['Gemini 3 Pro', 'Gemini 3 Flash', 'Claude Sonnet 4.6']) {
    f.key({ key: 'ArrowDown' });
    assert.equal(f.doc.activeElement?.getAttribute('aria-label'), name);
  }
  f.key({ key: 'ArrowUp' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Flash');
  f.picker.unmount();
});

test('shifts the centered popover right by one eighth of its width and clamps both edges', async () => {
  const f = fixture();
  await f.open();
  const panel = f.ui('');
  assert.ok(panel);
  panel.rect = { ...panel.rect, width: 514, right: 514 };
  for (const [left, expected] of [
    [500, '367.25px'],
    [12, '8px'],
    [1068, `${f.window.innerWidth - panel.rect.width - 8}px`],
  ] as const) {
    f.trigger.rect = { ...f.trigger.rect, left, width: 120, right: left + 120 };
    f.window.dispatchEvent(new Event('resize'));
    assert.equal(panel.style.left, expected);
  }
  f.picker.unmount();
});

test('Shift+Click bypasses one open without changing the persisted mode', async () => {
  const f = fixture();
  assert.equal(f.clickTrigger(true).defaultPrevented, false);
  assert.equal(f.ui(''), null);
  assert.ok(f.menu.isConnected);
  assert.equal(f.menu.hasAttribute(hiddenMenu), false);
  await f.open();
  assert.equal(f.clickTrigger(true).defaultPrevented, true);
  assert.equal(f.ui(''), null);
  await until(() => f.menu.isConnected);
  assert.equal(f.menu.hasAttribute(hiddenMenu), false);
  assert.deepEqual(f.patches, []);
  assert.equal(f.ui('switch-aether'), null);
  f.picker.unmount();
});

test('removes native-menu buttons and uses the mode from settings', async () => {
  const f = fixture();
  await f.open();
  assert.doesNotMatch(f.ui('')?.innerText ?? '', /原生菜单/);
  f.picker.update({
    ...f.state,
    config: {
      ...f.state.config,
      workflow: { ...f.state.config.workflow, modelPickerEnhanced: false },
    },
  });
  assert.equal(f.ui(''), null);
  assert.equal(f.ui('effort-badge'), null);
  assert.equal(f.clickTrigger().defaultPrevented, false);
  assert.ok(f.menu.isConnected);
  assert.equal(f.menu.hasAttribute(hiddenMenu), false);
  assert.equal(f.ui('switch-aether'), null);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  f.picker.update(f.state);
  await f.open();
  assert.deepEqual(f.patches, []);
  f.picker.unmount();
});

test('waits for delayed options and releases an unmatched host menu after the grace period', async () => {
  const delayed = fixture({ empty: true });
  delayed.clickTrigger();
  await Promise.resolve();
  delayed.addOption('Gemini 3 Pro (High)');
  delayed.mutation({ type: 'childList', target: delayed.menu });
  delayed.deliver();
  await Promise.resolve();
  assert.ok(delayed.ui(''));
  delayed.picker.unmount();

  const f = fixture({ empty: true });
  assert.equal(f.clickTrigger().defaultPrevented, false);
  await Promise.resolve();
  assert.ok(f.menu.hasAttribute(hiddenMenu));
  await until(() => !f.menu.hasAttribute(hiddenMenu));
  assert.equal(f.ui(''), null);
  assert.ok(f.menu.isConnected);
  f.picker.unmount();
});

test('element blur does not dismiss, while real window blur or an outside pointer closes both menus', async () => {
  const f = fixture();
  await f.open();
  f.ui('')?.querySelector('[data-model-card]')?.focus();
  assert.ok(f.ui(''));
  f.setFocus(false);
  assert.equal(f.ui(''), null);
  assert.equal(f.menu.isConnected, false);
  assert.equal(f.menu.hasAttribute(hiddenMenu), false);
  f.setFocus(true);
  await f.open();
  f.pointer(f.doc.body, 'pointerdown');
  assert.equal(f.ui(''), null);
  assert.equal(f.menu.isConnected, false);
  f.picker.unmount();
});

test('disable and unmount remove popup, styles, badge, listeners and pending capture', async () => {
  const f = fixture();
  await f.open();
  const disabled = {
    ...f.state,
    config: {
      ...f.state.config,
      workflow: { ...f.state.config.workflow, modelPickerEnhanced: false },
    },
  };
  function assertClean() {
    assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
    assert.equal(f.menu.hasAttribute(hiddenMenu), false);
    assert.equal(
      f.observers.some(({ active }) => active),
      false,
    );
  }
  f.picker.update(disabled);
  assertClean();
  assert.equal(f.clickTrigger().defaultPrevented, false);
  assert.equal(f.menu.isConnected, true);
  f.picker.update(f.state);
  f.clickTrigger();
  f.picker.unmount();
  await Promise.resolve();
  assertClean();
  assert.equal(f.clickTrigger().defaultPrevented, false);
});

test('preserves Gemini Neon when a model menuitem mentions thinking and syncs Radix effort submenus', async () => {
  const dom = rendererDom();
  const composer = dom.doc.createElement('div');
  composer.className = 'surface-composer-card';
  const trigger = dom.doc.createElement('button');
  trigger.setAttribute('data-testid', 'model-selector-trigger');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  let submenuOpens = 0;
  let delayedModel: string | undefined;
  let hoveredModel: string | undefined;
  const triggerLabel = dom.doc.createElement('span');
  triggerLabel.textContent = '✨ Gemini Neon 中';
  trigger.append(triggerLabel);
  composer.append(trigger);
  dom.doc.body.append(composer);

  const menu = dom.doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const submenu = dom.doc.createElement('div');
  submenu.setAttribute('role', 'menu');
  const chosen: string[] = [];
  const levels = ['Low', 'Medium', 'High', 'Extra High'];
  let activeSubModel = '';

  function populateSubmenu(modelLabel: string) {
    submenuOpens++;
    activeSubModel = modelLabel;
    submenu.replaceChildren();
    for (const level of levels) {
      const item = dom.doc.createElement('div');
      item.setAttribute('role', 'menuitem');
      item.textContent = level;
      if (level === 'Medium') item.setAttribute('aria-checked', 'true');
      item.addEventListener('click', () => {
        chosen.push(`${activeSubModel}:${level}`);
        triggerLabel.textContent = `✨ ${activeSubModel} ${level}`;
        submenu.remove();
        menu.remove();
        trigger.setAttribute('aria-expanded', 'false');
      });
      submenu.append(item);
    }
    if (!submenu.isConnected) dom.doc.body.append(submenu);
  }

  const rows = new Map<string, ReturnType<typeof dom.doc.createElement>>();
  for (const [label, aria] of [
    ['Gemini Neon Medium New', 'Gemini Neon Thinking'],
    ['Gemini Carbon Medium', ''],
    ['Gemini Helium Medium New', ''],
    ['Claude Opus 5.5 Medium', ''],
  ] as const) {
    const row = dom.doc.createElement('div');
    row.setAttribute('role', 'menuitem');
    row.setAttribute('aria-haspopup', 'menu');
    if (aria) row.setAttribute('aria-label', aria);
    row.textContent = label;
    const baseName = label.split(' Medium')[0] ?? label;
    rows.set(baseName, row);
    row.addEventListener('mouseover', () => {
      hoveredModel = baseName;
      if (delayedModel !== baseName) populateSubmenu(baseName);
    });
    menu.append(row);
  }
  const neonRow = rows.get('Gemini Neon')!;
  const claudeRow = rows.get('Claude Opus 5.5')!;

  trigger.addEventListener('click', () => {
    const open = !menu.isConnected;
    if (open) dom.doc.body.append(menu);
    else {
      submenu.remove();
      menu.remove();
    }
    trigger.setAttribute('aria-expanded', String(open));
  });

  const picker = createModelPicker(dom.document);
  const state = { config: structuredClone(DEFAULT_CONFIG), assets: {} };
  picker.mount(state, { document: dom.document } as RendererContext);

  const clickTrigger = () => {
    const event = new Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', { value: trigger });
    dom.doc.dispatchEvent(event);
    if (!event.defaultPrevented) trigger.dispatchEvent(event);
    return event;
  };
  clickTrigger();
  await until(() => Boolean(dom.doc.querySelector('[data-aether-ui="model-picker"]')));
  const names = [...dom.doc.querySelectorAll('[data-aether-ui="model-picker-model-name"]')].map(
    (node) => node.textContent,
  );
  assert.ok(names.includes('Gemini Neon'));
  assert.ok(names.includes('Gemini Helium'));
  assert.ok(names.includes('Claude Opus 5.5'));
  assert.equal(trigger.getAttribute('data-aether-model-trigger'), 'c3');
  assert.equal(trigger.getAttribute('data-aether-model-trigger-open'), 'true');

  const tick = (label: string) =>
    [
      ...(dom.doc
        .querySelector('[data-aether-ui="model-picker-ticks"]')
        ?.querySelectorAll('button') ?? []),
    ].find((btn) => btn.innerText === label) as unknown as HTMLButtonElement | undefined;
  await until(() => Boolean(tick('High') && !tick('High')?.disabled));
  assert.equal(tick('XHigh')?.disabled, false);

  tick('High')?.click();
  await until(() => chosen.length === 1);
  assert.deepEqual(chosen, ['Gemini Neon:High']);

  // Simulate host mutating top-level label from Medium -> High after selection & closing menu
  neonRow.textContent = 'Gemini Neon High New';
  tick('Low')?.click();
  await until(() => chosen.length === 2);
  assert.deepEqual(chosen, ['Gemini Neon:High', 'Gemini Neon:Low']);

  // Switch to another model (Claude Opus 5.5) while panel remains open
  const claudeCard = [...dom.doc.querySelectorAll('[data-model-card]')].find(
    (btn) => btn.getAttribute('aria-label') === 'Claude Opus 5.5',
  ) as unknown as HTMLButtonElement | undefined;
  assert.ok(claudeCard);
  const assertEffortEnabled = () => {
    assert.equal(dom.doc.querySelector('.aether-slider')?.getAttribute('aria-disabled'), 'false');
    for (const label of ['Low', 'Medium', 'High', 'XHigh']) {
      assert.equal(tick(label)?.disabled, false, label);
    }
  };
  delayedModel = 'Claude Opus 5.5';
  claudeCard.click();
  assertEffortEnabled();
  await until(() => hoveredModel === delayedModel);
  assertEffortEnabled();
  populateSubmenu('Claude Opus 5.5');
  delayedModel = undefined;
  await until(() => chosen.length === 3);
  assert.deepEqual(chosen, ['Gemini Neon:High', 'Gemini Neon:Low', 'Claude Opus 5.5:Low']);

  // Change effort again on the newly selected model after label mutation
  claudeRow.textContent = 'Claude Opus 5.5 Low';
  tick('XHigh')?.click();
  await until(() => chosen.length === 4);
  assert.deepEqual(chosen, [
    'Gemini Neon:High',
    'Gemini Neon:Low',
    'Claude Opus 5.5:Low',
    'Claude Opus 5.5:Extra High',
  ]);

  // Both models are now cached. Reopen without the host and switch while
  // deliberately holding back the live Claude submenu.
  clickTrigger();
  const previousOpens = submenuOpens;
  assert.equal(clickTrigger().defaultPrevented, true);
  assert.equal(menu.isConnected, false);
  assert.equal(submenuOpens, previousOpens);
  assertEffortEnabled();
  const clickModel = (name: string) => {
    const card = dom.doc.querySelector(`[data-model-card][aria-label="${name}"]`);
    assert.ok(card);
    card.click();
  };
  clickModel('Gemini Neon');
  assertEffortEnabled();
  await until(() => chosen.length === 5);
  delayedModel = 'Claude Opus 5.5';
  clickModel('Claude Opus 5.5');
  assertEffortEnabled();
  await until(() => hoveredModel === delayedModel);
  assertEffortEnabled();
  populateSubmenu('Claude Opus 5.5');
  await until(() => chosen.length === 6);
  assert.equal(chosen[5], 'Claude Opus 5.5:Extra High');
  assertEffortEnabled();

  picker.unmount();
  assert.equal(trigger.getAttribute('data-aether-model-trigger'), null);
  assert.equal(trigger.getAttribute('data-aether-model-trigger-open'), null);
});

test('applies optimistic UI immediately and rolls back when host option becomes unavailable', async () => {
  const f = fixture();
  await f.open();
  assert.equal(f.ui('trigger-name')?.textContent, 'Gemini 3 Pro');
  assert.equal(f.ui('effort-badge')?.textContent, 'High');

  // Remove host menu so reopening fails (simulate host failure)
  f.menu.remove();
  f.trigger.setAttribute('aria-expanded', 'false');
  // Detach menu from reopen by clearing trigger click handler via replacement
  f.menu.replaceChildren();

  f.click('Claude Sonnet 4.6');
  // Immediately reflects optimistic selection BEFORE async host sync fails
  assert.equal(f.ui('trigger-name')?.textContent, 'Claude Sonnet 4.6');
  assert.equal(
    f.ui('')?.querySelector('[data-model-card][aria-pressed="true"]')?.getAttribute('aria-label'),
    'Claude Sonnet 4.6',
  );

  // After host sync fails, rolls back to Gemini 3 Pro and shows status error
  await until(() => Boolean(f.ui('status')?.textContent));
  assert.equal(f.ui('status')?.textContent, '模型选项不可用');
  assert.equal(f.ui('trigger-name')?.textContent, 'Gemini 3 Pro');
  assert.equal(
    f.ui('')?.querySelector('[data-model-card][aria-pressed="true"]')?.getAttribute('aria-label'),
    'Gemini 3 Pro',
  );
  f.picker.unmount();
});
