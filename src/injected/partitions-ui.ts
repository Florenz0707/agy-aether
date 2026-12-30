import {
  isSafePartitionKey,
  type ProjectPartition,
  type ProjectPartitionsState,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findSidebarProjectContainer,
  findSidebarProjectItems,
  findSidebarVirtualList,
  findSidebarVirtualizer,
  getSidebarConversationProjectKeys,
  getSidebarProjectKeys,
  getSidebarProjectLabel,
  sidebarActionItems,
  sidebarActionMenus,
  sidebarActionPopovers,
  sidebarActionTriggers,
  sidebarConversationRows,
  sidebarDensityProjectRows,
  sidebarLimitChange,
  sidebarLimitHidden,
  sidebarLimitToggle,
  sidebarMoreControls,
  sidebarProjectAttributes,
  sidebarProjectsHeading,
  sidebarSectionHeaders,
  type SidebarVirtualizer,
  type SidebarVirtualizerOptions,
} from './selectors.ts';
import {
  attachTooltip,
  createButton,
  createCheckbox,
  createInput,
  createModal,
  createPopConfirm,
  createFieldError,
  createToastManager,
  ensureUiKitStyle,
  type Modal,
  type PopConfirm,
  type ToastOptions,
} from './ui-kit.ts';

const own = '[data-aether-ui]';
const collapsedAttribute = 'data-aether-partition-hidden';
const flowAttribute = 'data-aether-partition-flow';
const flowItemAttribute = 'data-aether-flow-item';
const ordinaryAttribute = 'data-aether-partition-ordinary';
const memberAttribute = 'data-aether-partition-member';
const positionAttribute = 'data-aether-partition-pos';
const uiKitStyle = "[data-aether-ui='ui-kit-style']";
const menuRoots = `${sidebarActionMenus}, ${sidebarActionPopovers}`;
const menuItems = `${sidebarActionItems}, button, [role='button']`;
const saveError = '无法保存分组，已恢复';
const submenuLeaveMs = 150;
const menuVisibility = "[hidden], [inert], [aria-hidden='true'], [data-state='closed'], .hidden";
const menuAttributes = [
  'hidden',
  'inert',
  'aria-hidden',
  'data-state',
  'style',
  'class',
  'id',
  'aria-controls',
  'aria-labelledby',
  'aria-expanded',
  'data-radix-menu-content',
  'data-radix-context-menu-content',
  'data-radix-dropdown-menu-content',
  'data-radix-popper-content-wrapper',
  'data-floating-ui-portal',
  'data-slot',
  'role',
];
const menuOpeningMs = 400;
const dragType = 'application/x-aether-project';
const maxNameLength = 128;
const observerWindowMs = 100;
const observerSyncLimit = 8;
const observerDelayMs = 50;
const MAX_EXPANDED_VIRTUAL_ROWS = 600;

const sidebarProjectSurface = `${sidebarDensityProjectRows}, [data-testid='project-header-container']`;
const sidebarHierarchyScope = `:where([${ordinaryAttribute}], [${flowAttribute}])`;
const hiddenMember = `[${sidebarLimitHidden}], [hidden], [aria-hidden='true']`;
const cardContent = `${sidebarConversationRows}, ${sidebarMoreControls}, ${sidebarLimitToggle}`;

const css = `
[data-aether-partition-hidden] { display: none !important; }
[data-aether-partition-flow] {
  display: flex !important; flex-direction: column !important; row-gap: 0 !important;
  height: auto !important; min-height: 100%;
}
[data-aether-partition-flow] > [data-aether-flow-item]:not(${sidebarLimitToggle}) {
  position: static !important; transform: none !important; inset: auto !important;
}
[data-aether-partition-flow] > [data-aether-ui] { flex: none; }
[data-aether-ui='partition-toolbar'], [data-aether-ui='partition-header'] {
  box-sizing: border-box; display: flex; gap: 4px; align-items: center;
  min-inline-size: 0; color: var(--muted-foreground, GrayText);
}
[data-aether-ui='partition-toolbar'] {
  position: relative; background: transparent;
  padding-inline: 8px; padding-block: 1px;
  margin-block-end: var(--aether-partition-header-padding, 4px);
}
.aether-partition-title { font-size: 11.5px; font-weight: 600; }
.aether-partition-count {
  padding-inline: 5px; border-radius: 999px;
  background: color-mix(in srgb, currentColor 9%, transparent);
  font-size: 10.5px; line-height: 16px; font-variant-numeric: tabular-nums;
}
.aether-partition-actions { display: flex; margin-inline-start: auto; gap: 2px; }
[data-aether-ui='partition-header'] .aether-partition-actions {
  position: absolute; inset-inline-end: 3px; inset-block-start: 50%;
  transform: translateY(-50%); opacity: 0; pointer-events: none;
}
[data-aether-ui='partition-header']:is(:hover, :focus-within) .aether-partition-actions {
  opacity: 1; pointer-events: auto;
}
[data-aether-ui='partition-header']:is(:hover, :focus-within) .aether-partition-toggle {
  padding-inline-end: calc(2 * var(--aether-partition-button-size, 26px) + 4px);
}
@media (hover: none) {
  [data-aether-ui='partition-header'] .aether-partition-actions {
    position: static; transform: none; opacity: 1; pointer-events: auto;
  }
  [data-aether-ui='partition-header']:is(:hover, :focus-within) .aether-partition-toggle {
    padding-inline-end: 5px;
  }
}
[data-aether-ui='partition-toolbar'] .aether-button[data-size='icon'],
[data-aether-ui='partition-header'] .aether-button[data-size='icon'] {
  inline-size: var(--aether-partition-button-size, 26px);
  min-block-size: var(--aether-partition-button-size, 26px); border-radius: 6px;
}
.aether-partition-trash {
  position: relative; inline-size: 9px; block-size: 8px; margin-block-start: 3px;
  border: 1px solid currentColor; border-block-start: 0; border-radius: 0 0 2px 2px;
}
.aether-partition-trash::before, .aether-partition-trash::after {
  content: ''; position: absolute; inset-inline: -2px; inset-block-start: -2px;
  border-block-start: 1px solid currentColor;
}
.aether-partition-trash::after { inset-inline: 2px; inset-block-start: -4px; }
[data-aether-ui='partition-toolbar'] > .aether-partition-actions .aether-button,
[data-aether-ui='partition-header'] .aether-partition-actions .aether-button {
  background: transparent; color: inherit;
}
[data-aether-ui='partition-toolbar'] > .aether-partition-actions .aether-button:enabled:hover,
[data-aether-ui='partition-header'] .aether-partition-actions .aether-button:enabled:hover,
[data-aether-ui='partition-header'] .aether-partition-toggle:enabled:hover {
  background: color-mix(in srgb, currentColor 8%, transparent);
}
[data-aether-partition-pos]:not([data-aether-partition-pos] *),
[data-aether-partition-flow] > [data-aether-flow-item][data-aether-partition-pos] {
  box-sizing: border-box;
  inline-size: auto !important; width: auto !important;
  max-inline-size: calc(100% - 8px) !important;
  align-self: stretch; min-inline-size: 0; overflow-x: clip;
  --aether-partition-edge: color-mix(in srgb, var(--foreground, CanvasText) 5.5%, transparent);
  background-color: color-mix(in srgb, var(--foreground, CanvasText) 2.8%, transparent);
  border-inline: 1px solid var(--aether-partition-edge);
  margin-inline: 4px;
}
[data-aether-partition-pos='single'], [data-aether-partition-pos='first'] {
  border-start-start-radius: 9px; border-start-end-radius: 9px;
  border-block-start: 1px solid var(--aether-partition-edge);
}
:is([data-aether-partition-pos='single'], [data-aether-partition-pos='last'],
  [data-aether-partition-member][data-aether-partition-pos='middle']:has([data-aether-partition-pos='last'])):not([data-aether-partition-pos] *) {
  border-end-start-radius: 9px; border-end-end-radius: 9px;
  border-block-end: 1px solid var(--aether-partition-edge);
  margin-block-end: var(--aether-partition-card-gap, 7px);
}
[data-aether-partition-member]:not([data-aether-partition-pos]) { display: none !important; }
${sidebarHierarchyScope} :is(${sidebarProjectSurface}):not(:where(${sidebarMoreControls})) {
  font-size: 13px !important; font-weight: 500;
}
${sidebarHierarchyScope} :is(${sidebarProjectSurface}):not([data-aether-partition-pos]) {
  background-color: transparent !important;
}
${sidebarHierarchyScope} :is(${sidebarProjectSurface}):not([data-aether-partition-pos], [data-aether-partition-pos] *):is(:hover, [data-selected="true"], [aria-selected="true"], [aria-current="page"], [aria-current="true"]) {
  background-color: color-mix(in srgb, var(--foreground, CanvasText) 2.8%, transparent) !important;
}
${sidebarHierarchyScope} :is(${sidebarProjectSurface}) :is(div, a, button):not([data-aether-ui], [data-aether-partition-pos], :hover) {
  background-color: transparent !important;
}
${sidebarHierarchyScope} :is(${sidebarProjectSurface}) :is([data-project-label], [data-testid='project-name'], [data-testid='workspace-name'], .truncate):not(:where(${sidebarMoreControls}, ${sidebarMoreControls} *)) {
  font-size: 13px !important;
}
${sidebarHierarchyScope} :is(${sidebarConversationRows}),
${sidebarHierarchyScope} :is(${sidebarConversationRows}) :is([data-testid*='conversation-title'], .truncate) {
  font-size: 12px !important;
}
[data-aether-partition-member][data-aether-partition-pos] :is(${sidebarProjectSurface}):not([data-aether-partition-pos]) {
  background-color: transparent !important;
}
[data-aether-partition-member][data-aether-partition-pos] {
  position: relative;
  color: var(--foreground, CanvasText);
  padding-inline-start: 0;
}
[data-aether-partition-flow] > [data-aether-flow-item][data-aether-partition-pos][data-aether-partition-member] {
  position: relative !important;
}
[data-aether-partition-member][data-aether-partition-pos] :is(${sidebarConversationRows}) {
  position: relative; box-sizing: border-box;
  margin-inline-start: 16px; max-inline-size: calc(100% - 16px);
}
[data-aether-partition-member][data-aether-partition-pos]:is(${sidebarConversationRows}) {
  padding-inline-start: 16px;
}
[data-aether-ui='partition-guide'] {
  position: absolute; z-index: 1; inline-size: 1px;
  background: color-mix(in srgb, var(--foreground, CanvasText) 12%, transparent);
  border-end-start-radius: 1px; border-end-end-radius: 1px; pointer-events: none;
}
[data-aether-partition-member][data-aether-partition-pos] ${sidebarMoreControls}:not(:where(:is(${sidebarConversationRows}) *)) {
  margin-inline-start: 16px;
}
[data-aether-partition-member][data-aether-partition-pos]${sidebarMoreControls} {
  padding-inline-start: 16px;
}
[data-aether-partition-member][data-aether-partition-pos] ${sidebarLimitToggle}.aether-button,
[data-aether-partition-member][data-aether-partition-pos]${sidebarLimitToggle}.aether-button {
  padding-block-end: 7px;
}
[data-aether-partition-member][data-aether-partition-pos]${sidebarLimitToggle}.aether-button {
  margin-inline: 4px; border-inline-color: var(--aether-partition-edge);
}
[data-aether-partition-member][data-aether-partition-pos] :is(${sidebarConversationRows}),
[data-aether-partition-member][data-aether-partition-pos]:is(${sidebarConversationRows}) {
  min-inline-size: 0; color: var(--muted-foreground, GrayText);
  &:is(:hover, :focus-within, [aria-selected='true'], [data-selected='true'], [aria-current='page'], [aria-current='true']),
  &:has([aria-selected='true'], [data-selected='true'], [aria-current='page'], [aria-current='true']) {
    color: var(--foreground, CanvasText);
  }
}
[data-aether-partition-member][data-aether-partition-pos]
  :is(.truncate, [data-project-label], [data-testid='project-name'], [data-testid='workspace-name'], [data-testid*='conversation-title']) {
  min-inline-size: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
[data-aether-ui='partition-header'] {
  position: relative; padding: var(--aether-partition-header-padding, 4px) 3px;
}
[data-aether-ui='partition-header'][data-drag-over] {
  outline: 1px dashed var(--primary, currentColor); outline-offset: -1px;
}
[data-aether-ui='partition-header'] .aether-partition-toggle {
  display: flex; flex: 1; min-inline-size: 0;
  min-block-size: var(--aether-partition-button-size, 26px); padding-inline: 5px;
  text-align: start; font-size: 13.5px; font-weight: 700; color: var(--foreground, CanvasText);
}
.aether-partition-toggle .aether-button-label,
.aether-partition-name { min-inline-size: 0; }
.aether-partition-name { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
[data-aether-ui='partition-divider'] {
  block-size: 1px; margin-inline: 8px;
  margin-block: 0 var(--aether-partition-section-gap, 9px);
  background: color-mix(in srgb, var(--foreground, CanvasText) 11%, transparent);
}
[data-aether-ui='partition-group-form'] { display: grid; gap: 8px; }
[data-aether-ui='partition-group-form'] .aether-input { inline-size: 100%; }
.aether-partition-picker-heading {
  display: flex; justify-content: space-between; align-items: baseline;
  gap: 8px; margin-block-start: 6px;
}
.aether-partition-picker {
  display: grid; align-content: start; gap: 2px; max-block-size: min(36vh, 260px);
  overflow: auto; padding: 4px; border: 1px solid var(--aether-ui-border); border-radius: 8px;
}
.aether-partition-picker .aether-checkbox {
  inline-size: 100%; min-inline-size: 0; text-align: start; padding: 5px 6px;
}
.aether-partition-picker .aether-checkbox[hidden] { display: none; }
.aether-partition-picker-name, .aether-partition-current {
  min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.aether-partition-current {
  margin-inline-start: auto; max-inline-size: 45%; padding-inline: 6px;
  color: var(--muted-foreground, GrayText); border-radius: 999px;
  background: color-mix(in srgb, currentColor 8%, transparent); font-size: 11px;
}
[data-aether-ui='partition-menu'],
[data-aether-ui='partition-menu-submenu'] { min-inline-size: 0; color: inherit; font: inherit; }
[data-aether-ui='partition-menu-submenu'],
[data-aether-ui='partition-context-menu'] {
  position: fixed; z-index: 9999; box-sizing: border-box; pointer-events: auto;
  inline-size: min(192px, calc(100vw - 16px)); max-block-size: calc(100vh - 16px);
  overflow: auto; padding: 5px; border: 1px solid var(--aether-ui-border);
  border-radius: 9px; background: var(--aether-ui-popover);
  color: var(--foreground, CanvasText); box-shadow: 0 6px 20px #0003;
}
[data-aether-ui='partition-context-menu']:has([aria-expanded='true']) { overflow: visible; }
[data-aether-ui='partition-menu'] .aether-button,
[data-aether-ui='partition-menu-submenu'] .aether-button {
  display: flex; inline-size: 100%; min-block-size: 26px;
  justify-content: start; padding: 3px 8px; border-radius: 5px;
  color: inherit; text-align: start;
}
:is([data-aether-ui='partition-menu'], [data-aether-ui='partition-menu-submenu'])
  .aether-button:is(:enabled:hover, :focus-visible, [data-active], [aria-expanded='true']) {
  background: color-mix(in srgb, currentColor 9%, transparent);
  color: inherit;
}
[data-aether-ui='partition-menu'] .aether-button-label,
[data-aether-ui='partition-menu-submenu'] .aether-button-label {
  min-inline-size: 0; overflow-wrap: anywhere;
}
.aether-partition-submenu-caret { margin-inline-start: auto; }
.aether-partition-menu-mark { min-inline-size: 1em; }
[data-aether-ui='partition-menu-submenu'] [role='separator'] {
  block-size: 1px; margin: 3px 4px; background: var(--aether-ui-border);
}
`;

type Change = (value: ProjectPartitionsState) => ProjectPartitionsState;
type PendingChange = {
  change: Change;
  onSettled?: (saved: boolean) => void;
  optimistic: boolean;
  inlineError: boolean;
};
type CardPosition = 'single' | 'first' | 'middle' | 'last';

function projectsHeading(item: Element) {
  if (item.matches(sidebarProjectsHeading) || item.querySelector(sidebarProjectsHeading))
    return true;
  const heading = item.matches(sidebarSectionHeaders)
    ? item
    : item.querySelector(sidebarSectionHeaders);
  const label = (
    heading ?? (item.matches('h2, h3, h4, [role="heading"]') ? item : null)
  )?.textContent?.trim();
  return !!label && /^(?:projects|workspaces|项目|工作区)$/i.test(label);
}

function visibleMenu(menu: Element) {
  return (
    menu.isConnected &&
    !menu.closest(menuVisibility) &&
    (menu as HTMLElement).style.display !== 'none'
  );
}

function changePartition(
  id: string,
  patch: Partial<Pick<ProjectPartition, 'name' | 'collapsed'>>,
): Change {
  return (value) => {
    const partition = value.partitions.find((entry) => entry.id === id);
    if (
      !partition ||
      (Object.keys(patch) as (keyof typeof patch)[]).every((key) => patch[key] === partition[key])
    ) {
      return value;
    }
    return {
      ...value,
      partitions: value.partitions.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry,
      ),
    };
  };
}

function deletePartition(id: string): Change {
  return (value) =>
    value.partitions.some((partition) => partition.id === id)
      ? {
          ...value,
          partitions: value.partitions.filter((partition) => partition.id !== id),
          projectToPartition: Object.fromEntries(
            Object.entries(value.projectToPartition).filter(([, partition]) => partition !== id),
          ),
        }
      : value;
}

function projectGroup(value: ProjectPartitionsState, project: string) {
  return Object.hasOwn(value.projectToPartition, project)
    ? (value.projectToPartition[project] ?? '')
    : '';
}

function mappedKey(value: ProjectPartitionsState, keys: string[]) {
  return keys.find((key) => Object.hasOwn(value.projectToPartition, key)) ?? keys[0];
}

function assignProject(keys: string[], partition: string): Change {
  return (value) => {
    const project = mappedKey(value, keys);
    if (
      !project ||
      (projectGroup(value, project) === partition &&
        !keys.some((key) => key !== project && Object.hasOwn(value.projectToPartition, key))) ||
      (partition && !value.partitions.some(({ id }) => id === partition))
    )
      return value;
    const projectToPartition = { ...value.projectToPartition };
    for (const key of keys) delete projectToPartition[key];
    if (partition) projectToPartition[project] = partition;
    return { ...value, projectToPartition };
  };
}

function setAttr(element: Element, key: string, value: string | null) {
  if (element.getAttribute(key) === value) return;
  if (value === null) element.removeAttribute(key);
  else element.setAttribute(key, value);
}

function expandableCount(count: number) {
  return Number.isInteger(count) && count > 0 && count <= MAX_EXPANDED_VIRTUAL_ROWS;
}

const allVirtualIndices: NonNullable<SidebarVirtualizer['options']['rangeExtractor']> = ({
  count,
}) => Array.from({ length: count }, (_, index) => index);

function projectRows(container: Element, previousVirtualList?: Element) {
  const items = findSidebarProjectItems(container);
  const virtualList = findSidebarVirtualList(container, items) ?? previousVirtualList;
  let list = virtualList ?? items[0]?.parentElement ?? container;
  while (!virtualList && list !== container && items.some((item) => !list.contains(item))) {
    list = list.parentElement ?? container;
  }
  const candidates = new Map<Element, Element | null>();
  for (const item of items) {
    let row = item;
    while (row.parentElement && row.parentElement !== list) row = row.parentElement;
    if (row.parentElement === list) candidates.set(row, candidates.has(row) ? null : item);
  }
  const rows = new Map(
    [...candidates].filter((entry): entry is [Element, Element] => entry[1] !== null),
  );
  return { list, items: rows, isVirtualized: !!virtualList };
}

const partitionViews = new WeakMap<
  Document,
  {
    container: Element;
    list: Element;
    isVirtualized: boolean;
    expansionActive: boolean;
    minBlockSizeProtected: boolean;
  }
>();

export function getPartitionsDiagnostics(doc: Document) {
  const view = partitionViews.get(doc);
  const container =
    findSidebarProjectContainer(doc) ?? (view?.container.isConnected ? view.container : null);
  const previousVirtualList =
    view?.isVirtualized && view.container === container && container.contains(view.list)
      ? view.list
      : undefined;
  const layout = container ? projectRows(container, previousVirtualList) : undefined;
  const list = layout?.list;
  const children = list ? [...list.children] : [];
  const stats = { maxHooksSeen: 0 };
  const virtualizer =
    container && list && layout?.isVirtualized
      ? findSidebarVirtualizer(list, container, stats)
      : undefined;
  let virtualizerItems: number | null = null;
  try {
    virtualizerItems = virtualizer?.getVirtualItems().length ?? null;
  } catch {
    // A detached host virtualizer can fail to read the current range.
  }
  const count = virtualizer?.options.count;
  return {
    hasContainer: !!container,
    isVirtualized: layout?.isVirtualized ?? false,
    listChildCount: children.length,
    indexedChildCount: children.filter((child) => child.hasAttribute('data-index')).length,
    flowActive: list?.hasAttribute(flowAttribute) ?? false,
    virtualizerFound: !!virtualizer,
    virtualizerCount: count !== undefined && Number.isFinite(count) ? count : null,
    virtualizerItems,
    expansionActive: view?.list === list && (view?.expansionActive ?? false),
    minBlockSizeProtected: view?.list === list && (view?.minBlockSizeProtected ?? false),
    maxHooksSeen: stats.maxHooksSeen,
  };
}

export function createPartitionsUi(doc: Document): RendererModule {
  let renderer: RendererContext;
  let observer: MutationObserver | undefined;
  let syncing = false;
  let observerWindowStart = 0;
  let observerSyncs = 0;
  let observerTimer: ReturnType<typeof setTimeout> | undefined;
  let style: HTMLStyleElement | undefined;
  let kitStyle: HTMLStyleElement | undefined;
  let view: ReturnType<typeof createView> | undefined;
  let toasts: ReturnType<typeof createToastManager> | undefined;
  let store:
    | {
        committed: ProjectPartitionsState;
        pending: PendingChange[];
        saving: boolean;
        revision: number;
      }
    | undefined;
  let stateSource: ProjectPartitionsState | undefined;

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const element = doc.createElement(tag);
    if (text) element.textContent = text;
    return element;
  }

  function current() {
    return store?.pending.reduce(
      (state, entry) => (entry.optimistic ? entry.change(state) : state),
      store.committed,
    );
  }

  function apply(
    change: Change,
    onSettled?: (saved: boolean) => void,
    { optimistic = true, inlineError = false } = {},
  ) {
    const previous = current();
    if (!store || !previous || change(previous) === previous) {
      onSettled?.(true);
      return;
    }
    store.pending.push({ change, optimistic, inlineError, ...(onSettled && { onSettled }) });
    sync();
    if (!store.saving) void persist(store);
  }

  async function persist(active: NonNullable<typeof store>) {
    active.saving = true;
    while (store === active && active.pending.length) {
      const entry = active.pending[0];
      if (!entry) break;
      const next = entry.change(active.committed);
      let succeeded = true;
      if (next !== active.committed) {
        const revision = active.revision;
        try {
          const saved = await renderer.bridge.call('partitions:save', next);
          if (store !== active) return;
          if (active.revision === revision) active.committed = saved;
        } catch {
          if (store !== active) return;
          if (!entry.inlineError) showToast({ message: saveError, tone: 'error' });
          succeeded = false;
        }
      }
      active.pending.shift();
      entry.onSettled?.(succeeded);
      sync();
    }
    active.saving = false;
  }

  function createView(container: Element, list: Element, isVirtualized: boolean) {
    const events = new AbortController();
    const { signal } = events;
    const toolbar = node('div');
    toolbar.setAttribute('data-aether-ui', 'partition-toolbar');
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', '项目分组');
    toolbar.className = 'aether-ui';
    const title = node('span', '分组');
    title.className = 'aether-partition-title';
    const count = node('span');
    count.className = 'aether-partition-count';
    const divider = node('div');
    divider.setAttribute('data-aether-ui', 'partition-divider');
    divider.setAttribute('aria-hidden', 'true');
    const rows = new Map<
      Element,
      {
        slot: Comment | undefined;
        source: Element;
        keys: string[];
        draggable: string | null;
        collapsed: string | null;
        events: AbortController;
      }
    >();
    const slots = new Map<Comment, Element>();
    const flowItems = new Map<
      HTMLElement,
      { order: string; priority: string; hadStyle: boolean }
    >();
    const conversationOwners = new Map<Element, Element>();
    let nestedTails = new Set<Element>();
    const guides = new Map<Element, HTMLDivElement>();
    let guideRanges = new Map<Element, { first: Element; last: Element; inset: number }>();
    const Resize = doc.defaultView?.ResizeObserver;
    const guideResize = Resize && new Resize(positionGuides);
    const ordinaryValue = list.getAttribute(ordinaryAttribute);
    const listStyle = (list as HTMLElement).style;
    let originalMinBlockSize:
      { value: string; priority: string; hadStyle: boolean; hostHeight: number } | undefined;
    let expansion: { virtualizer: SidebarVirtualizer; restore: () => void } | undefined;
    let drag: string | null = null;

    function getProject(item: Element, state = current()) {
      const keys = rows.get(item)?.keys;
      return keys && state ? mappedKey(state, keys) : undefined;
    }

    function assign(project: string, partition: string) {
      const entry = [...rows.values()].find(({ keys }) => keys.includes(project));
      if (entry) assignWithFeedback(entry.keys, partition);
    }

    function icon(glyph: string) {
      const element = node('span', glyph);
      element.setAttribute('aria-hidden', 'true');
      return element;
    }

    function iconButton(icon: Node, ariaLabel: string, onClick: () => void, signal: AbortSignal) {
      const { element } = createButton(doc, {
        variant: 'ghost',
        size: 'icon',
        icon,
        ariaLabel,
        onClick,
        signal,
      });
      const tooltip = attachTooltip(doc, element, { text: ariaLabel });
      return { element, tooltip };
    }

    let modal: Modal | undefined;
    let confirmation: PopConfirm | undefined;

    function projectName(source?: Element, fallback = '项目') {
      return (
        (source && getSidebarProjectLabel(source)) ||
        source
          ?.querySelector("[data-testid='project-name'], [data-testid='workspace-name']")
          ?.textContent?.trim() ||
        source?.getAttribute('aria-label')?.trim() ||
        source?.textContent?.trim() ||
        fallback
      );
    }

    function assignWithFeedback(keys: string[], id: string) {
      const group = current()?.partitions.find((entry) => entry.id === id);
      const source = [...rows.values()].find((row) =>
        row.keys.some((key) => keys.includes(key)),
      )?.source;
      const project = projectName(source, keys[0]);
      apply(assignProject(keys, id), (saved) => {
        if (saved && !signal.aborted)
          showToast({
            message: group
              ? `已将「${project}」加入分组「${group.name}」`
              : `已将「${project}」移出分组`,
            tone: 'success',
          });
      });
    }

    function openGroupModal(partition?: ProjectPartition) {
      const state = current();
      if (!state || modal?.isOpen()) return;
      confirmation?.close();
      confirmation = undefined;
      const controls = new AbortController();
      const { signal } = controls;
      const body = node('div');
      body.setAttribute('data-aether-ui', 'partition-group-form');
      const error = createFieldError(doc);
      const name = createInput(doc, {
        onChange() {
          error.setMessage();
          name.element.removeAttribute('aria-invalid');
        },
        ariaLabel: '分组名称',
        value: partition?.name ?? '',
        signal,
      });
      name.element.maxLength = maxNameLength;
      const selected = new Set<string>();
      const projects = new Map<string, { keys: string[]; label: string }>();
      for (const { keys, source } of rows.values()) {
        const key = mappedKey(state, keys);
        if (key && !projects.has(key)) projects.set(key, { keys, label: projectName(source, key) });
      }
      const selectedCount = node('span');
      selectedCount.setAttribute('role', 'status');
      const heading = node('div');
      heading.className = 'aether-partition-picker-heading';
      heading.append(node('span', '加入项目'), selectedCount);
      const picker = node('div');
      picker.className = 'aether-partition-picker';
      picker.setAttribute('role', 'group');
      picker.setAttribute('aria-label', '可选项目');
      const empty = node('span', '没有匹配的项目');

      function updateCount() {
        selectedCount.textContent = `已选 ${selected.size} 项`;
      }
      const options = [...projects].map(([key, { label }]) => {
        const group = state.partitions.find(({ id }) => id === projectGroup(state, key));
        const checked = group !== undefined && group.id === partition?.id;
        if (checked) selected.add(key);
        const control = createCheckbox(doc, {
          ariaLabel: label,
          value: checked,
          onChange(value) {
            if (value) selected.add(key);
            else selected.delete(key);
            updateCount();
          },
          signal,
        });
        const caption = node('span', label);
        caption.className = 'aether-partition-picker-name';
        control.element.append(caption);
        if (group && !checked) {
          const badge = node('span', `当前：${group.name}`);
          badge.className = 'aether-partition-current';
          control.element.append(badge);
        }
        return { ...control, label: label.toLowerCase() };
      });
      function filterProjects(query: string) {
        const term = query.trim().toLowerCase();
        for (const option of options) option.element.hidden = !option.label.includes(term);
        empty.hidden = options.some(({ element }) => !element.hidden);
      }
      const search = createInput(doc, {
        type: 'search',
        ariaLabel: '搜索项目',
        placeholder: '搜索项目',
        onChange: filterProjects,
        signal,
      });
      picker.append(...options.map(({ element }) => element), empty);
      const nameLabel = node('label', '分组名称');
      const nameId = `aether-group-name-${crypto.randomUUID()}`;
      name.element.setAttribute('id', nameId);
      nameLabel.setAttribute('for', nameId);
      error.element.setAttribute('id', `${nameId}-error`);
      name.element.setAttribute('aria-describedby', `${nameId}-error`);
      body.append(nameLabel, name.element, error.element, heading, search.element, picker);
      filterProjects('');
      updateCount();

      const cancel = createButton(doc, {
        label: '取消',
        variant: 'ghost',
        size: 'sm',
        onClick: () => dialog.close(),
        signal,
      });
      const save = createButton(doc, {
        label: '保存分组',
        variant: 'ghost',
        size: 'sm',
        onClick: saveGroup,
        signal,
      });
      const dialog = createModal(doc, {
        title: partition ? '编辑分组' : '新建分组',
        body,
        footer: [cancel.element, save.element],
        onClose() {
          controls.abort();
          if (modal === dialog) modal = undefined;
        },
      });
      dialog.root.setAttribute('data-aether-ui', 'partition-group-modal');
      let saving = false;

      function setSaving(value: boolean) {
        saving = value;
        save.setLoading(value);
        cancel.setDisabled(value);
        name.setDisabled(value);
        search.setDisabled(value);
        for (const option of options) option.setDisabled(value);
      }

      function saveGroup() {
        if (saving) return;
        const value = name.getValue().trim();
        if (!isSafePartitionKey(value) || value.length > maxNameLength) {
          error.setMessage('请输入有效的分组名称');
          name.element.setAttribute('aria-invalid', 'true');
          name.element.focus();
          return;
        }
        const id = partition?.id ?? `aether-${crypto.randomUUID()}`;
        const members = new Set(selected);
        const change: Change = (before) => {
          let next = partition
            ? changePartition(id, { name: value })(before)
            : {
                ...before,
                partitions: [...before.partitions, { id, name: value, collapsed: false }],
              };
          if (partition && !next.partitions.some((entry) => entry.id === id)) return before;
          for (const [key, { keys }] of projects) {
            const currentKey = mappedKey(next, keys);
            if (members.has(key)) next = assignProject(keys, id)(next);
            else if (currentKey && projectGroup(next, currentKey) === id)
              next = assignProject(keys, '')(next);
          }
          return next;
        };
        error.setMessage();
        setSaving(true);
        apply(
          change,
          (saved) => {
            if (events.signal.aborted) return;
            if (saved) {
              dialog.close();
              showToast({
                message: partition ? `已保存分组「${value}」` : `已新建分组「${value}」`,
                tone: 'success',
              });
            } else if (!signal.aborted && dialog.isOpen()) {
              setSaving(false);
              error.setMessage('无法保存分组，请重试');
              name.element.focus();
            }
          },
          { inlineError: true },
        );
      }

      name.element.addEventListener(
        'keydown',
        (event) => {
          if (event.key !== 'Enter' || event.isComposing) return;
          event.preventDefault();
          saveGroup();
        },
        { signal },
      );
      modal = dialog;
      dialog.open();
      name.element.focus();
    }

    const create = iconButton(
      icon('+'),
      '新建分组',
      () => {
        create.tooltip.hide();
        openGroupModal();
      },
      signal,
    );
    const actions = node('div');
    actions.className = 'aether-partition-actions';
    actions.append(create.element);
    toolbar.append(title, count, actions);

    let menuIntent:
      { trigger: Element; keys: string[]; existing: Set<Element>; expires: number } | undefined;
    let menuView: ReturnType<typeof mountMenu> | undefined;

    function keysForTarget(target: Element) {
      const conversation = target.closest(sidebarConversationRows);
      if (conversation) {
        const keys = getSidebarConversationProjectKeys(conversation);
        if (keys.length) {
          const tracked = [...rows.values()].find((row) =>
            row.keys.some((key) => keys.includes(key)),
          );
          return tracked ? [...new Set([...tracked.keys, ...keys])] : keys;
        }
      }
      for (const [item, row] of rows) {
        if (item.contains(target)) return row.keys;
      }
      let block: Element | null = conversation;
      while (block && block.parentElement !== list) block = block.parentElement;
      const owner = block && conversationOwners.get(block);
      return owner ? rows.get(owner)?.keys : undefined;
    }

    function trackMenuTrigger(event: Event) {
      if (isVirtualized && !list.hasAttribute(flowAttribute)) return;
      const target = event.target as Element | null;
      if (target?.nodeType !== 1 || target.closest(own) || target.closest(sidebarActionMenus))
        return;
      const contextual = event.type === 'contextmenu';
      const click = event as MouseEvent;
      if (!contextual && 'button' in click && click.button !== 0) return;
      const button = target.closest("button, [role='button']");
      const label = button?.getAttribute('aria-label') ?? button?.getAttribute('title') ?? '';
      const trigger =
        target.closest(sidebarActionTriggers) ??
        (/^(?:more(?: actions| options)?|(?:project|conversation|workspace) (?:actions|options)|更多(?:操作|选项)?|(?:项目|工作区|对话|会话)操作)$/i.test(
          label,
        )
          ? button
          : null);
      if (!contextual && !trigger) {
        menuIntent = undefined;
        return;
      }
      const anchor = trigger ?? target;
      const keys = keysForTarget(target);
      if (!keys?.length) {
        menuIntent = undefined;
        return;
      }
      if (anchor === menuView?.trigger && visibleMenu(menuView.menu)) return;
      if (anchor === menuIntent?.trigger && Date.now() < menuIntent.expires) return;
      menuIntent = {
        trigger: anchor,
        keys,
        existing: new Set([...doc.querySelectorAll(menuRoots)].filter(visibleMenu)),
        expires: Date.now() + menuOpeningMs,
      };
    }

    function mountMenu(menu: Element, trigger: Element, keys: string[], local = false) {
      const events = new AbortController();
      const { signal } = events;
      const root = node('div');
      root.className = 'aether-ui';
      root.setAttribute('data-aether-ui', 'partition-menu');
      root.setAttribute('role', 'presentation');
      const choices = node('div');
      choices.className = 'aether-ui';
      const choicesId = `aether-partition-choices-${crypto.randomUUID()}`;
      choices.setAttribute('id', choicesId);
      choices.setAttribute('data-aether-ui', 'partition-menu-submenu');
      choices.setAttribute('role', 'menu');
      choices.setAttribute('aria-label', '加入分组');
      const label = node('span', '加入分组');
      const caret = icon('▸');
      caret.className = 'aether-partition-submenu-caret';
      const action = createButton(doc, {
        icon: label,
        variant: 'ghost',
        size: 'sm',
        ariaLabel: '加入分组',
        onClick: () => openChoices(true),
        signal,
      }).element;
      action.append(caret);
      action.setAttribute('role', 'menuitem');
      action.setAttribute('aria-haspopup', 'menu');
      action.setAttribute('aria-controls', choicesId);
      action.setAttribute('aria-expanded', 'false');
      action.tabIndex = local ? 0 : -1;
      root.append(action);
      menu.append(root);
      let buttons: HTMLButtonElement[] = [];
      let signature = '';
      let leaveTimer: ReturnType<typeof setTimeout> | undefined;
      let choiceListeners: AbortController | undefined;
      let activeChoice = -1;

      function cancelLeave() {
        clearTimeout(leaveTimer);
        leaveTimer = undefined;
      }

      function closeChoices() {
        cancelLeave();
        choices.remove();
        setAttr(action, 'aria-expanded', 'false');
        setAttr(action, 'aria-activedescendant', null);
        activeChoice = -1;
        for (const button of buttons) setAttr(button, 'data-active', null);
      }

      function delayClose() {
        if (!choices.isConnected) return;
        cancelLeave();
        leaveTimer = setTimeout(closeChoices, submenuLeaveMs);
      }

      function close() {
        closeChoices();
        choiceListeners?.abort();
        events.abort();
        root.remove();
        if (local) menu.remove();
      }

      function dismiss() {
        if (!local) {
          closeChoices();
          action.focus();
          return;
        }
        close();
        if ('focus' in trigger && typeof trigger.focus === 'function') trigger.focus();
        if (menuView?.root === root) menuView = undefined;
      }

      function select(partition: string) {
        dismiss();
        assignWithFeedback(keys, partition);
      }

      function update(state: ProjectPartitionsState) {
        const key = mappedKey(state, keys);
        const selected = key ? projectGroup(state, key) : '';
        const options = [...state.partitions, { id: '', name: '移出分组' }];
        const nextSignature = JSON.stringify([selected, options.map(({ id, name }) => [id, name])]);
        if (nextSignature === signature) return;
        signature = nextSignature;
        const previousIndex = activeChoice;
        choiceListeners?.abort();
        choiceListeners = new AbortController();
        const { signal } = choiceListeners;
        buttons = options.map(({ id, name }, index) => {
          const mark = icon(id === selected ? '✓' : '');
          mark.className = 'aether-partition-menu-mark';
          const button = createButton(doc, {
            label: name,
            icon: mark,
            variant: 'ghost',
            size: 'sm',
            onClick: () => select(id),
            signal,
          }).element;
          button.setAttribute('role', 'menuitemradio');
          button.setAttribute('id', `${choicesId}-${index}`);
          button.setAttribute('aria-checked', String(id === selected));
          button.tabIndex = -1;
          return button;
        });
        const separator = node('div');
        separator.setAttribute('role', 'separator');
        choices.replaceChildren(...buttons.slice(0, -1), separator, ...buttons.slice(-1));
        if (choices.isConnected) {
          positionChoices();
          if (previousIndex >= 0) focusChoice(Math.min(previousIndex, buttons.length - 1));
        }
      }

      function positionChoices() {
        if (!choices.isConnected) return;
        const anchor = action.getBoundingClientRect();
        const width = doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth;
        const height = doc.defaultView?.innerHeight ?? doc.documentElement.clientHeight;
        const menuWidth = choices.offsetWidth || Math.min(192, width - 16);
        const menuHeight = choices.offsetHeight || Math.min(buttons.length * 30 + 16, height - 16);
        const right = anchor.right + 6;
        const left = right + menuWidth > width - 8 ? anchor.left - menuWidth - 6 : right;
        choices.style.left = `${Math.max(8, Math.min(left, width - menuWidth - 8))}px`;
        choices.style.top = `${Math.max(8, Math.min(anchor.top, height - menuHeight - 8))}px`;
      }

      function openChoices(focus: boolean) {
        cancelLeave();
        if (!choices.isConnected) {
          doc.body.append(choices);
          setAttr(action, 'aria-expanded', 'true');
          positionChoices();
        }
        if (focus) focusChoice(0);
      }

      function focusChoice(index: number) {
        const button = buttons[index];
        if (!button) return;
        if (activeChoice >= 0) buttons[activeChoice]?.removeAttribute('data-active');
        activeChoice = index;
        button.focus();
        // A host popover can retain focus inside the main menu.
        const focusStayedInMenu = doc.activeElement !== button;
        if (focusStayedInMenu) button.setAttribute('data-active', '');
        setAttr(
          action,
          'aria-activedescendant',
          focusStayedInMenu ? button.getAttribute('id') : null,
        );
      }

      function nativeItems() {
        const menuBoundary = menu.matches(sidebarActionMenus) ? sidebarActionMenus : menuRoots;
        return [...menu.querySelectorAll<HTMLElement>(menuItems)].filter(
          (item) =>
            !root.contains(item) &&
            item.closest(menuBoundary) === menu &&
            !item.closest(menuVisibility) &&
            item.getAttribute('aria-disabled') !== 'true' &&
            !item.matches(':disabled'),
        );
      }

      action.addEventListener('pointerenter', () => openChoices(false), { signal });
      action.addEventListener('pointerleave', delayClose, { signal });
      choices.addEventListener('pointerenter', cancelLeave, { signal });
      choices.addEventListener('pointerleave', delayClose, { signal });
      choices.addEventListener(
        'pointerdown',
        (event) => {
          // Keep the host menu focused when interacting with its portaled submenu.
          event.preventDefault();
          event.stopPropagation();
        },
        { signal },
      );
      menu.addEventListener(
        'pointerover',
        (event) => {
          const target = event.target as Element | null;
          if (target?.nodeType === 1 && !root.contains(target) && target.closest(menuItems))
            closeChoices();
        },
        { signal },
      );
      doc.defaultView?.addEventListener('resize', positionChoices, { signal });
      doc.addEventListener('scroll', positionChoices, { capture: true, signal });
      doc.addEventListener(
        'pointerdown',
        ({ target }) => {
          const node = target as Node | null;
          if (menu.contains(node) || choices.contains(node)) return;
          if (local) {
            close();
            if (menuView?.root === root) menuView = undefined;
          } else closeChoices();
        },
        { signal },
      );

      function keyboard(event: Event) {
        const { key, isComposing } = event as KeyboardEvent;
        const target = event.target as Node;
        const inChoices = choices.contains(target);
        const inAction = action.contains(target);
        if (isComposing) return;
        if (inAction && ['Enter', ' ', 'ArrowRight'].includes(key)) {
          event.preventDefault();
          event.stopPropagation();
          const selected = choices.isConnected && key !== 'ArrowRight' && buttons[activeChoice];
          if (selected) selected.click();
          else openChoices(true);
          return;
        }
        if (
          (inChoices || (inAction && choices.isConnected)) &&
          (key === 'ArrowLeft' || key === 'Escape')
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeChoices();
          action.focus();
          return;
        }
        if (inAction && key === 'Escape' && local) {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
          return;
        }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
        const useChoices = inChoices || (inAction && choices.isConnected && activeChoice >= 0);
        const order = useChoices ? buttons : [...nativeItems(), action];
        const index = useChoices ? activeChoice : order.findIndex((item) => item.contains(target));
        const step = key === 'ArrowUp' ? -1 : 1;
        const next =
          key === 'Home'
            ? order[0]
            : key === 'End'
              ? order.at(-1)
              : order[(index + step + order.length) % order.length];
        if (!next || (!inAction && !useChoices && next !== action)) return;
        event.preventDefault();
        event.stopPropagation();
        if (useChoices) focusChoice(buttons.indexOf(next as HTMLButtonElement));
        else next.focus();
      }
      menu.addEventListener('keydown', keyboard, { capture: true, signal });
      choices.addEventListener('keydown', keyboard, { signal });
      if (local) action.focus();
      return { menu, trigger, root, update, close };
    }

    function syncMenu(state = current()) {
      if (
        menuView &&
        (!menuView.trigger.isConnected ||
          !visibleMenu(menuView.menu) ||
          menuView.root.parentNode !== menuView.menu)
      ) {
        menuView.close();
        menuView = undefined;
      }
      if (!state) return;
      if (menuIntent) {
        if (Date.now() >= menuIntent.expires || !menuIntent.trigger.isConnected)
          menuIntent = undefined;
        else {
          const { trigger, keys, existing } = menuIntent;
          const controls = trigger.getAttribute('aria-controls');
          const id = trigger.getAttribute('id');
          const menus = [...doc.querySelectorAll(menuRoots)].filter(
            (menu) => !menu.closest(own) && visibleMenu(menu),
          );
          const linked = menus.find(
            (menu) =>
              (controls && menu.getAttribute('id') === controls) ||
              (id && menu.getAttribute('aria-labelledby')?.split(/\s+/).includes(id)),
          );
          const opened = menus.filter(
            (menu) =>
              !existing.has(menu) &&
              !menu.parentElement?.closest(sidebarActionMenus) &&
              (menu.matches(sidebarActionMenus) || !menu.querySelector(menuRoots)) &&
              menu.querySelector(menuItems),
          );
          const menu = linked
            ? linked.matches(sidebarActionMenus)
              ? linked
              : (linked.querySelector(sidebarActionMenus) ?? linked)
            : opened.length === 1
              ? opened[0]
              : undefined;
          if (menu) {
            menuIntent = undefined;
            menuView?.close();
            menuView = mountMenu(menu, trigger, keys);
          }
        }
      }
      menuView?.update(state);
    }

    for (const type of ['pointerdown', 'click', 'contextmenu'] as const)
      doc.addEventListener(type, trackMenuTrigger, { capture: true, signal });
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown')
          trackMenuTrigger(event);
      },
      { capture: true, signal },
    );
    doc.addEventListener(
      'contextmenu',
      (event) => {
        syncMenu();
        const target = event.target as Element | null;
        if (event.defaultPrevented || (target && menuView?.trigger.contains(target))) return;
        if (target?.nodeType !== 1 || target.closest(own) || target.closest(sidebarActionMenus))
          return;
        const state = current();
        const keys = keysForTarget(target);
        if (!state || !keys?.length) return;
        event.preventDefault();
        menuView?.close();
        const menu = node('div');
        menu.className = 'aether-ui';
        menu.setAttribute('data-aether-ui', 'partition-context-menu');
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', '项目分组操作');
        const width = doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth;
        const height = doc.defaultView?.innerHeight ?? doc.documentElement.clientHeight;
        menu.style.left = `${Math.max(8, Math.min(event.clientX, width - 200))}px`;
        menu.style.top = `${Math.max(8, Math.min(event.clientY, height - 46))}px`;
        doc.body.append(menu);
        menuView = mountMenu(menu, target, keys, true);
        menuView.update(state);
      },
      { signal },
    );

    function header(initial: ProjectPartition) {
      let partition = initial;
      const root = node('div');
      root.setAttribute('data-aether-ui', 'partition-header');
      root.setAttribute('data-partition-id', partition.id);
      const ownEvents = new AbortController();
      const { signal } = ownEvents;
      root.className = 'aether-ui';
      const chevron = icon('');
      const name = node('span');
      name.className = 'aether-partition-name';
      const caption = node('span');
      caption.className = 'aether-button-label';
      caption.append(chevron, name);
      const toggle = createButton(doc, {
        icon: caption,
        variant: 'ghost',
        size: 'sm',
        onClick: () => apply(changePartition(partition.id, { collapsed: !partition.collapsed })),
        signal,
      }).element;
      toggle.setAttribute('class', 'aether-ui aether-button aether-partition-toggle');
      const actions = node('span');
      actions.className = 'aether-partition-actions';
      const edit = iconButton(
        icon('✎'),
        `编辑 ${partition.name}`,
        () => {
          edit.tooltip.hide();
          openGroupModal(partition);
        },
        signal,
      );
      let deleteConfirmation: PopConfirm | undefined;
      const trash = icon('');
      trash.className = 'aether-partition-trash';
      const remove = iconButton(
        trash,
        `删除 ${partition.name}`,
        () => {
          remove.tooltip.hide();
          confirmation?.close();
          const { id, name } = partition;
          const popConfirm = createPopConfirm(doc, {
            anchor: remove.element,
            title: `删除分组「${name}」？`,
            description: '组内项目不会被删除，将自动移回未分组列表',
            tone: 'danger',
            confirmLabel: '删除分组',
            onConfirm: () =>
              new Promise<void>((resolve, reject) => {
                apply(
                  deletePartition(id),
                  (saved) => {
                    if (!saved) {
                      reject(new Error(saveError));
                      return;
                    }
                    if (!events.signal.aborted) {
                      showToast({ message: `已删除分组「${name}」`, tone: 'success' });
                      if (popConfirm.element.contains(doc.activeElement)) create.element.focus();
                    }
                    resolve();
                  },
                  { optimistic: false, inlineError: true },
                );
              }),
          });
          confirmation = deleteConfirmation = popConfirm;
        },
        signal,
      );
      actions.append(edit.element, remove.element);
      root.append(toggle, actions);
      root.addEventListener(
        'dragover',
        (event) => {
          if (!drag || !event.dataTransfer?.types.includes(dragType)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          root.setAttribute('data-drag-over', '');
        },
        { signal },
      );
      root.addEventListener(
        'dragleave',
        (event) => {
          if (!root.contains(event.relatedTarget as Node | null))
            root.removeAttribute('data-drag-over');
        },
        { signal },
      );
      root.addEventListener(
        'drop',
        (event) => {
          root.removeAttribute('data-drag-over');
          if (!drag || event.dataTransfer?.getData(dragType) !== drag) return;
          event.preventDefault();
          assign(drag, partition.id);
          drag = null;
        },
        { signal },
      );

      return {
        root,
        update(next: ProjectPartition) {
          partition = next;
          const glyph = next.collapsed ? '▸' : '▾';
          if (chevron.textContent !== glyph) chevron.textContent = glyph;
          if (name.textContent !== next.name) name.textContent = next.name;
          setAttr(toggle, 'aria-expanded', String(!next.collapsed));
          setAttr(toggle, 'aria-label', next.name);
          const editLabel = `编辑 ${next.name}`;
          const removeLabel = `删除 ${next.name}`;
          if (edit.element.getAttribute('aria-label') !== editLabel) {
            setAttr(edit.element, 'aria-label', editLabel);
            edit.tooltip.update({ text: editLabel });
          }
          if (remove.element.getAttribute('aria-label') !== removeLabel) {
            setAttr(remove.element, 'aria-label', removeLabel);
            remove.tooltip.update({ text: removeLabel });
          }
        },
        close() {
          ownEvents.abort();
          deleteConfirmation?.close();
          if (confirmation === deleteConfirmation) confirmation = undefined;
          edit.tooltip.destroy();
          remove.tooltip.destroy();
          root.remove();
        },
      };
    }

    type ProjectGroup = {
      partition: ProjectPartition;
      header: ReturnType<typeof header>;
      items: Element[];
    };
    const headers = new Map<string, ReturnType<typeof header>>();

    function track(item: Element, source: Element) {
      let slot: Comment | undefined;
      if (!isVirtualized) {
        // Keep ordinary project rows in their native parent so the host can still update them.
        slot = doc.createComment('aether-project-slot');
        list.insertBefore(slot, item);
        slots.set(slot, item);
      }
      const events = new AbortController();
      const { signal } = events;
      rows.set(item, {
        slot,
        source,
        keys: getSidebarProjectKeys(source),
        events,
        draggable: item.getAttribute('draggable'),
        collapsed: item.getAttribute(collapsedAttribute),
      });
      setAttr(item, 'draggable', 'true');
      item.addEventListener(
        'dragstart',
        (event) => {
          const project = getProject(item);
          const transfer = (event as DragEvent).dataTransfer;
          if (!isSafePartitionKey(project) || !transfer || event.defaultPrevented) return;
          drag = project;
          transfer.setData(dragType, project);
          transfer.effectAllowed = 'move';
        },
        { signal },
      );
      item.addEventListener(
        'dragend',
        () => {
          drag = null;
          for (const header of headers.values()) header.root.removeAttribute('data-drag-over');
        },
        { signal },
      );
    }

    function place(item: Node, before: Node | null) {
      if (item.parentNode !== list || item.nextSibling !== before) list.insertBefore(item, before);
    }

    function release(item: Element, entry: NonNullable<ReturnType<typeof rows.get>>) {
      entry.events.abort();
      const { slot } = entry;
      if (slot) {
        if (item.parentNode === list && slot.parentNode === list && slot.nextSibling !== item) {
          list.insertBefore(item, slot.nextSibling);
        }
        slot.remove();
        slots.delete(slot);
        setAttr(item, collapsedAttribute, entry.collapsed);
        setAttr(item, memberAttribute, null);
        setAttr(item, positionAttribute, null);
      }
      setAttr(item, 'draggable', entry.draggable);
      rows.delete(item);
    }

    function setOrder(item: HTMLElement, order: number) {
      const value = String(order);
      if (item.style.order !== value) item.style.order = value;
    }

    function releaseFlowItem(item: HTMLElement) {
      const original = flowItems.get(item);
      if (!original) return;
      if (
        item.style.order !== original.order ||
        item.style.getPropertyPriority('order') !== original.priority
      ) {
        item.style.setProperty('order', original.order, original.priority);
      }
      if (!original.hadStyle && item.getAttribute('style') === '') item.removeAttribute('style');
      setAttr(item, flowItemAttribute, null);
      setAttr(item, memberAttribute, null);
      setAttr(item, positionAttribute, null);
      setAttr(item, collapsedAttribute, null);
      flowItems.delete(item);
    }

    function flowItem(element: Element, order: number, flow = true) {
      const item = element as HTMLElement;
      if (!flowItems.has(item)) {
        flowItems.set(item, {
          order: item.style.order,
          priority: item.style.getPropertyPriority('order'),
          hadStyle: item.getAttribute('style') !== null,
        });
      }
      setAttr(item, flowItemAttribute, flow ? '' : null);
      setOrder(item, order);
    }

    function markMember(item: Element, partition?: ProjectPartition, pos?: CardPosition) {
      setAttr(item, memberAttribute, partition ? '' : null);
      setAttr(item, positionAttribute, pos ?? null);
      setAttr(item, collapsedAttribute, partition?.collapsed ? '' : null);
    }

    function markCard(
      { header, partition, items }: ProjectGroup,
      tails: Set<Element>,
      ranges: typeof guideRanges,
    ) {
      const visibleItems = new Map<Element, Element[]>();
      let project: Element | undefined;
      for (const item of items) {
        if (rows.has(item)) project = item;
        if (partition.collapsed || item.closest(hiddenMember)) continue;
        const descendants = [...item.querySelectorAll(cardContent)];
        const content = (item.matches(cardContent) ? [item, ...descendants] : descendants).filter(
          (child) => !child.closest(hiddenMember),
        );
        if (
          !rows.has(item) &&
          !content.length &&
          (descendants.length || (!item.childElementCount && !item.textContent?.trim()))
        )
          continue;
        visibleItems.set(item, content);
        if (!project) continue;
        for (const child of content) {
          if (
            !child.matches(sidebarConversationRows) ||
            child.parentElement?.closest(sidebarConversationRows)
          )
            continue;
          const range = ranges.get(project);
          if (range) range.last = child;
          else ranges.set(project, { first: child, last: child, inset: child === item ? 8 : -8 });
        }
      }
      const lastItem = [...visibleItems.keys()].at(-1);
      const tail = lastItem && (visibleItems.get(lastItem)?.at(-1) ?? lastItem);
      setAttr(header.root, positionAttribute, lastItem ? 'first' : 'single');
      for (const item of items) {
        markMember(
          item,
          partition,
          visibleItems.has(item) ? (item === tail ? 'last' : 'middle') : undefined,
        );
      }
      if (tail && tail !== lastItem) {
        setAttr(tail, positionAttribute, 'last');
        tails.add(tail);
      }
    }

    function positionGuides() {
      if (!guideRanges.size || !toolbar.isConnected) return;
      // The toolbar scrolls with the rows, so a single guide spans their gaps.
      const origin = toolbar.getBoundingClientRect();
      const rtl = doc.defaultView?.getComputedStyle?.(toolbar).direction === 'rtl';
      const positions = [...guideRanges].map(([project, { first, last, inset }]) => {
        const start = first.getBoundingClientRect();
        const end = last === first ? start : last.getBoundingClientRect();
        return {
          guide: guides.get(project),
          left: `${(rtl ? start.right - inset - 1 : start.left + inset) - origin.left}px`,
          top: `${start.top - origin.top}px`,
          height: `${Math.max(0, end.top + end.height / 2 - start.top)}px`,
        };
      });
      for (const { guide, left, top, height } of positions) {
        if (!guide) continue;
        if (guide.style.left !== left) guide.style.left = left;
        if (guide.style.top !== top) guide.style.top = top;
        if (guide.style.height !== height) guide.style.height = height;
      }
    }

    function syncGuides(ranges: typeof guideRanges) {
      guideResize?.disconnect();
      guideRanges = ranges;
      for (const [project, guide] of guides) {
        if (ranges.has(project)) continue;
        guide.remove();
        guides.delete(project);
      }
      if (ranges.size) guideResize?.observe(list);
      for (const [project, { first, last }] of ranges) {
        if (!guides.has(project)) {
          const guide = node('div');
          guide.setAttribute('data-aether-ui', 'partition-guide');
          guide.setAttribute('aria-hidden', 'true');
          toolbar.append(guide);
          guides.set(project, guide);
        }
        guideResize?.observe(first);
        if (last !== first) guideResize?.observe(last);
      }
      positionGuides();
    }

    function flowControl(item: HTMLElement, order: number) {
      if (item.parentNode !== list) list.append(item);
      setOrder(item, order);
    }

    function protectVirtualHeight(enabled: boolean) {
      const property = 'min-block-size';
      if (!enabled) {
        if (!originalMinBlockSize) return;
        const { value, priority, hadStyle } = originalMinBlockSize;
        listStyle.setProperty(property, value, priority);
        if (!hadStyle && list.getAttribute('style') === '') list.removeAttribute('style');
        originalMinBlockSize = undefined;
        return;
      }
      const hostHeight = listStyle.height.endsWith('px')
        ? Number.parseFloat(listStyle.height)
        : (originalMinBlockSize?.hostHeight ?? list.getBoundingClientRect().height);
      originalMinBlockSize ??= {
        value: listStyle.getPropertyValue(property),
        priority: listStyle.getPropertyPriority(property),
        hadStyle: list.hasAttribute('style'),
        hostHeight,
      };
      const original = originalMinBlockSize.value;
      const minHeight = Math.max(
        hostHeight,
        original.endsWith('px') ? Number.parseFloat(original) : 0,
      );
      const value = `${minHeight}px`;
      if (
        listStyle.getPropertyValue(property) !== value ||
        listStyle.getPropertyPriority(property) !== 'important'
      )
        listStyle.setProperty(property, value, 'important');
    }

    function clearFlow() {
      setAttr(list, flowAttribute, null);
      protectVirtualHeight(false);
      for (const item of flowItems.keys()) releaseFlowItem(item);
      for (const [item, entry] of rows) release(item, entry);
      conversationOwners.clear();
      for (const entry of headers.values()) entry.root.remove();
      toolbar.remove();
      divider.remove();
    }

    function restoreVirtualizer() {
      const active = expansion;
      expansion = undefined;
      active?.restore();
    }

    function expandVirtualizer(virtualizer: SidebarVirtualizer) {
      const originalSetOptions = virtualizer.setOptions;
      const adjustment = 'shouldAdjustScrollPositionOnItemSizeChange';
      const originalAdjustment = Object.getOwnPropertyDescriptor(virtualizer, adjustment);
      const skipScrollAdjustment = () => false;
      const patchedAdjustment = Reflect.defineProperty(
        virtualizer,
        adjustment,
        originalAdjustment?.configurable === false
          ? { value: skipScrollAdjustment }
          : {
              get: () => skipScrollAdjustment,
              set() {
                // The host can assign its predicate again during a React render.
              },
              configurable: true,
              enumerable: originalAdjustment?.enumerable ?? false,
            },
      );
      let { overscan, rangeExtractor } = virtualizer.options;
      let nativeAdjustment = virtualizer.options[adjustment];
      let hasNativeAdjustment = Object.hasOwn(virtualizer.options, adjustment);
      function nativeOptions(options: SidebarVirtualizerOptions) {
        const result = { ...options, overscan, rangeExtractor };
        if (hasNativeAdjustment) result[adjustment] = nativeAdjustment;
        else delete result[adjustment];
        return result;
      }

      function restorePatch() {
        virtualizer.setOptions = originalSetOptions;
        if (!patchedAdjustment) return;
        if (originalAdjustment) Object.defineProperty(virtualizer, adjustment, originalAdjustment);
        else delete virtualizer[adjustment];
      }

      expansion = {
        virtualizer,
        restore() {
          restorePatch();
          originalSetOptions.call(virtualizer, nativeOptions(virtualizer.options));
          virtualizer.options.onChange?.(virtualizer, false);
        },
      };
      virtualizer.setOptions = function (options) {
        if (options[adjustment] !== skipScrollAdjustment) {
          nativeAdjustment = options[adjustment];
          hasNativeAdjustment = Object.hasOwn(options, adjustment);
        }
        if (options.rangeExtractor !== allVirtualIndices) {
          ({ overscan, rangeExtractor } = options);
        } else if (options.overscan !== virtualizer.options.overscan) {
          // The host can spread the expanded options and supply a new native overscan.
          overscan = options.overscan;
        }
        if (!expandableCount(options.count)) {
          // Keep the flow tall when React switches back to mounting only a window.
          restorePatch();
          expansion = undefined;
          protectVirtualHeight(true);
          originalSetOptions.call(this, nativeOptions(options));
          return;
        }
        if (patchedAdjustment && originalAdjustment?.configurable === false)
          virtualizer[adjustment] = skipScrollAdjustment;
        originalSetOptions.call(this, {
          ...options,
          overscan: Math.max(overscan ?? 0, options.count),
          rangeExtractor: allVirtualIndices,
          ...(hasNativeAdjustment && { [adjustment]: skipScrollAdjustment }),
        });
      };
      virtualizer.setOptions(virtualizer.options);
      if (
        virtualizer.getVirtualItems().length < virtualizer.options.count &&
        typeof virtualizer.measure === 'function'
      )
        virtualizer.measure();
      virtualizer.options.onChange?.(virtualizer, false);
    }

    function renderFlow(
      groups: Map<string, ProjectGroup>,
      groupFor: (item: Element) => ProjectGroup | undefined,
    ) {
      setAttr(list, flowAttribute, '');
      conversationOwners.clear();
      for (const item of flowItems.keys()) {
        if (item.parentNode !== list || (item.matches(own) && !item.matches(sidebarLimitToggle)))
          releaseFlowItem(item);
      }
      let previousIndex = Number.NEGATIVE_INFINITY;
      const children = [...list.childNodes]
        .filter(
          (item): item is Element =>
            item.nodeType === 1 &&
            (!(item as Element).matches(own) || (item as Element).matches(sidebarLimitToggle)),
        )
        .map((item) => {
          const rawIndex = item.getAttribute('data-index');
          const index = rawIndex?.trim() ? Number(rawIndex) : NaN;
          if (Number.isFinite(index)) previousIndex = index;
          // Keep unindexed rows next to their preceding indexed sibling, even after scrolling.
          return { item, index: previousIndex };
        })
        .sort((a, b) => a.index - b.index);
      const ungrouped: Element[] = [];
      const trailing: Element[] = [];
      let block: Element[] | undefined;
      let owner: Element | undefined;
      let heading: Element | undefined;
      for (const { item } of children) {
        if (projectsHeading(item)) {
          heading = item;
          block = undefined;
          owner = undefined;
        } else if (rows.has(item)) {
          const groupItems = groupFor(item)?.items ?? ungrouped;
          groupItems.push(item);
          if (!trailing.length) {
            block = groupItems;
            owner = item;
          }
        } else if (
          trailing.length ||
          (block &&
            (item.matches(sidebarSectionHeaders) || item.querySelector(sidebarSectionHeaders))) ||
          item.matches("[data-sidebar-section-drop-id='standalone']")
        ) {
          trailing.push(item);
        } else if (block) {
          block.push(item);
          if (owner) conversationOwners.set(item, owner);
        } else {
          const position =
            (item as HTMLElement).style.position ||
            doc.defaultView?.getComputedStyle?.(item).position;
          flowItem(item, 0, position !== 'sticky');
          markMember(item);
        }
      }
      const stride = Math.max(10_000, children.length + 1);
      flowControl(toolbar, 1);
      let order = 10;
      for (const group of groups.values()) {
        const { header, items } = group;
        flowControl(header.root, order);
        items.forEach((item, offset) => flowItem(item, order + 1 + offset));
        order += stride;
      }
      if (groups.size) flowControl(divider, order - 2);
      else divider.remove();
      if (heading) {
        const position =
          (heading as HTMLElement).style.position ||
          doc.defaultView?.getComputedStyle?.(heading).position;
        flowItem(heading, order - 1, position !== 'sticky');
        markMember(heading);
      }
      function ungroupedItem(item: Element, order: number) {
        flowItem(item, order);
        markMember(item);
      }
      ungrouped.forEach((item, offset) => ungroupedItem(item, order + offset));
      trailing.forEach((item, offset) => ungroupedItem(item, order + stride + offset));
    }

    function renderOrdinary(
      groups: Map<string, ProjectGroup>,
      groupFor: (item: Element) => ProjectGroup | undefined,
    ) {
      setAttr(list, ordinaryAttribute, '');
      const orderedSlots = [...list.childNodes].filter((item): item is Comment =>
        slots.has(item as Comment),
      );
      for (const slot of orderedSlots) {
        const item = slots.get(slot);
        if (!item) continue;
        const group = groupFor(item);
        if (group) group.items.push(item);
        else {
          if (slot.nextSibling !== item) list.insertBefore(item, slot.nextSibling);
          markMember(item);
        }
      }
      const ordered: Element[] = [toolbar];
      for (const entry of groups.values()) {
        ordered.push(entry.header.root, ...entry.items);
      }
      if (groups.size) ordered.push(divider);
      else divider.remove();
      const heading = [...list.childNodes].find(
        (item): item is Element =>
          item.nodeType === 1 &&
          !(item as Element).matches(own) &&
          projectsHeading(item as Element),
      );
      let before: Node | null = heading ?? orderedSlots[0] ?? null;
      for (const item of ordered.reverse()) {
        place(item, before);
        before = item;
      }
    }

    function render(state: ProjectPartitionsState, items: Map<Element, Element>) {
      if (isVirtualized) {
        const virtualizer = findSidebarVirtualizer(list, container);
        if (expansion && expansion.virtualizer !== virtualizer) {
          protectVirtualHeight(true);
          restoreVirtualizer();
        }
        if (virtualizer && expandableCount(virtualizer.options.count) && !expansion) {
          expandVirtualizer(virtualizer);
          items = projectRows(container, list).items;
        }
        const active = expansion?.virtualizer;
        const fullRange = active && active.getVirtualItems().length >= active.options.count;
        protectVirtualHeight(!fullRange);
        if (
          active &&
          !fullRange &&
          !items.size &&
          !list.hasAttribute(flowAttribute) &&
          [...list.children].filter((row) => !row.matches(own)).length < active.options.count
        )
          return;
      }
      for (const [item, entry] of rows) if (!items.has(item)) release(item, entry);
      for (const [item, source] of items) {
        const entry = rows.get(item);
        if (entry) {
          entry.source = source;
          entry.keys = getSidebarProjectKeys(source);
        } else track(item, source);
      }
      const groups = new Map<string, ProjectGroup>();
      for (const partition of state.partitions) {
        const entry = headers.get(partition.id) ?? header(partition);
        headers.set(partition.id, entry);
        entry.update(partition);
        groups.set(partition.id, { partition, header: entry, items: [] });
      }
      for (const [id, existing] of headers) {
        if (groups.has(id)) continue;
        existing.close();
        headers.delete(id);
      }
      function groupFor(item: Element) {
        const project = getProject(item, state);
        return project ? groups.get(projectGroup(state, project)) : undefined;
      }
      if (isVirtualized) renderFlow(groups, groupFor);
      else renderOrdinary(groups, groupFor);
      const tails = new Set<Element>();
      const ranges: typeof guideRanges = new Map();
      for (const group of groups.values()) markCard(group, tails, ranges);
      for (const tail of nestedTails) {
        if (!tails.has(tail) && !flowItems.has(tail as HTMLElement) && !rows.has(tail))
          setAttr(tail, positionAttribute, null);
      }
      nestedTails = tails;
      syncGuides(ranges);
      const total = String(groups.size);
      if (count.textContent !== total) count.textContent = total;
      syncMenu(state);
    }

    const controls = {
      container,
      list,
      isVirtualized,
      get expansionActive() {
        return !!expansion;
      },
      get minBlockSizeProtected() {
        return !!originalMinBlockSize;
      },
      render,
      syncMenu,
      close() {
        if (partitionViews.get(doc) === controls) partitionViews.delete(doc);
        events.abort();
        guideResize?.disconnect();
        for (const tail of nestedTails) setAttr(tail, positionAttribute, null);
        modal?.close();
        confirmation?.close();
        create.tooltip.destroy();
        menuView?.close();
        if (isVirtualized) {
          clearFlow();
          restoreVirtualizer();
        } else {
          for (const [item, entry] of rows) release(item, entry);
          setAttr(list, ordinaryAttribute, ordinaryValue);
        }
        for (const entry of headers.values()) entry.close();
        toolbar.remove();
        divider.remove();
      },
    };
    partitionViews.set(doc, controls);
    return controls;
  }

  function sync() {
    if (syncing) return;
    syncing = true;
    try {
      const state = current();
      const container = state
        ? (findSidebarProjectContainer(doc) ??
          (view?.container.isConnected ? view.container : null))
        : null;
      if (!state || !container) {
        view?.close();
        view = undefined;
        return;
      }
      const previousVirtualList =
        view?.container === container && view.isVirtualized && container.contains(view.list)
          ? view.list
          : undefined;
      const { list, items, isVirtualized } = projectRows(container, previousVirtualList);
      if (
        view &&
        (view.container !== container || view.list !== list || view.isVirtualized !== isVirtualized)
      ) {
        view.close();
        view = undefined;
      }
      view ??= createView(container, list, isVirtualized);
      view.render(state, items);
    } finally {
      syncing = false;
      if (observer?.takeRecords().length) view?.syncMenu();
    }
  }

  function syncFromObserver() {
    if (observerTimer !== undefined) return;
    const now = Date.now();
    if (now - observerWindowStart >= observerWindowMs) {
      observerWindowStart = now;
      observerSyncs = 0;
    }
    if (++observerSyncs <= observerSyncLimit) {
      sync();
      return;
    }
    observerTimer = setTimeout(() => {
      observerTimer = undefined;
      sync();
    }, observerDelayMs);
  }

  function stop() {
    doc.removeEventListener(sidebarLimitChange, sync);
    observer?.disconnect();
    observer = undefined;
    clearTimeout(observerTimer);
    observerTimer = undefined;
    observerWindowStart = 0;
    observerSyncs = 0;
    style?.remove();
    style = undefined;
    view?.close();
    view = undefined;
    toasts?.destroy();
    toasts = undefined;
    if (!doc.querySelector('.aether-ui')) kitStyle?.remove();
    kitStyle = undefined;
    store = undefined;
    stateSource = undefined;
  }

  function showToast(options: ToastOptions) {
    if (store) (toasts ??= createToastManager(doc)).show(options);
  }

  function update(state: RendererState) {
    if (!state.config.enabled || !state.config.workflow.projectPartitions || !state.partitions) {
      if (store) stop();
      return;
    }
    if (!store) {
      store = {
        committed: state.partitions,
        pending: [],
        saving: false,
        revision: 0,
      };
      style = node('style', css);
      style.setAttribute('data-aether-ui', 'partition-styles');
      const styleParent = doc.head ?? doc.documentElement;
      if (!doc.querySelector(uiKitStyle)) kitStyle = ensureUiKitStyle(doc);
      styleParent.append(style);
      doc.addEventListener(sidebarLimitChange, sync);
      const Observer = doc.defaultView?.MutationObserver;
      if (Observer) {
        observer = new Observer((changes) => {
          view?.syncMenu();
          if (
            changes.some(({ type, target, attributeName, addedNodes, removedNodes }) => {
              if (view?.container.isConnected && !view.container.contains(target)) return false;
              if (target.nodeType === 1 && (target as Element).closest(own)) return false;
              if (type === 'attributes') {
                return (
                  (attributeName === 'style' && target === view?.list && view.isVirtualized) ||
                  attributeName === 'hidden' ||
                  attributeName === 'aria-hidden' ||
                  (attributeName !== null && sidebarProjectAttributes.includes(attributeName))
                );
              }
              return [...addedNodes, ...removedNodes].some(
                (node) => node.nodeType === 1 && !(node as Element).matches(own),
              );
            })
          )
            syncFromObserver();
        });
        observer.observe(doc.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: [...new Set([...sidebarProjectAttributes, ...menuAttributes])],
        });
      }
    }
    if (state.partitions !== stateSource) {
      stateSource = state.partitions;
      store.committed = stateSource;
      store.revision++;
      sync();
    }
  }

  return {
    mount(state, context) {
      renderer = context;
      update(state);
    },
    update,
    unmount: stop,
  };
}
