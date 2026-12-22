import { isRecord } from '../shared/protocol.ts';
import { sessionStartLabel, translateI18n } from './i18n-dict.ts';
import type { RendererModule, RendererState } from './index.ts';
import {
  changesI18nClassProtection,
  chat,
  i18nProtectedRoots,
  i18nReplyMenuRoots,
  i18nReplyRoots,
  i18nSidebarAction,
  i18nSplitLabel,
  isI18nConversationTitle,
  isI18nLabelInScope,
  isI18nSplitLabelBranch,
} from './selectors.ts';

const attributes = ['aria-label', 'title', 'placeholder'] as const;
type Attribute = (typeof attributes)[number];

const protectionAttributes = [
  'class',
  'contenteditable',
  'data-markdown-root',
  'data-testid',
  'data-project-label',
  'data-aether-ui',
  'data-radix-menu-content',
  'data-radix-dropdown-menu-content',
  'data-radix-context-menu-content',
  'data-radix-dropdown-menu-sub-content',
  'data-radix-context-menu-sub-content',
  'data-radix-menu-sub-content',
  'data-radix-popover-content',
  'data-menu-content',
  'data-popover-content',
  'popover',
  'tabindex',
  'onclick',
  'data-radix-collection-item',
  'data-radix-popper-content-wrapper',
  'data-floating-ui-portal',
  'data-slot',
  'data-shortcut',
  'data-keybinding',
  'href',
  'role',
  'aria-haspopup',
  'aria-hidden',
];
const actionDecoration = [
  i18nProtectedRoots,
  i18nReplyRoots,
  "[aria-hidden='true']",
  '[data-shortcut]',
  '[data-keybinding]',
  "[data-testid*='shortcut']",
  "[data-slot*='shortcut']",
  "[class*='shortcut']",
  "[class*='keybinding']",
  '.font-mono',
].join(', ');
const specialKey = String.raw`(?:[⌫⌦⎋⇥↵↑↓←→\\]|Del(?:ete)?|Esc(?:ape)?|Enter|Space|Tab|Backspace|F(?:1[0-2]|[1-9]))`;
const modifiers = String.raw`(?:(?:[⌘⌥⌃⇧]\s*|(?:Ctrl|Control|Alt|Shift|Cmd|Meta|Option)\s*\+\s*)+)`;
const arrowOrMark = '[›▸▶>→✓✔•·]';
const shortcut = String.raw`(?:${modifiers}(?:${specialKey}|[\p{L}\d.,/;[\]\x60=+-])|${specialKey})`;
const actionAdornment = new RegExp(`^(?:${shortcut}|${arrowOrMark})$`, 'iu');
const trailingAdornment = new RegExp(String.raw`(?:\s+${shortcut}|\s*${arrowOrMark})+$`, 'iu');
const openStates = new Map<string, string | null>([
  ['data-state', 'open'],
  ['hidden', null],
  ['data-open', ''],
  ['aria-expanded', 'true'],
]);
const observation: MutationObserverInit = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [...attributes, ...protectionAttributes, ...openStates.keys()],
};

interface Translation {
  original: string;
  applied: string;
}

interface TranslationBatch {
  splitLabels: Set<Element>;
  actions: Map<Element, boolean>;
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function shadowHost(node: Node): Element | undefined {
  return node.nodeType === 11 && 'host' in node ? (node as ShadowRoot).host : undefined;
}

function composedParent(node: Node): Node | null {
  return node.parentNode ?? shadowHost(node) ?? null;
}

function isText(node: Node): node is Text {
  return node.nodeType === 3;
}

function hostValue(current: string, record?: Translation) {
  return record?.applied === current ? record.original : current;
}

export function localizeNativeMenuItems(
  items: unknown,
  translate: (label: string) => string,
  depth = 0,
): unknown {
  if (!Number.isInteger(depth) || depth < 0 || depth >= 8) return items;
  function localizeItem(item: unknown): unknown {
    if (!isRecord(item)) return item;
    let replacement: Record<string, unknown> | undefined;
    for (const field of ['label', 'sublabel'] as const) {
      const original = item[field];
      if (typeof original !== 'string' || original.length === 0) continue;
      const label = translate(original);
      if (label !== original) {
        replacement ??= { ...item };
        replacement[field] = original.includes('&') ? label : label.replaceAll('&', '&&');
      }
    }
    for (const field of ['items', 'menu', 'template', 'submenu', 'subItems', 'children'] as const) {
      const original = item[field];
      if (!Array.isArray(original) && !isRecord(original)) continue;
      const localized = localizeNativeMenuItems(original, translate, depth + 1);
      if (localized !== original) {
        replacement ??= { ...item };
        replacement[field] = localized;
      }
    }
    return replacement ?? item;
  }
  if (!Array.isArray(items)) return localizeItem(items);
  let result: unknown[] | undefined;
  for (const [index, item] of items.entries()) {
    const localized = localizeItem(item);
    if (!Object.is(localized, item)) {
      result ??= items.slice();
      result[index] = localized;
    }
  }
  return result ?? items;
}

type NativeMenuTranslate = (items: unknown) => unknown;
type NativeMenuWindow = Window & {
  electronNative?: { showContextMenu?: (...args: unknown[]) => unknown };
  __aetherNativeMenuHooked?: boolean;
  __aetherNativeMenuTranslate?: NativeMenuTranslate;
};

function proxyNativeMenu(view: NativeMenuWindow) {
  try {
    if (view.__aetherNativeMenuHooked === true) return;
    const api = view.electronNative;
    if (!api) return;
    const original = Object.getOwnPropertyDescriptor(api, 'showContextMenu');
    let descriptor = original;
    for (let owner: object | null = Object.getPrototypeOf(api); !descriptor && owner;) {
      descriptor = Object.getOwnPropertyDescriptor(owner, 'showContextMenu');
      owner = Object.getPrototypeOf(owner);
    }
    if (!descriptor || (!descriptor.writable && !descriptor.configurable)) return;
    const show = api.showContextMenu;
    if (typeof show !== 'function' || Object.hasOwn(show, '__aetherNativeMenuProxy')) return;
    const proxy = function (this: unknown, ...args: unknown[]) {
      try {
        const translate = view.__aetherNativeMenuTranslate;
        if (translate) {
          const index = args.findIndex(
            (arg) =>
              Array.isArray(arg) ||
              (isRecord(arg) &&
                (Array.isArray(arg.items) ||
                  Array.isArray(arg.menu) ||
                  Array.isArray(arg.template))),
          );
          if (index >= 0) args[index] = translate(args[index]);
        }
      } catch {
        // Keep the host menu available if translation fails.
      }
      return Reflect.apply(show, this, args);
    };
    Object.defineProperty(proxy, '__aetherNativeMenuProxy', { value: true });
    Object.defineProperty(api, 'showContextMenu', {
      configurable: original ? (original.configurable ?? false) : true,
      enumerable: descriptor.enumerable ?? false,
      writable: descriptor.writable ?? true,
      value: proxy,
    });
    return () => {
      try {
        if (Object.getOwnPropertyDescriptor(api, 'showContextMenu')?.value !== proxy) return;
        if (original) Object.defineProperty(api, 'showContextMenu', original);
        else delete api.showContextMenu;
      } catch {
        // A host that locks the proxy still gets the original menu via the removed callback.
      }
    };
  } catch {
    // Electron's frozen contextBridge is handled by the optional CDP hook.
  }
}

type Protection = 'none' | 'reply' | 'protected';

function protection(node: Node, inherited: Protection): Protection {
  if (inherited === 'protected' || !isElement(node)) return inherited;
  if (node.matches(i18nProtectedRoots)) return 'protected';
  if (node.matches(i18nReplyRoots)) return 'reply';
  if (inherited === 'reply' && node.matches(i18nReplyMenuRoots)) return 'none';
  return inherited;
}

function inheritedProtection(node: Node): Protection {
  const ancestors: Node[] = [];
  for (let parent = composedParent(node); parent; parent = composedParent(parent))
    ancestors.push(parent);
  let inherited: Protection = 'none';
  for (let parent = ancestors.pop(); parent; parent = ancestors.pop()) {
    inherited = protection(parent, inherited);
    if (inherited === 'protected') break;
  }
  return inherited;
}

export function createI18nEngine(doc: Document) {
  const textCache = new WeakMap<Text, Translation>();
  const attributeCache = new WeakMap<Element, Map<Attribute, Translation>>();
  const trackedText = new Set<Text>();
  const trackedElements = new Set<Element>();
  const branches = new Set<Node>();
  const changed = new Set<Node>();
  const shadowRoots = new Set<ShadowRoot>();
  let prune = false;
  let mounted = false;
  let observing = false;
  let observer: MutationObserver | undefined;
  let cancelBatch: (() => void) | undefined;
  let overrides: Readonly<Record<string, string>> | undefined;
  let hotReload: boolean | undefined;
  let restoreNativeMenu: (() => void) | undefined;
  const view = doc?.defaultView as NativeMenuWindow | null | undefined;
  const translateNativeMenu: NativeMenuTranslate = (items) =>
    localizeNativeMenuItems(items, (label) => translateI18n(label, overrides));

  function restoreText(node: Text) {
    const record = textCache.get(node);
    if (record && node.data === record.applied) node.data = record.original;
    textCache.delete(node);
    trackedText.delete(node);
  }

  function restoreAttributes(element: Element) {
    for (const [name, record] of attributeCache.get(element) ?? []) {
      if (element.getAttribute(name) === record.applied)
        element.setAttribute(name, record.original);
    }
    attributeCache.delete(element);
    trackedElements.delete(element);
  }

  function localize(element: Element, value: string) {
    if (!isI18nLabelInScope(element, value) || isI18nConversationTitle(element)) return value;
    return translateI18n(value, overrides);
  }

  function applyText(node: Text, original: string, applied: string) {
    if (node.data !== applied) node.data = applied;
    if (applied === original) {
      textCache.delete(node);
      trackedText.delete(node);
    } else {
      textCache.set(node, { original, applied });
      trackedText.add(node);
    }
  }

  function localizeAction(element: Element, original: string, split = false) {
    function lookup(label: string) {
      const candidate = split ? label.replace(/\s+/g, ' ') : label;
      const applied = localize(element, candidate);
      return applied === candidate ? undefined : applied;
    }
    const direct = lookup(original);
    if (direct !== undefined) return direct;
    const label = original.trimEnd().replace(trailingAdornment, '');
    const translated = lookup(label);
    return translated === undefined ? original : translated + original.slice(label.length);
  }

  function translateAction(action: Element) {
    const parts: { node: Text; original: string }[] = [];
    const pending = Array.from(action.childNodes).reverse();
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (isElement(node)) {
        if (!node.matches(actionDecoration) && i18nSidebarAction(node) === action) {
          for (let child = node.lastChild; child; child = child.previousSibling)
            pending.push(child);
        }
      } else if (isText(node) && node.parentElement) {
        const original = hostValue(node.data, textCache.get(node));
        if (isI18nConversationTitle(node.parentElement) || actionAdornment.test(original.trim()))
          continue;
        parts.push({ node, original });
      }
    }
    const fragments = parts.filter(({ original }) => original.trim());
    const first = fragments[0];
    const last = fragments.at(-1);
    if (!first || !last || first === last) return false;
    const candidates = [
      parts.map(({ original }) => original).join(''),
      fragments.map(({ original }) => original.trim()).join(' '),
    ];
    const applied = candidates
      .map((text) => text.trim())
      .map((label) => ({ label, value: localizeAction(action, label, true) }))
      .find(({ label, value }) => value !== label)?.value;
    if (applied === undefined) return false;
    const prefix = first.original.slice(
      0,
      first.original.length - first.original.trimStart().length,
    );
    const suffix = last.original.slice(last.original.trimEnd().length);
    for (const { node, original } of fragments) {
      applyText(node, original, node === first.node ? prefix + applied + suffix : '');
    }
    return true;
  }

  function translateText(node: Text, parent: Element, batch: TranslationBatch) {
    const action = i18nSidebarAction(parent);
    if (action) {
      const decoration = parent.closest(actionDecoration);
      if (decoration && decoration !== action && action.contains(decoration)) {
        restoreText(node);
        return;
      }
      if (!batch.actions.has(action)) batch.actions.set(action, translateAction(action));
      if (batch.actions.get(action)) return;
    }
    let label = i18nSplitLabel(parent);
    if (!label && parent.closest(chat.systemToolbar)) {
      const fragments = Array.from(parent.childNodes).filter(isText);
      const original = fragments
        .map((part) => hostValue(part.data, textCache.get(part)))
        .join('')
        .trim();
      if (fragments.length > 1 && sessionStartLabel.test(original)) label = original;
    }
    if (!label) {
      const original = hostValue(node.data, textCache.get(node));
      const applied = action ? localizeAction(parent, original) : localize(parent, original);
      applyText(node, original, applied);
      return;
    }
    if (batch.splitLabels.has(parent)) return;
    batch.splitLabels.add(parent);
    const parts = Array.from(parent.childNodes)
      .filter(isText)
      .map((part) => ({ part, original: hostValue(part.data, textCache.get(part)) }));
    const whole = parts.map(({ original }) => original).join('');
    const applied = whole.trim() === label ? localize(parent, whole) : undefined;
    for (const [index, { part, original }] of parts.entries()) {
      let value = original;
      if (applied === undefined) value = localize(parent, original);
      else if (applied !== whole) value = index === 0 ? applied : '';
      applyText(part, original, value);
    }
  }

  function translateAttributes(element: Element) {
    let records = attributeCache.get(element);
    for (const name of attributes) {
      const current = element.getAttribute(name);
      if (current === null) {
        records?.delete(name);
        continue;
      }
      const original = hostValue(current, records?.get(name));
      const applied = localize(element, original);
      if (current !== applied) element.setAttribute(name, applied);
      if (applied !== original) {
        records ??= new Map();
        records.set(name, { original, applied });
      } else {
        records?.delete(name);
      }
    }
    if (records?.size) {
      attributeCache.set(element, records);
      trackedElements.add(element);
    } else {
      attributeCache.delete(element);
      trackedElements.delete(element);
    }
  }

  function translateNode(node: Node, batch: TranslationBatch) {
    if (isText(node)) {
      const parent = node.parentElement ?? (node.parentNode && shadowHost(node.parentNode));
      if (parent) translateText(node, parent, batch);
    } else if (isElement(node)) translateAttributes(node);
  }

  function canTranslate(node: Node) {
    return node.isConnected && protection(node, inheritedProtection(node)) === 'none';
  }

  function walk(root: Node, batch: TranslationBatch) {
    if (!root.isConnected) return;
    const pending = [{ node: root, inherited: inheritedProtection(root) }];
    for (let entry = pending.pop(); entry; entry = pending.pop()) {
      const { node, inherited } = entry;
      const current = protection(node, inherited);
      if (current === 'protected') continue;
      if (isElement(node) && node.shadowRoot) {
        shadowRoots.add(node.shadowRoot);
        pending.push({ node: node.shadowRoot, inherited: current });
      }
      if (current === 'none') translateNode(node, batch);
      for (let child = node.lastChild; child; child = child.previousSibling)
        pending.push({ node: child, inherited: current });
    }
  }

  function collect(records: readonly MutationRecord[]) {
    for (const record of records) {
      if (record.type === 'childList') {
        const target = isElement(record.target) ? record.target : null;
        const action = target && i18nSidebarAction(target);
        if (action) branches.add(action);
        else if (target && isI18nSplitLabelBranch(target)) branches.add(target);
        else for (const node of record.addedNodes) branches.add(node);
        prune ||= record.removedNodes.length > 0;
      } else if (
        record.type === 'attributes' &&
        record.attributeName &&
        isElement(record.target) &&
        openStates.has(record.attributeName)
      ) {
        const name = record.attributeName;
        const value = record.target.getAttribute(name);
        if (
          (name === 'data-open' && (value === 'true' || value === 'open')) ||
          value === openStates.get(name)
        ) {
          branches.add(record.target);
          if (name === 'aria-expanded') {
            const id = record.target.getAttribute('aria-controls');
            const root = record.target.getRootNode();
            if (id) {
              const controlled = (shadowHost(root) ? (root as ShadowRoot) : doc).getElementById(id);
              if (controlled) branches.add(controlled);
            }
          }
        }
      } else if (
        record.type === 'attributes' &&
        record.attributeName &&
        protectionAttributes.includes(record.attributeName)
      ) {
        if (
          record.attributeName === 'class' &&
          isElement(record.target) &&
          !changesI18nClassProtection(record.oldValue, record.target.getAttribute('class'))
        )
          continue;
        const target = record.target;
        const action = isElement(target) ? i18nSidebarAction(target) : null;
        if (record.attributeName === 'aria-hidden' && (!action || action === target)) continue;
        branches.add(action ?? target);
        prune = true;
      } else {
        const parent = record.target.parentElement;
        const action = record.type === 'characterData' && parent && i18nSidebarAction(parent);
        if (action) branches.add(action);
        else changed.add(record.target);
      }
    }
  }

  function coveredByBranch(node: Node | null) {
    for (let ancestor = node; ancestor; ancestor = composedParent(ancestor)) {
      if (branches.has(ancestor)) return true;
    }
    return false;
  }

  function flush() {
    cancelBatch = undefined;
    if (!observing) return;
    // Drain host writes before disconnecting so our own writes never enqueue more work.
    if (observer) collect(observer.takeRecords());
    observer?.disconnect();
    if (prune) {
      for (const node of trackedText) if (!canTranslate(node)) restoreText(node);
      for (const node of trackedElements) if (!canTranslate(node)) restoreAttributes(node);
    }
    const batch: TranslationBatch = { splitLabels: new Set(), actions: new Map() };
    for (const root of branches) {
      if (!coveredByBranch(composedParent(root))) walk(root, batch);
    }
    for (const node of changed) {
      if (!coveredByBranch(node) && canTranslate(node)) translateNode(node, batch);
    }
    branches.clear();
    changed.clear();
    prune = false;
    observer?.observe(doc, observation);
    for (const root of shadowRoots) {
      if (root.isConnected && inheritedProtection(root) !== 'protected')
        observer?.observe(root, observation);
      else shadowRoots.delete(root);
    }
  }

  function schedule() {
    if (cancelBatch) return;
    const view = doc.defaultView;
    if (view?.requestAnimationFrame && view.cancelAnimationFrame) {
      const id = view.requestAnimationFrame(flush);
      cancelBatch = () => view.cancelAnimationFrame(id);
    } else {
      const id = setTimeout(flush, 16);
      cancelBatch = () => clearTimeout(id);
    }
  }

  function stop() {
    if (view?.__aetherNativeMenuTranslate === translateNativeMenu)
      delete view.__aetherNativeMenuTranslate;
    restoreNativeMenu?.();
    restoreNativeMenu = undefined;
    observing = false;
    observer?.disconnect();
    observer = undefined;
    cancelBatch?.();
    cancelBatch = undefined;
    branches.clear();
    changed.clear();
    shadowRoots.clear();
    prune = false;
    for (const node of trackedText) restoreText(node);
    for (const node of trackedElements) restoreAttributes(node);
  }

  function update({ config, assets }: RendererState) {
    if (!mounted) return;
    const asset = assets.customI18n;
    const next =
      config.customI18nHotReload && asset?.status === 'ready' ? asset.content : undefined;
    if (!config.enabled || config.locale !== 'zh-CN') {
      stop();
      overrides = hotReload = undefined;
      return;
    }
    if (observing && overrides === next && hotReload === config.customI18nHotReload) return;
    stop();
    overrides = next;
    hotReload = config.customI18nHotReload;
    if (view) {
      view.__aetherNativeMenuTranslate = translateNativeMenu;
      restoreNativeMenu = proxyNativeMenu(view);
    }
    if (!doc.documentElement) return;
    observing = true;
    const Observer = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
    if (Observer) {
      observer = new Observer((records) => {
        collect(records);
        if (branches.size || changed.size || prune) schedule();
      });
      observer.observe(doc, observation);
    }
    branches.add(doc.documentElement);
    schedule();
  }

  return {
    mount(state: RendererState) {
      mounted = true;
      update(state);
    },
    update,
    unmount() {
      mounted = false;
      stop();
      overrides = hotReload = undefined;
    },
  } satisfies RendererModule;
}
