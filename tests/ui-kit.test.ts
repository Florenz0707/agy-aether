import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AETHER_UI_CSS,
  createAetherCrestSvg,
  createButton,
  createCheckbox,
  createCombobox,
  createInput,
  createProgressBar,
  createSegmented,
  createSelect,
  createSlider,
  createStackedBar,
  createSwitch,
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
  assert.equal(arch.getAttribute('stroke-width'), '2');
  assert.equal(arch.getAttribute('stroke-linecap'), 'round');
  assert.equal(arch.getAttribute('stroke-linejoin'), 'round');
  const core = plain.querySelector('circle.aether-crest-core');
  assert.ok(core);
  assert.equal(core.getAttribute('cx'), '12');
  assert.equal(core.getAttribute('cy'), '15.2');
  assert.equal(core.getAttribute('r'), '2.2');
  assert.equal(core.getAttribute('fill'), 'currentColor');

  const colored = createAetherCrestSvg(document, { size: 32, gradient: true, className: 'brand' });
  const other = createAetherCrestSvg(document, { gradient: true });
  const gradient = colored.querySelector('[id]');
  assert.equal(colored.getAttribute('width'), '32');
  assert.equal(colored.getAttribute('height'), '32');
  assert.equal(colored.getAttribute('class'), 'aether-crest brand');
  assert.equal(gradient?.querySelectorAll('stop').length, 3);
  assert.notEqual(gradient?.getAttribute('id'), other.querySelector('[id]')?.getAttribute('id'));
  const paint = `url(#${gradient?.getAttribute('id')})`;
  assert.equal(colored.querySelector('path')?.getAttribute('stroke'), paint);
  assert.equal(colored.querySelector('circle')?.getAttribute('fill'), paint);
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
