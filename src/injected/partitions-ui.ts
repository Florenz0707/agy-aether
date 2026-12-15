import {
  isSafePartitionKey,
  type ProjectPartition,
  type ProjectPartitionsState,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findSidebarProjectContainer,
  findSidebarProjectItems,
  getSidebarConversationProjectKeys,
  getSidebarProjectKeys,
  getSidebarProjectLabel,
  sidebarActionItems,
  sidebarActionMenus,
  sidebarActionTriggers,
  sidebarConversationRows,
  sidebarProjectAttributes,
  sidebarProjectsHeading,
  sidebarSectionHeaders,
} from './selectors.ts';
import { AETHER_UI_CSS, createButton, createInput, createSelect, type UiOption } from './ui-kit.ts';

const own = '[data-aether-ui]';
const collapsedAttribute = 'data-aether-partition-hidden';
const flowAttribute = 'data-aether-partition-flow';
const flowItemAttribute = 'data-aether-flow-item';
const memberAttribute = 'data-aether-partition-member';
const positionAttribute = 'data-aether-partition-pos';
const uiKitStyle = "[data-aether-ui='ui-kit-styles']";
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
];
const menuOpeningMs = 400;
const dragType = 'application/x-aether-project';
const maxNameLength = 128;
const observerWindowMs = 100;
const observerSyncLimit = 8;
const observerDelayMs = 50;

const css = `
[data-aether-partition-hidden] { display: none !important; }
[data-aether-partition-flow] {
  display: flex !important; flex-direction: column !important; row-gap: 0 !important;
  height: auto !important; min-height: 100%;
}
[data-aether-partition-flow] > [data-aether-flow-item] {
  position: static !important; transform: none !important; inset: auto !important;
}
[data-aether-partition-flow] > [data-aether-ui] { flex: none; }
[data-aether-ui='partition-toolbar'], [data-aether-ui='partition-header'] {
  box-sizing: border-box; display: flex; gap: 4px; align-items: center;
  min-inline-size: 0; color: var(--muted-foreground, GrayText);
}
[data-aether-ui='partition-toolbar'] {
  position: relative; background: transparent;
  padding-inline: 8px; padding-block: 1px; flex-wrap: wrap;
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
[data-aether-ui='partition-toolbar'] > .aether-partition-actions .aether-button,
[data-aether-ui='partition-header'] .aether-partition-actions .aether-button {
  background: transparent; color: inherit;
}
[data-aether-ui='partition-toolbar'] > .aether-partition-actions .aether-button:enabled:hover,
[data-aether-ui='partition-header'] .aether-partition-actions .aether-button:enabled:hover,
[data-aether-ui='partition-header'] .aether-partition-toggle:enabled:hover {
  background: color-mix(in srgb, currentColor 8%, transparent);
}
[data-aether-partition-pos],
[data-aether-partition-flow] > [data-aether-flow-item][data-aether-partition-pos] {
  box-sizing: border-box;
  inline-size: auto !important; width: auto !important;
  max-inline-size: calc(100% - 8px) !important;
  align-self: stretch; min-inline-size: 0; overflow-x: clip;
  --aether-partition-edge: color-mix(in srgb, var(--foreground, CanvasText) 11%, transparent);
  background-color: color-mix(in srgb, var(--foreground, CanvasText) 4.5%, transparent);
  border-inline: 1px solid var(--aether-partition-edge);
  margin-inline: 4px;
}
[data-aether-partition-pos='single'], [data-aether-partition-pos='first'] {
  border-start-start-radius: 9px; border-start-end-radius: 9px;
  border-block-start: 1px solid var(--aether-partition-edge);
}
[data-aether-partition-pos='single'], [data-aether-partition-pos='last'] {
  border-end-start-radius: 9px; border-end-end-radius: 9px;
  border-block-end: 1px solid var(--aether-partition-edge);
  margin-block-end: var(--aether-partition-card-gap, 7px);
}
[data-aether-partition-member][data-aether-partition-pos] { padding-inline-start: 6px; }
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
  text-align: start; font-weight: 600;
}
.aether-partition-toggle .aether-button-label,
.aether-partition-name { min-inline-size: 0; }
.aether-partition-name { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
[data-aether-ui='partition-divider'] {
  block-size: 1px; margin-inline: 8px;
  margin-block: 0 var(--aether-partition-section-gap, 9px);
  background: color-mix(in srgb, var(--foreground, CanvasText) 11%, transparent);
}
[data-aether-ui='partition-toolbar']:has(form:not([hidden])) { z-index: 5; }
[data-aether-ui='partition-toolbar'] form {
  display: flex; flex: 0 0 100%; flex-wrap: wrap; gap: 4px; min-inline-size: 0;
}
[data-aether-ui='partition-toolbar'] form[hidden] { display: none; }
[data-aether-ui='partition-toolbar'] form[data-context] {
  position: fixed; z-index: 30; padding: 8px; inline-size: min(224px, 100vw);
  background: var(--aether-ui-popover); border: 1px solid var(--aether-ui-border);
  border-radius: 9px; box-shadow: 0 5px 16px #0003;
}
.aether-partition-fields { display: grid; gap: 4px; flex: 0 0 100%; min-inline-size: 0; }
.aether-partition-fields .aether-select { min-inline-size: 0; }
.aether-partition-fields .aether-select-trigger > span:first-child {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
[data-aether-ui='partition-toolbar'] [role='status']:not(:empty) { flex: 0 0 100%; }
[data-aether-ui='partition-menu'] { min-inline-size: 0; color: inherit; font: inherit; }
[data-aether-ui='partition-menu'] .aether-button {
  display: flex; inline-size: 100%; min-block-size: 26px;
  justify-content: start; padding: 3px 8px; border-radius: 5px;
  color: inherit; text-align: start;
}
[data-aether-ui='partition-menu'] .aether-button:is(:enabled:hover, :focus-visible) {
  background: var(--accent, color-mix(in srgb, currentColor 9%, transparent));
  color: var(--accent-foreground, inherit);
}
[data-aether-ui='partition-menu'] [role='group'] {
  max-block-size: min(220px, 40vh); overflow: auto; padding-inline-start: 8px;
}
[data-aether-ui='partition-menu'] [role='group'][hidden] { display: none; }
[data-aether-ui='partition-menu'] .aether-button-label { min-inline-size: 0; overflow-wrap: anywhere; }
.aether-partition-menu-mark { min-inline-size: 1em; }
`;

type Change = (value: ProjectPartitionsState) => ProjectPartitionsState;
type PendingChange = { change: Change; onSettled?: (saved: boolean) => void };
type CardPosition = 'single' | 'first' | 'middle' | 'last';

function replaceOptions(options: UiOption[], next: UiOption[]) {
  if (
    options.length === next.length &&
    options.every(
      ({ label, value }, index) => label === next[index]?.label && value === next[index]?.value,
    )
  )
    return false;
  options.splice(0, options.length, ...next);
  return true;
}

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

function projectRows(container: Element, previousVirtualList?: Element) {
  const items = findSidebarProjectItems(container);
  const first = items[0];
  const indexedList = first?.closest('[data-index]')?.parentElement;
  let list =
    (indexedList && container.contains(indexedList) ? indexedList : first?.parentElement) ??
    previousVirtualList ??
    container;
  while (list !== container && items.some((item) => !list.contains(item))) {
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
  const isVirtualized = items.length
    ? [...rows.keys()].some((row) => row.getAttribute('data-index') !== null)
    : list === previousVirtualList;
  return { list, items: rows, isVirtualized };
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
  let store:
    | {
        committed: ProjectPartitionsState;
        pending: PendingChange[];
        saving: boolean;
        revision: number;
        error: boolean;
      }
    | undefined;
  let stateSource: ProjectPartitionsState | undefined;

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const element = doc.createElement(tag);
    if (text) element.textContent = text;
    return element;
  }

  function current() {
    return store?.pending.reduce((state, entry) => entry.change(state), store.committed);
  }

  function apply(change: Change, onSettled?: (saved: boolean) => void) {
    const previous = current();
    if (!store || !previous || change(previous) === previous) {
      onSettled?.(true);
      return;
    }
    store.error = false;
    store.pending.push(onSettled ? { change, onSettled } : { change });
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
          active.error = true;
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
    toolbar.setAttribute('aria-label', '项目分区');
    toolbar.className = 'aether-ui';
    const title = node('span', '分区');
    title.className = 'aether-partition-title';
    const count = node('span');
    count.className = 'aether-partition-count';
    const divider = node('div');
    divider.setAttribute('data-aether-ui', 'partition-divider');
    divider.setAttribute('aria-hidden', 'true');
    const status = node('span');
    status.setAttribute('role', 'status');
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
    let drag: string | null = null;

    function getProject(item: Element, state = current()) {
      const keys = rows.get(item)?.keys;
      return keys && state ? mappedKey(state, keys) : undefined;
    }

    function assign(project: string, partition: string) {
      const entry = [...rows.values()].find(({ keys }) => keys.includes(project));
      if (entry) apply(assignProject(entry.keys, partition));
    }

    function icon(glyph: string) {
      const element = node('span', glyph);
      element.setAttribute('aria-hidden', 'true');
      return element;
    }

    function iconButton(
      glyph: string,
      ariaLabel: string,
      onClick: () => void,
      signal: AbortSignal,
    ) {
      const { element } = createButton(doc, {
        variant: 'ghost',
        size: 'icon',
        icon: icon(glyph),
        ariaLabel,
        onClick,
        signal,
      });
      element.setAttribute('title', ariaLabel);
      return element;
    }

    const nameForm = node('form');
    nameForm.hidden = true;
    nameForm.setAttribute('aria-label', '分区名称');
    const name = createInput(doc, { ariaLabel: '分区名称', signal });
    name.element.maxLength = maxNameLength;
    name.element.required = true;
    const saveName = createButton(doc, {
      label: '保存',
      type: 'submit',
      variant: 'primary',
      size: 'sm',
    });
    let editing: string | null = null;
    let savingName = false;

    const assignment = node('form');
    assignment.hidden = true;
    assignment.setAttribute('aria-label', '归组项目');
    const fields = node('div');
    fields.className = 'aether-partition-fields';
    const projectOptions: UiOption[] = [];
    const groupOptions: UiOption[] = [];
    const projectSelect = createSelect<string>(doc, {
      ariaLabel: '选择项目',
      options: projectOptions,
      onChange: (project) => syncSelectedGroup(project),
      signal,
    });
    const groupSelect = createSelect(doc, { ariaLabel: '选择分区', options: groupOptions, signal });
    fields.append(projectSelect.element, groupSelect.element);
    const submitAssignment = createButton(doc, {
      label: '应用',
      type: 'submit',
      variant: 'primary',
      size: 'sm',
    });
    let savingAssignment = false;

    function closeAssignment() {
      assignment.hidden = true;
      assignment.removeAttribute('data-context');
      assignment.style.cssText = '';
      projectSelect.setDisabled(true);
      groupSelect.setDisabled(true);
    }

    function openName(partition?: ProjectPartition) {
      if (savingName || savingAssignment) return;
      closeAssignment();
      editing = partition?.id ?? null;
      name.setValue(partition?.name ?? '');
      nameForm.hidden = false;
      name.element.focus();
    }

    function collectProjects() {
      return [...rows.entries()].flatMap(([item, { source }]) => {
        const id = getProject(item);
        if (!isSafePartitionKey(id)) return [];
        const label =
          getSidebarProjectLabel(source) ||
          source.getAttribute('aria-label')?.trim() ||
          source.textContent?.trim() ||
          id;
        return [{ value: id, label }];
      });
    }

    function syncSelectedGroup(project: string | undefined) {
      const value = current();
      groupSelect.setValue(value && project ? projectGroup(value, project) : '');
    }

    function assignmentOptions(selected = projectSelect.getValue(), resetGroup = false) {
      const projects = collectProjects();
      const next = projects.some(({ value }) => value === selected) ? selected : projects[0]?.value;
      const previousProject = projectSelect.getValue();
      if (replaceOptions(projectOptions, projects) || next !== previousProject)
        projectSelect.setValue(next);
      const value = current();
      const changed = replaceOptions(groupOptions, [
        { label: '未分组', value: '' },
        ...(value?.partitions.map(({ id, name }) => ({ label: name, value: id })) ?? []),
      ]);
      if (resetGroup || next !== previousProject) syncSelectedGroup(next);
      else if (changed) {
        const group = groupSelect.getValue();
        if (groupOptions.some(({ value }) => value === group)) groupSelect.setValue(group);
        else syncSelectedGroup(next);
      }
      return !!next;
    }

    function openAssignment(project?: string, point?: Pick<MouseEvent, 'clientX' | 'clientY'>) {
      if (!rows.size || savingName || savingAssignment) return;
      nameForm.hidden = true;
      closeAssignment();
      if (!assignmentOptions(project, true)) return;
      if (point) {
        assignment.setAttribute('data-context', '');
        assignment.style.cssText = `inset-inline-start:clamp(0px,${Math.max(0, point.clientX)}px, max(0px,calc(100vw - 224px)));inset-block-start:clamp(0px,${Math.max(0, point.clientY)}px,max(0px,calc(100vh - 130px)));`;
      }
      projectSelect.setDisabled(false);
      groupSelect.setDisabled(false);
      assignment.hidden = false;
      (project ? groupSelect : projectSelect).element.querySelector('button')?.focus();
    }

    const create = iconButton('＋', '新建分区', () => openName(), signal);
    const manage = iconButton('⊞', '归组项目', () => openAssignment(), signal);
    const actions = node('div');
    actions.className = 'aether-partition-actions';
    actions.append(create, manage);
    function closeName() {
      nameForm.hidden = true;
      create.focus();
    }
    function cancelAssignment() {
      closeAssignment();
      manage.focus();
    }
    nameForm.append(
      name.element,
      saveName.element,
      createButton(doc, { label: '取消', variant: 'ghost', size: 'sm', onClick: closeName, signal })
        .element,
    );
    assignment.append(
      fields,
      submitAssignment.element,
      createButton(doc, {
        label: '取消',
        ariaLabel: '取消归组操作',
        variant: 'ghost',
        size: 'sm',
        onClick: cancelAssignment,
        signal,
      }).element,
    );
    toolbar.append(title, count, actions, status, nameForm, assignment);

    nameForm.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const value = name.getValue().trim();
        if (savingName || !isSafePartitionKey(value) || value.length > maxNameLength) return;
        const partitionId = editing;
        const id =
          partitionId ??
          `aether-${globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
        const change: Change = partitionId
          ? changePartition(id, { name: value })
          : (state) => ({
              ...state,
              partitions: [...state.partitions, { id, name: value, collapsed: false }],
            });
        savingName = true;
        saveName.setLoading(true);
        name.setDisabled(true);
        apply(change, (saved) => {
          if (signal.aborted) return;
          savingName = false;
          saveName.setLoading(false);
          name.setDisabled(false);
          if (!nameForm.hidden) {
            if (saved) closeName();
            else name.element.focus();
          }
        });
      },
      { signal },
    );
    assignment.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const project = projectSelect.getValue();
        const partition = groupSelect.getValue();
        const entry = [...rows.values()].find(({ keys }) => project && keys.includes(project));
        if (savingAssignment || !entry || partition === undefined) return;
        savingAssignment = true;
        submitAssignment.setLoading(true);
        projectSelect.setDisabled(true);
        groupSelect.setDisabled(true);
        apply(assignProject(entry.keys, partition), (saved) => {
          if (signal.aborted) return;
          savingAssignment = false;
          submitAssignment.setLoading(false);
          if (!assignment.hidden) {
            if (saved) cancelAssignment();
            else {
              projectSelect.setDisabled(false);
              groupSelect.setDisabled(false);
              groupSelect.element.querySelector('button')?.focus();
            }
          }
        });
      },
      { signal },
    );
    doc.addEventListener(
      'pointerdown',
      ({ target }) => {
        if (!assignment.hidden && !toolbar.contains(target as Node | null)) closeAssignment();
      },
      { signal },
    );
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.defaultPrevented || event.key !== 'Escape') return;
        if (!assignment.hidden) {
          event.preventDefault();
          cancelAssignment();
        } else if (!nameForm.hidden) {
          event.preventDefault();
          closeName();
        }
      },
      { signal },
    );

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
      const block = conversation && conversation.closest('[data-index]');
      const owner = block && conversationOwners.get(block);
      return owner ? rows.get(owner)?.keys : undefined;
    }

    function trackMenuTrigger(event: Event) {
      const target = event.target as Element | null;
      if (target?.nodeType !== 1 || target.closest(sidebarActionMenus)) return;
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
        existing: new Set([...doc.querySelectorAll(sidebarActionMenus)].filter(visibleMenu)),
        expires: Date.now() + menuOpeningMs,
      };
    }

    function mountMenu(menu: Element, trigger: Element, keys: string[]) {
      const events = new AbortController();
      const { signal } = events;
      const root = node('div');
      root.className = 'aether-ui';
      root.setAttribute('data-aether-ui', 'partition-menu');
      root.setAttribute('role', 'presentation');
      const choices = node('div');
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', '分区');
      choices.hidden = true;
      const action = createButton(doc, {
        label: '加入分组',
        variant: 'ghost',
        size: 'sm',
        onClick: toggleChoices,
        signal,
      }).element;
      action.setAttribute('role', 'menuitem');
      action.setAttribute('aria-expanded', 'false');
      action.tabIndex = -1;
      root.append(action, choices);
      menu.append(root);
      let buttons: HTMLButtonElement[] = [];
      let signature = '';

      function select(partition: string) {
        choices.hidden = true;
        action.setAttribute('aria-expanded', 'false');
        action.focus();
        apply(assignProject(keys, partition));
      }

      function update(state: ProjectPartitionsState) {
        const key = mappedKey(state, keys);
        const selected = key ? projectGroup(state, key) : '';
        const options = [
          ...state.partitions.map(({ id, name }) => ({ id, name })),
          { id: '', name: '移出分组' },
        ];
        const nextSignature = JSON.stringify([selected, options]);
        if (nextSignature === signature) return;
        signature = nextSignature;
        const previousIndex = buttons.findIndex((button) => button === doc.activeElement);
        buttons = options.map(({ id, name }) => {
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
          button.setAttribute('aria-checked', String(id === selected));
          button.tabIndex = -1;
          return button;
        });
        choices.replaceChildren(...buttons);
        if (!choices.hidden && previousIndex >= 0) (buttons[previousIndex] ?? action).focus();
      }

      function toggleChoices() {
        choices.hidden = !choices.hidden;
        action.setAttribute('aria-expanded', String(!choices.hidden));
        if (!choices.hidden) buttons[0]?.focus();
      }

      function nativeItems() {
        return [...menu.querySelectorAll<HTMLElement>(sidebarActionItems)].filter(
          (item) =>
            !root.contains(item) &&
            item.closest(sidebarActionMenus) === menu &&
            !item.closest(menuVisibility) &&
            item.getAttribute('aria-disabled') !== 'true',
        );
      }

      menu.addEventListener(
        'keydown',
        (event) => {
          const keyboard = event as KeyboardEvent;
          const target = event.target as Element;
          const key = keyboard.key;
          let next: HTMLElement | undefined;
          if (root.contains(target)) {
            if (key === 'ArrowLeft' || (key === 'Escape' && !choices.hidden)) {
              choices.hidden = true;
              action.setAttribute('aria-expanded', 'false');
              next = action;
            } else if (target === action && key === 'ArrowRight') {
              if (choices.hidden) toggleChoices();
              next = buttons[0];
            } else if (key === ' ' || key === 'Enter') {
              event.stopPropagation();
              return;
            } else if (
              key === 'ArrowUp' ||
              key === 'ArrowDown' ||
              key === 'Home' ||
              key === 'End'
            ) {
              const order = [...nativeItems(), action, ...(choices.hidden ? [] : buttons)];
              const index = order.findIndex((item) => item.contains(target));
              const step = key === 'ArrowUp' ? -1 : 1;
              next =
                key === 'Home'
                  ? order[0]
                  : key === 'End'
                    ? order.at(-1)
                    : order[(index + step + order.length) % order.length];
            }
          } else if (key === 'ArrowDown' || key === 'ArrowUp') {
            const items = nativeItems();
            if ((key === 'ArrowDown' ? items.at(-1) : items[0])?.contains(target)) next = action;
          }
          if (next) {
            event.preventDefault();
            event.stopPropagation();
            next.focus();
          }
        },
        { capture: true, signal },
      );
      return {
        menu,
        trigger,
        root,
        update,
        close() {
          events.abort();
          root.remove();
        },
      };
    }

    function syncMenu(state = current()) {
      if (menuView && (!visibleMenu(menuView.menu) || menuView.root.parentNode !== menuView.menu)) {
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
          const menus = [...doc.querySelectorAll(sidebarActionMenus)].filter(visibleMenu);
          const linked = menus.find(
            (menu) =>
              (controls && menu.getAttribute('id') === controls) ||
              (id && menu.getAttribute('aria-labelledby')?.split(/\s+/).includes(id)),
          );
          const opened = menus.filter(
            (menu) =>
              !existing.has(menu) &&
              !menu.parentElement?.closest(sidebarActionMenus) &&
              menu.querySelector(sidebarActionItems),
          );
          const menu = linked ?? (opened.length === 1 ? opened[0] : undefined);
          if (menu) {
            menuIntent = undefined;
            menuView?.close();
            closeAssignment();
            nameForm.hidden = true;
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
        const project = state && keys && mappedKey(state, keys);
        if (
          !isSafePartitionKey(project) ||
          !collectProjects().some(({ value }) => value === project)
        )
          return;
        event.preventDefault();
        openAssignment(project, event);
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
      const rename = iconButton('✎', '重命名分区', () => openName(partition), signal);
      const remove = iconButton(
        '×',
        '删除分区',
        () => {
          apply(deletePartition(partition.id));
          create.focus();
        },
        signal,
      );
      actions.append(rename, remove);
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
          setAttr(rename, 'aria-label', `重命名 ${next.name}`);
          setAttr(remove, 'aria-label', `删除 ${next.name}`);
          setAttr(rename, 'title', `重命名 ${next.name}`);
          setAttr(remove, 'title', `删除 ${next.name}`);
        },
        close() {
          ownEvents.abort();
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

    function markCard({ header, partition, items }: ProjectGroup) {
      const expanded = !partition.collapsed && items.length > 0;
      setAttr(header.root, positionAttribute, expanded ? 'first' : 'single');
      items.forEach((item, index) =>
        markMember(
          item,
          partition,
          expanded ? (index === items.length - 1 ? 'last' : 'middle') : undefined,
        ),
      );
    }

    function flowControl(item: HTMLElement, order: number) {
      if (item.parentNode !== list) list.append(item);
      setOrder(item, order);
    }

    function renderFlow(
      groups: Map<string, ProjectGroup>,
      groupFor: (item: Element) => ProjectGroup | undefined,
    ) {
      setAttr(list, flowAttribute, '');
      conversationOwners.clear();
      for (const item of flowItems.keys()) {
        if (item.parentNode !== list || item.matches(own)) releaseFlowItem(item);
      }
      let previousIndex = Number.NEGATIVE_INFINITY;
      const children = [...list.childNodes]
        .filter((item): item is Element => item.nodeType === 1 && !(item as Element).matches(own))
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
        markCard(group);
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
        markCard(entry);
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

    function render(state: ProjectPartitionsState, items: Map<Element, Element>, error: boolean) {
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
      const disabled = rows.size === 0;
      if (manage.disabled !== disabled) manage.disabled = disabled;
      if (!assignment.hidden && !savingAssignment && !assignmentOptions()) closeAssignment();
      const total = String(groups.size);
      if (count.textContent !== total) count.textContent = total;
      const message = error ? '无法保存分区，已恢复' : '';
      if (status.textContent !== message) status.textContent = message;
      syncMenu(state);
    }

    return {
      container,
      list,
      isVirtualized,
      render,
      syncMenu,
      close() {
        events.abort();
        menuView?.close();
        for (const [item, entry] of rows) release(item, entry);
        for (const item of flowItems.keys()) releaseFlowItem(item);
        if (isVirtualized) setAttr(list, flowAttribute, null);
        for (const entry of headers.values()) entry.close();
        toolbar.remove();
        divider.remove();
      },
    };
  }

  function sync() {
    if (syncing) return;
    syncing = true;
    try {
      const state = current();
      const container = state ? findSidebarProjectContainer(doc) : null;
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
      view.render(state, items, store?.error ?? false);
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
    observer?.disconnect();
    observer = undefined;
    clearTimeout(observerTimer);
    observerTimer = undefined;
    observerWindowStart = 0;
    observerSyncs = 0;
    style?.remove();
    style = undefined;
    kitStyle?.remove();
    kitStyle = undefined;
    view?.close();
    view = undefined;
    store = undefined;
    stateSource = undefined;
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
        error: false,
      };
      style = node('style', css);
      style.setAttribute('data-aether-ui', 'partition-styles');
      const styleParent = doc.head ?? doc.documentElement;
      if (!doc.querySelector(uiKitStyle)) {
        kitStyle = node('style', AETHER_UI_CSS);
        kitStyle.setAttribute('data-aether-ui', 'ui-kit-styles');
        styleParent.append(kitStyle);
      }
      styleParent.append(style);
      const Observer = doc.defaultView?.MutationObserver;
      if (Observer) {
        observer = new Observer((changes) => {
          view?.syncMenu();
          if (
            changes.some(({ type, target, attributeName, addedNodes, removedNodes }) => {
              if (view?.container.isConnected && !view.container.contains(target)) return false;
              if (target.nodeType === 1 && (target as Element).closest(own)) return false;
              if (type === 'attributes')
                return attributeName !== null && sidebarProjectAttributes.includes(attributeName);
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
