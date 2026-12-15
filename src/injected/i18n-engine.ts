import { translateI18n } from './i18n-dict.ts';
import type { RendererModule, RendererState } from './index.ts';
import {
  changesI18nClassProtection,
  i18nProtectedRoots,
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
  'data-radix-collection-item',
  'href',
  'role',
  'aria-haspopup',
];
const observation: MutationObserverInit = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [...attributes, ...protectionAttributes],
};

interface Translation {
  original: string;
  applied: string;
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function isText(node: Node): node is Text {
  return node.nodeType === 3;
}

function hostValue(current: string, record?: Translation) {
  return record?.applied === current ? record.original : current;
}

export function createI18nEngine(doc: Document) {
  const textCache = new WeakMap<Text, Translation>();
  const attributeCache = new WeakMap<Element, Map<Attribute, Translation>>();
  const trackedText = new Set<Text>();
  const trackedElements = new Set<Element>();
  const branches = new Set<Node>();
  const changed = new Set<Node>();
  let prune = false;
  let mounted = false;
  let observing = false;
  let observer: MutationObserver | undefined;
  let cancelBatch: (() => void) | undefined;
  let overrides: Readonly<Record<string, string>> | undefined;
  let hotReload: boolean | undefined;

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

  function translateText(node: Text, parent: Element, seenSplitLabels: Set<Element>) {
    const label = i18nSplitLabel(parent);
    if (!label) {
      const original = hostValue(node.data, textCache.get(node));
      applyText(node, original, localize(parent, original));
      return;
    }
    if (seenSplitLabels.has(parent)) return;
    seenSplitLabels.add(parent);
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

  function translateNode(node: Node, seenSplitLabels: Set<Element>) {
    if (isText(node) && node.parentElement)
      translateText(node, node.parentElement, seenSplitLabels);
    else if (isElement(node)) translateAttributes(node);
  }

  function canTranslate(node: Node) {
    const element = isElement(node) ? node : node.parentElement;
    return (
      !!element && !!doc.documentElement?.contains(node) && !element.closest(i18nProtectedRoots)
    );
  }

  function walk(root: Node, seenSplitLabels: Set<Element>) {
    const pending = [root];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (isElement(node) && node.matches(i18nProtectedRoots)) continue;
      translateNode(node, seenSplitLabels);
      for (let child = node.lastChild; child; child = child.previousSibling) pending.push(child);
    }
  }

  function collect(records: readonly MutationRecord[]) {
    for (const record of records) {
      if (record.type === 'childList') {
        if (isElement(record.target) && isI18nSplitLabelBranch(record.target))
          branches.add(record.target);
        else for (const node of record.addedNodes) branches.add(node);
        prune ||= record.removedNodes.length > 0;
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
        branches.add(record.target);
        prune = true;
      } else {
        changed.add(record.target);
      }
    }
  }

  function coveredByBranch(node: Node | null) {
    for (let ancestor = node; ancestor; ancestor = ancestor.parentNode) {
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
    const seenSplitLabels = new Set<Element>();
    for (const root of branches) {
      if (!coveredByBranch(root.parentNode) && canTranslate(root)) walk(root, seenSplitLabels);
    }
    for (const node of changed) {
      if (!coveredByBranch(node) && canTranslate(node)) translateNode(node, seenSplitLabels);
    }
    branches.clear();
    changed.clear();
    prune = false;
    observer?.observe(doc, observation);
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
    observing = false;
    observer?.disconnect();
    observer = undefined;
    cancelBatch?.();
    cancelBatch = undefined;
    branches.clear();
    changed.clear();
    prune = false;
    for (const node of trackedText) restoreText(node);
    for (const node of trackedElements) restoreAttributes(node);
  }

  function update({ config, assets }: RendererState) {
    if (!mounted) return;
    const asset = assets.customI18n;
    const next =
      config.customI18nHotReload && asset?.status === 'ready' ? asset.content : undefined;
    if (!config.enabled || config.locale !== 'zh-CN' || !doc.documentElement) {
      stop();
      overrides = hotReload = undefined;
      return;
    }
    if (observing && overrides === next && hotReload === config.customI18nHotReload) return;
    stop();
    overrides = next;
    hotReload = config.customI18nHotReload;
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
