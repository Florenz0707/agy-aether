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
  filterModelGroups,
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

test('ranks prefix, token, substring and subsequence within family columns', () => {
  const cards = groupModelOptions(
    [
      'Gemini S-o-n-n-e-t',
      'Gemini SonnetPlus',
      'Gemini Sonnet',
      'Sonnet Gemini',
      'Claude Sonnet',
    ].map((label) => ({ id: label, label })),
  );
  assert.deepEqual(
    filterModelGroups(cards, 'SoNNeT')[0]?.cards.map(({ baseName }) => baseName),
    ['Sonnet Gemini', 'Gemini Sonnet', 'Gemini SonnetPlus', 'Gemini S-o-n-n-e-t'],
  );
  assert.equal(filterModelGroups(groups, 'clsn')[0]?.cards[0]?.baseName, 'Claude Sonnet 4.6');
  assert.equal(filterModelGroups(groups, '4')[0]?.family, 'claude');
  assert.deepEqual(filterModelGroups(groups, 'unmatched'), []);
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
      if (tag === 'input') {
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

test('uses full-width model rows, compact search focus, and an inline effort badge', () => {
  const f = fixture();
  const css = f.ui('style')?.textContent ?? '';
  assert.match(css, /button\[data-model-card\] \{[^}]*display: flex;[^}]*inline-size: 100%/);
  assert.match(css, /\.aether-button-label \{[^}]*justify-content: flex-start/);
  assert.match(css, /"model-picker-card"\] \{[^}]*flex: 1;[^}]*inline-size: 100%/);
  assert.match(css, /"model-picker-quota"\] \{[^}]*margin-inline-start: auto/);
  assert.match(css, /button\[data-model-card\]\[aria-pressed="true"\][^{]*\{[^}]*12%, transparent/);
  assert.match(css, /"model-picker-search"\] \.aether-input \{[^}]*box-shadow: none/);
  assert.match(
    css,
    /\.aether-input:focus-visible \{[^}]*outline: none !important;[^}]*border-color: var\(--aether-ui-accent\)/,
  );
  assert.match(
    css,
    /"model-picker-effort-badge"\] \{[^}]*display: inline-flex;[^}]*white-space: nowrap/,
  );
  assert.match(
    css,
    /"model-picker-trigger-view"\] \{[^}]*display: inline-flex;[^}]*font-size: 12px/,
  );
  assert.match(css, /\.aether-slider-fill \{[^}]*transition: inline-size 220ms/);
  assert.match(css, /\.aether-slider-thumb \{[^}]*inline-size: 13px;[^}]*block-size: 13px/);
  assert.match(css, /\.aether-slider-thumb \{[^}]*transition: inset-inline-start 220ms/);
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
      trigger: '✨ Gemini Neon 高 ✎ ▾',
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
      trigger: 'Gemini Neon 极高 ▾',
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

test('renders quota columns, applies exact native variants, and remembers preferred effort across models', async () => {
  const f = fixture();
  assert.equal(f.ui('effort-badge')?.textContent, 'High');
  assert.equal(f.ui('trigger-name')?.textContent, 'Gemini 3 Pro');
  await f.open();
  assert.equal(f.menu.hasAttribute(hiddenMenu), true);
  assert.deepEqual(
    f
      .ui('')
      ?.querySelectorAll('[data-family]')
      .map((node) => node.getAttribute('data-family')),
    ['gemini', 'claude', 'gpt', 'other'],
  );
  assert.equal(f.ui('quota')?.textContent, '42%');
  assert.ok(f.ui('quota-dot'));
  assert.equal(f.composer.textContent?.includes('%'), false);
  assert.doesNotMatch(f.ui('')?.textContent ?? '', /高推理|极速|长上下文|深度思考/);
  assert.equal(f.ui('')?.querySelector('.aether-slider-value'), null);
  assert.equal(f.ui('new'), null);
  assert.deepEqual(
    f
      .ui('ticks')
      ?.querySelectorAll('button')
      .map((node) => node.innerText),
    ['Auto', 'Off', 'Low', 'Med', 'High', 'XHigh', 'Max'],
  );
  assert.equal(f.ui('quota')?.getAttribute('data-tone'), 'warning');
  assert.equal(f.ui('quota')?.style.getPropertyValue('--picker-quota-color'), '#123abc');
  f.picker.update({
    ...f.state,
    config: {
      ...f.state.config,
      telemetry: { ...f.state.config.telemetry, indicatorTone: 'muted' },
    },
  });
  assert.equal(f.ui('quota')?.getAttribute('data-tone'), 'muted');
  f.click('Gemini 3 Flash');
  await until(() => f.chosen.length === 1);
  assert.deepEqual(f.chosen, ['Gemini 3 Flash (Low)']);
  assert.match(f.ui('status')?.textContent ?? '', /不支持 High，已自动对齐为 Low/);
  assert.equal(f.ui('trigger-name')?.textContent, 'Gemini 3 Flash');
  assert.equal(f.ui('effort-badge')?.textContent, 'Low');
  f.click('Claude Sonnet 4.6');
  await until(() => f.chosen.length === 2);
  assert.equal(f.chosen[1], 'Claude Sonnet 4.6 (Thinking)');
  assert.equal(f.ui('trigger-name')?.textContent, 'Claude Sonnet 4.6');
  assert.equal(f.ui('effort-badge')?.textContent, 'High');
  f.picker.unmount();
});

test('switches among all four Helium efforts under one New model row', async () => {
  const f = fixture({ modelLabels: heliumLabels });
  await f.open();
  assert.equal(f.ui('')?.querySelectorAll('[data-model-card]').length, 1);
  assert.equal(f.ui('model-name')?.textContent, 'Gemini Helium');
  assert.equal(f.ui('new')?.textContent, 'New');
  assert.equal(f.ui('effort-badge')?.textContent, 'Med');
  for (const [index, label] of ['Low', 'High', 'XHigh', 'Med'].entries()) {
    f.click(label);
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
  const slider = f.ui('')?.querySelector('.aether-slider-range');
  assert.ok(slider);
  slider.value = '2';
  slider.dispatchEvent(new Event('input'));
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

test('search and grid arrows select via Enter and restore focus via Enter or Escape', async () => {
  const f = fixture();
  await f.open();
  const search = f.ui('')?.querySelector('input');
  assert.ok(search);
  assert.equal(f.doc.activeElement, search);
  search.value = 'sonnet';
  search.dispatchEvent(new Event('input'));
  assert.deepEqual(
    f
      .ui('')
      ?.querySelectorAll('[data-family]')
      .map((node) => node.getAttribute('data-family')),
    ['claude'],
  );
  f.click('清空搜索');
  f.key({ key: 'ArrowDown' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Pro');
  f.key({ key: 'ArrowDown' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Gemini 3 Flash');
  f.key({ key: 'ArrowRight' });
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), 'Claude Sonnet 4.6');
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

test('Shift+Click bypasses one open without changing the persisted mode', async () => {
  const f = fixture();
  assert.equal(f.clickTrigger(true).defaultPrevented, false);
  assert.equal(f.ui(''), null);
  assert.ok(f.menu.isConnected);
  assert.equal(f.menu.hasAttribute(hiddenMenu), false);
  await f.open();
  assert.deepEqual(f.patches, []);
  assert.equal(f.ui('switch-aether'), null);
  f.picker.unmount();
});

test('persists native mode, tracks native menu visibility, then persists and opens Aether mode', async () => {
  const f = fixture();
  await f.open();
  f.click('原生菜单');
  assert.deepEqual(f.patches, [{ workflow: { modelPickerEnhanced: false } }]);
  assert.equal(f.ui(''), null);
  assert.ok(f.menu.isConnected);
  assert.equal(f.menu.hasAttribute(hiddenMenu), false);
  assert.equal(f.ui('effort-badge'), null);
  assert.ok(f.ui('switch-aether'));
  assert.equal(f.menu.contains(f.ui('switch-aether')), false);

  function flushHostUpdate() {
    f.mutation({ type: 'childList', target: f.doc.body });
    f.deliver();
  }
  assert.equal(f.clickTrigger().defaultPrevented, false);
  flushHostUpdate();
  assert.equal(f.menu.isConnected, false);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  assert.equal(f.clickTrigger().defaultPrevented, false);
  flushHostUpdate();
  assert.ok(f.ui('switch-aether'));
  assert.equal(f.ui(''), null);

  f.ui('switch-aether')?.click();
  assert.deepEqual(f.patches, [
    { workflow: { modelPickerEnhanced: false } },
    { workflow: { modelPickerEnhanced: true } },
  ]);
  assert.equal(f.ui('switch-aether'), null);
  f.picker.update(f.state);
  await until(() => !!f.ui(''));
  f.click('原生菜单');
  assert.ok(f.ui('switch-aether'));
  f.picker.unmount();
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  assert.ok(f.menu.isConnected);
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
  function assertClean(expectObserver = false) {
    assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
    assert.equal(f.menu.hasAttribute(hiddenMenu), false);
    assert.equal(
      f.observers.some(({ active }) => active),
      expectObserver,
    );
  }
  f.picker.update(disabled);
  assertClean(true);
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
    row.addEventListener('mouseover', () => populateSubmenu(baseName));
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

  const openClick = new Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(openClick, 'target', { value: trigger });
  dom.doc.dispatchEvent(openClick);
  if (!openClick.defaultPrevented) trigger.dispatchEvent(openClick);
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
  claudeCard.click();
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
