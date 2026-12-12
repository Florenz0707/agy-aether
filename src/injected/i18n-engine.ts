import { translateI18n } from './i18n-dict.ts';
import type { RendererModule, RendererState } from './index.ts';
import { changesI18nClassProtection, i18nProtectedRoots } from './selectors.ts';

const attributes = ['aria-label', 'title', 'placeholder'] as const;
type Attribute = (typeof attributes)[number];

const protectionAttributes = [
  'class',
  'contenteditable',
  'data-markdown-root',
  'data-testid',
  'data-aether-ui',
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

  function translateValue(value: string | null, prior?: Translation): Translation | undefined {
    if (value === null) return undefined;
    if (prior?.applied === value) return prior;
    const applied = translateI18n(value, overrides);
    return applied === value ? undefined : { original: value, applied };
  }

  function translateNode(node: Node) {
    if (node.nodeType === 3) {
      const text = node as Text;
      const record = translateValue(text.data, textCache.get(text));
      if (record) {
        if (text.data !== record.applied) text.data = record.applied;
        textCache.set(text, record);
        trackedText.add(text);
      } else {
        textCache.delete(text);
        trackedText.delete(text);
      }
    } else if (isElement(node)) {
      let records = attributeCache.get(node);
      for (const name of attributes) {
        const value = node.getAttribute(name);
        const record = translateValue(value, records?.get(name));
        if (record) {
          if (value !== record.applied) node.setAttribute(name, record.applied);
          records ??= new Map();
          records.set(name, record);
        } else {
          records?.delete(name);
        }
      }
      if (records?.size) {
        attributeCache.set(node, records);
        trackedElements.add(node);
      } else {
        attributeCache.delete(node);
        trackedElements.delete(node);
      }
    }
  }

  function canTranslate(node: Node) {
    const element = isElement(node) ? node : node.parentElement;
    return (
      !!element && !!doc.documentElement?.contains(node) && !element.closest(i18nProtectedRoots)
    );
  }

  function walk(root: Node) {
    const pending = [root];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (isElement(node) && node.matches(i18nProtectedRoots)) continue;
      translateNode(node);
      for (let child = node.lastChild; child; child = child.previousSibling) pending.push(child);
    }
  }

  function collect(records: readonly MutationRecord[]) {
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) branches.add(node);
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
    for (const root of branches) {
      if (!coveredByBranch(root.parentNode) && canTranslate(root)) walk(root);
    }
    for (const node of changed) {
      if (!coveredByBranch(node) && canTranslate(node)) translateNode(node);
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
