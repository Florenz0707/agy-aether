import type { ActivityPhase } from '../shared/effects.ts';
import { isConversationId } from '../shared/telemetry.ts';
import type { ActivitySignal, ActivitySnapshot } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';
import {
  chat,
  findActiveConversationId,
  findSidebarProjectContainer,
  findSidebarProjectItems,
  findSidebarVirtualList,
  isSidebarVirtualRow,
  getSidebarConversationProjectKeys,
  getSidebarProjectKeys,
  sessionAnchorAttributes,
  sidebarConversationRows,
  sidebarLimitChange,
  sidebarLimitHidden as limitHidden,
  sidebarMoreAttribute,
  sidebarMoreControls,
  sidebarProjectAttributes,
  sidebarSectionHeaders,
} from './selectors.ts';
import { AETHER_UI_CSS, createButton } from './ui-kit.ts';

const own = '[data-aether-ui]';
const flowItem = '[data-aether-flow-item]';
const hostButton = "button, [role='button']";
const selected =
  "[data-selected='true'], [aria-current='page'], [aria-current='true'], [aria-selected='true']";
const unavailable = "[hidden], [aria-hidden='true'], [data-aether-partition-hidden]";
const more =
  /^(?:show\s+\d+\s+more|再显示\s*\d+\s*项|(?:(?:show|see|load) more(?: conversations?)?|显示更多(?:会话)?|查看更多(?:会话)?)(?:\s*[(（]\d+[)）])?)$/i;
const less = /^(?:(?:show|see) less|collapse(?: conversations?)?|收起(?:会话)?)$/i;
const working: ReadonlySet<ActivityPhase> = new Set([
  'thinking',
  'streaming',
  'tool_running',
  'waiting_approval',
]);

interface Project {
  keys: string[];
  header: Element;
  rows: Element[];
  controls: HTMLElement[];
  indexBlock: Element | null;
}

function elementOf(node: Node) {
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

function hostChange(record: MutationRecord) {
  if (elementOf(record.target)?.closest(own)) return false;
  return (
    record.type !== 'childList' ||
    [...record.addedNodes, ...record.removedNodes].some((node) => !elementOf(node)?.closest(own))
  );
}

function readControl(
  button: Element,
): { kind: 'more'; count: number | null } | { kind: 'less' } | null {
  let uncountedMore = false;
  for (const value of [
    button.getAttribute('aria-label'),
    button.getAttribute('title'),
    button.textContent,
  ]) {
    const label =
      value
        ?.trim()
        .replace(/[.…]+$/, '')
        .trimEnd() ?? '';
    if (more.test(label)) {
      const count = label.match(/\d+/)?.[0];
      if (count !== undefined) return { kind: 'more', count: Number(count) };
      uncountedMore = true;
    } else if (!uncountedMore && less.test(label)) return { kind: 'less' };
  }
  return uncountedMore ? { kind: 'more', count: null } : null;
}

function listProjects(container: Element, buttons: ReadonlySet<HTMLElement>) {
  const headers = findSidebarProjectItems(container);
  const virtualList = findSidebarVirtualList(container, headers);
  const projects = headers.map((header): Project => ({
    keys: getSidebarProjectKeys(header),
    header,
    rows: [],
    controls: [],
    indexBlock:
      (virtualList && [...virtualList.children].find((row) => row.contains(header))) || null,
  }));
  const byHeader = new Map(projects.map((project) => [project.header, project]));
  const byBlock = new Map(
    projects.flatMap((project) =>
      project.indexBlock ? [[project.indexBlock, project] as const] : [],
    ),
  );
  const owners = new Map<Element, Project>();
  for (const list of new Set([...byBlock.keys()].map((block) => block.parentElement))) {
    if (!list) continue;
    let owner: Project | undefined;
    let index = Number.NEGATIVE_INFINITY;
    const blocks = Array.from(list.children)
      .filter((block) => !block.matches(own))
      .map((block) => {
        const value = block.getAttribute('data-index');
        if (value && Number.isFinite(Number(value))) index = Number(value);
        return { block, index };
      })
      .sort((a, b) => a.index - b.index);
    for (const { block } of blocks) {
      if (block.matches(sidebarSectionHeaders) || block.querySelector(sidebarSectionHeaders)) {
        owner = undefined;
      } else {
        owner = byBlock.get(block) ?? owner;
        if (owner) owners.set(block, owner);
      }
    }
  }

  function ownerOf(node: Element) {
    for (
      let ancestor: Element | null = node;
      ancestor && container.contains(ancestor);
      ancestor = ancestor.parentElement
    ) {
      const owner = byHeader.get(ancestor) ?? owners.get(ancestor);
      if (owner) return owner;
    }
    return undefined;
  }

  for (const row of container.querySelectorAll(sidebarConversationRows)) {
    if (row.closest(own) || row.parentElement?.closest(sidebarConversationRows)) continue;
    const keys = getSidebarConversationProjectKeys(row);
    const owner = keys.length
      ? projects.find((project) => project.keys.some((key) => keys.includes(key)))
      : ownerOf(row);
    owner?.rows.push(row);
  }
  for (const button of buttons) {
    const owner = ownerOf(button);
    if (owner && !owner.indexBlock?.contains(button)) owner.controls.push(button);
  }
  return { projects, virtualList };
}

function inVirtualRow(element: Element, sidebar: Element | null) {
  for (let row: Element | null = element; row && row !== sidebar; row = row.parentElement) {
    if (isSidebarVirtualRow(row)) return true;
  }
  return false;
}

function rowLink(row: Element) {
  return row.closest('a[href]') ?? row.querySelector('a[href]');
}

function rowKey(row: Element): string | Element {
  for (const name of ['data-conversation-id', 'data-cascade-id', 'data-trajectory-id']) {
    const id = row.getAttribute(name) ?? rowLink(row)?.getAttribute(name);
    if (id) return id;
  }
  const href = rowLink(row)?.getAttribute('href');
  const url = href && URL.parse(href, 'https://aether.invalid');
  if (url) {
    const routes = [url.pathname, url.hash.slice(1).split('?')[0] ?? ''];
    for (const route of routes) {
      const id = /\/(?:c|conversations?|cascade)\/([^/]+)/i.exec(route)?.[1];
      if (isConversationId(id)) return id;
    }
    const hashQuery = new URLSearchParams(url.hash.split('?')[1]);
    for (const name of [
      'conversationId',
      'conversation_id',
      'cascadeId',
      'cascade_id',
      'trajectoryId',
    ]) {
      const id = [url.searchParams.get(name), hashQuery.get(name)].find(isConversationId);
      if (id) return id;
    }
    const route = url.pathname + url.search + url.hash;
    if (route !== '/') return route;
  }
  return row;
}

function currentKey(doc: Document) {
  const id = findActiveConversationId(doc);
  if (id) return id;
  for (const row of doc.querySelectorAll(sidebarConversationRows)) {
    if (row.matches(selected) || rowLink(row)?.matches(selected)) return rowKey(row);
  }
  return doc.querySelector(chat.conversation);
}

export function createSidebarEnhancements(doc: Document, activity: ActivitySignal): RendererModule {
  const win = doc.defaultView;
  const Observer = win?.MutationObserver;
  const hiddenRows = new Set<Element>();
  const overrides = new Map<string, 'expanded' | 'collapsed'>();
  const automaticallyExpanded = new Set<string>();
  const toggles = new Map<
    string,
    { button: HTMLButtonElement; label: Element; events: AbortController }
  >();
  let limit: number | null = null;
  let sidebar: Element | null = null;
  let nativeControls = new Set<HTMLElement>();
  let controls = new Map<HTMLElement, string>();
  let automaticClick: HTMLElement | null = null;
  let style: HTMLStyleElement | undefined;
  let sidebarObserver: MutationObserver | undefined;

  function setHidden(next: Set<Element>) {
    let changed = false;
    for (const row of hiddenRows) {
      if (!next.has(row)) {
        row.removeAttribute(limitHidden);
        changed = true;
      }
    }
    hiddenRows.clear();
    for (const row of next) {
      const value = row.closest(flowItem) ? 'flow' : '';
      if (row.getAttribute(limitHidden) !== value) {
        row.setAttribute(limitHidden, value);
        changed = true;
      }
      hiddenRows.add(row);
    }
    return changed;
  }

  function markNativeControls(next: Set<HTMLElement>) {
    for (const button of nativeControls) {
      if (!next.has(button)) button.removeAttribute(sidebarMoreAttribute);
    }
    for (const button of next) {
      if (button.getAttribute(sidebarMoreAttribute) !== '')
        button.setAttribute(sidebarMoreAttribute, '');
    }
    nativeControls = next;
  }

  function dropToggle(key: string) {
    const toggle = toggles.get(key);
    toggle?.events.abort();
    toggle?.button.remove();
    toggles.delete(key);
  }

  function updateToggle(key: string, anchor: Element, expanded: boolean, text: string) {
    const parent = anchor.parentElement;
    if (!parent) return false;
    let toggle = toggles.get(key);
    if (!toggle) {
      const events = new AbortController();
      const label = doc.createElement('span');
      label.setAttribute('data-aether-ui', 'project-limit-label');
      const { element: button } = createButton(doc, {
        variant: 'ghost',
        size: 'sm',
        icon: label,
        signal: events.signal,
        onClick(event) {
          event.stopPropagation();
          overrides.set(key, overrides.get(key) === 'expanded' ? 'collapsed' : 'expanded');
          syncSidebar();
        },
      });
      button.setAttribute('data-aether-ui', 'project-limit-toggle');
      for (const child of button.children)
        child.setAttribute('data-aether-ui', 'project-limit-control');
      toggle = { button, label, events };
      toggles.set(key, toggle);
    }
    const { button, label } = toggle;
    if (label.textContent !== text) label.textContent = text;
    const changed = button.getAttribute('aria-expanded') !== String(expanded);
    if (changed) button.setAttribute('aria-expanded', String(expanded));

    if (
      anchor.matches(flowItem) &&
      !anchor.matches(`${sidebarConversationRows}, ${hostButton}, a[href]`)
    ) {
      if (button.parentElement === anchor) return changed;
      anchor.append(button);
    } else {
      if (anchor.nextSibling === button) return changed;
      parent.insertBefore(button, anchor.nextSibling);
    }
    return true;
  }

  function syncSidebar() {
    const projectLimit = limit;
    if (projectLimit === null) return;
    sidebar = findSidebarProjectContainer(doc);
    const buttons = new Set(
      Array.from(sidebar?.querySelectorAll<HTMLElement>(hostButton) ?? []).filter(
        (button) => !button.closest(`${own}, ${sidebarConversationRows}`) && readControl(button),
      ),
    );
    markNativeControls(buttons);
    const { projects, virtualList } =
      sidebar && projectLimit
        ? listProjects(sidebar, buttons)
        : { projects: [], virtualList: null };
    const nextHidden = new Set<Element>();
    const nextToggles = new Set<string>();
    const nextControls = new Map<HTMLElement, string>();
    const expand: { key: string; button: HTMLElement }[] = [];
    let changed = false;
    function canLimit(row: Element) {
      return row.closest(flowItem) || (!virtualList?.contains(row) && !inVirtualRow(row, sidebar));
    }
    function canAnchor(row: Element) {
      return !row.parentElement?.matches(`${hostButton}, a[href]`);
    }
    function canClick(button: HTMLElement) {
      return (
        !button.closest(unavailable) &&
        !button.matches(":disabled, [aria-disabled='true']") &&
        (button.hasAttribute(limitHidden) || button.getClientRects?.().length !== 0)
      );
    }
    for (const project of projects) {
      const key = project.keys[0];
      if (!key) continue;
      for (const button of project.controls) nextControls.set(button, key);
      if (projectLimit === -1) {
        const button = project.controls.find(
          (item) => readControl(item)?.kind === 'more' && canClick(item),
        );
        if (button && !automaticallyExpanded.has(key)) expand.push({ key, button });
        continue;
      }

      const rows = project.rows.filter(
        (row) => canLimit(row) && !row.closest("[hidden], [aria-hidden='true']"),
      );
      const nativeMore = project.controls.find(
        (button) => !button.closest(unavailable) && readControl(button)?.kind === 'more',
      );
      if (!nativeMore) automaticallyExpanded.delete(key);
      const expanded = overrides.get(key) === 'expanded';
      const anchor = (expanded ? rows : rows.slice(0, projectLimit)).findLast(canAnchor);
      if (!anchor) continue;
      for (const button of project.controls) nextHidden.add(button);
      if (rows.length <= projectLimit && !nativeMore) continue;
      if (
        nativeMore &&
        (expanded || rows.length < projectLimit) &&
        !automaticallyExpanded.has(key) &&
        canClick(nativeMore)
      ) {
        expand.push({ key, button: nativeMore });
      }
      if (!expanded) {
        for (const row of rows.slice(projectLimit)) {
          const block = row.closest(flowItem);
          nextHidden.add(
            block?.querySelectorAll(sidebarConversationRows).length === 1 ? block : row,
          );
        }
      }
      const control = nativeMore && readControl(nativeMore);
      const nativeCount = control?.kind === 'more' ? control.count : 0;
      const remaining = Math.max(0, rows.length - projectLimit) + (nativeCount ?? 0);
      const label = remaining
        ? `展开其余 ${remaining}${nativeCount === null ? '+' : ''} 条`
        : '展开更多';
      nextToggles.add(key);
      if (updateToggle(key, anchor, expanded, expanded ? '收起' : label)) changed = true;
    }
    if (setHidden(nextHidden)) changed = true;
    for (const key of toggles.keys()) {
      if (!nextToggles.has(key)) {
        dropToggle(key);
        changed = true;
      }
    }
    controls = nextControls;
    for (const { key, button } of expand) {
      if (!button.isConnected) continue;
      automaticallyExpanded.add(key);
      automaticClick = button;
      try {
        button.click();
      } finally {
        automaticClick = null;
      }
    }
    if (changed) doc.dispatchEvent(new Event(sidebarLimitChange));
  }

  function nativeClick(event: Event) {
    const target = event.target as Node | null;
    const button = target && elementOf(target)?.closest<HTMLElement>(hostButton);
    if (!button || button === automaticClick || button.closest(own)) return;
    const key = controls.get(button);
    const control = key && readControl(button);
    if (!key || !control) return;
    if (limit === -1 || control.kind === 'more') automaticallyExpanded.add(key);
    if (limit === -1) return;
    overrides.set(key, control.kind === 'less' ? 'collapsed' : 'expanded');
    syncSidebar();
  }

  function setLimit(value: number | null) {
    if (value === limit) return;
    limit = value;
    overrides.clear();
    automaticallyExpanded.clear();
    if (limit === null) {
      sidebarObserver?.disconnect();
      sidebarObserver = undefined;
      doc.removeEventListener('click', nativeClick, true);
      sidebar = null;
      controls.clear();
      markNativeControls(new Set());
      const changed = setHidden(new Set()) || toggles.size > 0;
      for (const key of toggles.keys()) dropToggle(key);
      style?.remove();
      style = undefined;
      if (changed) doc.dispatchEvent(new Event(sidebarLimitChange));
      return;
    }
    if (!style) {
      style = doc.createElement('style');
      style.setAttribute('data-aether-ui', 'sidebar-enhancements-style');
      style.textContent = `${AETHER_UI_CSS}
        [${limitHidden}=''],
        [data-aether-partition-flow] [${limitHidden}='flow']:is(${flowItem}, ${flowItem} *) {
          display: none !important;
        }
        ${sidebarMoreControls} {
          font-size: 11px !important; font-weight: 400 !important;
          color: var(--muted-foreground, GrayText);
          padding-block: 3px; min-block-size: 22px;
        }
        ${sidebarMoreControls}:is(:hover, :focus-visible) { color: var(--foreground, CanvasText); }
        [data-aether-ui="project-limit-toggle"] { display: flex; margin-inline-start: 8px; }
      `;
      (doc.head ?? doc.documentElement).append(style);
      doc.addEventListener('click', nativeClick, true);
      if (Observer) {
        sidebarObserver = new Observer((records) => {
          if (
            records.some(
              (record) =>
                hostChange(record) &&
                (!sidebar?.isConnected ||
                  sidebar.contains(record.target) ||
                  [...record.removedNodes].some((node) => sidebar && node.contains(sidebar))),
            )
          )
            syncSidebar();
        });
        sidebarObserver.observe(doc.body ?? doc.documentElement, {
          childList: true,
          characterData: true,
          subtree: true,
          attributes: true,
          attributeFilter: [
            ...sidebarProjectAttributes,
            'hidden',
            'aria-hidden',
            'aria-expanded',
            'disabled',
            'aria-disabled',
            'data-aether-flow-item',
            'data-aether-partition-hidden',
          ],
        });
      }
    }
    syncSidebar();
  }

  type Key = string | Element;
  const unread = new Set<Key>();
  let baseTitle = '';
  let ownedTitle: string | null = null;
  let active: Key | null = null;
  let viewed: Key | null = null;
  let phase: ActivityPhase = 'idle';
  let running = new Set<Key>();
  let unsubscribe: (() => void) | undefined;
  let titleObserver: MutationObserver | undefined;
  let navigationObserver: MutationObserver | undefined;
  const navigation = (win as (Window & { navigation?: EventTarget }) | null)?.navigation;

  function syncTitle() {
    if (doc.title !== ownedTitle) baseTitle = doc.title;
    ownedTitle = unread.size ? `(${unread.size}) ${baseTitle}` : null;
    const title = ownedTitle ?? baseTitle;
    if (doc.title !== title) doc.title = title;
  }

  function acknowledgeCurrent() {
    const key = currentKey(doc);
    if (key === viewed) return;
    viewed = key;
    if (key !== null && unread.delete(key)) syncTitle();
  }

  function acknowledgeWindow() {
    if (doc.hidden || !doc.hasFocus()) return;
    unread.clear();
    syncTitle();
  }

  function nextActivity(snapshot: ActivitySnapshot, initial = false) {
    const key = currentKey(doc);
    const next = new Set(Array.from(snapshot.sidebarStates.keys(), rowKey));
    if (!initial) {
      for (const previous of running) {
        if (!next.has(previous) && previous !== key) unread.add(previous);
      }
      if (
        key !== null &&
        key === active &&
        !snapshot.isRenderActive &&
        working.has(phase) &&
        snapshot.phase === 'completed'
      ) {
        unread.add(key);
      }
      if (key !== null && (key !== active || snapshot.isRenderActive)) unread.delete(key);
    }
    active = key;
    viewed = key;
    phase = snapshot.phase;
    running = next;
    syncTitle();
  }

  function setBadge(enabled: boolean) {
    if (enabled === !!unsubscribe) return;
    if (!enabled) {
      unsubscribe?.();
      unsubscribe = undefined;
      titleObserver?.disconnect();
      titleObserver = undefined;
      navigationObserver?.disconnect();
      navigationObserver = undefined;
      win?.removeEventListener('focus', acknowledgeWindow);
      doc.removeEventListener('visibilitychange', acknowledgeWindow);
      win?.removeEventListener('popstate', acknowledgeCurrent);
      win?.removeEventListener('hashchange', acknowledgeCurrent);
      navigation?.removeEventListener('currententrychange', acknowledgeCurrent);
      unread.clear();
      running.clear();
      active = null;
      viewed = null;
      phase = 'idle';
      syncTitle();
      return;
    }
    baseTitle = doc.title;
    nextActivity(activity.getSnapshot(), true);
    unsubscribe = activity.subscribe(nextActivity);
    win?.addEventListener('focus', acknowledgeWindow);
    doc.addEventListener('visibilitychange', acknowledgeWindow);
    win?.addEventListener('popstate', acknowledgeCurrent);
    win?.addEventListener('hashchange', acknowledgeCurrent);
    navigation?.addEventListener('currententrychange', acknowledgeCurrent);
    if (Observer) {
      titleObserver = new Observer((records) => {
        if (records.some(hostChange)) syncTitle();
      });
      titleObserver.observe(doc.head ?? doc.documentElement, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      navigationObserver = new Observer((records) => {
        if (unread.size && records.some(hostChange)) acknowledgeCurrent();
      });
      navigationObserver.observe(doc.body ?? doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [
          ...sessionAnchorAttributes,
          'data-selected',
          'aria-selected',
          'aria-current',
        ],
      });
    }
  }

  function update({ config }: RendererState) {
    setLimit(config.enabled ? config.workflow.sidebarProjectLimit : null);
    setBadge(config.enabled && config.workflow.taskbarUnreadBadge);
  }

  return {
    mount: update,
    update,
    unmount() {
      setLimit(null);
      setBadge(false);
    },
  };
}
