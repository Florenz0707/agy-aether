export const AETHER_UI_CSS = `
.aether-ui {
  --aether-ui-bg: var(--background, light-dark(#f6f8fc, #171b24));
  --aether-ui-card: var(--card, light-dark(#fff, #2b3244));
  --aether-ui-popover: var(--popover, light-dark(#fcfdff, #1c202b));
  --aether-ui-fg: var(--foreground, light-dark(#151926, #eef1f8));
  --aether-ui-muted: var(--muted-foreground, light-dark(#515b72, #a1abc0));
  --aether-ui-border: var(--border, light-dark(#d7dfed, #3a4255));
  --aether-ui-accent: var(--primary, light-dark(#4361ee, #91a7ff));
  --aether-ui-on-accent: var(--primary-foreground, light-dark(#fff, #151926));
  --aether-ui-danger: light-dark(#b7273d, #fb8895);
  --aether-ui-track: color-mix(in srgb, var(--aether-ui-muted) 17%, var(--aether-ui-bg));
  --aether-ui-tint: color-mix(in srgb, var(--aether-ui-accent) 16%, var(--aether-ui-card));
  --aether-ui-ease: cubic-bezier(.2, .7, .24, 1);
  color: var(--aether-ui-fg);
  font: 500 12.5px/1.35 system-ui, sans-serif;
}
.aether-ui, .aether-ui * { box-sizing: border-box; }
.aether-ui :is(button, input), .aether-ui:is(button, input) { font: inherit; }
.aether-ui :is(button, input, [tabindex]):focus-visible,
.aether-ui:is(button, input):focus-visible {
  outline: 2px solid var(--aether-ui-accent);
  outline-offset: 2px;
}
.aether-ui :disabled, .aether-ui:disabled, .aether-ui[aria-disabled="true"]:not([data-loading]) {
  opacity: .48;
  cursor: not-allowed;
}
.aether-button {
  position: relative; display: inline-grid; place-items: center;
  min-block-size: 32px; padding: 0 12px; border: 1px solid var(--aether-ui-border);
  border-radius: 8px; background: var(--aether-ui-card); color: var(--aether-ui-fg);
  box-shadow: 0 1px 3px light-dark(#16223e14, #0005);
  cursor: pointer; transition: background 150ms ease, transform 130ms var(--aether-ui-ease);
}
.aether-button[data-size="sm"] { min-block-size: 26px; padding-inline: 9px; }
.aether-button[data-size="icon"] { inline-size: 32px; padding: 0; }
.aether-button[data-variant="primary"] {
  background: var(--aether-ui-accent); color: var(--aether-ui-on-accent); border-color: transparent;
}
.aether-button[data-variant="ghost"] { background: transparent; border-color: transparent; box-shadow: none; }
.aether-button[data-variant="danger"] {
  color: var(--aether-ui-danger);
  background: color-mix(in srgb, var(--aether-ui-danger) 11%, var(--aether-ui-card));
}
.aether-button:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-accent) 13%, var(--aether-ui-card));
}
.aether-button[data-variant="primary"]:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-accent) 85%, var(--aether-ui-on-accent));
}
.aether-button[data-variant="danger"]:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-danger) 20%, var(--aether-ui-card));
}
.aether-button:enabled:not([data-loading]):active { transform: scale(.96); }
.aether-button-label { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.aether-button:enabled[data-loading="true"] { cursor: wait; }
.aether-button[data-loading="true"] .aether-button-label { opacity: .16; }
.aether-spinner {
  position: absolute; inset: 0; margin: auto; inline-size: 14px; block-size: 14px;
  border-radius: 50%; border: 2px solid color-mix(in srgb, currentColor 28%, transparent);
  border-block-start-color: currentColor; pointer-events: none;
}
.aether-spinner:not([hidden]) { animation: aether-ui-spin 720ms linear infinite; }
@keyframes aether-ui-spin { to { transform: rotate(1turn); } }

.aether-switch, .aether-checkbox {
  display: inline-flex; align-items: center; gap: 8px; padding: 0;
  border: 0; background: transparent; color: var(--aether-ui-fg); cursor: pointer;
}
.aether-switch-track, .aether-checkbox-mark {
  display: inline-flex; align-items: center; flex: none;
  border: 1px solid var(--aether-ui-border); background: var(--aether-ui-track);
  transition: background 160ms ease, border-color 160ms ease;
}
.aether-switch-track { inline-size: 40px; block-size: 23px; border-radius: 999px; padding: 2px; }
.aether-switch-track::after {
  content: ''; inline-size: 17px; block-size: 17px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 4px #0004;
  transition: transform 200ms var(--aether-ui-ease);
}
.aether-switch[aria-checked="true"] .aether-switch-track,
.aether-checkbox[aria-checked="true"] .aether-checkbox-mark {
  background: var(--aether-ui-accent); border-color: transparent;
}
.aether-switch[aria-checked="true"] .aether-switch-track::after { transform: translateX(17px); }
.aether-switch[aria-checked="true"]:dir(rtl) .aether-switch-track::after { transform: translateX(-17px); }
.aether-checkbox-mark { inline-size: 16px; block-size: 16px; border-radius: 5px; justify-content: center; }
.aether-checkbox[aria-checked="true"] .aether-checkbox-mark::after {
  content: ''; inline-size: 5px; block-size: 9px; border: solid var(--aether-ui-on-accent);
  border-width: 0 2px 2px 0; transform: translateY(-1px) rotate(45deg);
}

.aether-segmented {
  display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--aether-ui-border);
  border-radius: 10px; background: var(--aether-ui-track);
}
.aether-segmented-option {
  min-block-size: 26px; padding: 2px 11px; border: 0; border-radius: 7px;
  background: transparent; color: var(--aether-ui-muted); white-space: nowrap; cursor: pointer;
}
.aether-segmented-option:enabled:hover { color: var(--aether-ui-fg); }
.aether-segmented-option[aria-checked="true"] {
  background: var(--aether-ui-card); color: var(--aether-ui-fg);
  box-shadow: 0 1px 4px light-dark(#16223e26, #0006);
}

.aether-select, .aether-combobox { position: relative; display: inline-block; min-inline-size: 148px; }
.aether-select-trigger, .aether-input {
  inline-size: 100%; min-block-size: 32px; padding: 4px 10px;
  border: 1px solid var(--aether-ui-border); border-radius: 8px;
  background: var(--aether-ui-bg); color: var(--aether-ui-fg);
}
.aether-input::placeholder, .aether-select-trigger[data-placeholder] { color: var(--aether-ui-muted); }
.aether-select-trigger {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  text-align: start; cursor: pointer;
}
.aether-select-chevron {
  flex: none; inline-size: 7px; block-size: 7px; margin-inline-end: 2px;
  border: solid var(--aether-ui-muted); border-width: 0 1.5px 1.5px 0;
  transform: translateY(-2px) rotate(45deg);
}
.aether-select-trigger[aria-expanded="true"] .aether-select-chevron {
  transform: translateY(2px) rotate(225deg);
}
.aether-ui :is(.aether-select-trigger, .aether-input)[aria-expanded="true"] {
  border-color: var(--aether-ui-accent);
}
.aether-listbox {
  position: absolute; z-index: 90; inset-inline: 0; inset-block-start: calc(100% + 5px);
  max-block-size: min(220px, 40vh); overflow: auto; padding: 5px;
  border: 1px solid var(--aether-ui-border); border-radius: 11px;
  background: var(--aether-ui-popover);
  color: var(--popover-foreground, var(--aether-ui-fg));
  box-shadow: light-dark(0 12px 30px #16223e24, 0 14px 36px #0009);
}
.aether-listbox[hidden], .aether-combobox-clear[hidden], .aether-spinner[hidden] { display: none; }
.aether-listbox-option { padding: 7px 8px; border-radius: 6px; cursor: pointer; overflow-wrap: anywhere; }
.aether-listbox-option[aria-selected="true"] { background: var(--aether-ui-tint); }
.aether-listbox-option:is(:hover, [data-active]) {
  background: var(--aether-ui-track); box-shadow: inset 0 0 0 1px var(--aether-ui-border);
}
.aether-combobox .aether-input { padding-inline-end: 33px; }
.aether-combobox-clear {
  position: absolute; inset-inline-end: 4px; inset-block-start: 4px;
  inline-size: 24px; block-size: 24px; padding: 0; border-radius: 6px;
  border: 0; background: transparent; color: var(--aether-ui-muted); cursor: pointer;
}
.aether-combobox-clear:enabled:hover { background: var(--aether-ui-track); color: var(--aether-ui-fg); }

.aether-slider { display: inline-flex; align-items: center; gap: 10px; min-inline-size: 176px; }
.aether-slider-control { position: relative; flex: 1; min-block-size: 24px; }
.aether-slider-track {
  position: absolute; inset-inline: 8px; inset-block-start: 50%;
  block-size: 5px; transform: translateY(-50%);
  border-radius: 999px; background: var(--aether-ui-track); pointer-events: none;
}
.aether-slider-fill, .aether-progress-fill {
  display: block; block-size: 100%; border-radius: inherit;
  background: linear-gradient(90deg, var(--aether-ui-accent), light-dark(#138da9, #4dd2e8));
}
.aether-slider-thumb {
  position: absolute; inset-block-start: 50%; inline-size: 16px; block-size: 16px;
  border: 2px solid var(--aether-ui-accent); border-radius: 50%; background: #fff;
  box-shadow: 0 2px 6px #0004; transform: translate(-50%, -50%);
}
.aether-slider-thumb:dir(rtl) { transform: translate(50%, -50%); }
.aether-slider-range {
  appearance: none; position: absolute; inset: 0; inline-size: 100%; block-size: 100%;
  margin: 0; padding: 0; border: 0; opacity: 0; cursor: pointer;
}
.aether-slider-range::-webkit-slider-thumb { appearance: none; inline-size: 16px; block-size: 16px; }
.aether-slider-range::-moz-range-thumb { inline-size: 16px; block-size: 16px; border: 0; }
.aether-slider-control:has(:focus-visible) .aether-slider-thumb {
  outline: 2px solid var(--aether-ui-accent); outline-offset: 2px;
}
.aether-slider-value {
  min-inline-size: 44px; padding: 2px 6px; border-radius: 6px;
  border: 1px solid var(--aether-ui-border); background: var(--aether-ui-card);
  color: var(--aether-ui-muted); font: 11.5px ui-monospace, monospace;
  font-variant-numeric: tabular-nums; text-align: center;
}

.aether-progress, .aether-stacked-bar {
  display: block; inline-size: 100%; block-size: 6px; overflow: hidden;
  border-radius: 999px; background: var(--aether-ui-track);
}
.aether-stacked-bar { display: flex; }
.aether-stacked-segment { flex: none; block-size: 100%; }
.aether-crest { flex: none; vertical-align: middle; }
@media (prefers-reduced-motion: reduce) {
  .aether-ui, .aether-ui *, .aether-ui *::after { animation: none !important; transition: none !important; }
  .aether-button:enabled:not([data-loading]):active { transform: none; }
}
@media (forced-colors: active) {
  .aether-switch-track, .aether-checkbox-mark, .aether-slider-track,
  .aether-progress, .aether-stacked-bar { border: 1px solid ButtonText; }
  .aether-switch[aria-checked="true"] .aether-switch-track,
  .aether-checkbox[aria-checked="true"] .aether-checkbox-mark,
  .aether-slider-fill, .aether-progress-fill, .aether-stacked-segment {
    forced-color-adjust: none; background: Highlight !important;
  }
  .aether-checkbox[aria-checked="true"] .aether-checkbox-mark::after { border-color: HighlightText; }
  .aether-segmented-option[aria-checked="true"], .aether-listbox-option:is([aria-selected="true"], [data-active]) {
    outline: 1px solid Highlight; outline-offset: -1px;
  }
}
`;

const svgNamespace = 'http://www.w3.org/2000/svg';
let nextId = 0;

function uiElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  nested = false,
): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  element.className = nested ? className : `aether-ui ${className}`;
  return element;
}

interface AccessibleOptions {
  ariaLabel?: string;
}

interface ControlOptions extends AccessibleOptions {
  disabled?: boolean;
  signal?: AbortSignal;
}

interface ValueOptions<T> extends ControlOptions {
  value?: T;
  onChange?: (value: T) => void;
}

export interface UiOption<T extends string = string> {
  value: T;
  label: string;
}

function labelControl(element: Element, options: AccessibleOptions) {
  if (options.ariaLabel !== undefined) element.setAttribute('aria-label', options.ariaLabel);
}

export function createAetherCrestSvg(
  doc: Document,
  options: { size?: number; gradient?: boolean; className?: string } = {},
): SVGSVGElement {
  const size = String(options.size ?? 24);
  const crest = doc.createElementNS(svgNamespace, 'svg');
  crest.setAttribute('viewBox', '0 0 24 24');
  crest.setAttribute('width', size);
  crest.setAttribute('height', size);
  crest.setAttribute('aria-hidden', 'true');
  crest.setAttribute(
    'class',
    options.className ? `aether-crest ${options.className}` : 'aether-crest',
  );

  let paint = 'currentColor';
  if (options.gradient) {
    const id = `aether-crest-gradient-${++nextId}`;
    const defs = doc.createElementNS(svgNamespace, 'defs');
    const gradient = doc.createElementNS(svgNamespace, 'linearGradient');
    gradient.setAttribute('id', id);
    gradient.setAttribute('x1', '15%');
    gradient.setAttribute('y1', '10%');
    gradient.setAttribute('x2', '85%');
    gradient.setAttribute('y2', '92%');
    for (const [offset, color] of [
      ['0%', '#7c98ff'],
      ['55%', '#4dd2e8'],
      ['100%', '#a78bfa'],
    ] as const) {
      const stop = doc.createElementNS(svgNamespace, 'stop');
      stop.setAttribute('offset', offset);
      stop.setAttribute('stop-color', color);
      gradient.append(stop);
    }
    defs.append(gradient);
    crest.append(defs);
    paint = `url(#${id})`;
  }
  const arch = doc.createElementNS(svgNamespace, 'path');
  arch.setAttribute('d', 'M5.5 19 C7.5 13.2 9.6 8.4 12 4.5 C14.4 8.4 16.5 13.2 18.5 19');
  arch.setAttribute('fill', 'none');
  arch.setAttribute('stroke', paint);
  arch.setAttribute('stroke-width', '2');
  arch.setAttribute('stroke-linecap', 'round');
  arch.setAttribute('stroke-linejoin', 'round');
  const core = doc.createElementNS(svgNamespace, 'circle');
  core.setAttribute('class', 'aether-crest-core');
  core.setAttribute('cx', '12');
  core.setAttribute('cy', '15.2');
  core.setAttribute('r', '2.2');
  core.setAttribute('fill', paint);
  crest.append(arch, core);
  return crest;
}

export interface ButtonOptions extends ControlOptions {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'icon';
  type?: 'button' | 'submit';
  label?: string;
  icon?: Node;
  onClick?: (event: MouseEvent) => void;
}

export function createButton(doc: Document, options: ButtonOptions = {}) {
  const element = uiElement(doc, 'button', 'aether-button');
  element.type = options.type ?? 'button';
  element.disabled = options.disabled ?? false;
  element.setAttribute('data-variant', options.variant ?? 'secondary');
  element.setAttribute('data-size', options.size ?? 'md');
  labelControl(element, options);
  const content = uiElement(doc, 'span', 'aether-button-label', true);
  if (options.icon) content.append(options.icon);
  if (options.label !== undefined) content.append(doc.createTextNode(options.label));
  const spinner = uiElement(doc, 'span', 'aether-spinner', true);
  spinner.setAttribute('aria-hidden', 'true');
  spinner.hidden = true;
  element.append(content, spinner);

  element.addEventListener('click', (event) => {
    if (element.disabled || !spinner.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!options.signal?.aborted) options.onClick?.(event);
  });
  return {
    element,
    setLoading(loading: boolean) {
      spinner.hidden = !loading;
      if (loading) {
        element.setAttribute('data-loading', 'true');
        element.setAttribute('aria-busy', 'true');
        element.setAttribute('aria-disabled', 'true');
      } else {
        element.removeAttribute('data-loading');
        element.removeAttribute('aria-busy');
        element.removeAttribute('aria-disabled');
      }
    },
    setDisabled(disabled: boolean) {
      element.disabled = disabled;
    },
  };
}

export interface ToggleOptions extends ValueOptions<boolean> {
  label?: string;
}

function isActivationKey(event: KeyboardEvent) {
  return event.key === ' ' || event.key === 'Enter';
}

function createToggle(doc: Document, options: ToggleOptions, role: 'switch' | 'checkbox') {
  const element = uiElement(doc, 'button', `aether-${role}`);
  element.type = 'button';
  element.disabled = options.disabled ?? false;
  element.setAttribute('role', role);
  labelControl(element, options);
  const mark = uiElement(
    doc,
    'span',
    role === 'switch' ? 'aether-switch-track' : 'aether-checkbox-mark',
    true,
  );
  mark.setAttribute('aria-hidden', 'true');
  element.append(mark);
  if (options.label !== undefined) element.append(doc.createTextNode(options.label));

  let value = false;
  function setValue(next: boolean) {
    value = next;
    element.setAttribute('aria-checked', String(value));
  }
  function toggle() {
    if (element.disabled) return;
    setValue(!value);
    options.onChange?.(value);
  }
  element.addEventListener('click', toggle, options);
  element.addEventListener(
    'keydown',
    (event) => {
      if (!isActivationKey(event) || event.defaultPrevented || element.disabled) return;
      event.preventDefault();
      if (!event.repeat) toggle();
    },
    options,
  );
  setValue(options.value ?? false);
  return {
    element,
    getValue: () => value,
    setValue,
    setDisabled(disabled: boolean) {
      element.disabled = disabled;
    },
  };
}

export function createSwitch(doc: Document, options: ToggleOptions = {}) {
  return createToggle(doc, options, 'switch');
}

export function createCheckbox(doc: Document, options: ToggleOptions = {}) {
  return createToggle(doc, options, 'checkbox');
}

export interface SegmentedOptions<T extends string> extends ValueOptions<T> {
  options: readonly UiOption<T>[];
  value: T;
}

export function createSegmented<T extends string>(doc: Document, options: SegmentedOptions<T>) {
  const element = uiElement(doc, 'div', 'aether-segmented');
  element.setAttribute('role', 'radiogroup');
  labelControl(element, options);
  let value = options.value;
  let disabled = options.disabled ?? false;
  const segments = options.options.map((option) => {
    const button = uiElement(doc, 'button', 'aether-segmented-option', true);
    button.type = 'button';
    button.textContent = option.label;
    button.setAttribute('role', 'radio');
    element.append(button);
    return { button, value: option.value };
  });
  function render() {
    element.setAttribute('aria-disabled', String(disabled));
    const checkedIndex = segments.findIndex((segment) => segment.value === value);
    segments.forEach(({ button }, index) => {
      const checked = index === checkedIndex;
      button.setAttribute('aria-checked', String(checked));
      button.disabled = disabled;
      button.tabIndex = !disabled && index === Math.max(0, checkedIndex) ? 0 : -1;
    });
  }
  function setValue(next: T) {
    if (!segments.some((segment) => segment.value === next)) return;
    value = next;
    render();
  }
  function activate(next: T) {
    if (disabled || value === next) return;
    setValue(next);
    options.onChange?.(value);
  }
  segments.forEach(({ button, value }, index) => {
    button.addEventListener('click', () => activate(value), options);
    button.addEventListener(
      'keydown',
      (event) => {
        if (disabled || event.defaultPrevented) return;
        const key = event.key;
        if (isActivationKey(event)) {
          event.preventDefault();
          activate(value);
          return;
        }
        const direction =
          key === 'ArrowRight' || key === 'ArrowDown'
            ? 1
            : key === 'ArrowLeft' || key === 'ArrowUp'
              ? -1
              : 0;
        if (!direction) return;
        event.preventDefault();
        const next = segments[(index + direction + segments.length) % segments.length];
        if (next) {
          next.button.focus();
          activate(next.value);
        }
      },
      options,
    );
  });
  render();
  return {
    element,
    getValue: () => value,
    setValue,
    setDisabled(next: boolean) {
      disabled = next;
      render();
    },
  };
}

interface ListboxControl<T extends string> {
  element: HTMLElement;
  anchor: HTMLButtonElement | HTMLInputElement;
  options: AccessibleOptions & { signal?: AbortSignal };
  onSelect: (value: T) => void;
}

function createListbox<T extends string>(
  doc: Document,
  { element, anchor, options, onSelect }: ListboxControl<T>,
) {
  const list = uiElement(doc, 'div', 'aether-listbox', true);
  const id = `aether-listbox-${++nextId}`;
  list.setAttribute('id', id);
  list.setAttribute('role', 'listbox');
  labelControl(list, options);
  anchor.setAttribute('role', 'combobox');
  anchor.setAttribute('aria-controls', id);
  element.append(list);

  let items: { option: UiOption<T>; node: HTMLElement }[] = [];
  let active = -1;
  function highlight(index: number) {
    active = index;
    items.forEach(({ node }, i) => {
      if (i === index) node.setAttribute('data-active', '');
      else node.removeAttribute('data-active');
    });
    const node = items[index]?.node;
    if (node) {
      anchor.setAttribute('aria-activedescendant', `${id}-${index}`);
      node.scrollIntoView?.({ block: 'nearest' });
    } else anchor.removeAttribute('aria-activedescendant');
  }
  function close() {
    list.hidden = true;
    anchor.setAttribute('aria-expanded', 'false');
    highlight(-1);
  }
  function choose(value: T) {
    if (list.hidden || anchor.disabled) return;
    close();
    onSelect(value);
  }
  function update(entries: readonly UiOption<T>[], selected: string | undefined) {
    close();
    items = entries.map((option, index) => {
      const node = uiElement(doc, 'div', 'aether-listbox-option', true);
      node.setAttribute('id', `${id}-${index}`);
      node.setAttribute('role', 'option');
      node.setAttribute('aria-selected', String(option.value === selected));
      node.textContent = option.label;
      node.addEventListener('mousedown', (event) => {
        if (!options.signal?.aborted) event.preventDefault();
      });
      node.addEventListener('click', () => {
        if (!options.signal?.aborted) choose(option.value);
      });
      return { option, node };
    });
    list.replaceChildren(...items.map(({ node }) => node));
  }
  function open(selected?: string, fromEnd = false) {
    if (anchor.disabled || items.length === 0) return;
    list.hidden = false;
    anchor.setAttribute('aria-expanded', 'true');
    const index = items.findIndex(({ option }) => option.value === selected);
    highlight(index >= 0 ? index : fromEnd ? items.length - 1 : 0);
  }
  function handleKey(event: KeyboardEvent, selected?: string, editable = false) {
    if (event.defaultPrevented || event.isComposing || anchor.disabled) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!items.length) return;
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        if (list.hidden) open(selected, step === -1);
        else highlight((active + step + items.length) % items.length);
        return;
      }
      case 'Home':
      case 'End':
        if (!editable && !list.hidden) {
          event.preventDefault();
          highlight(event.key === 'Home' ? 0 : items.length - 1);
        }
        return;
      case 'Escape':
        if (!list.hidden) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        return;
      case 'Tab':
        close();
        return;
      case ' ':
        if (editable) return;
        break;
      case 'Enter':
        break;
      default:
        return;
    }
    if (list.hidden) {
      if (!editable) {
        event.preventDefault();
        open(selected);
      }
      return;
    }
    event.preventDefault();
    const item = items[active];
    if (item) choose(item.option.value);
  }
  element.addEventListener(
    'focusout',
    (event) => {
      if (!element.contains(event.relatedTarget as Node | null)) close();
    },
    options,
  );
  close();
  return { list, update, open, close, handleKey };
}

export interface SelectOptions<T extends string> extends ValueOptions<T> {
  options: readonly UiOption<T>[];
  placeholder?: string;
}

export function createSelect<T extends string>(doc: Document, options: SelectOptions<T>) {
  const element = uiElement(doc, 'div', 'aether-select');
  const trigger = uiElement(doc, 'button', 'aether-select-trigger', true);
  trigger.type = 'button';
  trigger.disabled = options.disabled ?? false;
  labelControl(trigger, options);
  const label = doc.createElement('span');
  const chevron = uiElement(doc, 'span', 'aether-select-chevron', true);
  chevron.setAttribute('aria-hidden', 'true');
  trigger.append(label, chevron);
  element.append(trigger);

  let value: T | undefined;
  const popup = createListbox<T>(doc, {
    element,
    anchor: trigger,
    options,
    onSelect(next) {
      if (next === value) return;
      setValue(next);
      options.onChange?.(next);
    },
  });
  function setValue(next: T | undefined) {
    const selected = options.options.find((option) => option.value === next);
    value = selected?.value;
    label.textContent = selected?.label ?? options.placeholder ?? '';
    if (selected) trigger.removeAttribute('data-placeholder');
    else trigger.setAttribute('data-placeholder', '');
    popup.update(options.options, value);
  }
  trigger.addEventListener(
    'click',
    () => {
      if (popup.list.hidden) popup.open(value);
      else popup.close();
    },
    options,
  );
  trigger.addEventListener('keydown', (event) => popup.handleKey(event, value), options);
  setValue(options.value);
  return {
    element,
    getValue: () => value,
    setValue,
    setDisabled(disabled: boolean) {
      trigger.disabled = disabled;
      if (disabled) popup.close();
    },
  };
}

export interface InputOptions extends ValueOptions<string> {
  placeholder?: string;
  type?: 'text' | 'search' | 'password' | 'email' | 'url';
}

export function createInput(doc: Document, options: InputOptions = {}) {
  const element = uiElement(doc, 'input', 'aether-input');
  element.type = options.type ?? 'text';
  element.value = options.value ?? '';
  element.disabled = options.disabled ?? false;
  labelControl(element, options);
  if (options.placeholder !== undefined) element.setAttribute('placeholder', options.placeholder);
  element.addEventListener(
    'input',
    () => {
      if (!element.disabled) options.onChange?.(element.value);
    },
    options,
  );
  return {
    element,
    getValue: () => element.value,
    setValue(value: string) {
      element.value = value;
    },
    setDisabled(disabled: boolean) {
      element.disabled = disabled;
    },
  };
}

export interface ComboboxOptions extends ValueOptions<string> {
  options: readonly UiOption[];
  placeholder?: string;
  clearLabel?: string;
}

export function createCombobox(doc: Document, options: ComboboxOptions) {
  const element = uiElement(doc, 'div', 'aether-combobox');
  const input = uiElement(doc, 'input', 'aether-input', true);
  input.type = 'text';
  input.disabled = options.disabled ?? false;
  if (options.placeholder !== undefined) input.setAttribute('placeholder', options.placeholder);
  input.setAttribute('aria-autocomplete', 'list');
  labelControl(input, options);
  const clear = uiElement(doc, 'button', 'aether-combobox-clear', true);
  clear.type = 'button';
  clear.setAttribute('aria-label', options.clearLabel ?? '清空');
  clear.textContent = '×';
  element.append(input, clear);

  let entries = options.options;
  let value = '';
  const popup = createListbox(doc, {
    element,
    anchor: input,
    options,
    onSelect: changeValue,
  });
  function refresh(open = false) {
    clear.hidden = value === '';
    clear.disabled = input.disabled;
    const query = value.trim().toLowerCase();
    popup.update(
      entries.filter(
        ({ label, value: candidate }) =>
          label.toLowerCase().includes(query) || candidate.toLowerCase().includes(query),
      ),
      value,
    );
    if (open) popup.open(value);
  }
  function setValue(next: string) {
    input.value = next;
    value = input.value;
    refresh();
  }
  function changeValue(next: string) {
    const previous = value;
    setValue(next);
    if (value !== previous) options.onChange?.(value);
  }
  input.addEventListener(
    'input',
    (event) => {
      if (input.disabled || (event as InputEvent).isComposing) return;
      const previous = value;
      value = input.value;
      refresh(true);
      if (value !== previous) options.onChange?.(value);
    },
    options,
  );
  input.addEventListener('click', () => popup.open(value), options);
  input.addEventListener('keydown', (event) => popup.handleKey(event, value, true), options);
  clear.addEventListener(
    'click',
    () => {
      if (clear.disabled) return;
      input.focus();
      changeValue('');
      popup.open();
    },
    options,
  );
  setValue(options.value ?? '');
  return {
    element,
    getValue: () => value,
    setValue,
    setOptions(next: readonly UiOption[]) {
      const open = !popup.list.hidden;
      entries = next;
      refresh(open);
    },
    setDisabled(disabled: boolean) {
      input.disabled = disabled;
      refresh();
    },
  };
}

export interface SliderOptions extends ValueOptions<number> {
  min?: number;
  max?: number;
  step?: number;
  formatValue?: (value: number) => string;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

export function createSlider(doc: Document, options: SliderOptions = {}) {
  const element = uiElement(doc, 'div', 'aether-slider');
  const control = uiElement(doc, 'div', 'aether-slider-control', true);
  const track = uiElement(doc, 'div', 'aether-slider-track', true);
  const fill = uiElement(doc, 'span', 'aether-slider-fill', true);
  const thumb = uiElement(doc, 'span', 'aether-slider-thumb', true);
  const input = uiElement(doc, 'input', 'aether-slider-range', true);
  const output = uiElement(doc, 'span', 'aether-slider-value', true);
  const min = finiteOr(options.min, 0);
  const max = Math.max(min, finiteOr(options.max, 100));
  const proposedStep = finiteOr(options.step, 1);
  const step = proposedStep > 0 ? proposedStep : 1;
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  labelControl(input, options);
  track.setAttribute('aria-hidden', 'true');
  output.setAttribute('aria-hidden', 'true');
  track.append(fill, thumb);
  control.append(track, input);
  element.append(control, output);

  let value = min;
  function setValue(next: number) {
    const bounded = Math.min(max, Math.max(min, finiteOr(next, min)));
    const steps = (bounded - min) / step;
    let snapped = min + Math.round(steps + steps * Number.EPSILON) * step;
    if (snapped > max && snapped - max > Math.abs(max) * Number.EPSILON * 2) snapped -= step;
    input.value = String(Math.min(max, Math.max(min, Number(snapped.toPrecision(15)))));
    value = Number(input.value);
    const percent = `${max === min ? 0 : ((value - min) / (max - min)) * 100}%`;
    fill.style.inlineSize = percent;
    thumb.style.insetInlineStart = percent;
    output.textContent = options.formatValue?.(value) ?? String(value);
    if (options.formatValue) input.setAttribute('aria-valuetext', output.textContent);
  }
  function setDisabled(disabled: boolean) {
    input.disabled = disabled;
    element.setAttribute('aria-disabled', String(disabled));
  }
  input.addEventListener(
    'input',
    () => {
      if (input.disabled) return;
      const previous = value;
      setValue(Number(input.value));
      if (value !== previous) options.onChange?.(value);
    },
    options,
  );
  setValue(options.value ?? min);
  setDisabled(options.disabled ?? false);
  return { element, getValue: () => value, setValue, setDisabled };
}

export interface ProgressBarOptions extends AccessibleOptions {
  value?: number;
  max?: number;
}

export function createProgressBar(doc: Document, options: ProgressBarOptions = {}) {
  const element = uiElement(doc, 'div', 'aether-progress');
  const fill = uiElement(doc, 'span', 'aether-progress-fill', true);
  const proposedMax = finiteOr(options.max, 100);
  const max = proposedMax > 0 ? proposedMax : 100;
  element.setAttribute('role', 'progressbar');
  element.setAttribute('aria-valuemin', '0');
  element.setAttribute('aria-valuemax', String(max));
  labelControl(element, options);
  element.append(fill);

  function setValue(value: number) {
    const bounded = Math.max(0, Math.min(max, finiteOr(value, 0)));
    fill.style.inlineSize = `${(bounded / max) * 100}%`;
    element.setAttribute('aria-valuenow', String(bounded));
  }
  setValue(options.value ?? 0);
  return { element, setValue };
}

export interface StackedBarSegment {
  label: string;
  value: number;
  color: string;
}

export interface StackedBarOptions extends AccessibleOptions {
  segments?: readonly StackedBarSegment[];
}

export function createStackedBar(doc: Document, options: StackedBarOptions = {}) {
  const element = uiElement(doc, 'div', 'aether-stacked-bar');
  element.setAttribute('role', 'img');
  function setSegments(segments: readonly StackedBarSegment[]) {
    const visible = segments.filter(({ value }) => Number.isFinite(value) && value > 0);
    const scale = visible.reduce((largest, { value }) => Math.max(largest, value), 0);
    const total = visible.reduce((sum, { value }) => sum + value / scale, 0);
    const labels = visible.map(({ label, value }) => `${label} ${value}`);
    element.setAttribute('aria-label', [options.ariaLabel, ...labels].filter(Boolean).join(' · '));
    element.replaceChildren(
      ...visible.map(({ color, value, label }) => {
        const node = uiElement(doc, 'span', 'aether-stacked-segment', true);
        node.title = `${label} ${value}`;
        node.style.inlineSize = `${(value / scale / total) * 100}%`;
        node.style.background = color;
        return node;
      }),
    );
  }
  setSegments(options.segments ?? []);
  return { element, setSegments };
}
