import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import { createBridge } from '../src/injected/bridge.ts';
import { collectUiDiagnostics } from '../src/injected/file-context-menu.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createPartitionsUi, getPartitionsDiagnostics } from '../src/injected/partitions-ui.ts';
import { createSidebarEnhancements } from '../src/injected/sidebar-enhancements.ts';
import {
  findSidebarProjectContainer,
  findSidebarProjectItems,
  findSidebarVirtualizer,
  getSidebarProjectKeys,
  sidebarProjectAttributes,
  type SidebarVirtualizer,
  type SidebarVirtualizerOptions,
} from '../src/injected/selectors.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import { EMPTY_QUOTA, type ProjectPartitionsState } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const start: ProjectPartitionsState = {
  partitions: [
    { id: 'alpha', name: 'Alpha', collapsed: false },
    { id: 'beta', name: 'Beta', collapsed: false },
  ],
  projectToPartition: { '/work/b': 'alpha' },
  expandedProjects: ['/work/b'],
};

function fixture() {
  const dom = rendererDom();
  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  });
  const state: RendererState = {
    config: structuredClone(DEFAULT_CONFIG),
    assets: {},
    partitions: structuredClone(start),
  };
  const ui = createPartitionsUi(dom.document);
  const list = dom.doc.createElement('div');
  list.setAttribute('data-testid', 'sidebar-project-list');
  const nativeHeading = dom.doc.createElement('h3');
  // The DOM stub does not parse digits in tag selectors, so expose the heading role explicitly.
  nativeHeading.setAttribute('role', 'heading');
  nativeHeading.textContent = 'Projects';
  list.append(nativeHeading);
  function project(id: string) {
    const row = dom.doc.createElement('button');
    row.setAttribute('data-testid', 'sidebar-project-item');
    row.setAttribute('data-project-id', `/work/${id}`);
    row.textContent = `Project ${id}`;
    list.append(row);
    return row;
  }
  const a = project('a');
  const spacer = dom.doc.createTextNode('Native content');
  list.append(spacer);
  const b = project('b');
  b.setAttribute('draggable', 'false');
  const c = project('c');

  function toolbar() {
    const node = dom.doc.querySelector("[data-aether-ui='partition-toolbar']");
    assert.ok(node);
    return node;
  }
  function header(id: string) {
    const node = dom.doc.querySelector(`[data-partition-id='${id}']`);
    assert.ok(node);
    return node;
  }
  function click(label: string) {
    const action = dom.doc.querySelector(`[aria-label='${label}']`);
    assert.ok(action);
    action.click();
  }
  function sidebarEvent(target: typeof list, type: string, init = {}, prevented = false) {
    const event = Object.assign(new Event(type, { cancelable: true, bubbles: true }), init);
    Object.defineProperty(event, 'target', { value: target });
    if (prevented) event.preventDefault();
    dom.doc.dispatchEvent(event);
    return event;
  }
  function context(target: typeof list) {
    return sidebarEvent(target, 'contextmenu', { clientX: 39, clientY: 50 });
  }
  function button(label: string, root = dom.doc.body) {
    const action = root.querySelectorAll('button').find((button) => button.innerText === label);
    assert.ok(action, label);
    return action;
  }
  function groupModal() {
    const modal = dom.doc.querySelector("[data-aether-ui='partition-group-modal']");
    const name = modal?.querySelector("[aria-label='分组名称']");
    const search = modal?.querySelector("[aria-label='搜索项目']");
    assert.ok(modal && name && search);
    return {
      modal,
      name,
      search,
      option(label: string) {
        const item = modal.querySelector(`[role='checkbox'][aria-label='${label}']`);
        assert.ok(item, label);
        return item;
      },
      save: () => button('保存分组', modal).click(),
    };
  }
  function submenu() {
    const floating = dom.doc.querySelector("[data-aether-ui='partition-menu-submenu']");
    assert.ok(floating);
    return floating;
  }
  function openContext(target: typeof list) {
    assert.equal(context(target).defaultPrevented, true);
    click('加入分组');
    return submenu();
  }
  function save() {
    const request = requests.at(-1);
    assert.equal(request?.method, 'partitions:save');
    return request;
  }
  return {
    ...dom,
    list,
    nativeHeading,
    spacer,
    a,
    b,
    c,
    ui,
    state,
    requests,
    project,
    toolbar,
    header,
    click,
    context,
    sidebarEvent,
    button,
    groupModal,
    submenu,
    openContext,
    save,
    mount({ attach = true } = {}) {
      if (attach) dom.doc.body.append(list);
      ui.mount(state, {
        document: dom.document,
        bridge,
        listFonts: async () => [],
        refreshAssets: async () => {},
        getModuleHealth: () => [],
        refreshQuota: async () => EMPTY_QUOTA,
      });
    },
    reply(request = save(), ok = true) {
      bridge.handleDownstream(
        ok
          ? { id: request.id, ok: true, result: request.params }
          : { id: request.id, ok: false, error: 'Request failed' },
      );
    },
    close() {
      ui.unmount();
      bridge.dispose();
    },
  };
}

test('groups original sibling nodes, supports CRUD and folding, and restores original DOM exactly', async (t) => {
  const f = fixture();
  t.after(f.close);
  const native = [...f.list.childNodes];
  f.mount();
  assert.equal(f.header('alpha').nextSibling, f.b);
  assert.equal(f.b.parentNode, f.list);
  assert.equal(f.list.firstElementChild, f.toolbar());
  assert.equal(
    f.nativeHeading.previousSibling?.getAttribute('data-aether-ui'),
    'partition-divider',
  );
  assert.equal(f.toolbar().querySelector('.aether-partition-count')?.textContent, '2');
  assert.equal(
    f.toolbar().querySelector("[aria-label='新建分组']")?.getAttribute('data-variant'),
    'ghost',
  );
  assert.equal(f.header('alpha').getAttribute('data-aether-partition-pos'), 'first');
  assert.equal(f.b.getAttribute('data-aether-partition-pos'), 'last');
  assert.equal(f.header('beta').getAttribute('data-aether-partition-pos'), 'single');
  assert.equal(f.b.getAttribute('draggable'), 'true');
  const collapse = f.header('alpha').querySelector('button');
  assert.ok(collapse);
  collapse.click();
  assert.equal(collapse.getAttribute('aria-expanded'), 'false');
  assert.equal(f.b.getAttribute('data-aether-partition-hidden'), '');
  assert.equal(f.header('alpha').getAttribute('data-aether-partition-pos'), 'single');
  assert.equal(f.save().params.partitions[0]?.collapsed, true);
  f.reply();
  await Promise.resolve();

  assert.match(f.toolbar().innerText, /^分组2/);
  assert.equal(f.toolbar().querySelectorAll('button').length, 1);
  assert.equal(f.toolbar().querySelector('button')?.innerText, '+');
  assert.equal(f.toolbar().querySelector('form'), null);
  f.click('编辑 Alpha');
  const edit = f.groupModal();
  assert.equal(edit.modal.querySelector('.aether-modal-title')?.innerText, '编辑分组');
  assert.equal(edit.name.value, 'Alpha');
  assert.equal(edit.option('Project b').getAttribute('aria-checked'), 'true');
  edit.name.value = '  Triminfo  ';
  edit.option('Project a').click();
  edit.option('Project b').click();
  assert.equal(edit.modal.querySelector("[role='status']")?.innerText, '已选 1 项');
  edit.save();
  const submit = edit.modal.querySelector("[data-loading='true']");
  assert.equal(submit?.innerText, '保存分组');
  assert.equal(submit?.getAttribute('data-variant'), 'ghost');
  assert.equal(f.save().params.partitions[0]?.name, 'Triminfo');
  assert.deepEqual(f.save().params.projectToPartition, { '/work/a': 'alpha' });
  assert.match(f.header('alpha').innerText, /Triminfo/);
  f.reply();
  await Promise.resolve();
  assert.equal(edit.modal.isConnected, false);
  assert.match(f.doc.body.innerText, /已保存分组「Triminfo」/);

  f.click('新建分组');
  const create = f.groupModal();
  assert.equal(create.modal.querySelector('.aether-modal-title')?.innerText, '新建分组');
  assert.equal(create.name.value, '');
  create.name.value = '  Tools  ';
  assert.match(create.option('Project a').innerText, /当前：Triminfo/);
  create.option('Project a').click();
  create.search.value = 'project b';
  create.search.dispatchEvent(new Event('input'));
  assert.equal(create.option('Project a').hidden, true);
  assert.equal(create.option('Project b').hidden, false);
  create.option('Project b').click();
  assert.equal(create.modal.querySelector("[role='status']")?.innerText, '已选 2 项');
  create.save();
  const created = f.save().params.partitions.at(-1);
  assert.equal(created?.name, 'Tools');
  assert.equal(created.collapsed, false);
  assert.deepEqual(f.save().params.projectToPartition, {
    '/work/a': created.id,
    '/work/b': created.id,
  });
  assert.match(f.header(created.id).innerText, /Tools/);
  f.reply();
  await Promise.resolve();

  const last = f.save();
  f.click('删除 Tools');
  const confirmation = f.doc.querySelector('.aether-popconfirm');
  assert.ok(confirmation);
  assert.match(confirmation.innerText, /删除分组「Tools」？/);
  assert.match(confirmation.innerText, /组内项目不会被删除，将自动移回未分组列表/);
  assert.equal(f.save(), last);
  const remove = f.button('删除分组', confirmation);
  remove.click();
  assert.equal(remove.getAttribute('data-loading'), 'true');
  assert.equal(f.header(created.id).isConnected, true);
  assert.deepEqual(f.save().params.projectToPartition, {});
  assert.deepEqual(f.save().params.expandedProjects, ['/work/b']);
  f.reply();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(confirmation.isConnected, false);
  assert.equal(f.doc.querySelector(`[data-partition-id='${created.id}']`), null);
  assert.match(f.doc.body.innerText, /已删除分组「Tools」/);

  f.ui.unmount();
  assert.deepEqual(f.list.childNodes, native);
  assert.equal(f.b.getAttribute('draggable'), 'false');
  assert.equal(f.a.getAttribute('draggable'), null);
  assert.equal(f.doc.querySelector("[data-aether-ui='partition-styles']"), null);
  assert.ok(f.observers.every(({ active }) => !active));
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, false);
});

test('keeps a failed group edit open for retry and removes overlays on teardown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.mount();
  const create = f.toolbar().querySelector("[aria-label='新建分组']");
  const edit = f.header('alpha').querySelector("[aria-label='编辑 Alpha']");
  const remove = f.header('alpha').querySelector("[aria-label='删除 Alpha']");
  assert.ok(create && edit && remove);
  for (const [button, label] of [
    [create, '新建分组'],
    [edit, '编辑 Alpha'],
    [remove, '删除 Alpha'],
  ] as const) {
    button.dispatchEvent(new Event('mouseenter'));
    t.mock.timers.tick(350);
    assert.equal(f.doc.querySelector("[role='tooltip']")?.innerText, label);
    button.dispatchEvent(new Event('mouseleave'));
    assert.equal(f.doc.querySelector("[role='tooltip']"), null);
  }

  edit.click();
  const dialog = f.groupModal();
  const error = dialog.modal.querySelector('.aether-field-error');
  assert.ok(error);
  for (const invalid of ['', 'a'.repeat(200)]) {
    dialog.name.value = invalid;
    dialog.save();
    assert.equal(f.requests.length, 0);
    assert.equal(dialog.name.getAttribute('aria-invalid'), 'true');
    assert.equal(f.doc.activeElement, dialog.name);
    assert.equal(error.hidden, false);
    assert.match(error.innerText, /请输入有效的分组名称/);
    assert.equal(f.doc.querySelector('.aether-toast-stack'), null);
  }
  dialog.name.value = 'Retry';
  dialog.name.dispatchEvent(new Event('input'));
  assert.equal(error.hidden, true);
  assert.equal(dialog.name.getAttribute('aria-invalid'), null);
  dialog.option('Project a').click();
  dialog.save();
  f.reply(f.save(), false);
  await Promise.resolve();
  assert.equal(dialog.modal.isConnected, true);
  assert.equal(dialog.name.value, 'Retry');
  assert.equal(dialog.option('Project a').getAttribute('aria-checked'), 'true');
  assert.equal(dialog.modal.querySelector("[data-loading='true']"), null);
  assert.match(f.header('alpha').innerText, /Alpha/);
  assert.equal(error.getAttribute('role'), 'alert');
  assert.equal(error.hidden, false);
  assert.equal(error.innerText, '无法保存分组，请重试');
  assert.equal(f.doc.querySelector('.aether-toast-stack'), null);

  dialog.save();
  assert.equal(error.hidden, true);
  const pending = f.save();
  f.ui.unmount();
  f.reply(pending);
  await Promise.resolve();
  t.mock.timers.tick(4000);
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);

  f.mount({ attach: false });
  f.click('删除 Alpha');
  assert.ok(f.doc.querySelector('.aether-popconfirm'));
  f.ui.unmount();
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

test('styles grouped headers, projects and conversations as three levels within the same card', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  assert.ok(f.header('alpha').matches('[data-aether-partition-pos]'));
  assert.ok(f.b.matches('[data-aether-partition-member][data-aether-partition-pos]'));

  const css = f.doc.querySelector("[data-aether-ui='partition-styles']")?.textContent ?? '';
  const sizing = css.match(
    /\[data-aether-partition-pos\]:not\(\[data-aether-partition-pos\] \*\),\s*\[data-aether-partition-flow\] > \[data-aether-flow-item\]\[data-aether-partition-pos\]\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(sizing);
  assert.doesNotMatch(sizing, /border-inline-start:/);
  assert.match(css, /border-block-start: 1px solid var\(--aether-partition-edge\)/);
  assert.match(css, /border-block-end: 1px solid var\(--aether-partition-edge\)/);
  for (const declaration of [
    'box-sizing: border-box',
    'inline-size: auto !important',
    'width: auto !important',
    'max-inline-size: calc(100% - 8px) !important',
    'align-self: stretch',
    'min-inline-size: 0',
    'overflow-x: clip',
    'margin-inline: 4px',
    'border-inline: 1px solid var(--aether-partition-edge)',
    '--aether-partition-edge: color-mix(in srgb, var(--foreground, CanvasText) 5.5%, transparent)',
    'background-color: color-mix(in srgb, var(--foreground, CanvasText) 2.8%, transparent)',
  ]) {
    assert.ok(sizing.includes(` ${declaration};`), declaration);
  }
  assert.match(
    css,
    /\[data-aether-partition-member\]\[data-aether-partition-pos\]\s+:is\([^\n]+\)\s*\{[^}]*min-inline-size: 0;[^}]*text-overflow: ellipsis;/,
  );
  assert.match(
    css,
    /\.aether-partition-toggle \{[^}]*font-size: 13\.5px; font-weight: 700; color: var\(--foreground, CanvasText\)/,
  );
  assert.match(
    css,
    /:where\(\[data-aether-partition-ordinary\], \[data-aether-partition-flow\]\) :is\([^\n]*project-header-container[^\n]*\):not\(\[data-aether-partition-pos\]\) \{[^}]*background-color: transparent !important;/,
  );
  assert.match(
    css,
    /:where\(\[data-aether-partition-ordinary\], \[data-aether-partition-flow\]\) :is\([^\n]*conversation-row-sidebar[^\n]*\)[^{]*\{[^}]*font-size: 12px !important;/,
  );
  assert.match(
    css,
    /\[data-aether-partition-member\]\[data-aether-partition-pos\] :is\([^\n]*project-header-container[^\n]*\):not\(\[data-aether-partition-pos\]\) \{[^}]*background-color: transparent !important;/,
  );
  assert.match(
    css,
    /\[data-aether-partition-member\]\[data-aether-partition-pos\] \{[^}]*padding-inline-start: 0;/,
  );
  assert.match(
    css,
    /:is\([^\n]*conversation-row-sidebar[^\n]*\) \{[^}]*margin-inline-start: 16px; max-inline-size: calc\(100% - 16px\);/,
  );
  assert.match(
    css,
    /\.truncate\):not\(:where\(:is\(\[data-aether-sidebar-more\][^\n]*\) \*\)\) \{\s*font-size: 13px !important;/,
  );
  assert.match(
    css,
    /\[data-aether-partition-pos\] :is\(\[data-aether-sidebar-more\][^\n]*\{\s*margin-inline-start: 16px;/,
  );
  assert.match(
    css,
    /\[data-aether-partition-pos\]:is\(\[data-aether-sidebar-more\][^\n]*\{\s*padding-inline-start: 16px;/,
  );
  assert.match(
    css,
    /\[data-aether-ui='partition-guide'\] \{[^}]*inline-size: 1px;[^}]*border-end-start-radius: 1px;/,
  );
  assert.match(
    css,
    /:is\([^\n]*conversation-row-sidebar[^\n]*\) \{[^}]*color: var\(--muted-foreground, GrayText\)/,
  );
  assert.match(
    css,
    /&:is\(:hover, :focus-within, \[aria-selected='true'\][^\n]*\),\s*&:has\([^\n]+\) \{\s*color: var\(--foreground, CanvasText\)/,
  );
  assert.match(css, /padding: var\(--aether-partition-header-padding, 4px\) 3px/);
});

test('mounting and editing partitions settles native DOM mutations without another render', async (t) => {
  const f = fixture();
  t.after(f.close);
  const prototype = Object.getPrototypeOf(f.list) as typeof f.list;
  const setAttribute = prototype.setAttribute;
  const writes = t.mock.method(
    prototype,
    'setAttribute',
    function (this: typeof f.list, name: string, value: string) {
      const oldValue = this.getAttribute(name);
      setAttribute.call(this, name, value);
      if (this.isConnected)
        f.mutation({ type: 'attributes', target: this, attributeName: name, oldValue });
    },
  );
  const insertBefore = f.list.insertBefore;
  t.mock.method(
    f.list,
    'insertBefore',
    function (child: typeof f.list, before: typeof f.list | null) {
      const previousParent = child.parentNode;
      const inserted = insertBefore.call(f.list, child, before);
      if (previousParent === f.list)
        f.mutation({ type: 'childList', target: f.list, removedNodes: [child] });
      f.mutation({ type: 'childList', target: f.list, addedNodes: [child] });
      return inserted;
    },
  );
  const queries = t.mock.method(f.doc, 'querySelector');

  f.mount();
  const [observer] = f.observers;
  assert.ok(observer);
  function settled() {
    assert.equal(observer?.pending.length, 0);
    const count = queries.mock.callCount();
    f.deliver();
    assert.equal(queries.mock.callCount(), count);
  }
  assert.equal(f.header('alpha').nextSibling, f.b);
  settled();

  const alpha = f.header('alpha').querySelector('button');
  assert.ok(alpha);
  alpha.setAttribute('aria-label', 'Alpha');
  assert.equal(observer.pending.length, 1);
  const count = queries.mock.callCount();
  f.deliver();
  assert.equal(queries.mock.callCount(), count);
  settled();

  f.click('新建分组');
  const create = f.groupModal();
  create.name.value = 'Tools';
  create.save();
  const created = f.save().params.partitions.at(-1);
  assert.ok(created);
  assert.match(f.header(created.id).innerText, /Tools/);
  settled();
  f.reply();
  await Promise.resolve();
  settled();

  f.click('编辑 Alpha');
  const edit = f.groupModal();
  edit.name.value = 'Triminfo';
  edit.save();
  assert.equal(alpha.getAttribute('aria-label'), 'Triminfo');
  settled();
  f.reply();
  await Promise.resolve();
  settled();

  alpha.click();
  assert.equal(alpha.getAttribute('aria-expanded'), 'false');
  assert.equal(f.b.getAttribute('data-aether-partition-hidden'), '');
  settled();
  f.reply();
  await Promise.resolve();
  settled();

  f.button('Tools', f.openContext(f.b)).click();
  assert.equal(f.save().params.projectToPartition['/work/b'], created.id);
  assert.equal(f.header(created.id).nextSibling, f.b);
  assert.equal(f.b.getAttribute('data-aether-partition-hidden'), null);
  settled();
  f.reply();
  await Promise.resolve();
  settled();

  writes.mock.resetCalls();
  f.ui.update({ ...f.state, partitions: structuredClone(f.save().params) });
  assert.equal(writes.mock.callCount(), 0);
  settled();
});

test('coalesces bursts of host mutations and cancels a pending sync on unmount', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const queries = t.mock.method(f.doc, 'querySelector');
  f.mount();
  function notify() {
    f.mutation({ type: 'attributes', target: f.a, attributeName: 'aria-label' });
    f.deliver();
  }
  for (let i = 0; i < 8; i++) {
    const before = queries.mock.callCount();
    notify();
    assert.ok(queries.mock.callCount() > before);
  }
  const count = queries.mock.callCount();
  for (let i = 0; i < 4; i++) notify();
  assert.equal(queries.mock.callCount(), count);
  t.mock.timers.tick(49);
  assert.equal(queries.mock.callCount(), count);
  t.mock.timers.tick(1);
  assert.ok(queries.mock.callCount() > count);

  notify();
  f.ui.unmount();
  f.mount({ attach: false });
  const afterRemount = queries.mock.callCount();
  t.mock.timers.tick(50);
  assert.equal(queries.mock.callCount(), afterRemount);
});

test('assigns with a context menu, moves via HTML drag-and-drop, and unassigns through the keyboard-accessible action', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const floating = f.openContext(f.a);
  assert.equal(floating.parentElement, f.doc.body);
  assert.equal(f.doc.activeElement, f.button('Alpha', floating));
  f.button('Alpha', floating).click();
  assert.equal(floating.isConnected, false);
  assert.equal(f.save().params.projectToPartition['/work/a'], 'alpha');
  assert.equal(f.header('alpha').nextSibling, f.a);
  f.reply();
  await Promise.resolve();
  assert.match(f.doc.body.innerText, /已将「Project a」加入分组「Alpha」/);

  const data = new Map<string, string>();
  const dataTransfer = {
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
    effectAllowed: 'none',
    dropEffect: 'none',
  };
  f.a.dispatchEvent(Object.assign(new Event('dragstart'), { dataTransfer }));
  const dragOver = Object.assign(new Event('dragover', { cancelable: true }), { dataTransfer });
  f.header('beta').dispatchEvent(dragOver);
  assert.equal(dragOver.defaultPrevented, true);
  assert.equal(dataTransfer.dropEffect, 'move');
  const drop = Object.assign(new Event('drop', { cancelable: true }), { dataTransfer });
  f.header('beta').dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  assert.equal(f.save().params.projectToPartition['/work/a'], 'beta');
  assert.equal(f.header('beta').nextSibling, f.a);
  f.reply();
  await Promise.resolve();

  const removeMenu = f.openContext(f.a);
  assert.equal(removeMenu.querySelector("[aria-checked='true']")?.innerText, '✓Beta');
  f.button('移出分组', removeMenu).click();
  assert.deepEqual(f.save().params.projectToPartition, { '/work/b': 'alpha' });
  f.reply();
  await Promise.resolve();
});

test('opens the project grouping submenu on hover and keyboard, with a grace period and viewport clamping', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  t.after(f.close);
  const { doc } = f;
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('id', 'project-actions');
  menu.hidden = true;
  const rename = doc.createElement('button');
  rename.setAttribute('role', 'menuitem');
  rename.textContent = 'Rename';
  menu.append(rename);
  doc.body.append(menu);
  f.a.setAttribute('aria-haspopup', 'menu');
  f.a.setAttribute('aria-controls', 'project-actions');
  const native = [...f.list.childNodes];
  const nativeAttributes = native.map((node) => [...node.attributes]);
  f.mount();

  function setMenuOpen(open: boolean) {
    if (open) f.sidebarEvent(f.a, 'pointerdown', { button: 0 });
    menu.hidden = !open;
    f.mutation({ type: 'attributes', target: menu, attributeName: 'hidden' });
    f.deliver();
  }

  function groupingAction() {
    const root = menu.querySelector("[data-aether-ui='partition-menu']");
    const action = root?.querySelector("[role='menuitem']");
    assert.ok(root && action);
    assert.equal(action.innerText, '加入分组▸');
    assert.deepEqual(menu.childNodes, [rename, root]);
    return { root, action };
  }

  assert.deepEqual(menu.childNodes, [rename]);
  setMenuOpen(true);
  const { root, action } = groupingAction();
  action.rect = { left: 50, right: 250, top: 40, bottom: 66, width: 200, height: 26 };
  action.dispatchEvent(new Event('pointerenter'));
  const choices = f.submenu();
  assert.equal(choices.parentElement, doc.body);
  assert.equal(choices.style.left, '256px');
  assert.equal('top' in choices.style && choices.style.top, '40px');
  assert.equal(action.getAttribute('aria-expanded'), 'true');
  assert.ok(choices.querySelector("[role='separator']"));

  action.dispatchEvent(new Event('pointerleave'));
  t.mock.timers.tick(149);
  assert.equal(choices.isConnected, true);
  choices.dispatchEvent(new Event('pointerenter'));
  t.mock.timers.tick(1);
  assert.equal(choices.isConnected, true);
  choices.dispatchEvent(new Event('pointerleave'));
  t.mock.timers.tick(149);
  assert.equal(choices.isConnected, true);
  t.mock.timers.tick(1);
  assert.equal(choices.isConnected, false);

  action.rect = { left: 1000, right: 1180, top: 780, bottom: 806, width: 180, height: 26 };
  function menuEvent(target: typeof action, type: string, init = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), init);
    Object.defineProperty(event, 'target', { value: target });
    menu.dispatchEvent(event);
    return event;
  }
  assert.equal(menuEvent(action, 'keydown', { key: 'ArrowRight' }).defaultPrevented, true);
  assert.equal(choices.style.left, '802px');
  assert.equal('top' in choices.style && choices.style.top, '686px');
  assert.equal(doc.activeElement, f.button('Alpha', choices));
  menuEvent(rename, 'pointerover');
  assert.equal(choices.isConnected, false);

  assert.equal(menuEvent(action, 'keydown', { key: 'Enter' }).defaultPrevented, true);
  const beta = f.button('Beta', choices);
  t.mock.method(beta, 'focus', () => action.focus());
  assert.equal(menuEvent(action, 'keydown', { key: 'ArrowDown' }).defaultPrevented, true);
  assert.equal(doc.activeElement, action);
  assert.equal(action.getAttribute('aria-activedescendant'), beta.getAttribute('id'));
  assert.equal(menuEvent(action, 'keydown', { key: 'Enter' }).defaultPrevented, true);
  assert.equal(f.header('beta').nextSibling, f.a);
  assert.equal(f.save().params.projectToPartition['/work/a'], 'beta');
  assert.equal(choices.isConnected, false);
  assert.equal(doc.activeElement, action);
  f.reply();
  await Promise.resolve();

  action.dispatchEvent(new Event('pointerenter'));
  assert.equal(choices.querySelector("[aria-checked='true']")?.innerText, '✓Beta');
  f.button('移出分组', choices).click();
  assert.equal(f.a.getAttribute('data-aether-partition-member'), null);
  assert.deepEqual(f.save().params.projectToPartition, start.projectToPartition);
  f.reply();
  await Promise.resolve();

  setMenuOpen(false);
  assert.deepEqual(menu.childNodes, [rename]);
  setMenuOpen(true);
  const reopened = groupingAction();
  assert.notEqual(reopened.root, root);
  reopened.action.dispatchEvent(new Event('pointerenter'));
  reopened.action.dispatchEvent(new Event('pointerleave'));
  const overlay = f.submenu();
  f.ui.unmount();
  t.mock.timers.tick(150);
  assert.equal(overlay.isConnected, false);
  assert.equal(f.list.childNodes.length, native.length);
  for (const [index, node] of f.list.childNodes.entries()) {
    assert.equal(node, native[index]);
    assert.deepEqual([...node.attributes], nativeAttributes[index]);
  }
  assert.deepEqual(menu.childNodes, [rename]);
  assert.equal(menu.hidden, false);
  reopened.action.click();
  assert.equal(reopened.action.getAttribute('aria-expanded'), 'false');
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

test('serializes optimistic edits, rolls back rejected writes, and applies newer pushed state', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.click('Alpha');
  const rejected = f.save();
  f.click('Beta');
  assert.equal(f.requests.length, 1);
  assert.equal(f.header('alpha').querySelector('button')?.getAttribute('aria-expanded'), 'false');
  assert.equal(f.header('beta').querySelector('button')?.getAttribute('aria-expanded'), 'false');
  f.reply(rejected, false);
  await Promise.resolve();

  const next = f.save();
  assert.equal(f.requests.length, 2);
  assert.deepEqual(
    next.params.partitions.map(({ collapsed }) => collapsed),
    [false, true],
  );
  assert.equal(f.b.getAttribute('data-aether-partition-hidden'), null);
  assert.match(f.doc.querySelector("[role='alert']")?.innerText ?? '', /无法保存分组，已恢复/);

  const external: ProjectPartitionsState = {
    ...next.params,
    partitions: [
      ...next.params.partitions,
      { id: 'new-external', name: 'External', collapsed: false },
    ],
  };
  f.ui.update({ ...f.state, partitions: external });
  f.reply(next);
  await Promise.resolve();
  assert.match(f.header('new-external').innerText, /External/);
  f.click('Beta');
  assert.equal(f.save().params.partitions.at(-1)?.id, 'new-external');
  f.reply();
  await Promise.resolve();
});

test('adopts late sidebars and never resurrects a native row removed while grouped', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount({ attach: false });
  assert.equal(f.doc.querySelector("[data-aether-ui='partition-toolbar']"), null);
  f.doc.body.append(f.list);
  f.mutation({ type: 'childList', target: f.doc.body, addedNodes: [f.list] });
  f.deliver();
  assert.equal(f.header('alpha').nextSibling, f.b);

  f.b.remove();
  const d = f.project('d');
  f.mutation({ type: 'childList', target: f.list, removedNodes: [f.b], addedNodes: [d] });
  f.deliver();
  assert.equal(f.b.parentNode, null);
  assert.equal(f.b.getAttribute('draggable'), 'false');
  assert.equal(d.getAttribute('draggable'), 'true');
  f.ui.update({
    ...f.state,
    config: {
      ...DEFAULT_CONFIG,
      workflow: { ...DEFAULT_CONFIG.workflow, projectPartitions: false },
    },
  });
  assert.deepEqual(f.list.childNodes, [f.nativeHeading, f.a, f.spacer, f.c, d]);
  assert.equal(d.getAttribute('draggable'), null);
  assert.equal(f.doc.querySelector("[data-aether-ui='partition-toolbar']"), null);
});

test('groups native row wrappers by an imported path alias and clears every mapping on unassign', async (t) => {
  const f = fixture();
  t.after(f.close);
  const wrappers = [f.a, f.b, f.c].map((row) => {
    const wrapper = f.doc.createElement('div');
    f.list.insertBefore(wrapper, row);
    wrapper.append(row);
    return wrapper;
  });
  const wrapper = wrappers[1];
  assert.ok(wrapper);
  f.b.setAttribute('data-project-id', 'workspace-b');
  f.b.setAttribute('data-project-path', '/work/b');
  f.mount();
  assert.equal(f.header('alpha').nextSibling, wrapper);
  assert.equal(f.b.parentNode, wrapper);
  assert.equal(wrapper.parentNode, f.list);

  f.ui.update({
    ...f.state,
    partitions: { ...start, projectToPartition: { '/work/b': 'alpha', 'workspace-b': 'beta' } },
  });
  assert.equal(f.header('beta').nextSibling, wrapper);
  const floating = f.openContext(wrapper);
  assert.equal(floating.querySelector("[aria-checked='true']")?.innerText, '✓Beta');
  f.button('移出分组', floating).click();
  assert.deepEqual(f.save().params.projectToPartition, {});
  f.reply();
  await Promise.resolve();
  f.ui.unmount();
  assert.deepEqual(f.list.childNodes, [
    f.nativeHeading,
    wrappers[0],
    f.spacer,
    wrapper,
    wrappers[2],
  ]);
  assert.equal(f.b.parentNode, wrapper);
});

test('detects Antigravity 2.x sidebar project links by query and path UUIDs', () => {
  const { document, doc } = rendererDom();
  const nav = doc.createElement('nav');
  const items = doc.createElement('div');
  const uuid1 = '29b15199-2348-4694-a8f4-82ec848f9501';
  const uuid2 = '750abf8a-8f3c-45d6-992e-16b4b74d78c7';
  items.setAttribute('data-testid', 'sidebar-navigation-items');
  doc.body.append(nav);
  nav.append(items);
  function link(path: string) {
    const anchor = doc.createElement('a');
    anchor.setAttribute('href', path);
    items.append(anchor);
    return anchor;
  }
  const query = link(`?project=${uuid1}`);
  const path = link(`/p/${uuid2}`);
  const wrapper = doc.createElement('div');
  wrapper.setAttribute('data-testid', 'project-row-sidebar');
  wrapper.setAttribute('data-project-path', '/work/path');
  items.insertBefore(wrapper, path);
  wrapper.append(path);
  link('/?project=not-a-uuid');
  link(`/c/conversation?project=${uuid1}`);
  const conversation = link(`/c/other-conversation?project=${uuid2}`);
  conversation.setAttribute('data-testid', 'conversation-row-sidebar');
  conversation.setAttribute('data-project-id', uuid2);

  const container = findSidebarProjectContainer(document);
  assert.ok(container);
  assert.equal(container, items);
  const [first, second, extra] = findSidebarProjectItems(container);
  assert.equal(first, query);
  assert.equal(second, wrapper);
  assert.equal(extra, undefined);
  assert.deepEqual(getSidebarProjectKeys(first), [uuid1]);
  assert.deepEqual(getSidebarProjectKeys(second), ['/work/path', uuid2]);
  assert.ok(sidebarProjectAttributes.includes('href'));

  items.removeAttribute('data-testid');
  assert.equal(findSidebarProjectContainer(document), nav);
  const aside = doc.createElement('aside');
  doc.body.append(aside);
  aside.append(items);
  assert.equal(findSidebarProjectContainer(document), aside);
});

const flowAttribute = 'data-aether-partition-flow';
const flowItemAttribute = 'data-aether-flow-item';

function virtualFixture({
  count = 8,
  viewportRows = count,
  attachFiber = true,
  sparse = false,
}: { count?: number; viewportRows?: number; attachFiber?: boolean; sparse?: boolean } = {}) {
  const f = fixture();
  const { doc, list } = f;
  list.replaceChildren();
  list.removeAttribute('data-testid');
  list.className = 'w-full relative';
  const nav = doc.createElement('div');
  nav.setAttribute('data-testid', 'sidebar-navigation-items');
  for (const label of ['新建对话', '自动化']) {
    const button = doc.createElement('button');
    button.textContent = label;
    nav.append(button);
  }
  doc.body.append(nav);
  assert.equal(findSidebarProjectContainer(f.document), null);
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  sidebar.className = 'relative w-full h-full overflow-y-auto';
  sidebar.append(list);
  doc.body.append(sidebar);

  const rowHeight = 25;
  function row(index: number, offset = index * rowHeight) {
    const node = doc.createElement('div');
    node.setAttribute('data-index', String(index));
    node.style.position = 'absolute';
    node.style.transform = `translateY(${offset}px)`;
    list.append(node);
    return node;
  }
  function section(index: number, offset: number, id: string, label: string) {
    const heading = row(index, offset);
    heading.setAttribute('data-sidebar-section-drop-id', id);
    const title = doc.createElement('div');
    title.setAttribute('data-testid', 'section-header');
    title.textContent = label;
    heading.append(title);
    return heading;
  }
  function project(index: number, offset: number, id: string, name: string) {
    const item = row(index, offset);
    item.setAttribute('data-sidebar-section-drop-id', id);
    const container = doc.createElement('div');
    container.setAttribute('data-testid', 'project-header-container');
    container.setAttribute('aria-label', `${name} 打开项目操作`);
    const label = doc.createElement('button');
    label.setAttribute('data-testid', 'project-header');
    label.setAttribute('data-project-card', 'true');
    label.setAttribute('data-project-label', name);
    label.textContent = name;
    const actions = doc.createElement('div');
    actions.setAttribute('data-testid', 'project-header-actions');
    const menu = doc.createElement('button');
    menu.textContent = '⋮';
    const add = doc.createElement('button');
    add.textContent = '+';
    actions.append(menu, add);
    const icon = doc.createElement('span');
    icon.setAttribute('data-testid', 'project-folder-icon');
    container.append(icon, label, actions);
    item.append(container);
    return { item, container, label, id, icon, menu, add };
  }
  function conversation(index: number, offset: number, projectId?: string) {
    const item = row(index, offset);
    const content = doc.createElement('div');
    content.setAttribute('data-testid', 'conversation-row-sidebar');
    if (projectId) content.setAttribute('data-project-id', projectId);
    const time = doc.createElement('time');
    time.textContent = '刚刚';
    const status = doc.createElement('span');
    status.setAttribute('data-testid', 'conversation-status-icon');
    content.append(time, status);
    item.append(content);
    return item;
  }

  const heading = section(0, 0, 'main-section-header', '项目');
  heading.style.position = 'sticky';
  heading.style.transform = '';
  const aether = project(1, 24, '0243bf8e-dbae-4884-b4ed-30b5ee7a71b6', 'agy-aether');
  const aetherChat = conversation(2, 61, aether.id);
  const marketIndex = count - (sparse ? 6 : 5);
  for (let index = sparse ? 4 : 3; index < marketIndex; index++) row(index);
  const market = project(
    marketIndex,
    marketIndex * rowHeight,
    'ec6376eb-2348-4694-a8f4-82ec848f9501',
    'triminfo-market',
  );
  market.item.setAttribute('draggable', 'false');
  market.item.style.setProperty('order', '23', 'important');
  const marketChat = conversation(marketIndex + 1, (marketIndex + 1) * rowHeight, market.id);
  const showLess = row(marketIndex + 2);
  const less = doc.createElement('button');
  less.textContent = '收起';
  showLess.append(less);
  const spacerIndex = marketIndex + (sparse ? 3 : 2);
  const spacer = row(spacerIndex);
  spacer.removeAttribute('data-index');
  const standalone = section(count - 2, (count - 2) * rowHeight, 'standalone', '对话');
  const standaloneChat = conversation(count - 1, (count - 1) * rowHeight);
  const native = [...list.children];
  const viewportHeight = viewportRows * rowHeight;
  let scrollTop = 0;
  let notifications = 0;
  const hostExtractor: NonNullable<SidebarVirtualizerOptions['rangeExtractor']> = (range) => {
    const first = Math.max(0, range.startIndex - range.overscan);
    const last = Math.min(range.count - 1, range.endIndex + range.overscan);
    return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
  };
  const hostOptions: SidebarVirtualizerOptions = {
    count,
    overscan: 2,
    rangeExtractor: hostExtractor,
    onChange() {
      notifications++;
    },
  };
  const virtualizer = {
    scrollElement: sidebar,
    options: hostOptions,
    setOptions(options: SidebarVirtualizerOptions) {
      this.options = options;
    },
    getVirtualItems() {
      const { count, overscan = 0, rangeExtractor = hostExtractor } = this.options;
      const startIndex = Math.min(count - 1, Math.floor(scrollTop / rowHeight));
      const endIndex = Math.min(count - 1, startIndex + viewportRows - 1);
      return rangeExtractor({ count, overscan, startIndex, endIndex });
    },
    getTotalSize() {
      return this.options.count * rowHeight;
    },
    resizeItem(this: SidebarVirtualizer, delta: number) {
      const shouldAdjust =
        this.shouldAdjustScrollPositionOnItemSizeChange ??
        this.options.shouldAdjustScrollPositionOnItemSizeChange;
      if (shouldAdjust?.(undefined, delta, this) ?? true) scrollTop += delta;
    },
  };
  const unrelated = { ...virtualizer, scrollElement: nav };
  if (attachFiber) {
    Object.assign(list, {
      __reactFiber$test: {
        memoizedProps: { virtualizer: unrelated },
        return: {
          memoizedState: {
            memoizedState: 'another hook',
            next: { memoizedState: { current: virtualizer } },
          },
        },
      },
    });
  }

  // The stub has no layout engine. Model the host spacer and the normal-flow content separately.
  function contentHeight() {
    return list.hasAttribute(flowAttribute)
      ? Math.max(
          viewportHeight,
          Number.parseFloat(list.style.getPropertyValue('min-block-size')) || 0,
          list.children.filter((row) => !row.hasAttribute('data-aether-partition-hidden')).length *
            rowHeight,
        )
      : Number.parseInt(list.style.height, 10);
  }

  function commit() {
    const height = `${virtualizer.getTotalSize()}px`;
    if (list.style.height !== height) {
      list.style.height = height;
      f.mutation({ type: 'attributes', target: list, attributeName: 'style' });
    }
    const indices = new Set(virtualizer.getVirtualItems());
    const addedNodes: typeof native = [];
    const removedNodes: typeof native = [];
    let next: (typeof native)[number] | null = null;
    for (const row of native.slice().reverse()) {
      const index = row === spacer ? spacerIndex : Number(row.getAttribute('data-index'));
      if (indices.has(index)) {
        if (row.parentNode !== list) {
          list.insertBefore(row, next);
          addedNodes.push(row);
        }
        next = row;
      } else if (row.parentNode === list) {
        row.remove();
        removedNodes.push(row);
      }
    }
    if (addedNodes.length || removedNodes.length)
      f.mutation({ type: 'childList', target: list, addedNodes, removedNodes });
    f.deliver();
    scrollTop = Math.min(scrollTop, Math.max(0, contentHeight() - viewportHeight));
  }

  function scrollTo(offset: number) {
    scrollTop = Math.min(offset, Math.max(0, contentHeight() - viewportHeight));
    virtualizer.setOptions({ ...hostOptions });
    commit();
  }

  commit();
  f.state.partitions = { ...start, projectToPartition: { 'triminfo-market': 'alpha' } };
  return {
    ...f,
    nav,
    sidebar,
    heading,
    aether,
    aetherChat,
    market,
    marketChat,
    showLess,
    spacer,
    standalone,
    standaloneChat,
    native,
    virtualizer,
    unrelated,
    hostOptions,
    commit,
    scrollTo,
    contentHeight,
    viewportHeight,
    get scrollTop() {
      return scrollTop;
    },
    get notifications() {
      return notifications;
    },
  };
}

test('keeps the card edge and continuous guide on the visible rows when the limit toggle moves', (t) => {
  const f = virtualFixture();
  const activity = createActivitySignal(f.document);
  const sidebar = createSidebarEnhancements(f.document, activity);
  t.after(() => {
    sidebar.unmount();
    activity.dispose();
    f.close();
  });
  const position = 'data-aether-partition-pos';
  const toggleSelector = '[data-aether-ui="project-limit-toggle"]';
  const first = f.marketChat.querySelector('[data-testid="conversation-row-sidebar"]');
  assert.ok(first);
  const middle = f.doc.createElement('div');
  const last = f.doc.createElement('a');
  const hidden = f.doc.createElement('div');
  const ariaHidden = f.doc.createElement('div');
  for (const [index, row] of [first, middle, last, hidden, ariaHidden].entries()) {
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    Object.assign(row.rect, { left: 20, top: 100 + index * 30, height: 24 });
  }
  hidden.setAttribute('hidden', '');
  ariaHidden.setAttribute('aria-hidden', 'true');
  last.setAttribute('href', '/conversation/last');
  f.marketChat.append(middle, hidden);
  f.list.insertBefore(last, f.showLess);
  f.list.insertBefore(ariaHidden, f.showLess);
  f.showLess.setAttribute('hidden', '');
  f.mount({ attach: false });
  f.state.config.workflow.sidebarProjectLimit = 1;
  f.state.config.workflow.taskbarUnreadBadge = false;
  sidebar.update(f.state);

  const toggle = f.doc.querySelector(toggleSelector);
  const guide = f.toolbar().querySelector('[data-aether-ui="partition-guide"]');
  assert.ok(toggle && guide);
  assert.equal(toggle.innerText, '展开其余 2 条');
  assert.equal(toggle.parentElement, f.marketChat);
  assert.equal(toggle.getAttribute(position), 'last');
  assert.equal(f.marketChat.getAttribute(position), 'middle');
  assert.equal(last.getAttribute(position), null);
  assert.equal(guide.style.top, '100px');
  assert.equal(guide.style.height, '12px');
  assert.equal(f.header('beta').getAttribute(position), 'single');

  toggle.click();
  assert.equal(toggle.innerText, '收起');
  assert.equal(toggle.parentElement, f.list);
  assert.equal(toggle.previousSibling, last);
  assert.equal(last.getAttribute(position), 'middle');
  assert.equal(toggle.getAttribute(position), 'last');
  assert.equal(ariaHidden.getAttribute(position), null);
  assert.equal(guide.style.height, '72px');
  assert.equal(f.toolbar().querySelectorAll('[data-aether-ui="partition-guide"]').length, 1);
  toggle.click();
  assert.equal(toggle.parentElement, f.marketChat);
  assert.equal(toggle.getAttribute(position), 'last');
  assert.equal(last.getAttribute(position), null);
  assert.equal(guide.style.height, '12px');

  f.state.config.workflow.sidebarProjectLimit = 0;
  sidebar.update(f.state);
  assert.equal(f.doc.querySelector(toggleSelector), null);
  assert.equal(last.getAttribute(position), 'last');
  assert.equal(guide.style.height, '72px');
  const css = f.doc.querySelector('[data-aether-ui="partition-styles"]')?.textContent ?? '';
  assert.match(
    css,
    /:has\(\[data-aether-partition-pos='last'\]\)[^{]+\{[^}]+margin-block-end: var\(--aether-partition-card-gap, 7px\);/,
  );
  assert.match(css, /project-limit-toggle"\]\.aether-button\s*\{\s*padding-block-end: 7px;/);
});

test('marks an expanded group header as single when every project is hidden', (t) => {
  const f = fixture();
  t.after(f.close);
  f.b.setAttribute('aria-hidden', 'true');
  f.mount();
  assert.equal(f.b.getAttribute('data-aether-partition-pos'), null);
  assert.equal(f.header('alpha').getAttribute('data-aether-partition-pos'), 'single');
  f.b.removeAttribute('aria-hidden');
  f.mutation({ type: 'attributes', target: f.b, attributeName: 'aria-hidden' });
  f.deliver();
  assert.equal(f.b.getAttribute('data-aether-partition-pos'), 'last');
  assert.equal(f.header('alpha').getAttribute('data-aether-partition-pos'), 'first');
});

test('groups Antigravity virtual project blocks through the menu, context menu and drag without moving host nodes', async (t) => {
  const f = virtualFixture();
  t.after(f.close);
  const native = [...f.list.childNodes];
  const original = native.map((node) => ({
    attributes: [...node.attributes],
    style: { ...node.style },
  }));
  const inserts = t.mock.method(f.list, 'insertBefore');
  const sidebar = findSidebarProjectContainer(f.document);
  assert.ok(sidebar);
  assert.equal(sidebar, f.sidebar);
  const [aether, market, extra] = findSidebarProjectItems(sidebar);
  assert.ok(aether && market);
  assert.equal(aether, f.aether.container);
  assert.equal(market, f.market.container);
  assert.equal(extra, undefined);
  assert.deepEqual(getSidebarProjectKeys(aether), [f.aether.id, 'agy-aether']);
  assert.deepEqual(getSidebarProjectKeys(market), [f.market.id, 'triminfo-market']);
  f.mount({ attach: false });
  const toolbar = f.toolbar();
  assert.equal(toolbar.parentNode, f.list);
  assert.equal(f.nav.contains(toolbar), false);
  assert.equal(f.list.getAttribute('data-aether-partition-flow'), '');
  assert.equal(f.heading.getAttribute('data-aether-flow-item'), null);
  assert.equal(f.heading.style.position, 'sticky');
  assert.equal(f.heading.style.order, '20009');
  assert.equal(toolbar.style.order, '1');
  const alpha = f.header('alpha');
  const beta = f.header('beta');
  const marketBlock = [f.market.item, f.marketChat, f.showLess, f.spacer];
  const aetherBlock = [f.aether.item, f.aetherChat];
  const trailing = [f.standalone, f.standaloneChat];
  function orders(expected: [(typeof f.list)[], string[]]) {
    const [nodes, order] = expected;
    assert.deepEqual(
      nodes.map((node) => node.style.order),
      order,
    );
  }
  orders([marketBlock, ['11', '12', '13', '14']]);
  orders([aetherBlock, ['20010', '20011']]);
  orders([trailing, ['30010', '30011']]);
  for (const item of [...marketBlock, ...aetherBlock, ...trailing]) {
    assert.equal(item.getAttribute('data-aether-flow-item'), '');
    assert.equal(item.style.position, 'absolute');
  }

  assert.equal(alpha.getAttribute('data-aether-partition-pos'), 'first');
  assert.deepEqual(
    marketBlock.map((item) => item.getAttribute('data-aether-partition-pos')),
    ['middle', 'middle', 'last', null],
  );
  assert.equal(f.aether.item.getAttribute('data-aether-partition-pos'), null);
  assert.ok(f.marketChat.matches('[data-aether-partition-member][data-aether-partition-pos]'));
  assert.equal(f.aetherChat.getAttribute('data-aether-partition-member'), null);
  assert.equal(f.standaloneChat.getAttribute('data-aether-partition-member'), null);
  assert.equal(f.list.querySelector("[data-aether-ui='partition-divider']")?.style.order, '20008');
  f.click('编辑 Beta');
  const edit = f.groupModal();
  edit.option('agy-aether').click();
  assert.match(edit.option('triminfo-market').innerText, /当前：Alpha/);
  edit.save();
  assert.equal(f.save().params.projectToPartition[f.aether.id], 'beta');
  f.reply();
  await Promise.resolve();
  orders([aetherBlock, ['10011', '10012']]);

  const floating = f.openContext(f.market.item);
  assert.equal(floating.querySelector("[aria-checked='true']")?.innerText, '✓Alpha');
  f.button('Beta', floating).click();
  assert.equal(f.save().params.projectToPartition['triminfo-market'], 'beta');
  f.reply();
  await Promise.resolve();
  orders([marketBlock, ['10013', '10014', '10015', '10016']]);

  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
  };
  f.aether.item.dispatchEvent(Object.assign(new Event('dragstart'), { dataTransfer }));
  const drop = Object.assign(new Event('drop', { cancelable: true }), { dataTransfer });
  alpha.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  assert.equal(f.save().params.projectToPartition[f.aether.id], 'alpha');
  f.reply();
  await Promise.resolve();
  orders([aetherBlock, ['11', '12']]);

  for (const collapsed of [true, false]) {
    f.click('Alpha');
    for (const item of aetherBlock) {
      assert.equal(item.getAttribute('data-aether-partition-member'), '');
      assert.equal(item.getAttribute('data-aether-partition-hidden'), collapsed ? '' : null);
    }
    for (const item of [...marketBlock, ...trailing]) {
      assert.equal(item.getAttribute('data-aether-partition-hidden'), null);
    }
    f.reply();
    await Promise.resolve();
  }
  assert.deepEqual(
    inserts.mock.calls.map(({ arguments: [item] }) => item),
    [toolbar, alpha, beta, f.list.querySelector("[data-aether-ui='partition-divider']")],
  );
  assert.deepEqual(f.list.childNodes.slice(0, native.length), native);
  f.ui.unmount();
  assert.deepEqual(f.list.childNodes, native);
  assert.deepEqual(
    native.map((node) => ({ attributes: [...node.attributes], style: node.style })),
    original,
  );
  assert.equal(f.list.getAttribute('data-aether-partition-flow'), null);
  assert.equal(f.list.style.height, '200px');
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

test('groups the owning project from a virtual sidebar conversation menu opened by keyboard', async (t) => {
  const f = virtualFixture();
  t.after(f.close);
  const { doc } = f;
  const row = f.aetherChat.firstElementChild;
  assert.ok(row);
  row.removeAttribute('data-project-id');
  const trigger = doc.createElement('button');
  trigger.setAttribute('data-testid', 'conversation-row-actions');
  row.append(trigger);
  f.mount({ attach: false });

  const unrelatedMenu = doc.createElement('div');
  unrelatedMenu.setAttribute('role', 'menu');
  const unrelatedAction = doc.createElement('div');
  unrelatedAction.setAttribute('role', 'menuitem');
  unrelatedAction.textContent = 'Settings';
  unrelatedMenu.append(unrelatedAction);
  doc.body.append(unrelatedMenu);
  f.sidebarEvent(trigger, 'keydown', { key: 'ArrowDown' });
  const menu = doc.createElement('div');
  menu.setAttribute('data-slot', 'dropdown-menu-content');
  const archive = doc.createElement('button');
  archive.textContent = 'Archive';
  menu.append(archive);
  doc.body.append(menu);
  f.mutation({ type: 'childList', target: doc.body, addedNodes: [menu] });
  f.deliver();

  const root = menu.querySelector("[data-aether-ui='partition-menu']");
  const action = root?.querySelector("[role='menuitem']");
  assert.ok(root && action);
  assert.equal(action.innerText, '加入分组▸');
  assert.deepEqual(menu.childNodes, [archive, root]);
  assert.deepEqual(unrelatedMenu.childNodes, [unrelatedAction]);
  action.click();
  const alpha = f.submenu().querySelector("[role='menuitemradio']");
  assert.ok(alpha);
  assert.equal(alpha.innerText, 'Alpha');
  alpha.click();
  assert.equal(f.save().params.projectToPartition[f.aether.id], 'alpha');
  for (const item of [f.aether.item, f.aetherChat]) {
    assert.equal(item.getAttribute('data-aether-partition-member'), '');
    assert.ok(Number(item.style.order) < Number(f.heading.style.order));
  }
  f.reply();
  await Promise.resolve();

  menu.remove();
  f.mutation({ type: 'childList', target: doc.body, removedNodes: [menu] });
  f.deliver();
  assert.deepEqual(menu.childNodes, [archive]);
});

test('resyncs virtual rows by data-index and restores detached, recycled and disabled rows', (t) => {
  const f = virtualFixture();
  t.after(f.close);
  const queries = t.mock.method(f.doc, 'querySelector');
  const prototype = Object.getPrototypeOf(f.list) as typeof f.list;
  const setAttribute = prototype.setAttribute;
  t.mock.method(
    prototype,
    'setAttribute',
    function (this: typeof f.list, name: string, value: string) {
      setAttribute.call(this, name, value);
      if (this.isConnected) f.mutation({ type: 'attributes', target: this, attributeName: name });
    },
  );
  const insertBefore = f.list.insertBefore;
  t.mock.method(f.list, 'insertBefore', (child: typeof f.list, before: typeof f.list | null) => {
    const inserted = insertBefore.call(f.list, child, before);
    f.mutation({ type: 'childList', target: f.list, addedNodes: [child] });
    return inserted;
  });
  f.mount({ attach: false });
  const toolbar = f.toolbar();
  const [observer] = f.observers;
  assert.ok(observer);
  assert.equal(observer.pending.length, 0);
  // React can recycle positions without changing the physical child order.
  f.marketChat.setAttribute('data-index', '7');
  f.standaloneChat.setAttribute('data-index', '4');
  f.deliver();
  assert.equal(f.standaloneChat.style.order, '12');
  assert.equal(f.standaloneChat.getAttribute('data-aether-partition-member'), '');
  assert.equal(f.marketChat.style.order, '30011');
  assert.equal(f.marketChat.getAttribute('data-aether-partition-member'), null);
  assert.equal(observer.pending.length, 0);
  const toggle = f.header('alpha').querySelector('button');
  assert.ok(toggle);
  toggle.setAttribute('aria-label', 'Alpha');
  assert.equal(observer.pending.length, 1);
  const afterHostMutation = queries.mock.callCount();
  f.deliver();
  assert.equal(queries.mock.callCount(), afterHostMutation);

  f.market.item.remove();
  f.mutation({ type: 'childList', target: f.list, removedNodes: [f.market.item] });
  f.deliver();
  assert.equal(f.toolbar(), toolbar);
  assert.equal(f.list.hasAttribute(flowAttribute), true);
  assert.equal(f.market.item.style.order, '23');
  assert.equal(f.market.item.style.getPropertyPriority('order'), 'important');
  assert.equal(f.market.item.getAttribute('draggable'), 'false');
  assert.equal(f.market.item.getAttribute('data-aether-flow-item'), null);
  assert.equal(f.market.item.getAttribute('data-aether-partition-member'), null);
  assert.equal(f.marketChat.style.order, '30011');
  const native = f.list.childNodes.filter((node) => !node.getAttribute('data-aether-ui'));
  f.ui.update({
    ...f.state,
    config: {
      ...DEFAULT_CONFIG,
      workflow: { ...DEFAULT_CONFIG.workflow, projectPartitions: false },
    },
  });
  assert.deepEqual(f.list.childNodes, native);
  assert.deepEqual([...f.list.attributes.keys()], []);
  for (const row of native) {
    assert.equal(row.style.order, '');
    assert.equal(row.getAttribute('draggable'), null);
    assert.ok([...row.attributes.keys()].every((name) => !name.startsWith('data-aether-')));
  }
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

test('starts flow before the host commits the expanded range even when some slots have no indexed DOM row', (t) => {
  const f = virtualFixture({ count: 40, viewportRows: 4, sparse: true });
  t.after(f.close);
  const { list, sidebar, virtualizer, unrelated, native } = f;
  const { setOptions } = virtualizer;
  const initial = list.children.slice();
  const nativeAttributes = native.map((row) => ({
    attributes: [...row.attributes],
    style: { ...row.style },
  }));
  const visibleNative = () => list.children.filter((row) => !row.hasAttribute('data-aether-ui'));
  const indices = Array.from({ length: 40 }, (_, index) => index);
  assert.deepEqual(virtualizer.getVirtualItems(), indices.slice(0, 6));
  assert.equal(f.market.item.isConnected, false);
  assert.equal(
    findSidebarVirtualizer(list as unknown as Element, sidebar as unknown as Element),
    virtualizer,
  );

  f.mount({ attach: false });
  assert.notEqual(virtualizer.setOptions, setOptions);
  assert.equal(unrelated.setOptions, setOptions);
  assert.equal(unrelated.options, f.hostOptions);
  assert.equal(f.notifications, 1);
  assert.deepEqual(virtualizer.getVirtualItems(), indices);
  assert.deepEqual(visibleNative(), initial);
  assert.equal(list.hasAttribute(flowAttribute), true);
  assert.equal(f.header('alpha').parentElement, list);
  assert.equal(f.market.item.isConnected, false);

  f.commit();
  assert.equal(list.querySelectorAll('[data-index]').length, 38);
  assert.equal(visibleNative().length, 39);
  assert.equal(list.style.getPropertyValue('min-block-size'), '');
  const css = f.doc.querySelector("[data-aether-ui='partition-styles']")?.textContent ?? '';
  assert.match(css, /\[data-aether-partition-flow\] \{[^}]*height: auto !important/);
  assert.match(css, /\[data-aether-flow-item\]:not\([^\n]+\) \{[^}]*transform: none !important/);
  assert.equal(list.hasAttribute(flowAttribute), true);
  assert.deepEqual(sidebar.children, [list]);
  assert.equal(f.toolbar().parentElement, list);
  assert.equal(f.header('alpha').parentElement, list);
  assert.equal(
    f.doc.querySelector(
      "[data-aether-ui='partition-virtual-groups'], [data-aether-ui='partition-mirror-row']",
    ),
    null,
  );
  assert.doesNotMatch(
    css,
    /partition-(?:virtual-groups|mirror-row|scroll-host|scroll-pane|grouped-source|shift)/,
  );
  assert.deepEqual(visibleNative(), native);
  const sorted = list.children
    .slice()
    .sort((a, b) => Number(a.style.order) - Number(b.style.order));
  const groupStart = sorted.indexOf(f.header('alpha'));
  assert.deepEqual(sorted.slice(groupStart + 1, groupStart + 3), [f.market.item, f.marketChat]);
  assert.ok(sorted.indexOf(f.marketChat) < sorted.indexOf(f.heading));
  assert.ok(sorted.indexOf(f.aether.item) > sorted.indexOf(f.heading));
  assert.deepEqual(f.market.container.querySelectorAll('button'), [
    f.market.label,
    f.market.menu,
    f.market.add,
  ]);
  assert.equal(f.market.item.contains(f.market.icon), true);
  assert.equal(f.marketChat.querySelector('time')?.textContent, '刚刚');
  assert.ok(f.marketChat.querySelector("[data-testid='conversation-status-icon']"));

  const height = f.contentHeight();
  const bottom = height - f.viewportHeight;
  for (const offset of [0, Math.floor(bottom / 2), bottom, 0]) {
    f.scrollTo(offset);
    assert.equal(f.scrollTop, offset);
    assert.equal(f.contentHeight(), height);
    assert.deepEqual(visibleNative(), native);
    assert.deepEqual(virtualizer.getVirtualItems(), indices);
    assert.equal(virtualizer.options.overscan, 40);
  }

  // Honor the latest host options when React replaces the original extractor.
  const replacement = (
    range: Parameters<NonNullable<SidebarVirtualizerOptions['rangeExtractor']>>[0],
  ) => f.hostOptions.rangeExtractor?.(range) ?? [];
  virtualizer.setOptions({ ...f.hostOptions, overscan: 3, rangeExtractor: replacement });
  virtualizer.setOptions({ ...virtualizer.options, overscan: 3 });
  assert.deepEqual(virtualizer.getVirtualItems(), indices);
  f.ui.unmount();
  assert.equal(virtualizer.setOptions, setOptions);
  assert.equal(virtualizer.options.overscan, 3);
  assert.equal(virtualizer.options.rangeExtractor, replacement);
  assert.equal(f.notifications, 2);
  assert.equal(list.hasAttribute(flowAttribute), false);
  assert.deepEqual(
    native.map((row) => ({ attributes: [...row.attributes], style: row.style })),
    nativeAttributes,
  );
  f.commit();
  assert.deepEqual(virtualizer.getVirtualItems(), indices.slice(0, 7));
  assert.deepEqual(visibleNative(), native.slice(0, 6));
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

test('keeps groups visible and preserves the scroll height when the Fiber virtualizer is missing', (t) => {
  const f = virtualFixture({ count: 40, viewportRows: 4, attachFiber: false });
  t.after(f.close);
  const { list, virtualizer } = f;
  const { setOptions } = virtualizer;
  list.style.setProperty('min-block-size', '250px');
  assert.ok(f.state.partitions);
  f.state.partitions.projectToPartition = { 'agy-aether': 'alpha' };
  f.mount({ attach: false });
  assert.equal(virtualizer.setOptions, setOptions);
  assert.equal(list.hasAttribute(flowAttribute), true);
  const group = f.header('alpha');
  assert.equal(group.parentElement, list);
  assert.equal(f.aether.item.getAttribute('data-aether-partition-member'), '');
  assert.equal(list.style.getPropertyValue('min-block-size'), '1000px');
  assert.deepEqual(getPartitionsDiagnostics(f.document), {
    hasContainer: true,
    isVirtualized: true,
    listChildCount: list.children.length,
    indexedChildCount: 6,
    flowActive: true,
    virtualizerFound: false,
    virtualizerCount: null,
    virtualizerItems: null,
    expansionActive: false,
    minBlockSizeProtected: true,
    maxHooksSeen: 0,
  });
  const bottom = f.contentHeight() - f.viewportHeight;
  f.scrollTo(bottom);
  assert.equal(f.scrollTop, bottom);
  assert.equal(list.querySelector('[data-index]')?.getAttribute('data-index'), '34');
  assert.equal(f.header('alpha'), group);
  assert.equal(list.style.getPropertyValue('min-block-size'), '1000px');
  f.scrollTo(0);
  assert.equal(f.aether.item.getAttribute('data-aether-partition-member'), '');
  f.ui.unmount();
  assert.equal(list.hasAttribute(flowAttribute), false);
  assert.equal(list.querySelector(`[${flowItemAttribute}]`), null);
  assert.equal(list.style.getPropertyValue('min-block-size'), '250px');
  assert.equal(list.style.height, '1000px');
  assert.equal(f.doc.querySelector("[data-aether-ui='partition-toolbar']"), null);
});

test('keeps groups and host height when a virtual list starts or becomes oversized', (t) => {
  const oversized = virtualFixture({ count: 601, viewportRows: 4 });
  t.after(oversized.close);
  const oversizedSetOptions = oversized.virtualizer.setOptions;
  oversized.mount({ attach: false });
  assert.equal(oversized.virtualizer.setOptions, oversizedSetOptions);
  assert.equal(oversized.list.querySelectorAll('[data-index]').length, 6);
  assert.equal(oversized.list.hasAttribute(flowAttribute), true);
  assert.equal(oversized.list.style.getPropertyValue('min-block-size'), '15025px');
  assert.equal(oversized.header('alpha').parentElement, oversized.list);

  const f = virtualFixture({ count: 40, viewportRows: 4 });
  t.after(f.close);
  const { virtualizer, hostOptions, list } = f;
  const { setOptions } = virtualizer;
  const shouldAdjust = () => true;
  Object.assign(virtualizer, { shouldAdjustScrollPositionOnItemSizeChange: shouldAdjust });
  f.mount({ attach: false });
  f.commit();
  assert.equal(list.hasAttribute(flowAttribute), true);
  const group = f.header('alpha');
  virtualizer.setOptions({ ...virtualizer.options, count: 601, overscan: 2 });
  assert.equal(virtualizer.setOptions, setOptions);
  assert.equal(
    Object.getOwnPropertyDescriptor(virtualizer, 'shouldAdjustScrollPositionOnItemSizeChange')
      ?.value,
    shouldAdjust,
  );
  assert.equal(virtualizer.options.overscan, 2);
  assert.equal(virtualizer.options.rangeExtractor, hostOptions.rangeExtractor);
  assert.equal(list.hasAttribute(flowAttribute), true);
  f.commit();
  assert.equal(list.querySelectorAll('[data-index]').length, 6);
  assert.equal(f.contentHeight(), 601 * 25);
  assert.equal(f.header('alpha'), group);

  virtualizer.setOptions(hostOptions);
  f.commit();
  assert.notEqual(virtualizer.setOptions, setOptions);
  f.commit();
  assert.equal(list.hasAttribute(flowAttribute), true);
  assert.equal(list.style.getPropertyValue('min-block-size'), '');
  f.ui.update({
    ...f.state,
    config: {
      ...DEFAULT_CONFIG,
      workflow: { ...DEFAULT_CONFIG.workflow, projectPartitions: false },
    },
  });
  assert.equal(virtualizer.setOptions, setOptions);
  assert.equal(virtualizer.options.overscan, 2);
  assert.equal(virtualizer.options.rangeExtractor, hostOptions.rangeExtractor);
  assert.equal(list.hasAttribute(flowAttribute), false);
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});

for (const hookShape of ['useMemo tuple', 'custom hook object'] as const) {
  test(`finds the sidebar virtualizer in a parent Fiber's ${hookShape}`, (t) => {
    const f = virtualFixture({ count: 40, viewportRows: 4, attachFiber: false });
    t.after(f.close);
    const { doc, list, sidebar, virtualizer, unrelated } = f;
    const { setOptions } = virtualizer;
    const parent = doc.createElement('div');
    sidebar.append(parent);
    parent.append(list);
    const memoizedState =
      hookShape === 'useMemo tuple' ? [virtualizer, []] : { sidebarWindow: virtualizer };
    Object.assign(parent, {
      __reactFiber$test: {
        memoizedProps: { virtualizer: unrelated },
        memoizedState: { memoizedState: null, next: { memoizedState } },
      },
    });

    f.mount({ attach: false });
    assert.notEqual(virtualizer.setOptions, setOptions);
    assert.equal(unrelated.setOptions, setOptions);
    assert.equal(virtualizer.getVirtualItems().length, 40);
    assert.equal(list.hasAttribute(flowAttribute), true);
    assert.equal(list.style.getPropertyValue('min-block-size'), '');
    f.ui.unmount();
    assert.equal(virtualizer.setOptions, setOptions);
  });
}

test('expands the virtualizer at Hook 65 via getScrollElement and reports only structural counts', (t) => {
  const f = virtualFixture({ count: 40, viewportRows: 4, sparse: true, attachFiber: false });
  t.after(f.close);
  const { list, virtualizer, unrelated, document } = f;
  const { setOptions } = virtualizer;
  const scrollElement = { contains: (node: unknown) => node === list } as unknown as Element;
  unrelated.options = { ...f.hostOptions };
  f.hostOptions.getScrollElement = () => scrollElement;
  Object.assign(virtualizer, { scrollElement: null });
  let hook: unknown = { memoizedState: virtualizer };
  for (let index = 1; index < 65; index++) {
    hook = { memoizedState: null, next: hook };
  }
  let fiber: unknown = { memoizedState: hook };
  for (let depth = 0; depth < 60; depth++) fiber = { return: fiber };
  Object.assign(list, { __reactFiber$test: { memoizedProps: { unrelated }, return: fiber } });
  f.market.container.setAttribute('title', '/private/host/project');
  f.marketChat.setAttribute('aria-label', 'Private conversation title');
  f.doc.body.setAttribute('data-private-input', 'Private user input');

  f.mount({ attach: false });
  f.commit();
  assert.notEqual(virtualizer.setOptions, setOptions);
  assert.equal(unrelated.setOptions, setOptions);
  const diagnostics = getPartitionsDiagnostics(document);
  assert.deepEqual(diagnostics, {
    hasContainer: true,
    isVirtualized: true,
    listChildCount: 43,
    indexedChildCount: 38,
    flowActive: true,
    virtualizerFound: true,
    virtualizerCount: 40,
    virtualizerItems: 40,
    expansionActive: true,
    minBlockSizeProtected: false,
    maxHooksSeen: 65,
  });
  assert.deepEqual(collectUiDiagnostics(document, f.state.config).sidebarPartitions, diagnostics);
  assert.doesNotMatch(
    JSON.stringify(diagnostics),
    /triminfo-market|Private conversation title|\/private\/host\/project|Private user input/,
  );
  f.ui.unmount();
  assert.equal(getPartitionsDiagnostics(document).expansionActive, false);
});

test('finds the virtualizer in a descendant sibling Fiber even when another scroll resolver throws', (t) => {
  const f = virtualFixture({ count: 40, viewportRows: 4, attachFiber: false });
  t.after(f.close);
  const { sidebar, virtualizer, unrelated } = f;
  const { setOptions } = virtualizer;
  Object.assign(unrelated, {
    scrollElement: null,
    options: {
      count: 40,
      getScrollElement() {
        throw new Error('unavailable scroll ref');
      },
    },
  });
  Object.assign(sidebar, {
    __reactFiber$test: {
      memoizedProps: { unrelated },
      child: { child: { sibling: { memoizedState: { memoizedState: virtualizer } } } },
    },
  });
  f.mount({ attach: false });
  assert.notEqual(virtualizer.setOptions, setOptions);
  assert.equal(unrelated.setOptions, setOptions);
  assert.equal(virtualizer.getVirtualItems().length, 40);
});

for (const source of ['instance', 'prototype', 'options', 'absent'] as const) {
  test(`ignores row resize scroll compensation during expansion and restores the ${source} callback`, (t) => {
    const f = virtualFixture({ count: 40, viewportRows: 4 });
    t.after(f.close);
    const { virtualizer } = f;
    const key = 'shouldAdjustScrollPositionOnItemSizeChange';
    const nativeAdjustment = () => true;
    if (source === 'instance') {
      Object.defineProperty(virtualizer, key, { value: nativeAdjustment, writable: true });
    } else if (source === 'prototype') {
      Object.setPrototypeOf(virtualizer, { [key]: nativeAdjustment });
    } else if (source === 'options') {
      f.hostOptions[key] = nativeAdjustment;
    }
    const descriptor = Object.getOwnPropertyDescriptor(virtualizer, key);
    f.mount({ attach: false });
    f.commit();
    const bottom = f.contentHeight() - f.viewportHeight;
    f.scrollTo(bottom);
    const instance: SidebarVirtualizer = virtualizer;
    instance[key] = nativeAdjustment;
    instance.setOptions({ ...instance.options, overscan: 2 });
    assert.equal(instance[key]?.(undefined, -25, instance), false);
    if (source === 'options') {
      assert.equal(instance.options[key]?.(undefined, -25, instance), false);
    }
    virtualizer.resizeItem(-25);
    f.commit();
    assert.equal(f.scrollTop, bottom);
    assert.deepEqual(
      virtualizer.getVirtualItems(),
      Array.from({ length: 40 }, (_, index) => index),
    );

    f.ui.unmount();
    assert.deepEqual(Object.getOwnPropertyDescriptor(virtualizer, key), descriptor);
    assert.equal(
      instance[key],
      source === 'instance' || source === 'prototype' ? nativeAdjustment : undefined,
    );
    assert.equal(instance.options[key], source === 'options' ? nativeAdjustment : undefined);
    assert.equal(Object.hasOwn(instance.options, key), source === 'options');
    virtualizer.resizeItem(-25);
    assert.equal(f.scrollTop, bottom - 25);
  });
}
