import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AETHER_UI_CSS,
  attachTooltip,
  createAetherCrestSvg,
  createAlert,
  createButton,
  createCheckbox,
  createCombobox,
  createInput,
  createModal,
  createPopConfirm,
  createProgressBar,
  createSegmented,
  createSelect,
  createSlider,
  createStackedBar,
  createSwitch,
  createToastManager,
  ensureUiKitStyle,
} from '../src/injected/ui-kit.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function key(target: EventTarget, key: string, extra: Partial<KeyboardEvent> = {}) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...extra });
  target.dispatchEvent(event);
  return event;
}

const modes = [
  { value: 'native', label: '原生' },
  { value: 'compact', label: '紧凑' },
  { value: 'wide', label: '宽松' },
] as const;

test('renders a crest with one open arch and a floating core, with optional unique gradients', () => {
  const { document } = rendererDom();
  const plain = createAetherCrestSvg(document);
  assert.equal(plain.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(plain.getAttribute('aria-hidden'), 'true');
  assert.equal(plain.children.length, 2);
  const arch = plain.querySelector('path');
  assert.ok(arch);
  assert.equal(
    arch.getAttribute('d'),
    'M5.5 19 C7.5 13.2 9.6 8.4 12 4.5 C14.4 8.4 16.5 13.2 18.5 19',
  );
  assert.equal(arch.getAttribute('fill'), 'none');
  assert.equal(arch.getAttribute('stroke'), 'currentColor');
  assert.equal(arch.getAttribute('stroke-width'), '2.1');
  assert.equal(arch.getAttribute('stroke-linecap'), 'round');
  assert.equal(arch.getAttribute('stroke-linejoin'), 'round');
  const core = plain.querySelector('circle.aether-crest-core');
  assert.ok(core);
  assert.equal(core.getAttribute('cx'), '12');
  assert.equal(core.getAttribute('cy'), '15.4');
  assert.equal(core.getAttribute('r'), '2.3');
  assert.equal(core.getAttribute('fill'), 'currentColor');

  const colored = createAetherCrestSvg(document, { size: 32, gradient: true, className: 'brand' });
  const other = createAetherCrestSvg(document, { gradient: true });
  const gradient = colored.querySelector('defs')?.querySelector('[id]');
  assert.equal(colored.getAttribute('width'), '32');
  assert.equal(colored.getAttribute('height'), '32');
  assert.equal(colored.getAttribute('class'), 'aether-crest brand');
  assert.ok(gradient);
  assert.deepEqual(
    ['x1', 'y1', 'x2', 'y2'].map((axis) => gradient.getAttribute(axis)),
    ['15%', '10%', '85%', '92%'],
  );
  const stops = Array.from(gradient.querySelectorAll('stop'), (stop) => [
    stop.getAttribute('offset'),
    stop.getAttribute('stop-color'),
  ]);
  assert.deepEqual(stops, [
    ['0%', '#6482f6'],
    ['100%', '#43d9c8'],
  ]);
  assert.notEqual(gradient.getAttribute('id'), other.querySelector('[id]')?.getAttribute('id'));
  const paint = `url(#${gradient.getAttribute('id')})`;
  assert.equal(colored.querySelector('path')?.getAttribute('stroke'), paint);
  assert.equal(colored.querySelector('circle')?.getAttribute('fill'), '#a882ff');
});

test('button covers normal, hover, active, loading, and disabled states', () => {
  const { document } = rendererDom();
  let clicks = 0;
  const button = createButton(document, {
    label: '保存',
    ariaLabel: '保存设置',
    icon: createAetherCrestSvg(document),
    variant: 'primary',
    size: 'sm',
    onClick: () => clicks++,
  });
  const { element } = button;
  const spinner = element.querySelector<HTMLElement>('.aether-spinner');
  assert.ok(spinner?.hidden);
  assert.equal(element.type, 'button');
  assert.equal(element.getAttribute('aria-label'), '保存设置');
  assert.equal(element.getAttribute('data-variant'), 'primary');
  assert.equal(element.getAttribute('data-size'), 'sm');
  assert.ok(element.querySelector('svg'));
  assert.equal(element.innerText, '保存');
  assert.equal(element.disabled, false);
  assert.equal(element.getAttribute('aria-busy'), null);
  element.click();
  assert.equal(clicks, 1);

  // The DOM stub has no style engine, so verify the selectors for the pointer states.
  assert.match(AETHER_UI_CSS, /\.aether-button\s*\{[^}]*cursor:\s*pointer/);
  assert.match(AETHER_UI_CSS, /\.aether-button:enabled:not\(\[data-loading\]\):hover\s*\{/);
  assert.match(
    AETHER_UI_CSS,
    /\.aether-button:enabled:not\(\[data-loading\]\):active\s*\{[^}]*scale\(/,
  );
  assert.match(
    AETHER_UI_CSS,
    /\.aether-button:enabled\[data-loading="true"\][^{]*\{[^}]*cursor:\s*wait/,
  );
  assert.match(AETHER_UI_CSS, /\.aether-ui:disabled[^{]*\{[^}]*cursor:\s*not-allowed/);

  button.setLoading(true);
  assert.equal(spinner.hidden, false);
  assert.equal(element.getAttribute('aria-busy'), 'true');
  assert.equal(element.getAttribute('aria-disabled'), 'true');
  assert.equal(element.getAttribute('data-loading'), 'true');
  assert.equal(element.dispatchEvent(new Event('click', { cancelable: true })), false);
  assert.equal(clicks, 1);

  button.setDisabled(true);
  button.setLoading(false);
  assert.equal(spinner.hidden, true);
  assert.equal(element.getAttribute('aria-busy'), null);
  assert.equal(element.getAttribute('data-loading'), null);
  assert.equal(element.disabled, true);
  element.click();
  assert.equal(clicks, 1);

  button.setDisabled(false);
  element.click();
  assert.equal(clicks, 2);
});

test('switch and checkbox expose checked state, respond to click and keyboard, and honor disable', () => {
  const { document } = rendererDom();
  for (const [create, role] of [
    [createSwitch, 'switch'],
    [createCheckbox, 'checkbox'],
  ] as const) {
    const changes: boolean[] = [];
    const controller = new AbortController();
    const toggle = create(document, {
      value: true,
      label: '开启',
      ariaLabel: '开启功能',
      signal: controller.signal,
      onChange: (value) => changes.push(value),
    });
    const { element } = toggle;
    assert.equal(element.getAttribute('role'), role);
    assert.equal(element.getAttribute('aria-label'), '开启功能');
    assert.equal(element.getAttribute('aria-checked'), 'true');
    assert.equal(element.innerText, '开启');
    element.click();
    assert.equal(toggle.getValue(), false);
    assert.equal(element.getAttribute('aria-checked'), 'false');
    assert.equal(key(element, ' ').defaultPrevented, true);
    key(element, ' ', { repeat: true });
    assert.equal(toggle.getValue(), true);
    toggle.setValue(false);
    toggle.setDisabled(true);
    key(element, 'Enter');
    element.click();
    assert.equal(toggle.getValue(), false);
    toggle.setDisabled(false);
    controller.abort();
    element.click();
    assert.deepEqual(changes, [false, true]);
  }
});

test('default checkbox renders a rounded SVG check and updates its checked state', () => {
  const { document } = rendererDom();
  const { element, setValue } = createCheckbox(document);
  assert.equal(element.getAttribute('data-variant'), 'box');
  assert.equal(element.getAttribute('aria-checked'), 'false');
  const mark = element.querySelector('.aether-checkbox-mark');
  const svg = mark?.querySelector('svg');
  const path = svg?.querySelector('path');
  assert.ok(svg && path);
  assert.equal(svg.getAttribute('viewBox'), '0 0 12 12');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  assert.ok(svg.hasAttribute('data-aether-ui') && path.hasAttribute('data-aether-ui'));
  assert.equal(path.getAttribute('stroke-width'), '2.2');
  assert.equal(path.getAttribute('stroke-linecap'), 'round');
  assert.equal(path.getAttribute('stroke-linejoin'), 'round');
  element.click();
  assert.equal(element.getAttribute('aria-checked'), 'true');
  assert.equal(mark?.querySelector('svg'), svg);
  setValue(false);
  assert.equal(element.getAttribute('aria-checked'), 'false');
});

test('toggle chip keeps checkbox semantics and toggles with click, Space, and Enter', () => {
  const { document } = rendererDom();
  const changes: boolean[] = [];
  const { element } = createCheckbox(document, {
    variant: 'chip',
    label: '耗时',
    onChange: (value) => changes.push(value),
  });
  assert.equal(element.getAttribute('role'), 'checkbox');
  assert.equal(element.getAttribute('data-variant'), 'chip');
  assert.equal(element.getAttribute('aria-checked'), 'false');
  assert.equal(element.innerText, '耗时');
  assert.equal(element.firstElementChild?.tagName.toLowerCase(), 'svg');
  element.click();
  assert.equal(element.getAttribute('aria-checked'), 'true');
  assert.equal(key(element, ' ').defaultPrevented, true);
  assert.equal(element.getAttribute('aria-checked'), 'false');
  assert.equal(key(element, 'Enter').defaultPrevented, true);
  assert.equal(element.getAttribute('aria-checked'), 'true');
  assert.deepEqual(changes, [true, false, true]);
});

test('segmented control supports roving focus, selection, and updates without notification', () => {
  const { document } = rendererDom();
  const changes: string[] = [];
  const control = createSegmented(document, {
    options: modes,
    value: 'native',
    ariaLabel: '布局',
    onChange: (value) => changes.push(value),
  });
  const { element } = control;
  document.body.append(element);
  const [native, compact, wide] = element.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  assert.ok(native && compact && wide);
  assert.equal(element.getAttribute('role'), 'radiogroup');
  assert.equal(element.getAttribute('aria-label'), '布局');
  assert.equal(native.getAttribute('aria-checked'), 'true');
  assert.deepEqual([native.tabIndex, compact.tabIndex, wide.tabIndex], [0, -1, -1]);
  assert.equal(key(native, 'ArrowLeft').defaultPrevented, true);
  assert.equal(document.activeElement, wide);
  assert.equal(wide.getAttribute('aria-checked'), 'true');
  assert.deepEqual([native.tabIndex, compact.tabIndex, wide.tabIndex], [-1, -1, 0]);
  compact.click();
  compact.click();
  assert.equal(control.getValue(), 'compact');
  control.setValue('native');
  control.setDisabled(true);
  assert.equal(element.getAttribute('aria-disabled'), 'true');
  assert.deepEqual([native.tabIndex, compact.tabIndex, wide.tabIndex], [-1, -1, -1]);
  key(native, 'ArrowRight');
  wide.click();
  control.setDisabled(false);
  assert.equal(control.getValue(), 'native');
  assert.equal(native.tabIndex, 0);
  assert.deepEqual(changes, ['wide', 'compact']);
});

test('select uses a custom listbox with pointer and keyboard selection and dismissal', () => {
  const { document } = rendererDom();
  const changes: string[] = [];
  const select = createSelect(document, {
    options: modes,
    placeholder: '选择布局',
    ariaLabel: '布局',
    onChange: (value) => changes.push(value),
  });
  const trigger = select.element.querySelector<HTMLButtonElement>('button');
  const list = select.element.querySelector<HTMLElement>('[role="listbox"]');
  assert.ok(trigger && list?.hidden);
  assert.equal(select.getValue(), undefined);
  assert.equal(trigger.getAttribute('aria-controls'), list.getAttribute('id'));
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.innerText, '选择布局');
  trigger.click();
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(list.hidden, false);
  assert.equal(key(trigger, 'End').defaultPrevented, true);
  const wide = list.querySelectorAll<HTMLElement>('[role="option"]')[2];
  assert.ok(wide);
  assert.equal(trigger.getAttribute('aria-activedescendant'), wide.getAttribute('id'));
  assert.equal(key(trigger, 'Enter').defaultPrevented, true);
  assert.equal(select.getValue(), 'wide');
  assert.equal(trigger.innerText, '宽松');
  assert.equal(list.hidden, true);
  assert.equal(list.querySelector('[aria-selected="true"]')?.textContent, '宽松');
  assert.equal(trigger.getAttribute('aria-activedescendant'), null);

  trigger.click();
  assert.equal(key(trigger, 'Escape').defaultPrevented, true);
  assert.equal(select.getValue(), 'wide');
  assert.equal(list.hidden, true);
  trigger.click();
  list.querySelector<HTMLElement>('[role="option"]')?.click();
  assert.equal(select.getValue(), 'native');
  trigger.click();
  select.element.dispatchEvent(Object.assign(new Event('focusout'), { relatedTarget: null }));
  assert.equal(list.hidden, true);
  select.setValue('compact');
  select.setDisabled(true);
  trigger.click();
  key(trigger, 'ArrowDown');
  assert.equal(list.hidden, true);
  assert.equal(select.getValue(), 'compact');
  assert.deepEqual(changes, ['wide', 'native']);
});

test('slider clamps and snaps values, updates its visual track, and reports user changes', () => {
  const { document } = rendererDom();
  const changes: number[] = [];
  const slider = createSlider(document, {
    min: 0,
    max: 2,
    step: 0.25,
    value: 0.6,
    ariaLabel: '速度',
    formatValue: (value) => `${value.toFixed(2)}x`,
    onChange: (value) => changes.push(value),
  });
  const input = slider.element.querySelector<HTMLInputElement>('input');
  const fill = slider.element.querySelector<HTMLElement>('.aether-slider-fill');
  const thumb = slider.element.querySelector<HTMLElement>('.aether-slider-thumb');
  assert.ok(input && fill && thumb);
  assert.equal(input.type, 'range');
  assert.equal(input.step, '0.25');
  assert.equal(input.getAttribute('aria-label'), '速度');
  assert.equal(slider.getValue(), 0.5);
  assert.equal(fill.style.inlineSize, '25%');
  assert.equal(thumb.style.insetInlineStart, '25%');
  assert.equal(input.getAttribute('aria-valuetext'), '0.50x');
  slider.setValue(99);
  assert.equal(slider.getValue(), 2);
  input.value = '1.25';
  input.dispatchEvent(new Event('input'));
  assert.equal(slider.getValue(), 1.25);
  assert.equal(fill.style.inlineSize, '62.5%');
  assert.equal(slider.element.querySelector('.aether-slider-value')?.textContent, '1.25x');
  slider.setDisabled(true);
  input.value = '1.5';
  input.dispatchEvent(new Event('input'));
  assert.equal(slider.getValue(), 1.25);
  slider.setValue(NaN);
  assert.equal(slider.getValue(), 0);
  assert.equal(slider.element.getAttribute('aria-disabled'), 'true');
  assert.deepEqual(changes, [1.25]);
});

test('combobox accepts custom text, filters names and values, replaces options, and clears', () => {
  const { document } = rendererDom();
  const changes: string[] = [];
  const combo = createCombobox(document, {
    options: [
      { value: 'Inter', label: 'Inter' },
      { value: 'PingFang SC', label: '苹方' },
    ],
    placeholder: '输入字体',
    ariaLabel: '字体',
    clearLabel: '清除字体',
    onChange: (value) => changes.push(value),
  });
  document.body.append(combo.element);
  const input = combo.element.querySelector<HTMLInputElement>('input');
  const list = combo.element.querySelector<HTMLElement>('[role="listbox"]');
  const clear = combo.element.querySelector<HTMLButtonElement>('button');
  assert.ok(input && list && clear);
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-autocomplete'), 'list');
  assert.equal(input.getAttribute('placeholder'), '输入字体');
  assert.equal(clear.getAttribute('aria-label'), '清除字体');
  assert.equal(clear.hidden, true);
  input.value = '苹';
  input.dispatchEvent(new Event('input'));
  assert.equal(combo.getValue(), '苹');
  assert.equal(list.hidden, false);
  assert.equal(list.querySelectorAll('[role="option"]').length, 1);
  assert.equal(list.querySelector('[role="option"]')?.textContent, '苹方');
  assert.equal(key(input, ' ').defaultPrevented, false);
  key(input, 'Enter');
  assert.equal(input.value, 'PingFang SC');
  assert.equal(list.hidden, true);
  assert.equal(clear.hidden, false);
  input.focus();
  input.value = 'Custom';
  input.dispatchEvent(new Event('input'));
  assert.equal(combo.getValue(), 'Custom');
  assert.equal(list.hidden, true);
  combo.setOptions([{ value: 'Custom Serif', label: 'Serif' }]);
  assert.equal(key(input, 'ArrowDown').defaultPrevented, true);
  assert.equal(list.querySelector('[role="option"]')?.textContent, 'Serif');
  assert.equal(key(input, 'Escape').defaultPrevented, true);

  clear.click();
  assert.equal(combo.getValue(), '');
  assert.equal(document.activeElement, input);
  assert.equal(clear.hidden, true);
  assert.equal(list.hidden, false);
  combo.setValue('Inter');
  combo.setDisabled(true);
  assert.equal(input.disabled, true);
  assert.equal(clear.disabled, true);
  assert.equal(list.hidden, true);
  clear.click();
  assert.equal(combo.getValue(), 'Inter');
  assert.deepEqual(changes, ['苹', 'PingFang SC', 'Custom', '']);
});

test('text input distinguishes user input from programmatic changes and honors disable', () => {
  const { document } = rendererDom();
  const changes: string[] = [];
  const input = createInput(document, {
    type: 'password',
    value: 'initial',
    placeholder: '填写',
    ariaLabel: '密码',
    onChange: (value) => changes.push(value),
  });
  const { element } = input;
  assert.equal(element.type, 'password');
  assert.equal(element.getAttribute('placeholder'), '填写');
  assert.equal(element.getAttribute('aria-label'), '密码');
  assert.equal(input.getValue(), 'initial');
  input.setValue('prefill');
  assert.equal(input.getValue(), 'prefill');
  element.value = 'edited';
  element.dispatchEvent(new Event('input'));
  assert.equal(input.getValue(), 'edited');
  input.setDisabled(true);
  element.dispatchEvent(new Event('input'));
  assert.equal(element.disabled, true);
  assert.deepEqual(changes, ['edited']);
});

test('progress bar keeps its accessibility values and fill width in range', () => {
  const { document } = rendererDom();
  const { element, setValue } = createProgressBar(document, {
    value: 4,
    max: 20,
    ariaLabel: '进度',
  });
  const fill = element.querySelector<HTMLElement>('.aether-progress-fill');
  assert.equal(element.getAttribute('role'), 'progressbar');
  assert.equal(element.getAttribute('aria-label'), '进度');
  assert.equal(element.getAttribute('aria-valuemin'), '0');
  assert.equal(element.getAttribute('aria-valuemax'), '20');
  assert.equal(element.getAttribute('aria-valuenow'), '4');
  assert.equal(fill?.style.inlineSize, '20%');
  setValue(50);
  assert.equal(element.getAttribute('aria-valuenow'), '20');
  assert.equal(fill?.style.inlineSize, '100%');
  setValue(-1);
  assert.equal(element.getAttribute('aria-valuenow'), '0');
  assert.equal(fill?.style.inlineSize, '0%');
});

test('stacked bar renders proportional colored segments and refreshes its accessible summary', () => {
  const { document } = rendererDom();
  const { element, setSegments } = createStackedBar(document, {
    ariaLabel: '上下文',
    segments: [
      { label: '系统', value: 3, color: 'blue' },
      { label: '历史', value: 1, color: 'green' },
      { label: '工具', value: 0, color: 'gray' },
    ],
  });
  const segments = Array.from(element.querySelectorAll<HTMLElement>('.aether-stacked-segment'));
  assert.equal(element.getAttribute('role'), 'img');
  assert.equal(element.getAttribute('aria-label'), '上下文 · 系统 3 · 历史 1');
  assert.deepEqual(
    segments.map(({ style }) => style.inlineSize),
    ['75%', '25%'],
  );
  assert.deepEqual(
    segments.map(({ style }) => style.background),
    ['blue', 'green'],
  );
  setSegments([{ label: '工具', value: 6, color: 'gray' }]);
  assert.equal(element.getAttribute('aria-label'), '上下文 · 工具 6');
  assert.equal(element.childElementCount, 1);
  setSegments([{ label: '无效', value: NaN, color: 'gray' }]);
  assert.equal(element.getAttribute('aria-label'), '上下文');
  assert.equal(element.childElementCount, 0);
});

test('mounts one current UI kit stylesheet per scope and uses lighter light and dark accents', () => {
  const { document } = rendererDom();
  const head = document.createElement('head');
  Object.assign(document, { head });
  document.documentElement.prepend(head);
  const style = ensureUiKitStyle(document);
  const selector = 'style[data-aether-ui="ui-kit-style"]';
  assert.equal(style.parentNode, head);
  assert.equal(style.textContent, AETHER_UI_CSS);
  style.textContent = 'previous version';
  assert.equal(ensureUiKitStyle(document), style);
  assert.equal(style.textContent, AETHER_UI_CSS);
  assert.equal(document.querySelectorAll(selector).length, 1);

  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const scopedStyle = ensureUiKitStyle(document, shadow);
  assert.notEqual(scopedStyle, style);
  assert.equal(scopedStyle.parentNode, shadow);
  assert.equal(scopedStyle.textContent, AETHER_UI_CSS);
  assert.equal(ensureUiKitStyle(document, shadow), scopedStyle);
  assert.equal(shadow.querySelectorAll(selector).length, 1);
  assert.equal(ensureUiKitStyle(document), style);

  const fallback = rendererDom().document;
  assert.equal(ensureUiKitStyle(fallback).parentNode, fallback.documentElement);

  assert.match(AETHER_UI_CSS, /--aether-ui-accent: light-dark\(#6482f6, #9ab7ff\)/);
  assert.match(
    AETHER_UI_CSS,
    /\.aether-button\[data-variant="primary"\] \{[^}]*var\(--aether-ui-fg\) 6%[^}]*color: var\(--aether-ui-fg\)/,
  );
  assert.match(
    AETHER_UI_CSS,
    /\.aether-button\[data-variant="primary"\][^{]+:hover \{[^}]*var\(--aether-ui-fg\) 10%/,
  );
  assert.match(
    AETHER_UI_CSS,
    /\.aether-listbox-option\[aria-selected="true"\] \{[^}]*var\(--aether-ui-fg\) 7%/,
  );
  assert.match(
    AETHER_UI_CSS,
    /\.aether-input\[aria-invalid="true"\] \{ border-color: var\(--aether-ui-danger\)/,
  );
});

function bounds(left: number, top: number, width: number, height: number): DOMRect {
  const rect = {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
  return { ...rect, toJSON: () => rect };
}

test('tooltip delays on hover and focus, preserves descriptions, and can be hidden or destroyed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { document } = rendererDom();
  const target = document.createElement('button');
  target.setAttribute('aria-describedby', 'existing-help');
  document.body.append(target);
  const tooltip = attachTooltip(document, target, { text: '保存', shortcut: '⌘S', delayMs: 50 });
  const find = () => document.querySelector<HTMLElement>('.aether-tooltip');

  target.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(49);
  assert.equal(find(), null);
  target.dispatchEvent(new Event('mouseleave'));
  t.mock.timers.tick(1);
  assert.equal(find(), null);

  target.focus();
  target.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(49);
  assert.equal(find(), null);
  t.mock.timers.tick(1);
  const element = find();
  assert.ok(element);
  assert.equal(element.getAttribute('role'), 'tooltip');
  assert.equal(element.querySelector('span')?.textContent, '保存');
  const shortcut = element.querySelector('kbd');
  assert.ok(shortcut);
  assert.equal(shortcut.textContent, '⌘S');
  assert.equal(shortcut.hidden, false);
  assert.equal(element.querySelector('.aether-tooltip-arrow')?.getAttribute('aria-hidden'), 'true');
  assert.equal(
    target.getAttribute('aria-describedby'),
    `existing-help ${element.getAttribute('id')}`,
  );

  target.dispatchEvent(new Event('mouseenter'));
  target.dispatchEvent(new Event('blur'));
  assert.equal(find(), element);
  tooltip.update({ text: '提交', shortcut: null });
  assert.equal(element.querySelector('span')?.textContent, '提交');
  assert.equal(shortcut.hidden, true);
  assert.equal(key(target, 'Escape').defaultPrevented, true);
  assert.equal(find(), null);
  assert.equal(target.getAttribute('aria-describedby'), 'existing-help');

  target.dispatchEvent(new Event('mouseleave'));
  target.dispatchEvent(new Event('mouseenter'));
  tooltip.hide();
  t.mock.timers.tick(50);
  assert.equal(find(), null);
  target.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(50);
  assert.equal(find(), element);
  target.dispatchEvent(new Event('mouseleave'));
  assert.equal(find(), element);
  target.dispatchEvent(new Event('blur'));
  assert.equal(find(), null);
  target.dispatchEvent(new Event('mouseenter'));
  tooltip.destroy();
  target.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(50);
  assert.equal(find(), null);
  assert.equal(target.getAttribute('aria-describedby'), 'existing-help');
});

test('tooltip flips, clamps, adjusts its arrow and repositions while visible', (t) => {
  const { document, window } = rendererDom();
  const target = document.createElement('button');
  const portal = document.createElement('div');
  document.body.append(target, portal);
  let targetRect = bounds(1, 2, 12, 20);
  t.mock.method(target, 'getBoundingClientRect', () => targetRect);
  Object.assign(window, { innerWidth: 260, innerHeight: 150 });
  const tooltip = attachTooltip(document, target, {
    text: '提示',
    delayMs: 0,
    container: portal,
  });
  target.dispatchEvent(new Event('mouseenter'));
  const element = portal.querySelector<HTMLElement>('.aether-tooltip');
  const arrow = element?.querySelector<HTMLElement>('.aether-tooltip-arrow');
  assert.ok(element && arrow);
  t.mock.method(element, 'getBoundingClientRect', () => bounds(0, 0, 104, 32));
  window.dispatchEvent(new Event('resize'));
  assert.equal(element.getAttribute('data-side'), 'bottom');
  assert.equal(element.style.left, '8px');
  assert.equal(element.style.top, '30px');
  assert.equal(arrow.style.left, '10px');

  targetRect = bounds(240, 125, 18, 20);
  window.dispatchEvent(new Event('scroll'));
  assert.equal(element.getAttribute('data-side'), 'top');
  assert.equal(element.style.left, '148px');
  assert.equal(element.style.top, '85px');
  assert.equal(arrow.style.left, '94px');
  tooltip.update({ placement: 'right' });
  assert.equal(element.getAttribute('data-side'), 'left');
  assert.equal(element.style.left, '128px');
  assert.equal(element.style.top, '110px');
  assert.equal(arrow.style.left, '');
  assert.equal(arrow.style.top, '22px');
  tooltip.destroy();
  assert.equal(portal.childElementCount, 0);
});

test('toast stack supports all tones, keyed replacement, ordered stacking, clear and destroy', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { document } = rendererDom();
  const container = document.createElement('div');
  document.body.append(container);
  const manager = createToastManager(document, { container, defaultDurationMs: 30 });
  const first = manager.show({ key: 'save', message: '保存中' });
  const success = manager.show({ message: '完成', tone: 'success', durationMs: 0 });
  const warning = manager.show({ message: '请检查', tone: 'warning', durationMs: 0 });
  t.mock.timers.tick(10);
  const message = document.createElement('strong');
  message.textContent = '保存失败';
  const error = manager.show({ key: 'save', message, tone: 'error', durationMs: 50 });
  const stack = container.querySelector('.aether-toast-stack');
  assert.ok(stack && first && success && warning && error);
  assert.deepEqual(Array.from(stack.children), [success, warning, error]);
  assert.equal(first.isConnected, false);
  assert.deepEqual(
    [first, success, warning, error].map((node) => node.getAttribute('data-tone')),
    ['info', 'success', 'warning', 'error'],
  );
  assert.deepEqual(
    [first, success, warning, error].map((node) => node.getAttribute('role')),
    ['status', 'status', 'status', 'alert'],
  );
  assert.equal(
    first.querySelector<HTMLElement>('.aether-toast-progress')?.style.animationDuration,
    '30ms',
  );
  assert.equal(success.querySelector<HTMLElement>('.aether-toast-progress')?.hidden, true);
  assert.equal(error.querySelector('strong'), message);
  assert.equal(error.querySelector('.aether-notice-icon')?.getAttribute('aria-hidden'), 'true');

  t.mock.timers.tick(20);
  assert.equal(error.isConnected, true);
  t.mock.timers.tick(29);
  assert.equal(error.isConnected, true);
  t.mock.timers.tick(1);
  assert.equal(error.isConnected, false);
  assert.deepEqual(Array.from(stack.children), [success, warning]);
  manager.clear();
  assert.equal(stack.childElementCount, 0);
  const active = manager.show({ message: '继续', key: 'save' });
  assert.equal(active?.parentNode, stack);
  manager.destroy();
  assert.equal(stack.isConnected, false);
  assert.equal(active?.isConnected, false);
  assert.equal(manager.show({ message: '已销毁' }), undefined);
  t.mock.timers.tick(100);
});

test('toast stack follows the chat top right only while a toast is showing', (t) => {
  const { document, doc, window, resizeObservers } = rendererDom();
  const manager = createToastManager(document);
  t.after(manager.destroy);
  const stackRule = AETHER_UI_CSS.match(/\.aether-toast-stack\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(stackRule, /top: 52px; right: 16px;/);
  assert.match(stackRule, /inline-size: min\(380px, calc\(100vw - 32px\)\)/);
  assert.match(stackRule, /align-items: flex-end/);
  assert.doesNotMatch(stackRule, /\bleft:|transform:/);
  assert.match(stackRule, /z-index: 10002/);
  assert.match(AETHER_UI_CSS, /\.aether-modal-scrim\s*\{[^}]*z-index: 10000/);

  manager.show({ message: '主页通知', durationMs: 0 });
  const stack = doc.body.querySelector('.aether-toast-stack');
  assert.ok(stack);
  const position = () => [stack.style.top, stack.style.right, stack.style.inlineSize];
  assert.deepEqual(position(), ['', '', '']);
  assert.equal(resizeObservers.length, 0);

  const conversation = doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  conversation.rect = { ...conversation.rect, top: 30.6, width: 640, right: 908.6 };
  doc.body.append(conversation);
  manager.show({ message: '会话通知', durationMs: 0 });
  assert.deepEqual(position(), ['52px', '307px', '380px']);
  assert.equal(resizeObservers.length, 1);
  const observer = resizeObservers[0];
  assert.ok(observer);
  assert.equal(observer.target, conversation);

  window.innerWidth = 950;
  window.dispatchEvent(new Event('resize'));
  assert.deepEqual(position(), ['52px', '57px', '380px']);
  conversation.rect = { ...conversation.rect, top: 64.6, width: 210, right: 950.4 };
  observer.callback();
  assert.deepEqual(position(), ['77px', '16px', '220px']);
  conversation.rect = { ...conversation.rect, height: 0 };
  observer.callback();
  assert.deepEqual(position(), ['', '', '']);

  conversation.rect = { ...conversation.rect, height: 300, right: 800 };
  observer.callback();
  assert.deepEqual(position(), ['77px', '166px', '220px']);
  manager.clear();
  assert.equal(observer.target, null);
  assert.equal(stack.childElementCount, 0);
  window.innerWidth = 1200;
  window.dispatchEvent(new Event('resize'));
  assert.deepEqual(position(), ['77px', '166px', '220px']);
  manager.show({ message: '再次显示', durationMs: 0 });
  assert.deepEqual(position(), ['77px', '416px', '220px']);
  const lastObserver = resizeObservers.at(-1);
  assert.equal(lastObserver?.target, conversation);
  manager.destroy();
  assert.equal(lastObserver?.target, null);
  assert.equal(stack.isConnected, false);
});

test('default toast managers share a document stack and own their keys and dismissals', () => {
  const { document, doc } = rendererDom();
  const first = createToastManager(document);
  const second = createToastManager(document);
  const one = first.show({ key: 'save', message: '第一条', durationMs: 0 });
  const two = second.show({ key: 'save', message: '第二条', durationMs: 0 });
  const stack = doc.body.querySelector('.aether-toast-stack');
  assert.ok(stack);
  assert.equal(doc.querySelectorAll('.aether-toast-stack').length, 1);
  assert.deepEqual(stack.children, [one, two]);

  first.clear();
  assert.deepEqual(stack.children, [two]);
  first.show({ message: '另一条', durationMs: 0 });
  first.destroy();
  first.destroy();
  assert.deepEqual(stack.children, [two]);
  assert.equal(stack.isConnected, true);
  second.clear();
  assert.equal(stack.childElementCount, 0);
  assert.equal(stack.isConnected, true);
  second.destroy();
  assert.equal(stack.isConnected, false);
});

test('toast pauses both progress and expiry on hover, resuming only the remaining time', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { document, setTime } = rendererDom();
  const manager = createToastManager(document, { defaultDurationMs: 100 });
  const toast = manager.show({ message: '处理中' });
  assert.ok(toast);
  const advance = (ms: number, time: number) => {
    setTime(time);
    t.mock.timers.tick(ms);
  };
  advance(35, 35);
  toast.dispatchEvent(new Event('mouseenter'));
  assert.equal(toast.getAttribute('data-paused'), '');
  assert.match(
    AETHER_UI_CSS,
    /\.aether-toast\[data-paused\][^{]*\{[^}]*animation-play-state: paused/,
  );
  advance(200, 235);
  assert.equal(toast.isConnected, true);
  toast.dispatchEvent(new Event('mouseleave'));
  assert.equal(toast.getAttribute('data-paused'), null);
  advance(64, 299);
  assert.equal(toast.isConnected, true);
  advance(1, 300);
  assert.equal(toast.isConnected, false);
  manager.destroy();
});

test('alert renders persistent content, compact layout, accessible tones and optional actions', () => {
  const { document } = rendererDom();
  const action = document.createElement('button');
  action.textContent = '重试';
  const alert = createAlert(document, {
    message: '网络异常',
    title: '同步失败',
    tone: 'error',
    compact: true,
    actions: [action],
  });
  const { element } = alert;
  document.body.append(element);
  const title = element.querySelector<HTMLElement>('.aether-alert-title');
  const message = element.querySelector('.aether-alert-message');
  const icon = element.querySelector('.aether-notice-icon');
  assert.ok(title && message && icon);
  assert.equal(element.getAttribute('data-compact'), '');
  assert.equal(element.getAttribute('data-tone'), 'error');
  assert.equal(element.getAttribute('role'), 'alert');
  assert.equal(title.textContent, '同步失败');
  assert.equal(title.hidden, false);
  assert.equal(message.textContent, '网络异常');
  assert.equal(icon.textContent, '×');
  assert.equal(element.querySelector('.aether-alert-actions')?.firstElementChild, action);
  assert.equal(icon.getAttribute('aria-hidden'), 'true');

  alert.setTitle();
  assert.equal(title.hidden, true);
  alert.setTitle('同步状态');
  assert.equal(title.hidden, false);
  assert.equal(title.textContent, '同步状态');
  const rich = document.createElement('strong');
  rich.textContent = '已恢复';
  alert.setMessage(rich);
  assert.equal(message.firstElementChild, rich);
  alert.setMessage('已完成');
  assert.equal(message.childElementCount, 0);
  assert.equal(message.textContent, '已完成');
  for (const [tone, symbol, role] of [
    ['info', 'ℹ', 'status'],
    ['success', '✓', 'status'],
    ['warning', '!', 'alert'],
  ] as const) {
    alert.setTone(tone);
    assert.equal(element.getAttribute('data-tone'), tone);
    assert.equal(element.getAttribute('role'), role);
    assert.equal(icon.textContent, symbol);
  }
  assert.equal(element.parentNode, document.body);
  const plain = createAlert(document, { message: '通知' }).element;
  assert.equal(plain.getAttribute('data-tone'), 'info');
  assert.equal(plain.getAttribute('data-compact'), null);
  assert.equal(plain.querySelector('.aether-alert-actions'), null);
  assert.equal(plain.querySelector<HTMLElement>('.aether-alert-title')?.hidden, true);
});

test('modal assembles sections, traps keyboard focus and restores the trigger on dismissal', () => {
  const { document } = rendererDom();
  const opener = document.createElement('button');
  const body = document.createElement('p');
  body.textContent = '确认设置内容';
  const action = document.createElement('button');
  action.textContent = '保存';
  action.tabIndex = 0;
  document.body.append(opener);
  opener.focus();
  let closes = 0;
  const modal = createModal(document, {
    title: '设置',
    subtitle: '账户',
    body,
    footer: [action],
    onClose: () => closes++,
  });
  const { root, dialog } = modal;
  const heading = dialog.querySelector('.aether-modal-title');
  const subtitle = dialog.querySelector('.aether-modal-subtitle');
  const close = dialog.querySelector<HTMLButtonElement>('.aether-modal-close');
  assert.ok(heading && subtitle && close);
  close.tabIndex = 0;
  assert.equal(root.hidden, true);
  assert.equal(modal.isOpen(), false);
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.getAttribute('aria-labelledby'), heading.getAttribute('id'));
  assert.equal(dialog.getAttribute('aria-describedby'), subtitle.getAttribute('id'));
  assert.equal(subtitle.textContent, '账户');
  assert.equal(dialog.querySelector('.aether-modal-body')?.firstElementChild, body);
  assert.equal(dialog.querySelector('.aether-modal-footer')?.firstElementChild, action);
  assert.equal(close.getAttribute('aria-label'), '关闭');

  modal.open();
  modal.open();
  assert.equal(modal.isOpen(), true);
  assert.equal(root.hidden, false);
  assert.equal(document.activeElement, dialog);
  assert.equal(key(document, 'Tab').defaultPrevented, true);
  assert.equal(document.activeElement, close);
  assert.equal(key(document, 'Tab', { shiftKey: true }).defaultPrevented, true);
  assert.equal(document.activeElement, action);
  modal.setTitle('更新设置');
  assert.equal(heading.textContent, '更新设置');

  const insideClick = new Event('click', { bubbles: true });
  Object.defineProperty(insideClick, 'target', { value: dialog });
  root.dispatchEvent(insideClick);
  assert.equal(modal.isOpen(), true);
  assert.equal(key(document, 'Escape', { isComposing: true }).defaultPrevented, false);
  assert.equal(modal.isOpen(), true);
  assert.equal(key(document, 'Escape').defaultPrevented, true);
  assert.equal(modal.isOpen(), false);
  assert.equal(root.isConnected, false);
  assert.equal(document.activeElement, opener);
  assert.equal(key(document, 'Escape').defaultPrevented, false);

  modal.open();
  root.click();
  assert.equal(modal.isOpen(), false);
  assert.equal(document.activeElement, opener);
  modal.open();
  close.click();
  assert.equal(document.activeElement, opener);
  modal.close();
  assert.equal(closes, 3);
});

test('popconfirm positions its warning card, ignores inside pointer events and dismisses on Escape or outside', (t) => {
  const { document, doc, window, pointer } = rendererDom();
  const anchor = doc.createElement('button');
  const outside = doc.createElement('button');
  doc.body.append(anchor, outside);
  const anchorElement = document.querySelector('button');
  assert.ok(anchorElement);
  let anchorRect = bounds(235, 142, 20, 10);
  t.mock.method(anchorElement, 'getBoundingClientRect', () => anchorRect);
  Object.assign(window, { innerWidth: 260, innerHeight: 160 });
  const create = () =>
    createPopConfirm(document, {
      anchor: anchorElement,
      title: '继续操作？',
      description: '此操作会更新项目。',
      onConfirm: () => assert.fail('confirmation was not requested'),
    });
  const { element } = create();
  const arrow = element.querySelector<HTMLElement>('.aether-popconfirm-arrow');
  const title = element.querySelector('.aether-popconfirm-title');
  const description = element.querySelector('.aether-popconfirm-description');
  const cancel = element.querySelector('button');
  assert.ok(arrow && cancel);
  t.mock.method(element, 'getBoundingClientRect', () => bounds(0, 0, 130, 72));
  window.dispatchEvent(new Event('resize'));
  assert.equal(element.getAttribute('data-tone'), 'warning');
  assert.equal(element.getAttribute('role'), 'dialog');
  assert.equal(element.getAttribute('aria-labelledby'), title?.getAttribute('id'));
  assert.equal(element.getAttribute('aria-describedby'), description?.getAttribute('id'));
  assert.equal(title?.textContent, '继续操作？');
  assert.equal(description?.textContent, '此操作会更新项目。');
  assert.equal(document.activeElement, cancel);
  assert.equal(arrow.getAttribute('aria-hidden'), 'true');
  assert.equal(element.getAttribute('data-side'), 'top');
  assert.equal(element.style.left, '122px');
  assert.equal(element.style.top, '62px');
  assert.equal(arrow.style.left, '120px');

  anchorRect = bounds(1, 5, 10, 20);
  window.dispatchEvent(new Event('scroll'));
  assert.equal(element.getAttribute('data-side'), 'bottom');
  assert.equal(element.style.left, '8px');
  assert.equal(element.style.top, '33px');
  assert.equal(arrow.style.left, '10px');
  pointer(anchor, 'pointerdown');
  const card = doc.querySelector('.aether-popconfirm');
  assert.ok(card);
  pointer(card, 'pointerdown');
  assert.equal(element.isConnected, true);
  assert.equal(key(document, 'Escape').defaultPrevented, true);
  assert.equal(element.isConnected, false);
  assert.equal(document.activeElement, anchorElement);

  const second = create();
  outside.focus();
  pointer(outside, 'pointerdown');
  assert.equal(second.element.isConnected, false);
  assert.equal(doc.activeElement, outside);
  assert.equal(key(document, 'Escape').defaultPrevented, false);

  const third = create();
  third.element.querySelector('button')?.click();
  assert.equal(third.element.isConnected, false);
  assert.equal(document.activeElement, anchorElement);
});

test('popconfirm blocks duplicate async confirmation, recovers from rejection and closes on success', async () => {
  const { document } = rendererDom();
  const anchor = document.createElement('button');
  document.body.append(anchor);
  let calls = 0;
  let finish: () => void = () => assert.fail('no pending confirmation');
  let reject: (error: Error) => void = () => assert.fail('no pending confirmation');
  const pop = createPopConfirm(document, {
    anchor,
    title: '删除项目？',
    tone: 'danger',
    placement: 'top',
    confirmLabel: '删除',
    cancelLabel: '保留',
    onConfirm() {
      calls++;
      return new Promise<void>((resolve, failed) => {
        finish = resolve;
        reject = failed;
      });
    },
  });
  const [cancel, confirm] = pop.element.querySelectorAll('button');
  const error = pop.element.querySelector<HTMLElement>('[role="alert"]');
  assert.ok(cancel && confirm && error);
  assert.equal(error.matches('.aether-field-error'), true);
  assert.equal(pop.element.getAttribute('data-tone'), 'danger');
  assert.equal(cancel.innerText, '保留');
  assert.equal(confirm.innerText, '删除');
  assert.equal(confirm.getAttribute('data-variant'), 'danger');
  assert.equal(error.hidden, true);
  confirm.click();
  assert.equal(confirm.getAttribute('aria-busy'), 'true');
  confirm.click();
  assert.equal(calls, 1);
  reject(new Error('request failed'));
  await Promise.resolve();
  assert.equal(confirm.getAttribute('aria-busy'), null);
  assert.equal(error.hidden, false);
  assert.equal(pop.element.isConnected, true);
  confirm.click();
  assert.equal(error.hidden, true);
  assert.equal(calls, 2);
  finish();
  await Promise.resolve();
  assert.equal(confirm.getAttribute('aria-busy'), null);
  assert.equal(pop.element.isConnected, false);
  assert.equal(document.activeElement, anchor);
  pop.close();
});
