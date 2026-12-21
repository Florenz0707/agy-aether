import {
  EFFORT_BADGES,
  EFFORT_LABELS,
  EFFORT_LEVELS,
  FAMILY_LABELS,
  filterModelGroups,
  groupModelOptions,
  isNonModelAction,
  matchQuotaGroupForModel,
  normalizeEffort,
  parseModelOption,
  resolveEffortForModel,
  type EffortLevel,
  type ModelCard,
} from '../shared/model-picker.ts';
import { resolveQuotaColorMap, resolveQuotaTone } from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findModelSelectorTrigger,
  findNativeEffortControl,
  findNativeEffortSubmenu,
  findNativeModelMenu,
  isNativeModelOptionSelected,
  readModelTriggerLabel,
  readNativeModelOptions,
} from './selectors.ts';
import { createButton, createInput, createSlider, ensureUiKitStyle } from './ui-kit.ts';

const hiddenMenu = 'data-aether-model-picker-hidden';
const capturingAttr = 'data-aether-model-picker-capturing';
const triggerStyleAttr = 'data-aether-model-trigger';
const triggerOpenAttr = 'data-aether-model-trigger-open';
const effortTitle = '思考强度';
const quotaColors = {
  healthy: 'var(--aether-ui-success)',
  normal: 'var(--aether-ui-accent)',
  warning: 'var(--aether-ui-warning)',
  critical: 'var(--aether-ui-danger)',
};

const css = `
[${hiddenMenu}] { opacity: 0 !important; pointer-events: none !important; }
[${hiddenMenu}] * { pointer-events: none !important; }
html[${capturingAttr}] [role="menu"]:not([data-aether-ui]),
html[${capturingAttr}] [role="listbox"]:not([data-aether-ui]),
html[${capturingAttr}] [data-radix-menu-content]:not([data-aether-ui]),
html[${capturingAttr}] [data-radix-popover-content]:not([data-aether-ui]),
html[${capturingAttr}] [data-radix-popper-content-wrapper]:not([data-aether-ui]) {
  opacity: 0 !important;
  pointer-events: none !important;
}
[data-aether-ui="model-picker"] {
  position: fixed; z-index: 10001; pointer-events: auto;
  inline-size: min(620px, calc(100vw - 16px)); max-block-size: calc(100vh - 16px);
  display: flex; flex-direction: column; gap: 10px; padding: 12px;
  border: 1px solid var(--aether-ui-border); border-radius: 12px;
  background: color-mix(in srgb, var(--aether-ui-popover) 92%, transparent);
  backdrop-filter: blur(18px); box-shadow: var(--aether-ui-shadow); overflow: auto;
}
[data-aether-ui="model-picker-search"] { display: flex; align-items: center; gap: 6px; }
[data-aether-ui="model-picker-search"] button[hidden] { display: none; }
[data-aether-ui="model-picker"] [data-aether-ui="model-picker-search"] .aether-input {
  flex: 1; min-inline-size: 0; min-block-size: 30px; padding: 4px 10px; border-radius: 8px;
  background: var(--aether-ui-track); border: 1px solid var(--aether-ui-border);
  font-size: 12px; outline: none; box-shadow: none;
}
section.aether-ui[data-aether-ui="model-picker"] [data-aether-ui="model-picker-search"] input.aether-input:focus,
section.aether-ui[data-aether-ui="model-picker"] [data-aether-ui="model-picker-search"] input.aether-input:focus-visible {
  outline: none !important; box-shadow: none !important; border-color: var(--aether-ui-accent);
}
[data-aether-ui="model-picker-grid"] {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px; overflow: auto; padding: 2px;
}
@media (max-width: 540px) {
  [data-aether-ui="model-picker-grid"] { grid-template-columns: minmax(0, 1fr); }
}
[data-aether-ui="model-picker-family"] { display: grid; gap: 3px; align-content: start; min-inline-size: 0; }
[data-aether-ui="model-picker-family-title"] {
  display: flex; align-items: baseline; gap: 5px; padding-inline: 5px;
  color: var(--aether-ui-muted); font-size: 11px;
}
[data-aether-ui="model-picker-family-count"] { font-size: 10px; font-weight: normal; font-variant-numeric: tabular-nums; }
[data-aether-ui="model-picker"] button[data-model-card] {
  display: flex; align-items: center; justify-content: stretch;
  min-inline-size: 0; inline-size: 100%; min-block-size: 28px; padding: 4px 8px;
  border: 1px solid transparent; border-radius: 8px; background: transparent;
  transition: background 150ms ease, border-color 150ms ease;
}
[data-aether-ui="model-picker"] button[data-model-card]:enabled:not([data-loading]):hover {
  background: var(--aether-ui-track);
}
[data-aether-ui="model-picker"] button[data-model-card][aria-pressed="true"],
[data-aether-ui="model-picker"] button[data-model-card][aria-pressed="true"]:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-accent) 12%, transparent);
  border-color: color-mix(in srgb, var(--aether-ui-accent) 55%, transparent);
}
[data-aether-ui="model-picker"] button[data-model-card] > .aether-button-label {
  display: flex; align-items: center; justify-content: flex-start; inline-size: 100%; min-inline-size: 0;
}
[data-aether-ui="model-picker-card"] {
  display: flex; align-items: center; gap: 6px; flex: 1; inline-size: 100%; min-inline-size: 0; text-align: start;
}
[data-aether-ui="model-picker-model-name"] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
[data-model-card][aria-pressed="true"] [data-aether-ui="model-picker-model-name"] { font-weight: 600; }
[data-aether-ui="model-picker-active-dot"], [data-aether-ui="model-picker-quota-dot"] {
  box-sizing: border-box; flex: none; inline-size: 6px; block-size: 6px; border-radius: 50%;
}
[data-aether-ui="model-picker-active-dot"] { border: 1px solid var(--aether-ui-muted); }
[data-model-card][aria-pressed="true"] [data-aether-ui="model-picker-active-dot"] {
  background: var(--aether-ui-accent); border-color: var(--aether-ui-accent);
}
[data-aether-ui="model-picker-new"] {
  border-radius: 6px; padding: 1px 5px; color: light-dark(#46516a, #bdc8e2);
  background: light-dark(#647caa18, #9ab7ff20); font-size: 10px; flex: none;
}
[${triggerStyleAttr}="c3"] {
  display: inline-flex !important; align-items: center !important;
  padding: 3px 9px !important; min-block-size: 26px !important; border-radius: 7px !important;
  border: 1px solid var(--aether-ui-border, light-dark(#dfe5ef, #353d4e)) !important;
  background: color-mix(in srgb, var(--aether-ui-track, light-dark(#eef2f8, #232a3b)) 82%, transparent) !important;
  font-size: 0 !important; line-height: 1 !important;
  white-space: nowrap !important; flex-wrap: nowrap !important;
  transition: border-color 150ms ease, background 150ms ease !important;
}
[${triggerStyleAttr}="c3"]:hover {
  background: color-mix(in srgb, var(--aether-ui-track, light-dark(#eef2f8, #232a3b)) 100%, transparent) !important;
}
[${triggerStyleAttr}="c3"][${triggerOpenAttr}="true"] {
  border-color: var(--aether-ui-accent, light-dark(#6482f6, #9ab7ff)) !important;
  background: color-mix(in srgb, var(--aether-ui-accent, light-dark(#6482f6, #9ab7ff)) 12%, transparent) !important;
}
[${triggerStyleAttr}="c3"] > :not([data-aether-ui="model-picker-trigger-view"]) {
  display: none !important;
}
[data-aether-ui="model-picker-trigger-view"] {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 12px; line-height: 1.25; font-weight: 500;
  color: var(--aether-ui-fg, light-dark(#151926, #eef2fa));
  pointer-events: none; white-space: nowrap;
}
[data-aether-ui="model-picker-trigger-name"] {
  max-inline-size: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
[data-aether-ui="model-picker-trigger-sep"] {
  color: var(--aether-ui-muted, light-dark(#8892a8, #6e7a94));
}
[data-aether-ui="model-picker-effort-badge"] {
  display: inline-flex; align-items: center; white-space: nowrap; flex: none;
  pointer-events: none; font-size: 11px; font-weight: 600;
  color: var(--aether-ui-accent, light-dark(#5572ec, #8aa8ff));
}
[data-aether-ui="model-picker-trigger-chevron"] {
  display: inline-flex; align-items: center; font-size: 10px;
  color: var(--aether-ui-muted, light-dark(#8892a8, #6e7a94));
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
[${triggerStyleAttr}="c3"][${triggerOpenAttr}="true"] [data-aether-ui="model-picker-trigger-chevron"] {
  transform: rotate(180deg);
}
[data-aether-ui="model-picker-quota"] {
  display: inline-flex; align-items: center; gap: 5px; margin-inline-start: auto; flex: none;
  color: var(--picker-quota-text); font: 500 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
}
[data-aether-ui="model-picker-quota-dot"] { background: var(--picker-quota-color); }
[data-aether-ui="model-picker-effort"] {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center;
  gap: 0 8px; border-block-start: 1px solid var(--aether-ui-border); padding-block-start: 5px;
}
[data-aether-ui="model-picker-effort-title"] { font-size: 11px; white-space: nowrap; }
[data-aether-ui="model-picker-effort"] .aether-slider { min-inline-size: 0; margin-inline: max(0px, calc(7.142857% - 8px)); }
[data-aether-ui="model-picker-effort"] .aether-slider-track { block-size: 3px; }
[data-aether-ui="model-picker-effort"] .aether-slider-fill {
  background: linear-gradient(90deg, var(--aether-ui-info), var(--aether-ui-accent));
  transition: inline-size 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-aether-ui="model-picker-effort"] .aether-slider-thumb {
  inline-size: 13px; block-size: 13px;
  transition: inset-inline-start 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms ease, box-shadow 140ms ease;
}
[data-aether-ui="model-picker-effort"] .aether-slider[data-dragging="true"] .aether-slider-fill,
[data-aether-ui="model-picker-effort"] .aether-slider[data-dragging="true"] .aether-slider-thumb {
  transition-duration: 0ms;
}
[data-aether-ui="model-picker-effort"] .aether-slider-control:hover .aether-slider-thumb,
[data-aether-ui="model-picker-effort"] .aether-slider[data-dragging="true"] .aether-slider-thumb {
  transform: translate(-50%, -50%) scale(1.16);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--aether-ui-accent) 42%, transparent);
}
[data-aether-ui="model-picker-effort"] > .aether-button { border-radius: 6px; }
[data-aether-ui="model-picker-effort"] > .aether-button:enabled:not([data-loading]):hover {
  background: var(--aether-ui-track);
}
[data-aether-ui="model-picker-ticks"] { grid-column: 2; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
[data-aether-ui="model-picker-ticks"] .aether-button {
  min-inline-size: 0; min-block-size: 20px; padding: 0; font-size: 10px;
  transition: color 180ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
}
[data-aether-ui="model-picker-ticks"] [aria-pressed="true"] {
  color: var(--aether-ui-accent); font-weight: 700; transform: translateY(-0.5px);
}
[data-aether-ui="model-picker-ticks"] .aether-button:disabled { opacity: .34; }
@media (prefers-reduced-motion: reduce) {
  [data-aether-ui="model-picker-effort"] .aether-slider-fill,
  [data-aether-ui="model-picker-effort"] .aether-slider-thumb,
  [data-aether-ui="model-picker-ticks"] .aether-button,
  [data-aether-ui="model-picker"] button[data-model-card],
  [data-aether-ui="model-picker-trigger-chevron"] {
    transition: none !important;
  }
}
[data-aether-ui="model-picker-status"] { margin: 0; color: var(--aether-ui-muted); }
[data-aether-ui="model-picker-status"]:empty { display: none; }
[data-aether-ui="model-picker-switch-aether"] {
  position: fixed; z-index: 10001; pointer-events: auto;
  backdrop-filter: blur(12px);
  background: color-mix(in srgb, var(--aether-ui-popover) 94%, transparent);
}
`;

type HostOption = ReturnType<typeof readNativeModelOptions>[number];
type Card = ModelCard<HostOption>;
type EffortControl = NonNullable<ReturnType<typeof findNativeEffortControl>>;

function effortOf(card: Card | undefined) {
  return card && [...card.variants].find(([, option]) => option === card.activeVariant)?.[0];
}

function knownEffort(card: Card | undefined) {
  if (!card || (card.variants.size === 1 && !parseModelOption(card.activeVariant).effort))
    return undefined;
  return effortOf(card);
}

interface OptionShapeTrace {
  tag: string;
  role: string | null;
  hasChildButton: boolean;
  family: string;
  effort: string | null;
  isNew: boolean;
  filtered: boolean;
  selected: boolean;
  disabled: boolean;
}

interface OpenTrace {
  menuTag: string;
  menuRole: string | null;
  optionCount: number;
  cardCount: number;
  separateEffortCount: number;
  dismissedForFocusTrap: boolean;
  optionShapes: OptionShapeTrace[];
}

interface ApplyTrace {
  usedCached: boolean;
  reopened: boolean;
  foundLiveOption: boolean;
  result: 'ok' | 'unavailable' | 'effort-unavailable' | 'aborted';
}

const traces = new WeakMap<Document, { lastOpen?: OpenTrace; lastApply?: ApplyTrace }>();

export function getModelPickerDiagnostics(doc: Document) {
  const anchor = findModelSelectorTrigger(doc);
  const trace = traces.get(doc);
  const popup = anchor?.getAttribute('aria-haspopup');
  return {
    triggerFound: Boolean(anchor),
    triggerHasPopup: Boolean(popup && popup !== 'false'),
    triggerExpanded: anchor?.getAttribute('aria-expanded') === 'true',
    ...(trace?.lastOpen && { lastOpen: { ...trace.lastOpen } }),
    ...(trace?.lastApply && { lastApply: { ...trace.lastApply } }),
  };
}

export function createModelPicker(doc: Document): RendererModule {
  const win = doc.defaultView;
  let state: RendererState;
  let context: RendererContext | undefined;
  const trace: NonNullable<ReturnType<typeof traces.get>> = {};
  let mounted = false;
  let listeners: AbortController | undefined;
  let session: AbortController | undefined;
  let scopedStyle: HTMLStyleElement | undefined;
  let ownedKitStyle: HTMLStyleElement | undefined;
  let captureTimer: ReturnType<typeof setTimeout> | undefined;
  let triggerView: HTMLElement | undefined;
  let triggerNameEl: HTMLElement | undefined;
  let triggerSepEl: HTMLElement | undefined;
  let badge: HTMLElement | undefined;
  let triggerChevronEl: HTMLElement | undefined;
  let panel: HTMLElement | undefined;
  let trigger: HTMLElement | null = null;
  const masked = new Map<Element, string | null>();
  let effortToggle: HTMLElement | undefined;
  let effortMenu: HTMLElement | undefined;
  let synthetic = false;
  let preferred: EffortLevel | undefined;
  let effective: EffortLevel | undefined;
  let badgeTrigger: HTMLElement | null = null;
  let badgeModel: string | undefined;
  let repaint: (() => void) | undefined;
  let hostObserver: MutationObserver | undefined;
  let activeMode: boolean | undefined;
  let pendingMode: { enhanced: boolean } | undefined;
  let nativeAnchor: HTMLElement | null = null;
  let switchRoot: HTMLElement | undefined;
  let switchButton: HTMLElement | undefined;

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, label?: string) {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', `model-picker-${name}`);
    if (label !== undefined) node.textContent = label;
    return node;
  }

  function mask(menu: Element) {
    if (masked.has(menu)) return;
    masked.set(menu, menu.getAttribute(hiddenMenu));
    menu.setAttribute(hiddenMenu, '');
  }

  function unmask(menu: Element) {
    if (!masked.has(menu)) return;
    const previous = masked.get(menu);
    if (previous == null) menu.removeAttribute(hiddenMenu);
    else menu.setAttribute(hiddenMenu, previous);
    masked.delete(menu);
  }

  function reveal() {
    for (const menu of masked.keys()) unmask(menu);
  }

  function invoke(node: HTMLElement, action: () => void) {
    if (!node.isConnected) return;
    synthetic = true;
    try {
      action();
    } finally {
      synthetic = false;
    }
  }

  function activate(
    node: HTMLElement,
    {
      pointerOnly = false,
      skipClick,
    }: {
      pointerOnly?: boolean;
      skipClick?: () => boolean;
    } = {},
  ) {
    invoke(node, () => {
      const Pointer = win?.PointerEvent;
      const Mouse = win?.MouseEvent;
      if (typeof Pointer !== 'function' || typeof Mouse !== 'function') {
        node.click();
        return;
      }
      const mouse = { bubbles: true, cancelable: true, composed: true, button: 0 };
      const pointer = { ...mouse, pointerId: 1, pointerType: 'mouse', isPrimary: true };
      node.dispatchEvent(new Pointer('pointerdown', { ...pointer, buttons: 1 }));
      if (pointerOnly || !node.isConnected) return;
      node.dispatchEvent(new Mouse('mousedown', { ...mouse, buttons: 1 }));
      if (!node.isConnected) return;
      node.dispatchEvent(new Pointer('pointerup', pointer));
      if (!node.isConnected) return;
      node.dispatchEvent(new Mouse('mouseup', mouse));
      if (!node.isConnected || skipClick?.()) return;
      node.dispatchEvent(new Mouse('click', mouse));
    });
  }

  function toggleNative(node: HTMLElement) {
    if (node.getAttribute('aria-haspopup') === 'menu') activate(node, { pointerOnly: true });
    else invoke(node, () => node.click());
  }

  async function reopenNativeMenu(
    anchor: HTMLElement,
    signal: AbortSignal,
    { maskMenu = true }: { maskMenu?: boolean } = {},
  ) {
    const resolveAnchor = () => (anchor.isConnected ? anchor : findModelSelectorTrigger(doc));
    const find = () => {
      const target = resolveAnchor();
      if (!target) return undefined;
      const menu = findNativeModelMenu(doc, target);
      if (menu && maskMenu) mask(menu);
      return menu ?? undefined;
    };
    const existing = find();
    if (existing || signal.aborted) return existing;
    const target = resolveAnchor();
    if (!target) return undefined;
    if (maskMenu) startCapturing();
    try {
      const popup = target.getAttribute('aria-haspopup');
      if (
        (popup === 'menu' || popup === 'listbox') &&
        typeof win?.PointerEvent === 'function' &&
        typeof win?.MouseEvent === 'function'
      ) {
        if (popup === 'menu') {
          activate(target, { pointerOnly: true });
          const byPointer = await waitFor(find, signal, 100);
          if (byPointer || signal.aborted) return byPointer;
        }
        activate(target, { skipClick: () => Boolean(find()) });
        const menu = await waitFor(find, signal, 80);
        if (menu || signal.aborted) return menu;
      }
      const afterPointer = find();
      if (afterPointer || signal.aborted) return afterPointer;
      invoke(target, () => target.click());
      const clicked = await waitFor(find, signal, 80);
      const Key = win?.KeyboardEvent;
      if (clicked || signal.aborted || typeof Key !== 'function') return clicked;
      for (const key of ['ArrowDown', 'Enter']) {
        const menu = find();
        if (menu || signal.aborted) return menu;
        invoke(target, () =>
          target.dispatchEvent(new Key('keydown', { key, bubbles: true, cancelable: true })),
        );
        const opened = await waitFor(find, signal, 80);
        if (opened) return opened;
      }
      return await waitFor(find, signal, 120);
    } finally {
      if (maskMenu) stopCapturing();
    }
  }

  function dismissNative(anchor: HTMLElement) {
    const menu = findNativeModelMenu(doc, anchor);
    if (!menu || !masked.has(menu)) return;
    const Key = win?.KeyboardEvent;
    if (typeof Key === 'function') {
      menu.dispatchEvent(new Key('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }
    if (findNativeModelMenu(doc, anchor) === menu && anchor.isConnected) toggleNative(anchor);
  }

  function closeEffortMenu() {
    const control = effortToggle;
    const menu = effortMenu;
    effortToggle = undefined;
    effortMenu = undefined;
    if (
      control?.isConnected &&
      (control.getAttribute('aria-expanded') === 'true' ||
        (control.getAttribute('aria-expanded') !== 'false' && menu?.isConnected))
    )
      toggleNative(control);
    if (menu) unmask(menu);
  }

  function readEffortMenu(anchor: HTMLElement, control: HTMLElement, signal: AbortSignal) {
    effortToggle = control;
    if (control.getAttribute('aria-expanded') !== 'true') toggleNative(control);
    return waitFor(() => {
      const found = findNativeEffortControl(doc, findNativeModelMenu(doc, anchor));
      if (found && found.container !== control && !found.container.contains(anchor)) {
        effortMenu = found.container;
        mask(found.container);
      }
      return found?.options.length ? found : undefined;
    }, signal);
  }

  function startCapturing() {
    clearTimeout(captureTimer);
    doc.documentElement?.setAttribute(capturingAttr, '');
    captureTimer = setTimeout(stopCapturing, 400);
  }

  function stopCapturing() {
    clearTimeout(captureTimer);
    captureTimer = undefined;
    doc.documentElement?.removeAttribute(capturingAttr);
  }

  function ensureKit() {
    if (doc.querySelector('style[data-aether-ui="ui-kit-style"]')) return;
    ownedKitStyle = ensureUiKitStyle(doc);
  }

  function releaseKit() {
    if (panel || switchRoot) return;
    if (
      ownedKitStyle &&
      !doc.querySelector(
        'style[data-aether-ui="telemetry-styles"], style[data-aether-ui="settings-trigger-style"], style[data-aether-ui="partition-styles"], style[data-aether-ui="session-actions-style"], .aether-toast-stack',
      )
    )
      ownedKitStyle.remove();
    ownedKitStyle = undefined;
  }

  function close({ focus = false, native = false }: { focus?: boolean; native?: boolean } = {}) {
    stopCapturing();
    const anchor = trigger;
    anchor?.removeAttribute(triggerOpenAttr);
    session?.abort();
    session = undefined;
    repaint = undefined;
    panel?.remove();
    panel = undefined;
    trigger = null;
    closeEffortMenu();
    if (!native && anchor) dismissNative(anchor);
    reveal();
    releaseKit();

    if (focus && anchor?.isConnected) anchor.focus();
  }

  function position() {
    if (!panel || !trigger || !win) return;
    if (!trigger.isConnected) {
      close();
      return;
    }
    const anchor = trigger.getBoundingClientRect();
    const rect = panel.getBoundingClientRect();
    const above = anchor.top - 7;
    const height = Math.min(rect.height, win.innerHeight - 16);
    panel.style.left = `${Math.max(8, Math.min(anchor.left, win.innerWidth - rect.width - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(above - height, win.innerHeight - height - 8))}px`;
  }

  function removeTriggerView() {
    triggerView?.remove();
    triggerView = undefined;
    triggerNameEl = undefined;
    triggerSepEl = undefined;
    badge = undefined;
    triggerChevronEl = undefined;
  }

  function updateBadge(
    anchor: HTMLElement,
    effort: EffortLevel | undefined,
    overrideName?: string,
  ) {
    if (badgeTrigger && badgeTrigger !== anchor) {
      badgeTrigger.removeAttribute(triggerStyleAttr);
      badgeTrigger.removeAttribute(triggerOpenAttr);
    }
    effective = effort;
    badgeTrigger = anchor;
    badgeModel = readModelTriggerLabel(anchor);
    if (anchor.getAttribute(triggerStyleAttr) !== 'c3') anchor.setAttribute(triggerStyleAttr, 'c3');
    const parsedHost = parseModelOption({ id: '', label: badgeModel });
    const displayName = overrideName || parsedHost.baseName || badgeModel;
    const displayEffort = effort ?? parsedHost.effort;
    if (!triggerView) {
      triggerView = element('span', 'trigger-view');
      triggerView.className = 'aether-ui';
      triggerNameEl = element('span', 'trigger-name');
      triggerChevronEl = element('span', 'trigger-chevron', '▾');
      triggerChevronEl.setAttribute('aria-hidden', 'true');
      triggerView.append(triggerNameEl, triggerChevronEl);
    }
    if (triggerNameEl && triggerNameEl.textContent !== displayName) {
      triggerNameEl.textContent = displayName;
    }
    if (displayEffort) {
      triggerSepEl ??= element('span', 'trigger-sep', '·');
      triggerSepEl.setAttribute('aria-hidden', 'true');
      badge ??= element('span', 'effort-badge');
      const text = EFFORT_BADGES[displayEffort];
      if (badge.textContent !== text) badge.textContent = text;
      badge.setAttribute('aria-label', `思考强度：${EFFORT_LABELS[displayEffort]}`);
      if (triggerChevronEl) {
        if (triggerSepEl.parentElement !== triggerView)
          triggerView.insertBefore(triggerSepEl, triggerChevronEl);
        if (badge.parentElement !== triggerView) triggerView.insertBefore(badge, triggerChevronEl);
      }
    } else {
      triggerSepEl?.remove();
      triggerSepEl = undefined;
      badge?.remove();
      badge = undefined;
    }
    if (triggerView.parentElement !== anchor) anchor.append(triggerView);
  }

  function syncBadge() {
    const anchor = findModelSelectorTrigger(doc);
    if (!anchor) {
      removeTriggerView();
      badgeTrigger?.removeAttribute(triggerStyleAttr);
      badgeTrigger?.removeAttribute(triggerOpenAttr);
      badgeTrigger = null;
      effective = undefined;
      return;
    }
    const separate = findNativeEffortControl(doc);
    const option = separate?.options.find((entry) => entry.selected);
    const label = readModelTriggerLabel(anchor);
    const explicit =
      (option && normalizeEffort(option.label)) ||
      (separate && normalizeEffort(separate.element.textContent ?? '')) ||
      parseModelOption({ id: '', label }).effort;
    if (
      explicit ||
      badgeTrigger !== anchor ||
      badgeModel !== label ||
      triggerView?.parentElement !== anchor
    )
      updateBadge(anchor, explicit ?? effective);
    else if (anchor.getAttribute(triggerStyleAttr) !== 'c3')
      anchor.setAttribute(triggerStyleAttr, 'c3');
  }

  function read(options: HostOption[], separate: EffortControl | null) {
    return groupModelOptions(
      options.filter(({ element: node }) => {
        if (!separate) return true;
        return (
          node !== separate.element &&
          !separate.container.contains(node) &&
          !separate.element.contains(node)
        );
      }),
    );
  }

  function open(anchor: HTMLElement, initialMenu: HTMLElement, signal: AbortSignal) {
    if (signal.aborted) return;
    let separate = findNativeEffortControl(doc, initialMenu);
    const options = readNativeModelOptions(initialMenu);
    const groups = read(options, separate);
    if (!groups.length) return;
    mask(initialMenu);
    stopCapturing();
    const hostLabel = readModelTriggerLabel(anchor);
    const hostModel = parseModelOption({ id: '', label: hostLabel });
    const hostName = hostModel.baseName.toLowerCase();
    const cards = groups.flatMap((group) => group.cards);
    const opened: OpenTrace = {
      menuTag: initialMenu.localName,
      menuRole: initialMenu.getAttribute('role'),
      optionCount: options.length,
      cardCount: cards.length,
      separateEffortCount: separate?.options.length ?? 0,
      dismissedForFocusTrap: false,
      optionShapes: options.slice(0, 16).map((opt) => {
        const parsed = parseModelOption(opt);
        return {
          tag: opt.element.localName,
          role: opt.element.getAttribute('role'),
          hasChildButton: Boolean(opt.element.querySelector('button')),
          family: parsed.family,
          effort: parsed.effort ?? null,
          isNew: parsed.isNew,
          filtered: isNonModelAction(opt.label) || Boolean(normalizeEffort(opt.label)),
          selected: Boolean(opt.selected),
          disabled: Boolean(opt.disabled),
        };
      }),
    };
    trace.lastOpen = opened;
    let current =
      cards.find(({ selected }) => selected) ??
      cards.find(({ baseName }) => baseName.toLowerCase() === hostName);
    if (!current && hostName) {
      const matches = cards.filter(({ baseName }) => baseName.toLowerCase().includes(hostName));
      if (matches.length === 1) current = matches[0];
    }
    const separateEffort = () => separate?.options.find(({ selected }) => selected);
    const selected = separateEffort();
    const initialEffort =
      (selected && normalizeEffort(selected.label)) ??
      hostModel.effort ??
      knownEffort(current) ??
      (badgeTrigger === anchor && badgeModel === hostLabel ? effective : undefined);
    updateBadge(anchor, initialEffort, current?.baseName);
    preferred ??= initialEffort;
    let confirmed: {
      card: Card | undefined;
      effective: EffortLevel | undefined;
      preferred: EffortLevel | undefined;
    } = {
      card: current,
      effective,
      preferred,
    };
    let applying = false;
    let discoveringEffort = false;
    let pendingApply:
      { card: Card; desired: EffortLevel; sliderChange: boolean; confirm: boolean } | undefined;
    let cursor: [number, number] | undefined;
    let matrix: { card: Card; button: HTMLElement }[][] = [];

    const submenuOptions = new Map<string, Map<EffortLevel, HostOption>>();
    const activeSubmenuEffort = (card: Card) => submenuOptions.get(card.baseName);
    let activeSubmenuTrigger: HTMLElement | undefined;

    const isSubmenuOpenFor = (itemElement: HTMLElement) =>
      itemElement.getAttribute('data-state') === 'open' ||
      itemElement.getAttribute('aria-expanded') === 'true';

    function hoverSubmenuTrigger(itemElement: HTMLElement) {
      synthetic = true;
      try {
        const Pointer = win?.PointerEvent;
        if (typeof Pointer === 'function') {
          itemElement.dispatchEvent(
            new Pointer('pointermove', { bubbles: true, pointerId: 1, pointerType: 'mouse' }),
          );
          itemElement.dispatchEvent(
            new Pointer('pointerenter', { bubbles: false, pointerId: 1, pointerType: 'mouse' }),
          );
        }
        const Mouse = win?.MouseEvent;
        if (typeof Mouse === 'function') {
          itemElement.dispatchEvent(new Mouse('mouseover', { bubbles: true }));
          itemElement.dispatchEvent(new Mouse('mouseenter', { bubbles: false }));
        } else {
          itemElement.dispatchEvent(new Event('mouseover', { bubbles: true }));
          itemElement.dispatchEvent(new Event('mouseenter', { bubbles: false }));
        }
      } finally {
        synthetic = false;
      }
    }

    async function openEffortSubmenu(itemElement: HTMLElement, parentMenu: HTMLElement) {
      if (!itemElement.isConnected || signal.aborted) return null;
      const existing = findNativeEffortSubmenu(doc, parentMenu);
      if (
        existing &&
        (isSubmenuOpenFor(itemElement) ||
          (activeSubmenuTrigger === itemElement && existing.container.isConnected))
      ) {
        mask(existing.container);
        activeSubmenuTrigger = itemElement;
        return existing;
      }
      const prevContainer =
        existing && activeSubmenuTrigger && activeSubmenuTrigger !== itemElement
          ? existing.container
          : undefined;
      const probe = () => {
        const candidate = findNativeEffortSubmenu(doc, parentMenu);
        if (!candidate) return undefined;
        if (
          prevContainer &&
          candidate.container === prevContainer &&
          !isSubmenuOpenFor(itemElement)
        )
          return undefined;
        return candidate;
      };
      startCapturing();
      try {
        hoverSubmenuTrigger(itemElement);
        let found = await waitFor(probe, signal, 140);
        if (!found && !signal.aborted && itemElement.isConnected) {
          const Key = win?.KeyboardEvent;
          if (typeof Key === 'function') {
            synthetic = true;
            try {
              itemElement.focus();
              itemElement.dispatchEvent(
                new Key('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
              );
            } finally {
              synthetic = false;
            }
            found = await waitFor(probe, signal, 150);
          }
        }
        if (found) {
          mask(found.container);
          activeSubmenuTrigger = itemElement;
        }
        return found ?? null;
      } finally {
        stopCapturing();
      }
    }

    function storeSubmenu(card: Card, optionsList: HostOption[]) {
      const map = new Map<EffortLevel, HostOption>();
      for (const opt of optionsList) {
        const level = normalizeEffort(opt.label);
        if (level) map.set(level, opt);
      }
      if (map.size >= 2) submenuOptions.set(card.baseName, map);
      return map;
    }

    anchor.setAttribute(triggerOpenAttr, 'true');
    const root = element('section', 'panel');
    root.setAttribute('data-aether-ui', 'model-picker');
    root.className = 'aether-ui';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', '模型选择器');
    panel = root;
    ensureKit();
    const top = element('div', 'search');
    const grid = element('div', 'grid');
    const effortBar = element('section', 'effort');
    const ticks = element('div', 'ticks');
    const status = element('p', 'status');
    status.setAttribute('role', 'status');

    const input = createInput(doc, {
      ariaLabel: '搜索模型',
      placeholder: '搜索模型或家族（如 helium / claude / gpt）…',
      signal,
      onChange: () => {
        cursor = undefined;
        renderCards();
      },
    });
    const clear = createButton(doc, {
      label: '清空',
      ariaLabel: '清空搜索',
      variant: 'ghost',
      size: 'sm',
      signal,
      onClick() {
        input.setValue('');
        cursor = undefined;
        renderCards();
        input.element.focus();
      },
    });
    top.append(input.element, clear.element);

    const slider = createSlider(doc, {
      ariaLabel: effortTitle,
      min: 0,
      max: EFFORT_LEVELS.length - 1,
      signal,
      formatValue: (value) => EFFORT_LABELS[EFFORT_LEVELS[value] ?? 'auto'],
      onChange(value) {
        const desired = EFFORT_LEVELS[value];
        if (!desired || !current) return;
        const resolved = resolveEffortForModel(effortCard(current), desired);
        if (resolved) {
          slider.setValue(EFFORT_LEVELS.indexOf(resolved.effort));
          changeEffort(resolved.effort);
        }
      },
    });
    slider.element.querySelector('.aether-slider-value')?.remove();
    const rangeInput = slider.element.querySelector('input[type="range"]');
    if (rangeInput && win) {
      let pointerActive = false;
      const endDrag = () => {
        pointerActive = false;
        slider.element.removeAttribute('data-dragging');
      };
      rangeInput.addEventListener(
        'pointerdown',
        () => {
          pointerActive = true;
        },
        { signal },
      );
      rangeInput.addEventListener(
        'pointermove',
        () => {
          if (pointerActive) slider.element.setAttribute('data-dragging', 'true');
        },
        { signal },
      );
      win.addEventListener('pointerup', endDrag, { signal });
      win.addEventListener('pointercancel', endDrag, { signal });
    }
    const choices = EFFORT_LEVELS.map((effort) =>
      createButton(doc, {
        label: EFFORT_BADGES[effort],
        variant: 'ghost',
        size: 'sm',
        signal,
        onClick: () => changeEffort(effort),
      }),
    );
    ticks.append(...choices.map(({ element: button }) => button));
    const native = createButton(doc, {
      label: '原生菜单',
      variant: 'ghost',
      size: 'sm',
      signal,
      onClick: () => switchMode(false, anchor),
    });
    effortBar.append(
      element('strong', 'effort-title', effortTitle),
      slider.element,
      native.element,
      ticks,
    );
    root.append(top, grid, effortBar, status);
    (doc.body ?? doc.documentElement).append(root);

    function effortCard(card: Card): Card {
      const subMap = activeSubmenuEffort(card);
      if (subMap?.size) return { ...card, variants: subMap };
      // An explicit effort menu applies to plain models. Flattened effort variants remain authoritative.
      if (
        !separate?.options.length ||
        card.variants.size !== 1 ||
        parseModelOption(card.activeVariant).effort
      )
        return card;
      const variants = new Map<EffortLevel, HostOption>();
      for (const option of separate.options) {
        const level = normalizeEffort(option.label);
        if (level) variants.set(level, option);
      }
      return { ...card, variants };
    }

    function renderEffort() {
      const card = current && effortCard(current);
      slider.setDisabled(
        !card || [...card.variants.values()].filter((option) => !option.disabled).length < 2,
      );
      const levelInUse = effective ?? effortOf(current) ?? 'auto';
      slider.setValue(EFFORT_LEVELS.indexOf(levelInUse));
      for (const [index, level] of EFFORT_LEVELS.entries()) {
        const option = card?.variants.get(level);
        choices[index]?.setDisabled(!option || !!option.disabled);
        choices[index]?.element.setAttribute('aria-pressed', String(levelInUse === level));
      }
    }

    function renderCards() {
      const focusedName = matrix.flat().find(({ button }) => button === doc.activeElement)
        ?.card.baseName;
      const filtered = filterModelGroups(groups, input.getValue());
      clear.element.hidden = !input.getValue();
      const flags = state.config.telemetry;
      const colors = resolveQuotaColorMap(flags.quotaColors);
      const columns: HTMLElement[] = [];
      matrix = filtered
        .map(({ family, cards }) => {
          const column = element('section', 'family');
          column.setAttribute('data-family', family);
          const heading = element('strong', 'family-title', FAMILY_LABELS[family]);
          heading.append(element('span', 'family-count', String(cards.length)));
          column.append(heading);
          columns.push(column);
          return cards
            .map((card) => {
              const active = current?.baseName === card.baseName;
              const content = element('span', 'card');
              const marker = element('span', 'active-dot');
              marker.setAttribute('aria-hidden', 'true');
              content.append(marker, element('span', 'model-name', card.baseName));
              if (card.isNew) content.append(element('span', 'new', 'New'));
              const quota = state.quota && matchQuotaGroupForModel(card, state.quota.groups);
              if (quota) {
                const { fraction } = quota;
                const tone = resolveQuotaTone(fraction, flags.quotaThresholds);
                const percent = Math.round(fraction * 100);
                const meter = element('span', 'quota', `${percent}%`);
                const color =
                  flags.indicatorTone === 'muted'
                    ? 'var(--aether-ui-muted)'
                    : (colors[tone] ?? quotaColors[tone]);
                meter.setAttribute('data-tone', flags.indicatorTone === 'muted' ? 'muted' : tone);
                meter.style.setProperty('--picker-quota-color', color);
                meter.style.setProperty(
                  '--picker-quota-text',
                  `color-mix(in srgb, ${color} 55%, var(--aether-ui-fg))`,
                );
                meter.prepend(element('span', 'quota-dot'));
                content.append(meter);
              }
              const button = createButton(doc, {
                icon: content,
                variant: 'ghost',
                size: 'sm',
                disabled: card.disabled,
                ariaLabel: card.baseName,
                signal,
                onClick: () => {
                  void apply(card, preferred ?? effective ?? 'auto', false);
                },
              }).element;
              const summary = [
                ...(card.isNew ? ['New'] : []),
                ...(quota ? [`剩余配额 ${Math.round(quota.fraction * 100)}%`] : []),
              ];
              if (summary.length) button.setAttribute('aria-description', summary.join('，'));
              button.setAttribute('data-model-card', '');
              button.setAttribute('aria-pressed', String(active));
              column.append(button);
              return { card, button };
            })
            .filter(({ card }) => !card.disabled);
        })
        .filter((column) => column.length);
      grid.replaceChildren(
        ...(columns.length ? columns : [element('p', 'empty', '未找到匹配的模型')]),
      );
      if (focusedName) {
        const focused = matrix.flat().find(({ card }) => card.baseName === focusedName);
        (focused?.button ?? input.element).focus();
      }
      position();
    }

    function freshOption(card: Card, effort: EffortLevel, anyEffort = false) {
      const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
      if (!liveAnchor) return undefined;
      const menu = findNativeModelMenu(doc, liveAnchor);
      if (!menu) return undefined;
      mask(menu);
      const liveEffort = findNativeEffortControl(doc, menu);
      separate = liveEffort ?? separate;
      const options = readNativeModelOptions(menu);
      const matchedCard = read(options, liveEffort)
        .flatMap(({ cards }) => cards)
        .find(({ baseName }) => baseName === card.baseName);
      const grouped = matchedCard?.variants.get(effort);
      if (grouped && !grouped.disabled) return grouped;
      if (anyEffort && matchedCard) {
        if (!matchedCard.activeVariant.disabled) return matchedCard.activeVariant;
        const firstEnabled = [...matchedCard.variants.values()].find((option) => !option.disabled);
        if (firstEnabled) return firstEnabled;
      }
      const target = card.variants.get(effort);
      if (!target) return undefined;
      const normalize = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
      const label = normalize(target.label);
      return (
        options.find((option) => !option.disabled && option.id === target.id) ??
        options.find((option) => !option.disabled && normalize(option.label) === label)
      );
    }

    async function getLiveOption(
      card: Card,
      effort: EffortLevel,
      attempt: ApplyTrace,
      anyEffort = false,
    ) {
      const cached = card.variants.get(effort);
      if (cached?.element.isConnected && !cached.disabled) {
        attempt.usedCached = true;
        return cached;
      }
      const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
      if (!liveAnchor) return undefined;
      if (!findNativeModelMenu(doc, liveAnchor)) {
        attempt.reopened = true;
        if (!(await reopenNativeMenu(liveAnchor, signal))) return undefined;
      }
      return waitFor(() => freshOption(card, effort, anyEffort), signal);
    }

    function optimisticPreview(
      card: Card,
      desired: EffortLevel,
      resolvedEffort: EffortLevel,
      sliderChange: boolean,
    ) {
      current = card;
      effective = resolvedEffort;
      if (sliderChange) preferred = desired;
      const liveAnchor = anchor.isConnected ? anchor : (findModelSelectorTrigger(doc) ?? anchor);
      const usesSubmenu = Boolean(activeSubmenuEffort(card)?.size);
      const optimisticEffort =
        usesSubmenu || resolvedEffort !== 'auto' ? resolvedEffort : knownEffort(card);
      updateBadge(liveAnchor, optimisticEffort, card.baseName);
      renderEffort();
      if (!sliderChange) renderCards();
    }

    async function apply(card: Card, desired: EffortLevel, sliderChange: boolean, confirm = false) {
      if (signal.aborted) return;
      const resolved = resolveEffortForModel(effortCard(card), desired);
      if (!resolved) return;
      if (applying || discoveringEffort) {
        pendingApply = { card, desired, sliderChange, confirm };
        optimisticPreview(card, desired, resolved.effort, sliderChange);
        return;
      }
      const attempt: ApplyTrace = {
        usedCached: false,
        reopened: false,
        foundLiveOption: false,
        result: 'aborted',
      };
      trace.lastApply = attempt;
      applying = true;
      status.textContent = '';
      const prevHostModelName = confirmed.card?.baseName;
      optimisticPreview(card, desired, resolved.effort, sliderChange);
      const usesSubmenu = Boolean(activeSubmenuEffort(card)?.size);
      const usesSeparate = !usesSubmenu && ![...card.variants.values()].includes(resolved.variant);
      let appliedEffort: EffortLevel = resolved.effort;
      let appliedMapped = resolved.mapped;
      try {
        if (usesSubmenu || (!usesSeparate && card.variants.size === 1)) {
          const baseEffort = effortOf(card) ?? 'auto';
          const modelOpt = await getLiveOption(card, baseEffort, attempt, true);
          if (signal.aborted) return;
          if (!modelOpt?.element.isConnected || modelOpt.disabled) {
            attempt.result = 'unavailable';
            throw new Error('模型选项不可用');
          }
          attempt.foundLiveOption = true;
          const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
          const liveMenu = liveAnchor ? findNativeModelMenu(doc, liveAnchor) : null;
          const sub =
            liveMenu &&
            (modelOpt.element.getAttribute('role') === 'menuitem' ||
              modelOpt.element.getAttribute('aria-haspopup') === 'menu')
              ? await openEffortSubmenu(modelOpt.element, liveMenu)
              : null;
          if (signal.aborted) return;
          if (sub && sub.options.length >= 2) {
            const subMap = storeSubmenu(card, sub.options);
            const subResolved = resolveEffortForModel({ ...card, variants: subMap }, desired);
            if (!subResolved || !subResolved.variant.element.isConnected) {
              attempt.result = 'effort-unavailable';
              throw new Error('思考档位不可用');
            }
            appliedEffort = subResolved.effort;
            appliedMapped = subResolved.mapped;
            if (
              !isNativeModelOptionSelected(subResolved.variant.element) ||
              prevHostModelName !== card.baseName
            ) {
              activate(subResolved.variant.element);
            }
          } else {
            if (!isNativeModelOptionSelected(modelOpt.element)) activate(modelOpt.element);
          }
        } else if (!usesSeparate || prevHostModelName !== card.baseName) {
          const baseEffort = usesSeparate ? (effortOf(card) ?? 'auto') : resolved.effort;
          const option = await getLiveOption(card, baseEffort, attempt);
          if (signal.aborted) return;
          if (!option?.element.isConnected || option.disabled) {
            attempt.result = 'unavailable';
            throw new Error('模型选项不可用');
          }
          attempt.foundLiveOption = true;
          if (!isNativeModelOptionSelected(option.element)) activate(option.element);
        }
        if (usesSeparate) {
          const getControl = () => findNativeEffortControl(doc, findNativeModelMenu(doc, anchor));
          const findLevel = (control: EffortControl | null | undefined) =>
            control?.options.find(
              (option) => normalizeEffort(option.label) === resolved.effort && !option.disabled,
            );
          let control = getControl();
          if (!control && !findNativeModelMenu(doc, anchor)) {
            attempt.reopened = true;
            await reopenNativeMenu(anchor, signal);
            control =
              (await waitFor(() => {
                const menu = findNativeModelMenu(doc, anchor);
                if (menu) mask(menu);
                return getControl() ?? undefined;
              }, signal)) ?? null;
          }
          if (signal.aborted) return;
          let option = findLevel(control);
          if (!option && control?.element.isConnected) {
            control = (await readEffortMenu(anchor, control.element, signal)) ?? control;
            option = findLevel(control);
          }
          if (signal.aborted) return;
          if (!option?.element.isConnected) {
            attempt.result = 'effort-unavailable';
            throw new Error('思考档位不可用');
          }
          attempt.foundLiveOption = true;
          if (!isNativeModelOptionSelected(option.element)) activate(option.element);
          separate = control ?? separate;
          closeEffortMenu();
        }
        const finalEffort =
          usesSubmenu || usesSeparate || appliedEffort !== 'auto'
            ? appliedEffort
            : knownEffort(card);
        confirmed = {
          card,
          effective: finalEffort,
          preferred: sliderChange ? desired : confirmed.preferred,
        };
        attempt.result = 'ok';
        if (!pendingApply) {
          current = card;
          const liveAnchor = anchor.isConnected
            ? anchor
            : (findModelSelectorTrigger(doc) ?? anchor);
          updateBadge(liveAnchor, finalEffort, card.baseName);
          renderEffort();
          status.textContent = appliedMapped
            ? `该模型不支持 ${EFFORT_LABELS[desired]}，已自动对齐为 ${EFFORT_LABELS[appliedEffort]}`
            : '';
          if (confirm) close({ focus: true });
        }
      } catch (error) {
        if (!signal.aborted) {
          if (attempt.result === 'aborted') attempt.result = 'unavailable';
          closeEffortMenu();
          reveal();
          if (!pendingApply) {
            current = confirmed.card;
            effective = confirmed.effective;
            preferred = confirmed.preferred;
            const liveAnchor = anchor.isConnected
              ? anchor
              : (findModelSelectorTrigger(doc) ?? anchor);
            updateBadge(liveAnchor, confirmed.effective, confirmed.card?.baseName);
            renderCards();
            renderEffort();
            status.textContent = error instanceof Error ? error.message : '无法应用所选档位';
          }
        }
      } finally {
        applying = false;
        if (pendingApply && !signal.aborted) {
          const next = pendingApply;
          pendingApply = undefined;
          void apply(next.card, next.desired, next.sliderChange, next.confirm);
        }
      }
    }

    function changeEffort(effort: EffortLevel) {
      if (!current) return;
      if (applying || discoveringEffort || effort !== effective || effort !== preferred)
        void apply(current, effort, true);
    }

    function navigate(key: string) {
      const focused = matrix
        .flatMap((col, x) => col.map(({ card, button }, y) => ({ x, y, card, button })))
        .find(({ button }) => button === doc.activeElement);
      let [x, y] = focused ? [focused.x, focused.y] : (cursor ?? [0, -1]);
      if (key === 'ArrowLeft') x--;
      if (key === 'ArrowRight') x++;
      x = Math.max(0, Math.min(matrix.length - 1, x));
      if (key === 'ArrowUp') y--;
      if (key === 'ArrowDown') y++;
      y = Math.max(0, Math.min((matrix[x]?.length ?? 1) - 1, y));
      cursor = [x, y];
      matrix[x]?.[y]?.button.focus();
    }

    function onKey(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close({ focus: true });
        return;
      }
      const target = doc.activeElement;
      const item = matrix.flat().find(({ button }) => button === target);
      if (target !== input.element && !item && target !== anchor) return;
      if (event.key === 'Enter') {
        const entry = item ?? (cursor && matrix[cursor[0]]?.[cursor[1]]) ?? matrix[0]?.[0];
        if (entry) void apply(entry.card, preferred ?? effective ?? 'auto', false, true);
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key))
        navigate(event.key);
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    doc.addEventListener('keydown', onKey, { signal, capture: true });
    repaint = () => {
      renderCards();
      renderEffort();
    };
    repaint();
    input.element.focus();
    // A modal host menu can trap focus until it closes. Options are reacquired on commit.
    if (doc.activeElement !== input.element) {
      opened.dismissedForFocusTrap = true;
      dismissNative(anchor);
      reveal();
      input.element.focus();
    }
    if (
      separate &&
      !separate.options.length &&
      current &&
      effortCard(current) === current &&
      current.variants.size === 1 &&
      !parseModelOption(current.activeVariant).effort &&
      separate.element.matches("button, [role='button'], [aria-haspopup]") &&
      separate.element.getAttribute('aria-expanded') !== 'true'
    ) {
      const control = separate.element;
      discoveringEffort = true;
      void readEffortMenu(anchor, control, signal).then((found) => {
        if (signal.aborted) return;
        discoveringEffort = false;
        closeEffortMenu();
        if (!found) return;
        separate = found;
        opened.separateEffortCount = found.options.length;
        const active = found.options.find(({ selected }) => selected);
        const level = active && normalizeEffort(active.label);
        if (level && !applying && !pendingApply) {
          updateBadge(anchor, level, current?.baseName);
          if (preferred === initialEffort) preferred = level;
          confirmed = { card: current, effective: level, preferred };
        }
        renderEffort();
        if (pendingApply && !applying) {
          const next = pendingApply;
          pendingApply = undefined;
          void apply(next.card, next.desired, next.sliderChange, next.confirm);
        }
        if (doc.activeElement === control || found.container.contains(doc.activeElement))
          input.element.focus();
      });
    } else if (
      current &&
      !separate?.options.length &&
      current.variants.size === 1 &&
      initialMenu.isConnected &&
      (current.activeVariant.element.getAttribute('role') === 'menuitem' ||
        current.activeVariant.element.getAttribute('aria-haspopup') === 'menu')
    ) {
      const targetCard = current;
      void openEffortSubmenu(targetCard.activeVariant.element, initialMenu).then((found) => {
        if (signal.aborted || !found || found.options.length < 2) return;
        storeSubmenu(targetCard, found.options);
        const active = found.options.find(({ selected }) => selected);
        const level = active && normalizeEffort(active.label);
        if (level && current?.baseName === targetCard.baseName && !applying && !pendingApply) {
          updateBadge(anchor, level, targetCard.baseName);
          if (preferred === initialEffort) preferred = level;
          confirmed = { card: targetCard, effective: level, preferred };
        }
        renderEffort();
        if (pendingApply && !applying) {
          const next = pendingApply;
          pendingApply = undefined;
          void apply(next.card, next.desired, next.sliderChange, next.confirm);
        }
        if (
          found.container.contains(doc.activeElement) ||
          doc.activeElement === targetCard.activeVariant.element
        )
          input.element.focus();
      });
    }
  }

  function waitFor<T>(probe: () => T | undefined, signal: AbortSignal, timeout = 360) {
    if (signal.aborted) return Promise.resolve(undefined);
    const immediate = probe();
    if (immediate !== undefined) return Promise.resolve(immediate);
    return new Promise<T | undefined>((resolve) => {
      const deadline = Date.now() + timeout;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const Observer = win?.MutationObserver;
      const observer = Observer && new Observer(run);
      function finish(value?: T) {
        done = true;
        clearTimeout(timer);
        observer?.disconnect();
        signal.removeEventListener('abort', abort);
        resolve(value);
      }
      const abort = () => finish();
      function run() {
        if (done) return;
        clearTimeout(timer);
        const value = probe();
        const remaining = deadline - Date.now();
        if (value !== undefined || remaining <= 0) finish(value);
        else timer = setTimeout(run, Math.min(30, remaining));
      }
      observer?.observe(doc.body ?? doc.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          'aria-expanded',
          'aria-hidden',
          'aria-selected',
          'data-state',
          'hidden',
          'style',
          'class',
        ],
      });
      signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(run, Math.min(30, timeout));
    });
  }

  function click(event: MouseEvent) {
    if (synthetic) return;
    const anchor = findModelSelectorTrigger(doc);
    if (!anchor || !anchor.contains(event.target as Node)) return;
    if (event.shiftKey) {
      if (session) {
        close({ native: true });
        event.preventDefault();
        event.stopImmediatePropagation();
        if (listeners) void reopenNativeMenu(anchor, listeners.signal);
      }
      return;
    }
    if (session) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close({ focus: true });
      return;
    }
    startSession(anchor);
    if (findNativeModelMenu(doc, anchor)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function startSession(anchor: HTMLElement, openHost = false) {
    trigger = anchor;
    session = new AbortController();
    const { signal } = session;
    const initial = findNativeModelMenu(doc, anchor);
    if (initial) mask(initial);
    // When the host opens on click, the original event reaches its handlers before probing.
    queueMicrotask(async () => {
      if (signal.aborted) return;
      if (openHost) await reopenNativeMenu(anchor, signal);
      void waitFor(() => {
        const menu = findNativeModelMenu(doc, anchor);
        if (!menu) return undefined;
        mask(menu);
        return read(readNativeModelOptions(menu), findNativeEffortControl(doc, menu)).length
          ? menu
          : undefined;
      }, signal).then((menu) => {
        if (signal.aborted) return;
        if (menu) open(anchor, menu, signal);
        else {
          reveal();
          close();
        }
      });
    });
  }

  function outside(event: PointerEvent) {
    const target = event.target as Node;
    if (synthetic) return;
    if (!session) {
      if (
        !event.shiftKey &&
        event.button === 0 &&
        findModelSelectorTrigger(doc)?.contains(target)
      ) {
        startCapturing();
      }
      return;
    }
    if (trigger?.contains(target)) {
      if (!event.shiftKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    } else if (!panel?.contains(target)) close();
  }

  function blur(event: Event) {
    if (event.target !== win) return;
    close();
  }

  function visibility() {
    if (doc.hidden) close();
  }

  function removeNativeSwitch() {
    switchRoot?.remove();
    switchRoot = undefined;
    switchButton = undefined;
    releaseKit();
  }

  function syncNativeSwitch() {
    if (!win || activeMode !== false) return;
    const anchor = nativeAnchor?.isConnected ? nativeAnchor : findModelSelectorTrigger(doc);
    const menu = anchor && findNativeModelMenu(doc, anchor);
    const rect = menu?.getBoundingClientRect();
    if (
      !anchor ||
      anchor.getAttribute('aria-expanded') === 'false' ||
      !menu ||
      !rect ||
      !rect.width ||
      !rect.height ||
      doc.hidden ||
      rect.bottom <= 0 ||
      rect.top >= win.innerHeight ||
      rect.right <= 0 ||
      rect.left >= win.innerWidth ||
      menu.checkVisibility?.({ opacityProperty: true }) === false
    ) {
      removeNativeSwitch();
      return;
    }
    nativeAnchor = anchor;
    if (!switchButton) {
      const root = element('div', 'switch-root');
      root.className = 'aether-ui';
      ensureKit();
      root.append(element('style', 'style', css));
      const button = createButton(doc, {
        label: '切换 Aether 菜单',
        variant: 'ghost',
        size: 'sm',
        onClick: () => {
          if (findNativeModelMenu(doc, anchor)) switchMode(true, anchor);
          else removeNativeSwitch();
        },
      }).element;
      button.setAttribute('data-aether-ui', 'model-picker-switch-aether');
      // Keep pointer activation from dismissing modal host menus before click.
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      root.append(button);
      doc.body.append(root);
      switchRoot = root;
      switchButton = button;
    }
    const button = switchButton.getBoundingClientRect();
    const maxLeft = win.innerWidth - button.width - 8;
    const maxTop = win.innerHeight - button.height - 8;
    let x = rect.right - button.width;
    const aboveTop = rect.top - button.height - 6;
    let y = aboveTop >= 8 ? aboveTop : rect.bottom + 4;
    if (y > maxTop) {
      y = rect.bottom - button.height;
      if (rect.right + 4 <= maxLeft) x = rect.right + 4;
      else if (rect.left - button.width - 4 >= 8) x = rect.left - button.width - 4;
      else y = rect.top - button.height - 4;
    }
    const left = `${Math.max(8, Math.min(x, maxLeft))}px`;
    const top = `${Math.max(8, Math.min(y, maxTop))}px`;
    if (switchButton.style.left !== left) switchButton.style.left = left;
    if (switchButton.style.top !== top) switchButton.style.top = top;
  }

  function nativeTriggerActivity(event: Event) {
    const anchor = findModelSelectorTrigger(doc);
    if (!anchor?.contains(event.target as Node)) return;
    nativeAnchor = anchor;
    queueMicrotask(syncNativeSwitch);
  }

  function switchMode(enhanced: boolean, anchor: HTMLElement) {
    const request = { enhanced };
    pendingMode = request;
    const bridge = context?.bridge;
    if (!enhanced) close({ native: true });
    update(state);
    if (enhanced) startSession(anchor, true);
    else if (listeners) {
      nativeAnchor = anchor;
      void reopenNativeMenu(anchor, listeners.signal, { maskMenu: false }).then(syncNativeSwitch);
    }
    void bridge?.call('config:patch', { workflow: { modelPickerEnhanced: enhanced } }).then(
      () => {
        if (pendingMode === request && state.config.workflow.modelPickerEnhanced === enhanced)
          pendingMode = undefined;
      },
      () => {
        if (pendingMode !== request) return;
        pendingMode = undefined;
        update(state);
      },
    );
  }

  function stop() {
    close();
    listeners?.abort();
    listeners = undefined;
    hostObserver?.disconnect();
    hostObserver = undefined;
    removeNativeSwitch();
    nativeAnchor = null;
    activeMode = undefined;
    removeTriggerView();
    badgeTrigger?.removeAttribute(triggerStyleAttr);
    badgeTrigger?.removeAttribute(triggerOpenAttr);
    badgeTrigger = null;
    effective = undefined;
    preferred = undefined;
    scopedStyle?.remove();
    scopedStyle = undefined;
    releaseKit();
  }

  function update(next: RendererState) {
    const previous = state;
    state = next;
    if (
      previous?.config !== next.config &&
      pendingMode?.enhanced === next.config.workflow.modelPickerEnhanced
    )
      pendingMode = undefined;
    if (!mounted || !win || !next.config.enabled) {
      pendingMode = undefined;
      stop();
      return;
    }
    const enhanced = pendingMode?.enhanced ?? next.config.workflow.modelPickerEnhanced;
    if (listeners && activeMode === enhanced) {
      if (
        enhanced &&
        (previous?.quota !== next.quota || previous?.config.telemetry !== next.config.telemetry)
      )
        repaint?.();
      return;
    }
    stop();
    activeMode = enhanced;
    listeners = new AbortController();
    const { signal } = listeners;
    if (!enhanced) {
      doc.addEventListener('click', nativeTriggerActivity, {
        signal,
        capture: true,
        passive: true,
      });
      doc.addEventListener('pointerdown', nativeTriggerActivity, {
        signal,
        capture: true,
        passive: true,
      });
      doc.addEventListener('visibilitychange', syncNativeSwitch, { signal });
      win.addEventListener('resize', syncNativeSwitch, { signal });
      win.addEventListener('scroll', syncNativeSwitch, { signal, capture: true, passive: true });
      const Observer = win.MutationObserver;
      if (Observer) {
        hostObserver = new Observer((records) => {
          if (records.some(({ target }) => !(target as Element).closest?.('[data-aether-ui]')))
            syncNativeSwitch();
        });
        hostObserver.observe(doc.body ?? doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: [
            'aria-expanded',
            'aria-hidden',
            'aria-controls',
            'data-state',
            'hidden',
            'class',
            'style',
          ],
        });
      }
      syncNativeSwitch();
      return;
    }
    scopedStyle = element('style', 'style', css);
    (doc.head ?? doc.documentElement).append(scopedStyle);
    doc.addEventListener('click', click, { signal, capture: true });
    doc.addEventListener('pointerdown', outside, { signal, capture: true });
    doc.addEventListener('visibilitychange', visibility, { signal });
    win.addEventListener('blur', blur, { signal });
    win.addEventListener('resize', position, { signal });
    win.addEventListener('scroll', position, { signal, capture: true, passive: true });
    const Observer = doc.defaultView?.MutationObserver;
    if (Observer) {
      hostObserver = new Observer((records) => {
        if (panel && !trigger?.isConnected) close();
        if (
          !session &&
          records.some(
            ({ target }) =>
              !(target.nodeType === 1 ? (target as Element) : target.parentElement)?.closest(
                '[data-aether-ui]',
              ),
          )
        )
          syncBadge();
      });
      hostObserver.observe(doc.body ?? doc.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          'aria-label',
          'aria-selected',
          'aria-checked',
          'data-state',
          'hidden',
          'aria-hidden',
        ],
      });
    }
    syncBadge();
  }

  return {
    mount(next, nextContext) {
      traces.set(doc, trace);
      context = nextContext;
      mounted = true;
      update(next);
    },
    update,
    unmount() {
      mounted = false;
      context = undefined;
      pendingMode = undefined;
      stop();
      delete trace.lastOpen;
      delete trace.lastApply;
    },
  };
}
