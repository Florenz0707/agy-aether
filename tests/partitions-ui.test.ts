import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createPartitionsUi } from '../src/injected/partitions-ui.ts';
import {
  findSidebarProjectContainer,
  findSidebarProjectItems,
  getSidebarProjectKeys,
  sidebarProjectAttributes,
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
    /\[data-aether-partition-pos\],\s*\[data-aether-partition-flow\] > \[data-aether-flow-item\]\[data-aether-partition-pos\]\s*\{([^}]+)\}/,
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
    /:where\([^\n]*sidebar[^\n]*\) :is\([^\n]*project-header-container[^\n]*\):not\(\[data-aether-partition-pos\]\) \{[^}]*background-color: transparent !important;/,
  );
  assert.match(
    css,
    /:where\([^\n]*sidebar[^\n]*\) :is\([^\n]*conversation-row-sidebar[^\n]*\)[^{]*\{[^}]*font-size: 12px !important;/,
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
    /&::before \{[^}]*border-inline-start: 1px solid color-mix\(in srgb, var\(--foreground, CanvasText\) 12%, transparent\)/,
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

function virtualFixture() {
  const f = fixture();
  const { doc, list } = f;
  list.replaceChildren();
  list.removeAttribute('data-testid');
  list.className = 'w-full relative';
  list.style.height = '1044px';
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

  function row(index: number, offset: number) {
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
    actions.textContent = '项目操作';
    container.append(label, actions);
    item.append(container);
    return { item, container, label, id };
  }
  function conversation(index: number, offset: number, projectId?: string) {
    const item = row(index, offset);
    const content = doc.createElement('div');
    content.setAttribute('data-testid', 'conversation-row-sidebar');
    if (projectId) content.setAttribute('data-project-id', projectId);
    item.append(content);
    return item;
  }

  const heading = section(0, 0, 'main-section-header', '项目');
  heading.style.position = 'sticky';
  heading.style.transform = '';
  const aether = project(1, 24, '0243bf8e-dbae-4884-b4ed-30b5ee7a71b6', 'agy-aether');
  const aetherChat = conversation(2, 61, aether.id);
  const market = project(3, 96, 'ec6376eb-2348-4694-a8f4-82ec848f9501', 'triminfo-market');
  market.item.setAttribute('draggable', 'false');
  market.item.style.setProperty('order', '23', 'important');
  const marketChat = conversation(4, 133, market.id);
  const showLess = row(5, 160);
  const less = doc.createElement('button');
  less.textContent = '收起';
  showLess.append(less);
  const spacer = row(6, 185);
  spacer.removeAttribute('data-index');
  const standalone = section(29, 954, 'standalone', '对话');
  const standaloneChat = conversation(30, 983);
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
    conversation,
  };
}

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
    ['middle', 'middle', 'middle', 'last'],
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
  assert.equal(f.list.style.height, '1044px');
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
  // The host appends a row physically after standalone, but its virtual index places it in Market.
  const newChat = f.conversation(7, 210, f.market.id);
  f.deliver();
  assert.equal(newChat.style.order, '15');
  assert.equal(newChat.getAttribute('data-aether-partition-member'), '');

  newChat.setAttribute('data-index', '31');
  f.deliver();
  assert.equal(newChat.style.order, '30012');
  assert.equal(newChat.getAttribute('data-aether-partition-member'), null);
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
  assert.equal(f.market.item.style.order, '23');
  assert.equal(f.market.item.style.getPropertyPriority('order'), 'important');
  assert.equal(f.market.item.getAttribute('draggable'), 'false');
  assert.equal(f.market.item.getAttribute('data-aether-flow-item'), null);
  assert.equal(f.market.item.getAttribute('data-aether-partition-member'), null);
  assert.equal(f.marketChat.style.order, '20012');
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
