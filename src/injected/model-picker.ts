import {
  EFFORT_BADGES,
  EFFORT_LABELS,
  EFFORT_LEVELS,
  FAMILY_LABELS,
  filterModelGroups,
  groupModelOptions,
  isNonModelAction,
  normalizeEffort,
  parseModelOption,
  resolveEffortForModel,
  resolveFamilyQuota,
  type EffortLevel,
  type ModelCard,
} from '../shared/model-picker.ts';
import { resolveQuotaColorMap, resolveQuotaTone } from '../shared/telemetry.ts';
import type { RendererModule, RendererState } from './index.ts';
import {
  findModelSelectorTrigger,
  findNativeEffortControl,
  findNativeEffortSubmenu,
  findNativeModelMenu,
  isNativeModelOptionSelected,
  readModelTriggerLabel,
  readNativeModelOptions,
} from './selectors.ts';
import { quotaThemeColors, readableQuotaColor } from './telemetry-ui.ts';
import { createButton, createInput, createSlider, ensureUiKitStyle } from './ui-kit.ts';

const hiddenMenu = 'data-aether-model-picker-hidden';
const capturingAttr = 'data-aether-model-picker-capturing';
const triggerStyleAttr = 'data-aether-model-trigger';
const triggerOpenAttr = 'data-aether-model-trigger-open';
const effortTitle = '思考强度';
const quotaWindows = [
  ['5h', '5h'],
  ['weekly', '周'],
] as const;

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
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 7px; padding-inline: 5px;
  color: var(--aether-ui-muted); font-size: 11px;
}
[data-aether-ui="model-picker-family-quota"] { font-size: 10px; font-weight: normal; white-space: nowrap; }
[data-aether-ui="model-picker-family-quota-value"] {
  color: var(--picker-quota-text); font-weight: 600; font-variant-numeric: tabular-nums;
}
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
[data-aether-ui="model-picker-active-dot"] {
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
  padding: 3px 6px !important; min-block-size: 26px !important; border-radius: 7px !important;
  border: 0 !important; background: transparent !important; box-shadow: none !important;
  font-size: 0 !important; line-height: 1 !important;
  white-space: nowrap !important; flex-wrap: nowrap !important;
  transition: background 150ms ease !important;
}
[${triggerStyleAttr}="c3"]:hover {
  border: 0 !important;
  background: color-mix(in srgb, var(--aether-ui-fg, light-dark(#151926, #eef2fa)) 6%, transparent) !important;
}
[${triggerStyleAttr}="c3"][${triggerOpenAttr}="true"] {
  border: 0 !important;
  background: color-mix(in srgb, var(--aether-ui-accent, light-dark(#6482f6, #9ab7ff)) 8%, transparent) !important;
}
[${triggerStyleAttr}="c3"]:focus-visible {
  outline: 2px solid var(--aether-ui-accent, light-dark(#6482f6, #9ab7ff)) !important;
  outline-offset: 2px !important;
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
  pointer-events: none; font-size: inherit; font-weight: 600;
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
[data-aether-ui="model-picker-effort"] {
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center;
  gap: 0 8px; border-block-start: 1px solid var(--aether-ui-border); padding-block-start: 5px;
}
[data-aether-ui="model-picker-effort-title"] { font-size: 11px; white-space: nowrap; }
[data-aether-ui="model-picker-effort"] .aether-slider { min-inline-size: 0; margin-inline: max(0px, calc(7.142857% - 8px)); }
[data-aether-ui="model-picker-effort"] .aether-slider-track { block-size: 3px; }
[data-aether-ui="model-picker-effort"] .aether-slider-fill {
  background: linear-gradient(90deg, var(--aether-ui-info), var(--aether-ui-accent));
}
[data-aether-ui="model-picker-effort"] .aether-slider[data-animated="true"] .aether-slider-fill {
  transition: inline-size 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-aether-ui="model-picker-effort"] .aether-slider-thumb {
  inline-size: 13px; block-size: 13px;
  transition: transform 140ms ease, box-shadow 140ms ease;
}
[data-aether-ui="model-picker-effort"] .aether-slider[data-animated="true"] .aether-slider-thumb {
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
[data-aether-ui="model-picker-ticks"] { grid-column: 2; display: grid; grid-template-columns: repeat(7, minmax(max-content, 1fr)); }
[data-aether-ui="model-picker-ticks"] .aether-button {
  min-inline-size: 0; min-block-size: 20px; padding: 0; font-size: 10px; white-space: nowrap;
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
  [${triggerStyleAttr}="c3"],
  [data-aether-ui="model-picker-trigger-chevron"] {
    transition: none !important;
  }
}
[data-aether-ui="model-picker-status"] { margin: 0; color: var(--aether-ui-muted); }
[data-aether-ui="model-picker-status"]:empty { display: none; }
`;

type HostOption = ReturnType<typeof readNativeModelOptions>[number] & {
  isSubmenuTrigger?: boolean;
};
type CachedOption = Omit<HostOption, 'element'>;
const catalogTtlMs = 10 * 60 * 1000;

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
  let catalogCache:
    { expires: number; models: CachedOption[]; separate: CachedOption[] } | undefined;
  const submenuCache = new Map<
    string,
    { options: Map<EffortLevel, Omit<HostOption, 'element'>>; selected: EffortLevel | undefined }
  >();
  let effortToggle: HTMLElement | undefined;
  let effortMenu: HTMLElement | undefined;
  let synthetic = false;
  let preferred: EffortLevel | undefined;
  let effective: EffortLevel | undefined;
  let badgeTrigger: HTMLElement | null = null;
  let badgeModel: string | undefined;
  let repaint: (() => void) | undefined;
  let hostObserver: MutationObserver | undefined;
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
      invoke(menu, () =>
        menu.dispatchEvent(new Key('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
      );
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
    if (panel) return;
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

  function modelOptions(options: HostOption[], separate: EffortControl | null) {
    return options.filter(
      ({ element: node }) =>
        !separate ||
        (node !== separate.element &&
          !separate.container.contains(node) &&
          !separate.element.contains(node)),
    );
  }

  function snapshot({ element, ...option }: HostOption): CachedOption {
    return { ...option, isSubmenuTrigger: element.getAttribute('aria-haspopup') === 'menu' };
  }

  function storeCatalog(models: HostOption[], separate: HostOption[]) {
    catalogCache = {
      expires: Date.now() + catalogTtlMs,
      models: models.map(snapshot),
      separate: separate.map(snapshot),
    };
  }

  function currentFromTrigger<T extends CachedOption>(cards: ModelCard<T>[], anchor: HTMLElement) {
    const { baseName } = parseModelOption({ id: '', label: readModelTriggerLabel(anchor) });
    const name = baseName.toLowerCase();
    if (!name) return undefined;
    const exact = cards.find((card) => card.baseName.toLowerCase() === name);
    const matches = cards.filter((card) => card.baseName.toLowerCase().includes(name));
    return exact ?? (matches.length === 1 ? matches[0] : undefined);
  }

  function validCatalog(anchor: HTMLElement) {
    return catalogCache &&
      catalogCache.expires > Date.now() &&
      currentFromTrigger(
        groupModelOptions(catalogCache.models).flatMap(({ cards }) => cards),
        anchor,
      )
      ? catalogCache
      : undefined;
  }

  function dropCatalog() {
    catalogCache = undefined;
    submenuCache.clear();
  }

  async function open(
    anchor: HTMLElement,
    initialMenu: HTMLElement | undefined,
    signal: AbortSignal,
  ) {
    if (signal.aborted) return;
    const placeholder = doc.createElement('div');
    const materialize = (option: CachedOption): HostOption => ({ ...option, element: placeholder });
    const liveSeparate = initialMenu ? findNativeEffortControl(doc, initialMenu) : null;
    const options = initialMenu ? readNativeModelOptions(initialMenu) : [];
    const models = initialMenu
      ? modelOptions(options, liveSeparate)
      : (catalogCache?.models.map(materialize) ?? []);
    let separateOptions = liveSeparate?.options ?? catalogCache?.separate.map(materialize) ?? [];
    const groups = groupModelOptions(models);
    if (!groups.length) return;
    if (initialMenu) {
      mask(initialMenu);
      storeCatalog(models, separateOptions);
    }
    stopCapturing();
    const hostLabel = readModelTriggerLabel(anchor);
    const hostModel = parseModelOption({ id: '', label: hostLabel });
    const cards = groups.flatMap((group) => group.cards);
    const opened: OpenTrace | undefined = initialMenu && {
      menuTag: initialMenu.localName,
      menuRole: initialMenu.getAttribute('role'),
      optionCount: options.length,
      cardCount: cards.length,
      separateEffortCount: separateOptions.length,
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
    if (opened) trace.lastOpen = opened;
    const matching = currentFromTrigger(cards, anchor);
    let current = initialMenu ? (cards.find(({ selected }) => selected) ?? matching) : matching;
    const item = current?.activeVariant.element;
    const submenuCard =
      initialMenu &&
      current?.variants.size === 1 &&
      item &&
      (item.getAttribute('aria-haspopup') === 'menu' ||
        (!separateOptions.length && item.getAttribute('role') === 'menuitem'))
        ? current
        : undefined;
    const selected = separateOptions.find(({ selected }) => selected);
    const cachedSubmenu = current && submenuCache.get(current.baseName);
    const initialEffort =
      cachedSubmenu?.selected ??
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
    const isSubmenuTrigger = (option: HostOption) =>
      option.isSubmenuTrigger ?? option.element.getAttribute('aria-haspopup') === 'menu';
    const submenuEffort = (card: Card) => {
      const live = submenuOptions.get(card.baseName);
      if (live) return live;
      const cached = submenuCache.get(card.baseName);
      return (
        cached &&
        new Map([...cached.options].map(([level, option]) => [level, materialize(option)]))
      );
    };
    let previewEffortCard: Card | undefined;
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

    async function openEffortSubmenu(
      itemElement: HTMLElement,
      parentMenu: HTMLElement,
      keyboardFallback = false,
    ) {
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
        if (!found && keyboardFallback && !signal.aborted && itemElement.isConnected) {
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
        if (
          !found &&
          keyboardFallback &&
          !signal.aborted &&
          itemElement.isConnected &&
          itemElement.getAttribute('aria-haspopup') === 'menu'
        ) {
          invoke(itemElement, () => itemElement.click());
          found = await waitFor(probe, signal, 150);
        }
        if (signal.aborted) return null;
        if (found) {
          mask(found.container);
          activeSubmenuTrigger = itemElement;
        }
        return found ?? null;
      } finally {
        if (!signal.aborted) stopCapturing();
      }
    }

    function storeSubmenu(card: Card, optionsList: HostOption[]) {
      const map = new Map<EffortLevel, HostOption>();
      for (const opt of optionsList) {
        const level = normalizeEffort(opt.label);
        if (level) map.set(level, opt);
      }
      if (map.size) {
        submenuOptions.set(card.baseName, map);
        submenuCache.set(card.baseName, {
          options: new Map([...map].map(([level, option]) => [level, snapshot(option)])),
          selected: [...map].find(([, option]) => option.selected)?.[0],
        });
      }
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
      placeholder: '搜索模型',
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
      value: EFFORT_LEVELS.indexOf(effective ?? effortOf(current) ?? 'auto'),
      signal,
      formatValue: (value) => EFFORT_LABELS[EFFORT_LEVELS[value] ?? 'auto'],
      onChange(value) {
        const desired = EFFORT_LEVELS[value];
        if (!desired || !current) return;
        const resolved = resolveEffortForModel(previewEffortCard ?? effortCard(current), desired);
        if (resolved) {
          if (resolved.effort !== (effective ?? effortOf(current) ?? 'auto')) {
            slider.element.setAttribute('data-animated', 'true');
          }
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
    effortBar.append(element('strong', 'effort-title', effortTitle), slider.element, ticks);
    root.append(top, grid, effortBar, status);

    function effortCard(card: Card): Card {
      const subMap = submenuEffort(card);
      if (subMap?.size) return { ...card, variants: subMap };
      // An explicit effort menu applies to plain models. Flattened effort variants remain authoritative.
      if (
        !separateOptions.length ||
        isSubmenuTrigger(card.activeVariant) ||
        card.variants.size !== 1 ||
        parseModelOption(card.activeVariant).effort
      )
        return card;
      const variants = new Map<EffortLevel, HostOption>();
      for (const option of separateOptions) {
        const level = normalizeEffort(option.label);
        if (level) variants.set(level, option);
      }
      return { ...card, variants };
    }

    function renderEffort(animate = false) {
      const card = previewEffortCard ?? (current && effortCard(current));
      slider.setDisabled(
        !card || [...card.variants.values()].filter((option) => !option.disabled).length < 2,
      );
      const levelInUse = effective ?? effortOf(current) ?? 'auto';
      const value = EFFORT_LEVELS.indexOf(levelInUse);
      if (slider.getValue() !== value) {
        if (animate) slider.element.setAttribute('data-animated', 'true');
        else slider.element.removeAttribute('data-animated');
        slider.setValue(value);
      }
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
          const heading = element('div', 'family-title');
          heading.append(element('strong', 'family-name', FAMILY_LABELS[family]));
          const familyCards = groups.find((group) => group.family === family)?.cards ?? cards;
          const remaining = resolveFamilyQuota(familyCards, state.quota?.groups ?? []);
          for (const [window, label] of quotaWindows) {
            const fraction = remaining[window];
            if (fraction === undefined) continue;
            const tone = resolveQuotaTone(fraction, flags.quotaThresholds);
            const muted = flags.indicatorTone === 'muted' && tone !== 'critical';
            const custom = colors[tone];
            const textColor = muted
              ? 'var(--aether-ui-muted)'
              : custom
                ? readableQuotaColor(custom)
                : quotaThemeColors[tone];
            const item = element('span', 'family-quota', ` ${label} `);
            item.setAttribute('data-window', window);
            const value = element('span', 'family-quota-value', `${Math.round(fraction * 100)}%`);
            value.setAttribute('data-tone', tone);
            value.style.setProperty('--picker-quota-text', textColor);
            item.append(value);
            heading.append(item);
          }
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
              if (card.isNew) button.setAttribute('aria-description', 'New');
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

    function readLiveCatalog(menu: HTMLElement) {
      const liveEffort = findNativeEffortControl(doc, menu);
      if (liveEffort?.options.length) separateOptions = liveEffort.options;
      const options = modelOptions(readNativeModelOptions(menu), liveEffort);
      if (options.length) storeCatalog(options, separateOptions);
      return options;
    }

    function freshOption(card: Card, effort: EffortLevel, anyEffort = false) {
      const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
      if (!liveAnchor) return undefined;
      const menu = findNativeModelMenu(doc, liveAnchor);
      if (!menu) return undefined;
      mask(menu);
      const options = readLiveCatalog(menu);
      const matchedCard = groupModelOptions(options)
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
      const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
      if (!liveAnchor) return undefined;
      if (!findNativeModelMenu(doc, liveAnchor)) {
        attempt.reopened = true;
        if (!(await reopenNativeMenu(liveAnchor, signal))) return undefined;
      }
      const option = await waitFor(() => freshOption(card, effort, anyEffort), signal);
      attempt.usedCached = Boolean(
        !attempt.reopened && option && card.variants.get(effort)?.element === option.element,
      );
      return option;
    }

    function optimisticPreview(
      card: Card,
      desired: EffortLevel,
      resolvedEffort: EffortLevel,
      sliderChange: boolean,
    ) {
      const previous = previewEffortCard ?? (current && effortCard(current));
      const next = effortCard(card);
      previewEffortCard =
        applying &&
        next === card &&
        card.variants.size === 1 &&
        (isSubmenuTrigger(card.activeVariant) || !parseModelOption(card.activeVariant).effort)
          ? previous
          : undefined;
      current = card;
      effective = resolvedEffort;
      if (sliderChange) preferred = desired;
      const liveAnchor = anchor.isConnected ? anchor : (findModelSelectorTrigger(doc) ?? anchor);
      const usesSubmenu = Boolean(submenuEffort(card)?.size);
      const optimisticEffort =
        usesSubmenu || resolvedEffort !== 'auto' ? resolvedEffort : knownEffort(card);
      updateBadge(liveAnchor, optimisticEffort, card.baseName);
      renderEffort(true);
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
      const focusTarget = doc.activeElement as HTMLElement | null;
      applying = true;
      status.textContent = '';
      const prevHostModelName = confirmed.card?.baseName;
      optimisticPreview(card, desired, resolved.effort, sliderChange);
      const knownSubmenu = Boolean(submenuEffort(card)?.size);
      const usesSeparate = !knownSubmenu && ![...card.variants.values()].includes(resolved.variant);
      const usesSubmenu = knownSubmenu || (!usesSeparate && card.variants.size === 1);
      let appliedModel: HostOption | undefined;
      let appliedEffort: EffortLevel = resolved.effort;
      let appliedMapped = resolved.mapped;
      try {
        if (usesSubmenu) {
          const baseEffort = effortOf(card) ?? 'auto';
          const modelOpt = await getLiveOption(card, baseEffort, attempt, true);
          if (signal.aborted) return;
          if (!modelOpt?.element.isConnected || modelOpt.disabled) {
            attempt.result = 'unavailable';
            throw new Error('模型选项不可用');
          }
          attempt.foundLiveOption = true;
          appliedModel = modelOpt;
          const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
          const liveMenu = liveAnchor ? findNativeModelMenu(doc, liveAnchor) : null;
          const sub =
            liveMenu &&
            (modelOpt.element.getAttribute('role') === 'menuitem' ||
              modelOpt.element.getAttribute('aria-haspopup') === 'menu')
              ? await openEffortSubmenu(modelOpt.element, liveMenu, true)
              : null;
          if (signal.aborted) return;
          if (sub?.options.length) {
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
            const cached = submenuCache.get(card.baseName);
            if (cached) cached.selected = appliedEffort;
          } else {
            if (knownSubmenu) {
              attempt.result = 'effort-unavailable';
              throw new Error('思考档位不可用');
            }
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
          appliedModel = option;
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
            const menu = await reopenNativeMenu(anchor, signal);
            if (menu && !signal.aborted) readLiveCatalog(menu);
            control = (await waitFor(() => getControl() ?? undefined, signal)) ?? null;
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
          if (control) {
            separateOptions = control.options.map((entry) => ({
              ...entry,
              selected: entry.element === option.element,
            }));
            if (catalogCache) catalogCache.separate = separateOptions.map(snapshot);
          }
          closeEffortMenu();
        }
        const finalEffort =
          submenuEffort(card)?.size || usesSeparate || appliedEffort !== 'auto'
            ? appliedEffort
            : knownEffort(card);
        confirmed = {
          card,
          effective: finalEffort,
          preferred: sliderChange ? desired : confirmed.preferred,
        };
        if (catalogCache && appliedModel) {
          const id = appliedModel.id;
          for (const option of catalogCache.models) option.selected = option.id === id;
        }
        attempt.result = 'ok';
        previewEffortCard = undefined;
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
          previewEffortCard = undefined;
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
        if (!signal.aborted) {
          closeEffortMenu();
          const liveAnchor = anchor.isConnected ? anchor : findModelSelectorTrigger(doc);
          if (liveAnchor) dismissNative(liveAnchor);
          reveal();
          if (!root.contains(doc.activeElement)) {
            if (focusTarget && root.contains(focusTarget)) focusTarget.focus();
            else input.element.focus();
          }
        }
        applying = false;
        applyPendingEffort();
      }
    }

    function applyPendingEffort() {
      if (!pendingApply || applying || discoveringEffort || signal.aborted) return;
      const next = pendingApply;
      pendingApply = undefined;
      void apply(next.card, next.desired, next.sliderChange, next.confirm);
    }

    function finishEffortDiscovery() {
      discoveringEffort = false;
      applyPendingEffort();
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
      if (synthetic || event.isComposing) return;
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
    if (initialMenu && submenuCard) {
      const found = await openEffortSubmenu(submenuCard.activeVariant.element, initialMenu, true);
      if (signal.aborted) return;
      if (found) {
        storeSubmenu(submenuCard, found.options);
        const level = submenuCache.get(submenuCard.baseName)?.selected;
        if (level) {
          updateBadge(anchor, level, submenuCard.baseName);
          if (preferred === initialEffort) preferred = level;
          confirmed = { card: submenuCard, effective: level, preferred };
        }
      }
    }
    if (!anchor.isConnected) {
      close();
      return;
    }
    repaint = () => {
      renderCards();
      renderEffort();
    };
    renderCards();
    renderEffort(false);
    (doc.body ?? doc.documentElement).append(root);
    position();
    input.element.focus();
    // A modal host menu can trap focus until it closes. Options are reacquired on commit.
    if (doc.activeElement !== input.element) {
      if (opened) opened.dismissedForFocusTrap = true;
      dismissNative(anchor);
      reveal();
      input.element.focus();
    }
    if (
      initialMenu &&
      liveSeparate &&
      !separateOptions.length &&
      current &&
      effortCard(current) === current &&
      current.variants.size === 1 &&
      !parseModelOption(current.activeVariant).effort &&
      liveSeparate.element.matches("button, [role='button'], [aria-haspopup]") &&
      liveSeparate.element.getAttribute('aria-expanded') !== 'true'
    ) {
      const control = liveSeparate.element;
      discoveringEffort = true;
      void readEffortMenu(anchor, control, signal)
        .then((found) => {
          if (signal.aborted) return;
          closeEffortMenu();
          if (!found) return;
          separateOptions = found.options;
          storeCatalog(models, separateOptions);
          if (opened) opened.separateEffortCount = found.options.length;
          const active = found.options.find(({ selected }) => selected);
          const level = active && normalizeEffort(active.label);
          if (level && !applying && !pendingApply) {
            updateBadge(anchor, level, current?.baseName);
            if (preferred === initialEffort) preferred = level;
            confirmed = { card: current, effective: level, preferred };
          }
          renderEffort();
          if (doc.activeElement === control || found.container.contains(doc.activeElement))
            input.element.focus();
        })
        .finally(finishEffortDiscovery);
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
      dropCatalog();
      if (session) {
        close({ native: true });
        event.preventDefault();
        event.stopImmediatePropagation();
        if (listeners) void reopenNativeMenu(anchor, listeners.signal, { maskMenu: false });
      }
      return;
    }
    if (session) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close({ focus: true });
      return;
    }
    const cached = validCatalog(anchor);
    if (cached || findNativeModelMenu(doc, anchor)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (!cached) dropCatalog();
    startSession(anchor, Boolean(cached));
  }

  function startSession(anchor: HTMLElement, cached: boolean) {
    trigger = anchor;
    session = new AbortController();
    const { signal } = session;
    if (cached) {
      void open(anchor, undefined, signal);
      return;
    }
    const initial = findNativeModelMenu(doc, anchor);
    if (initial) mask(initial);
    // When the host opens on click, the original event reaches its handlers before probing.
    queueMicrotask(() => {
      if (signal.aborted) return;
      void waitFor(() => {
        const menu = findNativeModelMenu(doc, anchor);
        if (!menu) return undefined;
        mask(menu);
        return groupModelOptions(
          modelOptions(readNativeModelOptions(menu), findNativeEffortControl(doc, menu)),
        ).length
          ? menu
          : undefined;
      }, signal).then((menu) => {
        if (signal.aborted) return;
        if (menu) return open(anchor, menu, signal);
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
      const anchor = findModelSelectorTrigger(doc);
      if (!event.shiftKey && event.button === 0 && anchor?.contains(target)) {
        if (validCatalog(anchor)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        } else startCapturing();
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

  function stop() {
    close();
    dropCatalog();
    listeners?.abort();
    listeners = undefined;
    hostObserver?.disconnect();
    hostObserver = undefined;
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
    if (!mounted || !win || !next.config.enabled || !next.config.workflow.modelPickerEnhanced) {
      if (listeners) stop();
      return;
    }
    if (listeners) {
      if (previous?.quota !== next.quota || previous?.config.telemetry !== next.config.telemetry)
        repaint?.();
      return;
    }
    listeners = new AbortController();
    const { signal } = listeners;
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
    mount(next) {
      traces.set(doc, trace);
      mounted = true;
      update(next);
    },
    update,
    unmount() {
      mounted = false;
      stop();
      delete trace.lastOpen;
      delete trace.lastApply;
    },
  };
}
