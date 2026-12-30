import assert from 'node:assert/strict';
import test from 'node:test';
import type { ActivitySignal, ActivitySnapshot } from '../src/injected/activity-signal.ts';
import type { RendererState } from '../src/injected/index.ts';
import { sidebarLimitChange } from '../src/injected/selectors.ts';
import { createSidebarEnhancements } from '../src/injected/sidebar-enhancements.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const limitHidden = 'data-aether-limit-hidden';
const partitionHidden = 'data-aether-partition-hidden';
const toggleSelector = "[data-aether-ui='project-limit-toggle']";
const ids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];

function fixture() {
  const dom = rendererDom();
  const { doc, document } = dom;
  const title = doc.createElement('title');
  doc.documentElement.append(title);
  document.title = 'Antigravity';
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'sidebar-project-list');
  doc.body.append(sidebar);
  const view = doc.createElement('div');
  view.setAttribute('data-testid', 'conversation-view');
  doc.body.append(view);

  const listeners = new Set<(snapshot: ActivitySnapshot) => void>();
  let snapshot: ActivitySnapshot = {
    phase: 'idle',
    isHome: false,
    isRenderActive: true,
    reducedMotion: false,
    sidebarStates: new Map(),
    surface: view as unknown as Element,
    composer: null,
  };
  const activity: ActivitySignal = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    notifyTelemetry() {},
    dispose() {
      listeners.clear();
    },
  };
  const state: RendererState = { config: structuredClone(DEFAULT_CONFIG), assets: {} };
  state.config.workflow.taskbarUnreadBadge = false;
  const ui = createSidebarEnhancements(document, activity);
  function publish(next: Partial<ActivitySnapshot>) {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener(snapshot);
  }

  function updateLimit(limit: number) {
    state.config.workflow.sidebarProjectLimit = limit;
    ui.update(state);
  }

  function project(id: string, count: number, indexed = false) {
    const container = indexed ? sidebar : doc.createElement('div');
    const header = doc.createElement('div');
    header.setAttribute('data-testid', 'sidebar-project-item');
    header.setAttribute('data-project-id', id);
    if (indexed) {
      header.setAttribute('data-index', '0');
      header.style.position = 'absolute';
      header.style.transform = 'translateY(0px)';
    }
    container.append(header);
    if (!indexed) sidebar.append(container);
    const rows = Array.from({ length: count }, (_, index) => {
      const row = doc.createElement('div');
      row.setAttribute('data-testid', 'conversation-row-sidebar');
      const idAtIndex = ids[index];
      if (idAtIndex) row.setAttribute('data-conversation-id', idAtIndex);
      if (indexed) {
        const wrapper = doc.createElement('div');
        wrapper.setAttribute('data-index', String(index + 1));
        wrapper.style.position = 'absolute';
        wrapper.style.transform = `translateY(${32 * (index + 1)}px)`;
        wrapper.append(row);
        container.append(wrapper);
      } else {
        header.append(row);
      }
      return row;
    });
    const native = doc.createElement('button');
    native.textContent = 'Show more (3)';
    if (indexed) {
      const wrapper = doc.createElement('div');
      wrapper.setAttribute('data-index', String(count + 1));
      wrapper.append(native);
      container.append(wrapper);
    } else {
      header.append(native);
    }
    return { header, rows, native };
  }

  function hostClick(button: ReturnType<typeof doc.createElement>) {
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: button });
    doc.dispatchEvent(event);
    button.dispatchEvent(new Event('click'));
  }

  function select(id: string) {
    view.setAttribute('data-conversation-id', id);
    dom.mutation({ target: view, type: 'attributes', attributeName: 'data-conversation-id' });
    dom.deliver();
  }

  function hostTitle(value: string) {
    document.title = value;
    dom.mutation({ target: title, type: 'childList', addedNodes: [doc.createTextNode(value)] });
    dom.deliver();
  }

  return {
    ...dom,
    ui,
    state,
    sidebar,
    project,
    hostClick,
    updateLimit,
    select,
    hostTitle,
    publish,
    listeners,
  };
}

function pagedProject(f: ReturnType<typeof fixture>, label: string) {
  const project = f.project('/paged', 10);
  const { rows, native, header } = project;
  const extra = rows.slice(6);
  for (const row of extra) row.remove();
  native.textContent = label;
  let expanded = false;
  let moreClicks = 0;
  Object.assign(native, {
    click: () => f.hostClick(native),
    getClientRects: () => (native.hasAttribute(limitHidden) ? [] : [native.rect]),
  });
  native.addEventListener('click', () => {
    if (!expanded) moreClicks++;
    expanded = !expanded;
  });

  return {
    ...project,
    get moreClicks() {
      return moreClicks;
    },
    render() {
      for (const row of extra) {
        if (expanded) header.insertBefore(row, native);
        else row.remove();
      }
      native.textContent = expanded ? '收起' : label;
      f.mutation({
        type: 'childList',
        target: header,
        addedNodes: expanded ? extra : [],
        removedNodes: expanded ? [] : extra,
      });
      f.deliver();
    },
  };
}

test('limits projects independently and preserves each Aether toggle until the limit changes', () => {
  const f = fixture();
  const a = f.project('/a', 6);
  const b = f.project('/b', 5);
  a.native.remove();
  b.native.remove();
  const hiddenByPartition = a.rows[5];
  assert.ok(hiddenByPartition);
  hiddenByPartition.setAttribute(partitionHidden, '');
  const countHidden = (project: typeof a) =>
    project.rows.filter((row) => row.hasAttribute(limitHidden)).length;
  f.updateLimit(0);
  assert.equal(countHidden(a), 0);
  assert.equal(f.doc.querySelector(toggleSelector), null);

  f.updateLimit(4);
  assert.equal(countHidden(a), 2);
  assert.equal(countHidden(b), 1);
  const toggle = a.header.querySelector(toggleSelector);
  assert.ok(toggle);
  assert.equal(toggle.getAttribute('data-variant'), 'ghost');
  assert.equal(toggle.innerText, '展开其余 2 条');
  toggle.click();
  assert.equal(countHidden(a), 0);
  assert.equal(countHidden(b), 1);
  assert.equal(toggle.innerText, '收起');
  f.updateLimit(4);
  assert.equal(countHidden(a), 0);
  toggle.click();
  assert.equal(countHidden(a), 2);

  f.updateLimit(3);
  assert.equal(countHidden(a), 3);
  f.updateLimit(0);
  assert.equal(countHidden(a), 0);
  assert.equal(countHidden(b), 0);
  assert.equal(hiddenByPartition.hasAttribute(partitionHidden), true);
  assert.equal(f.doc.querySelector(toggleSelector), null);
  f.ui.unmount();
  assert.equal(f.doc.querySelector("[data-aether-ui='sidebar-enhancements-style']"), null);
});

test('uses one toggle for the native 6 + 4 sessions and restores the configured limit after either collapse', () => {
  const f = fixture();
  const project = pagedProject(f, '再显示 4 项');
  const { header, rows, native } = project;

  function check(visible: number, label: string) {
    const toggles = header.querySelectorAll(toggleSelector);
    assert.equal(toggles.length, 1);
    const toggle = toggles[0];
    assert.ok(toggle);
    assert.equal(toggle.innerText, label);
    assert.equal(toggle.previousSibling, rows[visible - 1]);
    assert.deepEqual(
      rows.filter((row) => row.isConnected && !row.hasAttribute(limitHidden)),
      rows.slice(0, visible),
    );
    assert.equal(native.getAttribute(limitHidden), '');
    return toggle;
  }

  f.updateLimit(4);
  assert.equal(native.textContent, '再显示 4 项');
  assert.equal(project.moreClicks, 0);
  check(4, '展开其余 6 条').click();
  check(6, '收起').click();
  check(4, '展开其余 6 条').click();
  assert.equal(project.moreClicks, 1);
  project.render();
  assert.equal(native.textContent, '收起');
  check(10, '收起').click();
  check(4, '展开其余 6 条');
  assert.equal(project.moreClicks, 1);

  check(4, '展开其余 6 条').click();
  check(10, '收起');
  native.click();
  check(4, '展开其余 6 条');
  project.render();
  assert.equal(native.textContent, '再显示 4 项');
  check(4, '展开其余 6 条').click();
  assert.equal(project.moreClicks, 2);
  project.render();
  check(10, '收起').click();

  f.updateLimit(0);
  assert.equal(header.querySelector(toggleSelector), null);
  assert.equal(native.hasAttribute(limitHidden), false);
  assert.ok(rows.every((row) => !row.hasAttribute(limitHidden)));
  f.updateLimit(4);
  check(4, '展开其余 6 条');
  f.state.config.enabled = false;
  f.ui.update(f.state);
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.equal(native.hasAttribute(limitHidden), false);
  assert.ok(rows.every((row) => !row.hasAttribute(limitHidden)));
});

test('loads a native page once when the configured limit exceeds the six mounted sessions', () => {
  const f = fixture();
  const project = pagedProject(f, 'Show 4 more');
  f.updateLimit(8);
  assert.equal(project.moreClicks, 1);
  f.mutation({ type: 'attributes', target: project.native, attributeName: 'aria-expanded' });
  f.deliver();
  assert.equal(project.moreClicks, 1);
  project.render();
  assert.deepEqual(
    project.rows.map((row) => row.getAttribute(limitHidden)),
    [null, null, null, null, null, null, null, null, '', ''],
  );
  assert.equal(project.native.getAttribute(limitHidden), '');
  const toggles = f.doc.querySelectorAll(toggleSelector);
  assert.equal(toggles.length, 1);
  assert.equal(toggles[0]?.innerText, '展开其余 2 条');
  assert.equal(toggles[0]?.previousSibling, project.rows[7]);
  f.ui.unmount();
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.equal(project.native.hasAttribute(limitHidden), false);
  assert.ok(project.rows.every((row) => !row.hasAttribute(limitHidden)));
});

test('counts localized native labels and offers expansion when the hidden count is unknown', () => {
  const f = fixture();
  const { header, native } = f.project('/paged', 6);
  native.setAttribute('aria-label', '显示更多');
  native.textContent = '显示更多 (4)';
  f.updateLimit(4);
  const toggle = header.querySelector(toggleSelector);
  assert.ok(toggle);
  assert.equal(toggle.innerText, '展开其余 6 条');
  native.textContent = '';
  f.mutation({
    type: 'childList',
    target: native,
    removedNodes: [f.doc.createTextNode('显示更多 (4)')],
  });
  f.deliver();
  assert.equal(toggle.innerText, '展开其余 2+ 条');
  f.updateLimit(6);
  assert.equal(header.querySelector(toggleSelector)?.innerText, '展开更多');
  f.ui.unmount();
});

test('styles native more and less controls with the host default and cleans up reused or removed buttons', () => {
  const f = fixture();
  const { native: chinese } = f.project('/a', 3);
  const { native: english } = f.project('/b', 3);
  const marker = 'data-aether-sidebar-more';
  chinese.textContent = '再显示 3 项';
  english.textContent = 'Show 3 more';
  f.updateLimit(0);
  assert.equal(chinese.getAttribute(marker), '');
  assert.equal(english.getAttribute(marker), '');
  const css =
    f.doc.querySelector("[data-aether-ui='sidebar-enhancements-style']")?.textContent ?? '';
  assert.match(
    css,
    /:is\(\[data-aether-sidebar-more\], \.aether-button\[data-aether-ui="project-limit-toggle"\]\) \{\s*font-size: 11px !important; font-weight: 400 !important;\s*color: var\(--muted-foreground, GrayText\);\s*padding-block: 3px; min-block-size: 22px;/,
  );
  assert.match(css, /:is\(:hover, :focus-visible\) \{ color: var\(--foreground, CanvasText\);/);

  chinese.textContent = '收起';
  english.textContent = 'Show less';
  f.mutation({ type: 'childList', target: chinese, addedNodes: [f.doc.createTextNode('收起')] });
  f.deliver();
  assert.equal(chinese.getAttribute(marker), '');
  assert.equal(english.getAttribute(marker), '');
  chinese.textContent = '设置';
  english.remove();
  f.mutation({ type: 'childList', target: f.sidebar, removedNodes: [english] });
  f.deliver();
  assert.equal(chinese.getAttribute(marker), null);
  assert.equal(english.getAttribute(marker), null);
  chinese.setAttribute('aria-label', '再显示 3 项');
  f.mutation({ type: 'attributes', target: chinese, attributeName: 'aria-label' });
  f.deliver();
  assert.equal(chinese.getAttribute(marker), '');
  f.state.config.enabled = false;
  f.ui.update(f.state);
  assert.equal(chinese.getAttribute(marker), null);
  f.state.config.enabled = true;
  f.ui.update(f.state);
  assert.equal(chinese.getAttribute(marker), '');
  f.ui.unmount();
  assert.equal(chinese.getAttribute(marker), null);
  assert.equal(f.doc.querySelector("[data-aether-ui='sidebar-enhancements-style']"), null);
});

test('protects translated virtual rows even when the host omits data-index', () => {
  const f = fixture();
  const project = f.project('/virtual', 6, true);
  f.sidebar.style.height = '800px';
  for (const block of f.sidebar.children) block.removeAttribute('data-index');
  f.updateLimit(1);
  for (const row of project.rows) {
    assert.equal(row.hasAttribute(limitHidden), false);
    assert.equal(row.parentElement?.hasAttribute(limitHidden), false);
    assert.equal(row.parentElement?.style.position, 'absolute');
  }
  assert.equal(f.sidebar.style.height, '800px');
  assert.equal(f.doc.querySelector(toggleSelector), null);
  f.ui.unmount();
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

test('limits indexed conversation blocks only while partitions lay them out in normal flow', () => {
  const f = fixture();
  const project = f.project('/virtual', 6, true);
  project.native.textContent = '收起';
  const blocks = project.rows.map((row) => row.parentElement);
  const visibility: number[] = [];
  f.doc.addEventListener(sidebarLimitChange, () => {
    visibility.push(blocks.filter((block) => block?.hasAttribute(limitHidden)).length);
  });
  f.updateLimit(4);
  assert.equal(f.doc.querySelector(toggleSelector), null);
  assert.ok(blocks.every((block) => !block?.hasAttribute(limitHidden)));

  function setFlow(active: boolean) {
    if (active) f.sidebar.setAttribute('data-aether-partition-flow', '');
    else f.sidebar.removeAttribute('data-aether-partition-flow');
    for (const block of f.sidebar.children) {
      if (active) block.setAttribute('data-aether-flow-item', '');
      else block.removeAttribute('data-aether-flow-item');
      f.mutation({ target: block, type: 'attributes', attributeName: 'data-aether-flow-item' });
    }
    f.deliver();
  }

  setFlow(true);
  const toggle = blocks[3]?.querySelector(toggleSelector);
  assert.ok(toggle);
  assert.equal(toggle.innerText, '展开其余 2 条');
  assert.equal(project.native.getAttribute(limitHidden), 'flow');
  assert.deepEqual(
    blocks.map((block) => block?.getAttribute(limitHidden)),
    [null, null, null, null, 'flow', 'flow'],
  );
  toggle.click();
  assert.equal(toggle.innerText, '收起');
  assert.equal(toggle.parentElement, blocks[5]);
  assert.ok(blocks.every((block) => !block?.hasAttribute(limitHidden)));
  toggle.click();
  assert.equal(blocks.at(-1)?.hasAttribute(limitHidden), true);

  setFlow(false);
  assert.equal(f.doc.querySelector(toggleSelector), null);
  assert.equal(project.native.hasAttribute(limitHidden), false);
  assert.ok(blocks.every((block) => !block?.hasAttribute(limitHidden)));
  assert.deepEqual(visibility, [2, 0, 2, 0]);
  f.ui.unmount();
});

test('expands native controls once per project, including a virtual project, and honors native collapse', () => {
  const f = fixture();
  const a = f.project('/virtual', 6, true);
  a.native.textContent = 'Show 3 more';
  let clicks = 0;
  a.native.addEventListener('click', () => clicks++);
  f.updateLimit(4);
  const lastBlock = a.rows.at(-1)?.parentElement;
  assert.ok(lastBlock);
  assert.equal(lastBlock.hasAttribute(limitHidden), false);
  assert.ok(a.rows.every((row) => !row.hasAttribute(limitHidden)));
  assert.equal(a.native.parentElement?.querySelector(toggleSelector), null);
  f.updateLimit(-1);
  assert.equal(lastBlock.hasAttribute(limitHidden), false);
  assert.equal(f.doc.querySelector(toggleSelector), null);
  assert.equal(clicks, 1);

  a.native.textContent = '收起';
  f.hostClick(a.native);
  a.native.textContent = '显示更多 (3)';
  f.mutation({
    type: 'childList',
    target: a.native,
    addedNodes: [f.doc.createTextNode('显示更多 (3)')],
  });
  f.deliver();
  assert.equal(clicks, 2);
  f.updateLimit(0);
  f.updateLimit(-1);
  assert.equal(clicks, 3);
  f.ui.unmount();
  assert.equal(
    f.observers.some((observer) => observer.active),
    false,
  );
  assert.equal(f.frames.size, 0);
});

test('counts background completions by conversation, preserves host title changes and acknowledges the selected conversation', () => {
  const f = fixture();
  const { rows } = f.project('/a', 3);
  const [active, second, third] = ids;
  assert.ok(active && second && third);
  const running = new Map([
    [rows[1] as unknown as Element, 'running'],
    [rows[2] as unknown as Element, 'approval'],
  ] as const);
  f.select(active);
  f.publish({ sidebarStates: running });
  f.state.config.workflow.taskbarUnreadBadge = true;
  f.ui.update(f.state);
  f.publish({ sidebarStates: new Map([[rows[2] as unknown as Element, 'running']]) });
  assert.equal(f.document.title, '(1) Antigravity');
  f.publish({ sidebarStates: new Map() });
  assert.equal(f.document.title, '(2) Antigravity');
  f.hostTitle('Branch – Antigravity');
  assert.equal(f.document.title, '(2) Branch – Antigravity');
  f.publish({ phase: 'idle' });
  assert.equal(f.document.title, '(2) Branch – Antigravity');

  f.select(second);
  assert.equal(f.document.title, '(1) Branch – Antigravity');
  f.select(third);
  assert.equal(f.document.title, 'Branch – Antigravity');
  f.ui.unmount();
});

test('counts active completion only while inactive, clears on visible focus, and restores the latest host title', () => {
  const f = fixture();
  const active = ids[0];
  assert.ok(active);
  f.select(active);
  f.state.config.workflow.taskbarUnreadBadge = true;
  f.ui.update(f.state);
  f.publish({ phase: 'thinking' });
  f.publish({ phase: 'completed' });
  assert.equal(f.document.title, 'Antigravity');
  f.setFocus(false);
  f.setHidden(true);
  f.publish({ phase: 'waiting_approval', isRenderActive: false });
  f.publish({ phase: 'completed' });
  f.select(active);
  assert.equal(f.document.title, '(1) Antigravity');
  f.setFocus(true);
  assert.equal(f.document.title, '(1) Antigravity');
  f.setHidden(false);
  assert.equal(f.document.title, 'Antigravity');

  f.setFocus(false);
  f.publish({ phase: 'streaming' });
  f.publish({ phase: 'completed' });
  f.hostTitle('(7) Native title');
  assert.equal(f.document.title, '(1) (7) Native title');
  f.state.config.workflow.taskbarUnreadBadge = false;
  f.ui.update(f.state);
  assert.equal(f.document.title, '(7) Native title');
  assert.equal(f.listeners.size, 0);

  f.publish({ phase: 'tool_running' });
  f.state.config.workflow.taskbarUnreadBadge = true;
  f.ui.update(f.state);
  f.publish({ phase: 'completed' });
  assert.equal(f.document.title, '(1) (7) Native title');
  f.ui.unmount();
  assert.equal(f.document.title, '(7) Native title');
  assert.equal(f.listeners.size, 0);
  assert.equal(
    f.observers.some((observer) => observer.active),
    false,
  );
});
