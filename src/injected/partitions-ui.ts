import {
  isSafePartitionKey,
  type ProjectPartition,
  type ProjectPartitionsState,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findSidebarProjectContainer,
  findSidebarProjectItems,
  getSidebarProjectKeys,
  getSidebarProjectLabel,
  sidebarProjectAttributes,
  sidebarSectionHeaders,
} from './selectors.ts';

const own = '[data-aether-ui]';
const collapsedAttribute = 'data-aether-partition-hidden';
const flowAttribute = 'data-aether-partition-flow';
const flowItemAttribute = 'data-aether-flow-item';
const memberAttribute = 'data-aether-partition-member';
const dragType = 'application/x-aether-project';
const maxNameLength = 128;
const observerWindowMs = 100;
const observerSyncLimit = 8;
const observerDelayMs = 50;

const css = `
[data-aether-partition-hidden] { display: none !important; }
[data-aether-partition-flow] {
  display: flex !important; flex-direction: column !important;
  height: auto !important; min-height: 100%;
}
[data-aether-partition-flow] > [data-aether-flow-item] {
  position: static !important; transform: none !important; inset: auto !important;
}
[data-aether-partition-flow] > [data-aether-ui='partition-toolbar'],
[data-aether-partition-flow] > [data-aether-ui='partition-header'] {
  position: relative; z-index: 2; flex: none;
}
[data-aether-ui='partition-toolbar'], [data-aether-ui='partition-header'] {
  box-sizing: border-box; display: flex; gap: 3px; align-items: center;
  min-width: 0; padding: 2px 4px; flex-wrap: wrap;
  font: 11px/1.4 system-ui, sans-serif; color: var(--foreground, CanvasText);
}
[data-aether-ui='partition-header'] {
  flex-wrap: nowrap;
  border-block-start: 1px solid color-mix(in srgb, currentColor 16%, transparent);
}
[data-aether-ui='partition-header'][data-drag-over] { outline: 1px dashed currentColor; outline-offset: -1px; }
[data-aether-ui='partition-header'] button:first-child {
  text-align: start; font-weight: 650; min-width: 0; flex: 1;
  white-space: nowrap; text-overflow: ellipsis; overflow: hidden;
}
[data-aether-ui='partition-toolbar'] :is(button, input, select), [data-aether-ui='partition-header'] button {
  box-sizing: border-box; max-width: 100%; min-height: 22px;
  padding: 1px 5px; border-radius: 4px; border: 1px solid transparent;
  color: inherit; background: var(--background, Canvas); font: inherit;
}
[data-aether-ui='partition-toolbar'] button, [data-aether-ui='partition-header'] button { cursor: pointer; }
[data-aether-ui='partition-toolbar'] :is(input, select), [data-aether-ui='partition-toolbar'] button:hover,
[data-aether-ui='partition-header'] button:hover {
  border-color: color-mix(in srgb, currentColor 32%, transparent);
}
[data-aether-ui='partition-toolbar'] :focus-visible, [data-aether-ui='partition-header'] :focus-visible {
  outline: 1px solid currentColor; outline-offset: -1px;
}
[data-aether-ui='partition-toolbar'] form { display: flex; flex-wrap: wrap; gap: 3px; width: 100%; }
[data-aether-ui='partition-toolbar'] form[hidden] { display: none; }
[data-aether-ui='partition-toolbar'] form[data-context] {
  position: fixed; z-index: 30; box-sizing: border-box; padding: 6px;
  width: min(224px, 100vw); background: var(--popover, Canvas);
  border: 1px solid color-mix(in srgb, currentColor 32%, transparent);
  border-radius: 6px; box-shadow: 0 5px 16px #0003;
}
[data-aether-ui='partition-toolbar'] [role='status'] { color: var(--muted-foreground, GrayText); }
`;

type Change = (value: ProjectPartitionsState) => ProjectPartitionsState;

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
  let view: ReturnType<typeof createView> | undefined;
  let store:
    | {
        committed: ProjectPartitionsState;
        pending: Change[];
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
    return store?.pending.reduce((state, change) => change(state), store.committed);
  }

  function apply(change: Change) {
    const previous = current();
    if (!store || !previous || change(previous) === previous) return;
    store.error = false;
    store.pending.push(change);
    sync();
    if (!store.saving) void persist(store);
  }

  async function persist(active: NonNullable<typeof store>) {
    active.saving = true;
    while (store === active && active.pending.length) {
      const change = active.pending[0];
      if (!change) break;
      const next = change(active.committed);
      if (next !== active.committed) {
        const revision = active.revision;
        try {
          const saved = await renderer.bridge.call('partitions:save', next);
          if (store !== active) return;
          if (active.revision === revision) active.committed = saved;
        } catch {
          active.error = true;
        }
      }
      active.pending.shift();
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
    let drag: string | null = null;

    function getProject(item: Element, state = current()) {
      const keys = rows.get(item)?.keys;
      return keys && state ? mappedKey(state, keys) : undefined;
    }

    function assign(project: string, partition: string) {
      const entry = [...rows.values()].find(({ keys }) => keys.includes(project));
      if (entry) apply(assignProject(entry.keys, partition));
    }

    function button(text: string, handler: () => void, label?: string) {
      const element = node('button', text);
      element.type = 'button';
      if (label) element.setAttribute('aria-label', label);
      element.addEventListener('click', handler, { signal });
      return element;
    }

    const nameForm = node('form');
    nameForm.hidden = true;
    nameForm.setAttribute('aria-label', '分区名称');
    const name = node('input');
    name.maxLength = maxNameLength;
    name.required = true;
    name.setAttribute('aria-label', '分区名称');
    const saveName = node('button', '保存');
    saveName.type = 'submit';
    let editing: string | null = null;

    const assignment = node('form');
    assignment.hidden = true;
    assignment.setAttribute('aria-label', '归组项目');
    const projectSelect = node('select');
    projectSelect.setAttribute('aria-label', '选择项目');
    const groupSelect = node('select');
    groupSelect.setAttribute('aria-label', '选择分区');
    const submitAssignment = node('button', '应用');
    submitAssignment.type = 'submit';

    function closeAssignment() {
      assignment.hidden = true;
      assignment.removeAttribute('data-context');
      assignment.style.cssText = '';
    }

    function openName(partition?: ProjectPartition) {
      closeAssignment();
      editing = partition?.id ?? null;
      name.value = partition?.name ?? '';
      nameForm.hidden = false;
      name.focus();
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
        return [{ id, label }];
      });
    }

    function option(label: string, value: string) {
      const element = node('option', label);
      element.value = value;
      return element;
    }

    function assignmentOptions(selected = projectSelect.value) {
      const projects = collectProjects();
      projectSelect.replaceChildren(...projects.map(({ id, label }) => option(label, id)));
      projectSelect.value = projects.some(({ id }) => id === selected)
        ? selected
        : (projects[0]?.id ?? '');
      const value = current();
      groupSelect.replaceChildren(
        option('未分组', ''),
        ...(value?.partitions.map(({ id, name }) => option(name, id)) ?? []),
      );
      groupSelect.value = value ? projectGroup(value, projectSelect.value) : '';
    }

    function openAssignment(project?: string, point?: Pick<MouseEvent, 'clientX' | 'clientY'>) {
      if (!rows.size) return;
      nameForm.hidden = true;
      closeAssignment();
      assignmentOptions(project);
      if (point) {
        assignment.setAttribute('data-context', '');
        assignment.style.cssText = `inset-inline-start:clamp(0px,${Math.max(0, point.clientX)}px, max(0px,calc(100vw - 224px)));inset-block-start:clamp(0px,${Math.max(0, point.clientY)}px,max(0px,calc(100vh - 110px)));`;
      }
      assignment.hidden = false;
      (project ? groupSelect : projectSelect).focus();
    }

    const create = button('＋ 分区', () => openName(), '新建分区');
    const manage = button('归组项目', () => openAssignment());
    nameForm.append(
      name,
      saveName,
      button('取消', () => {
        nameForm.hidden = true;
        create.focus();
      }),
    );
    assignment.append(
      projectSelect,
      groupSelect,
      submitAssignment,
      button('取消归组操作', () => {
        closeAssignment();
        manage.focus();
      }),
    );
    toolbar.append(create, manage, status, nameForm, assignment);

    nameForm.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const value = name.value.trim();
        if (!isSafePartitionKey(value) || value.length > maxNameLength) return;
        nameForm.hidden = true;
        const id = editing;
        if (id !== null) apply(changePartition(id, { name: value }));
        else {
          const id = `aether-${globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
          apply((state) =>
            state.partitions.some((partition) => partition.id === id)
              ? state
              : {
                  ...state,
                  partitions: [...state.partitions, { id, name: value, collapsed: false }],
                },
          );
        }
        create.focus();
      },
      { signal },
    );
    assignment.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const project = projectSelect.value;
        const partition = groupSelect.value;
        closeAssignment();
        if (isSafePartitionKey(project)) assign(project, partition);
        manage.focus();
      },
      { signal },
    );
    projectSelect.addEventListener(
      'change',
      () => {
        const value = current();
        groupSelect.value = value ? projectGroup(value, projectSelect.value) : '';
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
          closeAssignment();
          manage.focus();
        } else if (!nameForm.hidden) {
          event.preventDefault();
          nameForm.hidden = true;
          create.focus();
        }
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
      const toggle = node('button');
      toggle.type = 'button';
      toggle.addEventListener(
        'click',
        () => apply(changePartition(partition.id, { collapsed: !partition.collapsed })),
        { signal },
      );
      const rename = node('button', '重命名');
      rename.type = 'button';
      rename.addEventListener('click', () => openName(partition), { signal });
      const remove = node('button', '删除');
      remove.type = 'button';
      remove.addEventListener(
        'click',
        () => {
          apply(deletePartition(partition.id));
          create.focus();
        },
        { signal },
      );
      root.append(toggle, rename, remove);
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
          const label = `${next.collapsed ? '▸' : '▾'} ${next.name}`;
          if (toggle.textContent !== label) toggle.textContent = label;
          setAttr(toggle, 'aria-expanded', String(!next.collapsed));
          setAttr(toggle, 'aria-label', next.name);
          setAttr(rename, 'aria-label', `重命名 ${next.name}`);
          setAttr(remove, 'aria-label', `删除 ${next.name}`);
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
        'contextmenu',
        (event) => {
          const project = getProject(item);
          if (!isSafePartitionKey(project) || event.defaultPrevented) return;
          event.preventDefault();
          event.stopPropagation();
          openAssignment(project, event as MouseEvent);
        },
        { signal },
      );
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
      setAttr(item, collapsedAttribute, null);
      flowItems.delete(item);
    }

    function flowItem(
      element: Element,
      order: number,
      flow: boolean,
      partition?: ProjectPartition,
    ) {
      const item = element as HTMLElement;
      if (!flowItems.has(item)) {
        flowItems.set(item, {
          order: item.style.order,
          priority: item.style.getPropertyPriority('order'),
          hadStyle: item.getAttribute('style') !== null,
        });
      }
      setAttr(item, flowItemAttribute, flow ? '' : null);
      setAttr(item, memberAttribute, partition ? '' : null);
      setAttr(item, collapsedAttribute, partition?.collapsed ? '' : null);
      setOrder(item, order);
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
      for (const { item } of children) {
        if (rows.has(item)) {
          const groupItems = groupFor(item)?.items ?? ungrouped;
          groupItems.push(item);
          if (!trailing.length) block = groupItems;
        } else if (
          trailing.length ||
          (block &&
            (item.matches(sidebarSectionHeaders) || item.querySelector(sidebarSectionHeaders))) ||
          item.matches("[data-sidebar-section-drop-id='standalone']")
        ) {
          trailing.push(item);
        } else if (block) {
          block.push(item);
        } else {
          const position =
            (item as HTMLElement).style.position ||
            doc.defaultView?.getComputedStyle?.(item).position;
          flowItem(item, 0, position !== 'sticky');
        }
      }
      const stride = Math.max(10_000, children.length + 1);
      flowControl(toolbar, 1);
      let order = 10;
      for (const { header, partition, items } of groups.values()) {
        flowControl(header.root, order);
        items.forEach((item, offset) => flowItem(item, order + 1 + offset, true, partition));
        order += stride;
      }
      ungrouped.forEach((item, offset) => flowItem(item, order + offset, true));
      trailing.forEach((item, offset) => flowItem(item, order + stride + offset, true));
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
        else if (slot.nextSibling !== item) list.insertBefore(item, slot.nextSibling);
        setAttr(item, collapsedAttribute, group?.partition.collapsed ? '' : null);
      }
      const ordered: Element[] = [toolbar];
      for (const entry of groups.values()) {
        ordered.push(entry.header.root, ...entry.items);
      }
      let before: Node | null = orderedSlots[0] ?? null;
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
      if (!assignment.hidden) assignmentOptions();
      const message = error ? '无法保存分区，已恢复' : '';
      if (status.textContent !== message) status.textContent = message;
    }

    return {
      container,
      list,
      isVirtualized,
      render,
      close() {
        events.abort();
        for (const [item, entry] of rows) release(item, entry);
        for (const item of flowItems.keys()) releaseFlowItem(item);
        if (isVirtualized) setAttr(list, flowAttribute, null);
        for (const entry of headers.values()) entry.close();
        toolbar.remove();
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
      observer?.takeRecords();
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
      doc.documentElement.append(style);
      const Observer = doc.defaultView?.MutationObserver;
      if (Observer) {
        observer = new Observer((changes) => {
          if (
            changes.some(({ type, target, addedNodes, removedNodes }) => {
              if (view?.container.isConnected && !view.container.contains(target)) return false;
              if (target.nodeType === 1 && (target as Element).closest(own)) return false;
              if (type === 'attributes') return true;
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
          attributeFilter: sidebarProjectAttributes,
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
