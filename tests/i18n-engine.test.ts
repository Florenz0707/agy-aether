import assert from 'node:assert/strict';
import test from 'node:test';
import { createI18nEngine, localizeNativeMenuItems } from '../src/injected/i18n-engine.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import type { Assets } from '../src/shared/protocol.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const original = { config: DEFAULT_CONFIG, assets: {} };
const localized = (
  content: Record<string, string>,
  status: Assets['customI18n']['status'] = 'ready',
) => ({
  config: DEFAULT_CONFIG,
  assets: { customI18n: { path: '/assets/custom-i18n.json', bytes: 32, content, status } },
});

test('translates host menus inside protected reply roots and retains translations across pruning', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const reply = doc.createElement('div');
  reply.setAttribute('data-testid', 'planner-response-text');
  const markdown = doc.createElement('div');
  markdown.setAttribute('data-markdown-root', '');
  markdown.className = 'post-md';
  const prose = doc.createTextNode('Rename');
  const popup = doc.createElement('div');
  popup.setAttribute('data-testid', 'context-menu-popup');
  const mainItem = doc.createElement('button');
  const label = doc.createTextNode('Rename');
  mainItem.setAttribute('title', 'Rename');
  mainItem.append(label);
  const submenu = doc.createElement('div');
  submenu.setAttribute('data-testid', 'context-menu-submenu-popup');
  const subItem = doc.createElement('div');
  subItem.setAttribute('tabindex', '0');
  const subLabel = doc.createTextNode('Split Right');
  subItem.append(subLabel);
  submenu.append(subItem);
  const fenced = doc.createElement('pre');
  const code = doc.createElement('code');
  const pluginUi = doc.createElement('div');
  pluginUi.setAttribute('data-aether-ui', '');
  for (const content of [fenced, code, pluginUi]) {
    content.append(doc.createTextNode('Rename'));
    content.setAttribute('aria-label', 'Rename');
  }
  const fakePopup = doc.createElement('div');
  fakePopup.setAttribute('data-testid', 'context-menu-popup');
  const protectedItem = doc.createElement('button');
  protectedItem.append(doc.createTextNode('Rename'));
  fakePopup.append(protectedItem);
  fenced.append(fakePopup);
  popup.append(mainItem, code, pluginUi, fenced, submenu);
  markdown.append(prose, popup);
  reply.append(markdown);
  doc.body.append(reply);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  assert.equal(label.data, '重命名');
  assert.equal(mainItem.getAttribute('title'), '重命名');
  assert.equal(subLabel.data, '向右分屏');
  assert.equal(prose.data, 'Rename');
  for (const content of [code, pluginUi, fenced])
    assert.equal(content.getAttribute('aria-label'), 'Rename');
  assert.equal(code.innerText, 'Rename');
  assert.equal(pluginUi.innerText, 'Rename');
  assert.equal(protectedItem.innerText, 'Rename');

  prose.remove();
  dom.mutation({ type: 'childList', target: markdown, removedNodes: [prose] });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, '重命名');
  assert.equal(mainItem.getAttribute('title'), '重命名');
  assert.equal(subLabel.data, '向右分屏');

  popup.removeAttribute('data-testid');
  dom.mutation({ type: 'attributes', target: popup, attributeName: 'data-testid' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, 'Rename');
  assert.equal(mainItem.getAttribute('title'), 'Rename');
  assert.equal(subLabel.data, '向右分屏');

  popup.setAttribute('data-testid', 'context-menu-popup');
  dom.mutation({ type: 'attributes', target: popup, attributeName: 'data-testid' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, '重命名');

  submenu.remove();
  dom.mutation({ type: 'childList', target: popup, removedNodes: [submenu] });
  dom.deliver();
  dom.flushFrame();
  assert.equal(subLabel.data, 'Split Right');
  markdown.append(submenu);
  dom.mutation({ type: 'childList', target: markdown, addedNodes: [submenu] });
  dom.deliver();
  dom.flushFrame();
  assert.equal(subLabel.data, '向右分屏');

  markdown.className = 'monaco-editor';
  dom.mutation({
    type: 'attributes',
    target: markdown,
    attributeName: 'class',
    oldValue: 'post-md',
  });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, 'Rename');
  assert.equal(subLabel.data, 'Split Right');

  markdown.className = 'post-md';
  dom.mutation({
    type: 'attributes',
    target: markdown,
    attributeName: 'class',
    oldValue: 'monaco-editor',
  });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, '重命名');
  assert.equal(subLabel.data, '向右分屏');

  engine.unmount();
  assert.equal(label.data, 'Rename');
  assert.equal(subLabel.data, 'Split Right');
});

test('localizes native labels recursively with copy-on-write and escaped Electron ampersands', () => {
  const separator = Object.freeze({ type: 'separator' });
  const custom = Object.freeze({ label: 'Unmapped native label' });
  const launch = () => {};
  const items = [
    Object.freeze({
      label: 'Rename',
      launch,
      items: [custom],
      submenu: [{ label: 'Split Right', subItems: [{ label: '&Open' }] }],
      subItems: [{ label: '' }, { label: 'Plugins' }],
    }),
    separator,
    null,
  ];
  const translations = new Map([
    ['Rename', '重命名 & 编辑'],
    ['Split Right', '向右分屏'],
    ['&Open', '&打开'],
    ['Plugins', '插件'],
  ]);
  assert.equal(
    localizeNativeMenuItems(items, (label) => label),
    items,
  );
  const translated = localizeNativeMenuItems(items, (label) => {
    assert.notEqual(label, '');
    return translations.get(label) ?? label;
  }) as typeof items;
  assert.notEqual(translated, items);
  assert.deepEqual(translated, [
    {
      label: '重命名 && 编辑',
      launch,
      items: [custom],
      submenu: [{ label: '向右分屏', subItems: [{ label: '&打开' }] }],
      subItems: [{ label: '' }, { label: '插件' }],
    },
    separator,
    null,
  ]);
  const translatedItem = translated[0];
  assert.ok(translatedItem && 'items' in translatedItem);
  const originalItem = items[0];
  assert.ok(originalItem && 'items' in originalItem);
  assert.equal(translatedItem.items, originalItem.items);
  assert.equal(translated[1], separator);
  assert.equal(originalItem.label, 'Rename');

  type Nested = { label: string; submenu?: Nested[] };
  const nested: Nested[] = [{ label: 'Rename' }];
  for (let ancestor = 0; ancestor < 8; ancestor++)
    nested.unshift({ label: 'Rename', submenu: nested.splice(0) });
  let current = localizeNativeMenuItems(nested, () => '重命名') as Nested[];
  for (let depth = 0; depth < 8; depth++) {
    assert.equal(current[0]?.label, '重命名');
    current = current[0]?.submenu ?? [];
  }
  assert.equal(current[0]?.label, 'Rename');
});

test('localizes wrapped native menus and sublabels without copying unchanged branches', () => {
  const unchanged = Object.freeze({ items: [Object.freeze({ label: 'Custom', sublabel: '' })] });
  const item = Object.freeze({
    label: 'Rename',
    sublabel: 'Edit & view details',
    submenu: Object.freeze({
      items: [Object.freeze({ label: 'Split Right', sublabel: 'Preview' })],
    }),
    children: [
      Object.freeze({ label: '&Open', sublabel: '&Preview' }),
      Object.freeze({ label: 'Other', submenu: unchanged }),
    ],
  });
  const items = Object.freeze([item]);
  const translations = new Map([
    ['Rename', '重命名'],
    ['Edit & view details', '编辑 & 查看详情'],
    ['Split Right', '向右分屏'],
    ['Preview', '预览 & 查看'],
    ['&Open', '&打开'],
    ['&Preview', '&预览'],
  ]);
  for (const field of ['items', 'menu', 'template', 'submenu', 'subItems', 'children']) {
    const wrapped = Object.freeze({ [field]: items, marker: unchanged });
    assert.equal(
      localizeNativeMenuItems(wrapped, (label) => label),
      wrapped,
    );
    const localized = localizeNativeMenuItems(wrapped, (label) => {
      assert.notEqual(label, '');
      return translations.get(label) ?? label;
    }) as typeof wrapped;
    assert.notEqual(localized, wrapped);
    assert.deepEqual(localized, {
      [field]: [
        {
          label: '重命名',
          sublabel: '编辑 & 查看详情',
          submenu: { items: [{ label: '向右分屏', sublabel: '预览 && 查看' }] },
          children: [{ label: '&打开', sublabel: '&预览' }, item.children[1]],
        },
      ],
      marker: unchanged,
    });
    assert.equal((localized[field] as typeof items)[0]?.children[1], item.children[1]);
    assert.equal(localized.marker, unchanged);
  }
});

test('proxies a writable native menu and restores the method and callback across config changes', () => {
  const dom = rendererDom();
  const calls: { owner: unknown; args: unknown[] }[] = [];
  const response = { choice: 1 };
  function showContextMenu(this: unknown, ...args: unknown[]) {
    calls.push({ owner: this, args });
    return response;
  }
  const api = { showContextMenu };
  Object.defineProperty(api, 'showContextMenu', { configurable: false });
  const descriptor = Object.getOwnPropertyDescriptor(api, 'showContextMenu');
  const view = Object.assign(dom.window, { electronNative: api }) as typeof dom.window & {
    __aetherNativeMenuTranslate?: (items: unknown) => unknown;
  };
  const items = [{ label: 'Rename', submenu: [{ label: 'Pin' }] }];
  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  assert.notEqual(api.showContextMenu, showContextMenu);
  assert.equal(api.showContextMenu(items, { x: 4 }), response);
  assert.deepEqual(calls.at(-1), {
    owner: api,
    args: [[{ label: '重命名', submenu: [{ label: '置顶' }] }], { x: 4 }],
  });
  const options = { x: 4 };
  assert.equal(api.showContextMenu(options, { template: items }), response);
  assert.deepEqual(calls.at(-1)?.args, [
    options,
    { template: [{ label: '重命名', submenu: [{ label: '置顶' }] }] },
  ]);
  assert.deepEqual(view.__aetherNativeMenuTranslate?.(items), [
    { label: '重命名', submenu: [{ label: '置顶' }] },
  ]);

  engine.update(localized({ Rename: '改名 & 编辑' }));
  api.showContextMenu(items);
  assert.deepEqual(calls.at(-1)?.args[0], [
    { label: '改名 && 编辑', submenu: [{ label: '置顶' }] },
  ]);
  engine.update({ ...original, config: { ...original.config, locale: 'native' } });
  assert.equal(view.__aetherNativeMenuTranslate, undefined);
  assert.deepEqual(Object.getOwnPropertyDescriptor(api, 'showContextMenu'), descriptor);
  assert.equal(api.showContextMenu(items), response);
  assert.equal(calls.at(-1)?.args[0], items);

  engine.update(original);
  engine.update({ ...original, config: { ...original.config, enabled: false } });
  assert.equal(api.showContextMenu, showContextMenu);
  assert.equal(view.__aetherNativeMenuTranslate, undefined);
  engine.update(original);
  engine.unmount();
  assert.equal(api.showContextMenu, showContextMenu);
  assert.equal(view.__aetherNativeMenuTranslate, undefined);
});

test('registers only a translation callback when Electron freezes its native method', () => {
  const dom = rendererDom();
  const api = Object.freeze({ showContextMenu() {} });
  const view = Object.assign(dom.window, { electronNative: api }) as typeof dom.window & {
    __aetherNativeMenuTranslate?: (items: unknown) => unknown;
  };
  const show = api.showContextMenu;
  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  assert.equal(api.showContextMenu, show);
  assert.deepEqual(view.__aetherNativeMenuTranslate?.([{ label: 'Link Settings' }]), [
    { label: '链接设置' },
  ]);
  engine.unmount();
  assert.equal(view.__aetherNativeMenuTranslate, undefined);
});

test('translates nested labels and UI attributes in batches without modifying input values', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const container = doc.createElement('button');
  const label = doc.createTextNode(' \nSettings\t');
  const input = doc.createElement('input');
  input.value = 'Search';
  container.setAttribute('title', 'New Conversation');
  input.setAttribute('aria-label', 'Search');
  input.setAttribute('placeholder', 'Ask anything...');
  container.append(label, input);
  doc.body.append(container);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  assert.equal(dom.frames.size, 1);
  assert.equal(label.data, ' \nSettings\t');
  dom.flushFrame();
  assert.equal(label.data, ' \n设置\t');
  assert.equal(container.getAttribute('title'), '新建对话');
  assert.equal(input.getAttribute('aria-label'), '搜索');
  assert.equal(input.getAttribute('placeholder'), '有问题，尽管问…');
  assert.equal(input.value, 'Search');
  assert.equal(dom.frames.size, 0);

  engine.unmount();
  assert.equal(label.data, ' \nSettings\t');
  assert.equal(container.getAttribute('title'), 'New Conversation');
  assert.equal(input.getAttribute('aria-label'), 'Search');
  assert.equal(input.getAttribute('placeholder'), 'Ask anything...');
  assert.equal(input.value, 'Search');
  assert.ok(dom.observers.every((observer) => !observer.active));
});

test('excludes protected elements and all their descendants from text and attribute translation', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const wrappers = [
    doc.createElement('div'),
    doc.createElement('div'),
    doc.createElement('div'),
    ...['pre', 'code', 'kbd', 'samp', 'script', 'style', 'noscript', 'svg', 'textarea'].map((tag) =>
      doc.createElement(tag),
    ),
    doc.createElement('div'),
    doc.createElement('div'),
    doc.createElement('div'),
    ...[
      'monaco-editor',
      'xterm',
      'google-symbols',
      'codicon',
      'custom material-symbols-rounded',
    ].map((className) => Object.assign(doc.createElement('div'), { className })),
  ];
  wrappers[0]?.setAttribute('data-markdown-root', '');
  wrappers[1]?.setAttribute('data-testid', 'user-message-bubble');
  wrappers[2]?.setAttribute('data-aether-ui', 'widget');
  wrappers[12]?.setAttribute('contenteditable', 'true');
  wrappers[13]?.setAttribute('contenteditable', '');
  wrappers[14]?.setAttribute('contenteditable', 'plaintext-only');
  for (const wrapper of wrappers) {
    const child = doc.createElement('span');
    child.setAttribute('title', 'Help');
    child.append(doc.createTextNode('Settings'));
    wrapper.setAttribute('aria-label', 'Search');
    wrapper.append(child);
    doc.body.append(wrapper);
  }
  const readOnly = doc.createElement('div');
  readOnly.setAttribute('contenteditable', 'false');
  readOnly.append(doc.createTextNode('Settings'));
  doc.body.append(readOnly);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  for (const wrapper of wrappers) {
    assert.equal(wrapper.innerText, 'Settings', wrapper.tag);
    assert.equal(wrapper.getAttribute('aria-label'), 'Search');
    assert.equal(wrapper.lastChild?.getAttribute('title'), 'Help');
  }
  assert.equal(readOnly.innerText, '设置');
  engine.unmount();
});

test('handles added and moved subtrees, host rewrites, attribute removal, and changing protection', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const node = doc.createElement('span');
  const text = doc.createTextNode('Settings');
  const protectedRoot = doc.createElement('div');
  protectedRoot.setAttribute('data-markdown-root', '');
  doc.body.append(protectedRoot);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  node.append(text);
  node.setAttribute('aria-label', 'Search');
  doc.body.append(node);
  dom.mutation({ type: 'childList', target: doc.body, addedNodes: [node] });
  dom.deliver();

  text.data = '3 files changed';
  node.setAttribute('title', 'Help');
  dom.mutation({ type: 'characterData', target: text });
  dom.mutation({ type: 'attributes', target: node, attributeName: 'title' });
  assert.equal(dom.frames.size, 1);
  dom.flushFrame();
  assert.equal(text.data, '已更改 3 个文件');
  assert.equal(node.getAttribute('title'), '帮助');
  assert.equal(node.getAttribute('aria-label'), '搜索');

  protectedRoot.append(node);
  dom.mutation({ type: 'childList', target: doc.body, removedNodes: [node] });
  dom.mutation({ type: 'childList', target: protectedRoot, addedNodes: [node] });
  dom.deliver();
  dom.flushFrame();
  assert.equal(text.data, '3 files changed');
  assert.equal(node.getAttribute('title'), 'Help');
  assert.equal(node.getAttribute('aria-label'), 'Search');

  protectedRoot.removeAttribute('data-markdown-root');
  dom.mutation({ type: 'attributes', target: protectedRoot, attributeName: 'data-markdown-root' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(text.data, '已更改 3 个文件');
  assert.equal(node.getAttribute('title'), '帮助');

  protectedRoot.className = 'expanded';
  dom.mutation({ type: 'attributes', target: protectedRoot, attributeName: 'class' });
  dom.deliver();
  assert.equal(dom.frames.size, 0);

  protectedRoot.className = 'expanded monaco-editor';
  dom.mutation({
    type: 'attributes',
    target: protectedRoot,
    attributeName: 'class',
    oldValue: 'expanded',
  });
  dom.deliver();
  dom.flushFrame();
  assert.equal(text.data, '3 files changed');
  assert.equal(node.getAttribute('title'), 'Help');

  protectedRoot.className = 'expanded';
  dom.mutation({
    type: 'attributes',
    target: protectedRoot,
    attributeName: 'class',
    oldValue: 'expanded monaco-editor',
  });
  dom.deliver();
  dom.flushFrame();
  assert.equal(text.data, '已更改 3 个文件');

  node.removeAttribute('aria-label');
  text.data = 'Cancel';
  dom.mutation({ type: 'attributes', target: node, attributeName: 'aria-label' });
  dom.mutation({ type: 'characterData', target: text });
  dom.deliver();
  dom.flushFrame();
  assert.equal(text.data, '取消');
  assert.equal(node.getAttribute('aria-label'), null);

  node.remove();
  dom.mutation({ type: 'childList', target: protectedRoot, removedNodes: [node] });
  dom.deliver();
  dom.flushFrame();
  assert.equal(text.data, 'Cancel');
  assert.equal(node.getAttribute('title'), 'Help');
  assert.equal(node.getAttribute('aria-label'), null);
  engine.unmount();
});

test('restores originals before reapplying dictionaries and built-ins, and disconnects in native locale', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const text = doc.createTextNode('\tSettings ');
  const node = doc.createElement('button');
  node.setAttribute('title', '\n\tSettings ');
  node.append(text);
  doc.body.append(node);
  const engine = createI18nEngine(dom.document);

  const first = localized({ Settings: '首选设置' });
  const next = localized({ Settings: '偏好' });
  engine.mount(first);
  dom.flushFrame();
  assert.equal(text.data, '\t首选设置 ');
  assert.equal(node.getAttribute('title'), '\n\t首选设置 ');

  engine.update(next);
  assert.equal(text.data, '\tSettings ');
  assert.equal(dom.observers[0]?.active, false);
  dom.flushFrame();
  assert.equal(text.data, '\t偏好 ');
  assert.equal(node.getAttribute('title'), '\n\t偏好 ');

  engine.update({ ...next, config: { ...next.config, customI18nHotReload: false } });
  assert.equal(text.data, '\tSettings ');
  dom.flushFrame();
  assert.equal(text.data, '\t设置 ');

  engine.update(localized({ Settings: '无效覆盖' }, 'invalid'));
  dom.flushFrame();
  assert.equal(text.data, '\t设置 ');
  engine.update(next);
  dom.flushFrame();
  assert.equal(text.data, '\t偏好 ');

  node.setAttribute('title', 'Host replacement');
  engine.update({ ...next, config: { ...next.config, locale: 'native' } });
  assert.equal(text.data, '\tSettings ');
  assert.equal(node.getAttribute('title'), 'Host replacement');
  assert.ok(dom.observers.every((observer) => !observer.active));
  assert.equal(dom.frames.size, 0);

  engine.update(next);
  assert.equal(dom.frames.size, 1);
  engine.unmount();
  engine.unmount();
  dom.flushFrame();
  assert.equal(text.data, '\tSettings ');
  assert.equal(node.getAttribute('title'), 'Host replacement');
  assert.ok(dom.observers.every((observer) => !observer.active));
});

test('uses a cancellable timer when requestAnimationFrame is unavailable', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dom = rendererDom({ frames: false });
  const { doc } = dom;
  const text = doc.createTextNode('Help');
  doc.body.append(text);
  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  assert.equal(text.data, 'Help');
  t.mock.timers.tick(16);
  assert.equal(text.data, '帮助');

  const late = doc.createTextNode('Search');
  doc.body.append(late);
  dom.mutation({ type: 'childList', target: doc.body, addedNodes: [late] });
  dom.deliver();
  engine.unmount();
  t.mock.timers.tick(16);
  assert.equal(text.data, 'Help');
  assert.equal(late.data, 'Search');
  assert.ok(dom.observers.every((observer) => !observer.active));
});

test('preserves conversation and project titles while localizing separate sidebar actions', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const titles = [
    ['div', 'data-testid', 'conversation-row-sidebar'],
    ['button', 'data-testid', 'conversation-row-history'],
    ['nav', 'href', '/c/current'],
    ['aside', 'href', '/c/history'],
    ['div', 'data-project-label', ''],
  ] as const;
  const titleNodes = titles.map(([tag, attribute, value]) => {
    const outer = doc.createElement(tag);
    const wrapper = attribute === 'href' ? doc.createElement('a') : outer;
    wrapper.setAttribute(attribute, value);
    const title = doc.createElement('span');
    title.setAttribute('title', 'New Conversation');
    title.setAttribute('aria-label', 'Projects');
    title.append(doc.createTextNode('New Conversation'));
    wrapper.append(title);
    if (wrapper !== outer) outer.append(wrapper);
    doc.body.append(outer);
    return { title, wrapper };
  });
  const actions = doc.createElement('div');
  actions.setAttribute('role', 'menuitem');
  actions.append(doc.createTextNode('Move Up'));
  titleNodes[0]?.wrapper.append(actions);

  const engine = createI18nEngine(dom.document);
  engine.mount(localized({ 'New Conversation': '新的对话' }));
  dom.flushFrame();
  for (const { title } of titleNodes) {
    assert.equal(title.innerText, 'New Conversation');
    assert.equal(title.getAttribute('title'), 'New Conversation');
    assert.equal(title.getAttribute('aria-label'), 'Projects');
  }
  assert.equal(actions.innerText, '上移');

  const asideLink = titleNodes[3]?.wrapper;
  assert.ok(asideLink);
  asideLink.setAttribute('href', '/settings');
  dom.mutation({ type: 'attributes', target: asideLink, attributeName: 'href' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(asideLink.innerText, '新的对话');
  asideLink.setAttribute('href', '/c/history');
  dom.mutation({ type: 'attributes', target: asideLink, attributeName: 'href' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(asideLink.innerText, 'New Conversation');
  engine.unmount();
});

test('localizes newly opened sidebar menus and preserves matching conversation and project names', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const labels = {
    Rename: '重命名',
    Split: '分屏打开',
    Pin: '置顶',
    Unpin: '取消置顶',
    Delete: '删除',
    Archive: '归档',
    Duplicate: '复制',
    'Mark Unread': '标为未读',
    'Mark Read': '标为已读',
    Plugins: '插件',
  };
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  doc.body.append(sidebar);
  const cases = Object.entries(labels).flatMap(([label, translation]) =>
    (
      [
        ['project-header-container', 'project-name', 'menu'],
        ['conversation-row-sidebar', 'conversation-title', 'menuitem'],
      ] as const
    ).map(([rowId, titleId, role]) => {
      const row = doc.createElement('div');
      row.setAttribute('data-testid', rowId);
      const title = doc.createElement('span');
      title.setAttribute('data-testid', titleId);
      title.setAttribute('title', label);
      title.append(doc.createTextNode(label));
      row.append(title);
      sidebar.append(row);

      const menu = doc.createElement('div');
      menu.setAttribute('role', role);
      const action = doc.createElement('span');
      action.setAttribute('aria-label', label);
      action.append(doc.createTextNode(label));
      menu.append(action);
      return { row, role, title, menu, action, label, translation };
    }),
  );
  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();

  for (const { row, menu } of cases) {
    row.append(menu);
    dom.mutation({ type: 'childList', target: row, addedNodes: [menu] });
  }
  dom.deliver();
  dom.flushFrame();
  for (const { role, title, action, label, translation } of cases) {
    assert.equal(action.innerText, translation, `${role}: ${label}`);
    assert.equal(action.getAttribute('aria-label'), translation);
    assert.equal(title.innerText, label);
    assert.equal(title.getAttribute('title'), label);
  }

  engine.unmount();
  for (const { action, label } of cases) {
    assert.equal(action.innerText, label);
    assert.equal(action.getAttribute('aria-label'), label);
  }
});

test('translates split sidebar actions in host popovers without translating icons, shortcuts or titles', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const row = doc.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  const link = doc.createElement('a');
  link.setAttribute('href', '/c/sidebar');
  const title = doc.createElement('span');
  title.setAttribute('data-testid', 'conversation-title');
  title.append(doc.createTextNode('Mark Unread'));
  link.append(title);
  const project = doc.createElement('span');
  project.setAttribute('data-testid', 'project-name');
  project.append(doc.createTextNode('Manage Plugins'));
  row.append(link, project);
  doc.body.append(row);

  const cases = [
    ['data-radix-popper-content-wrapper', '', ['Re', 'name'], '重命名'],
    ['data-floating-ui-portal', '', ['Copy ', 'Conversation ID'], '复制会话 ID'],
    ['role', 'dialog', ['Mark', 'Unread'], '标为未读'],
    ['data-slot', 'dropdown-menu-content', ['Mark ', 'as ', 'Read'], '标为已读'],
    ['data-slot', 'context-menu-content', ['Split', 'Right'], '向右分屏'],
    ['role', 'menu', ['Manage', 'Plugins'], '管理插件'],
    ['role', 'dialog', ['Archive'], '归档'],
    ['role', 'tooltip', ['Pin'], '置顶'],
  ] as const;
  const items = cases.map(([attribute, value, label, translation], index) => {
    const popover = doc.createElement('div');
    popover.setAttribute(attribute, value);
    const button = value === 'tooltip' ? popover : doc.createElement('button');
    if (value === 'menu') button.setAttribute('role', 'menuitem');
    const icon = doc.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.append(doc.createTextNode('Archive'));
    button.append(icon);
    const parts = label.map((text, partIndex) => {
      const part = doc.createTextNode(text);
      const wrapper = doc.createElement('span');
      if (partIndex % 2 === 0) button.append(part);
      else {
        wrapper.append(part);
        button.append(wrapper);
      }
      return part;
    });
    const key = doc.createElement(index % 2 === 0 ? 'kbd' : 'span');
    key.setAttribute('data-slot', 'dropdown-menu-shortcut');
    key.append(doc.createTextNode('⌘R'));
    button.append(key);
    if (button !== popover) popover.append(button);
    (index < 3 ? row : doc.body).append(popover);
    return { label, translation, parts, icon, key };
  });
  const inline = doc.createElement('button');
  const inlineLabel = doc.createTextNode('Split  Ctrl+K');
  inline.append(inlineLabel);
  link.append(inline);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  assert.equal(title.innerText, 'Mark Unread');
  assert.equal(project.innerText, 'Manage Plugins');
  assert.equal(inlineLabel.data, '分屏打开  Ctrl+K');
  for (const { parts, translation, icon, key } of items) {
    assert.equal(
      parts
        .map(({ data }) => data)
        .join('')
        .trim(),
      translation,
    );
    assert.equal(icon.innerText, 'Archive');
    assert.equal(key.innerText, '⌘R');
  }

  const changed = items[2]?.parts[1];
  assert.ok(changed);
  changed.data = 'Read';
  dom.mutation({ type: 'characterData', target: changed });
  dom.deliver();
  dom.flushFrame();
  assert.equal(items[2]?.parts[0]?.data, '标为已读');
  assert.equal(changed.data, '');

  engine.unmount();
  for (const [index, { label, parts }] of items.entries())
    assert.deepEqual(
      parts.map(({ data }) => data),
      index === 2 ? ['Mark', 'Read'] : [...label],
    );
  assert.equal(inlineLabel.data, 'Split  Ctrl+K');
});

test('localizes nested menu items through hidden wrappers while preserving ornaments and whitespace', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const outer = doc.createElement('div');
  outer.setAttribute('aria-hidden', 'true');
  outer.setAttribute('data-slot', 'context-menu-content');
  const submenu = doc.createElement('div');
  submenu.setAttribute('data-radix-context-menu-sub-content', '');
  const trigger = doc.createElement('div');
  trigger.setAttribute('data-slot', 'context-menu-sub-trigger');
  trigger.setAttribute('aria-hidden', 'true');
  const name = doc.createTextNode('  Open in ');
  const fragment = doc.createTextNode('Split Pane  ');
  const icon = doc.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.append(doc.createTextNode('Archive'));
  const short = doc.createTextNode('⌘ ⇧ P');
  const mark = doc.createTextNode('›');
  trigger.append(icon, name, fragment, short, mark);
  submenu.append(trigger);
  outer.append(submenu);

  const labels = [
    ['Rename...', '重命名…'],
    ['Rename…', '重命名…'],
    ['Split Right  ⌘\\', '向右分屏  ⌘\\'],
    ['Split Right Ctrl + K', '向右分屏 Ctrl + K'],
    ['Unarchive Conversation ⌦ ✓', '取消归档会话 ⌦ ✓'],
    ['Move to Project▸', '移至项目▸'],
  ];
  const items = labels.map(([before]) => {
    const item = doc.createElement('div');
    item.setAttribute('tabindex', '0');
    const text = doc.createTextNode(before ?? '');
    item.append(text);
    submenu.append(item);
    return text;
  });
  const paragraph = doc.createElement('p');
  const prose = doc.createTextNode('Split Right Ctrl + K');
  paragraph.append(prose);
  doc.body.append(outer, paragraph);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  assert.equal(name.data, '  在分屏窗格中打开  ');
  assert.equal(fragment.data, '');
  assert.equal(short.data, '⌘ ⇧ P');
  assert.equal(mark.data, '›');
  assert.equal(icon.innerText, 'Archive');
  assert.deepEqual(
    items.map(({ data }) => data),
    labels.map(([, after]) => after),
  );
  assert.equal(prose.data, 'Split Right Ctrl + K');
  engine.unmount();
  assert.equal(name.data, '  Open in ');
  assert.equal(fragment.data, 'Split Pane  ');
  assert.deepEqual(
    items.map(({ data }) => data),
    labels.map(([before]) => before),
  );
});

test('rescans opened resident popovers and observes translated open shadow roots', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const host = doc.createElement('div');
  const shadow = (host as unknown as HTMLElement).attachShadow({ mode: 'open' });
  const protectedHost = doc.createElement('div');
  protectedHost.setAttribute('data-aether-ui', 'settings');
  const protectedShadow = (protectedHost as unknown as HTMLElement).attachShadow({ mode: 'open' });
  const protectedText = doc.createTextNode('Rename');
  protectedShadow.append(protectedText as unknown as Node);
  const popover = doc.createElement('div');
  popover.setAttribute('data-slot', 'popover-content');
  popover.setAttribute('data-state', 'closed');
  const link = doc.createElement('a');
  link.setAttribute('href', '#actions');
  const label = doc.createTextNode('Open');
  link.append(label);
  popover.append(link);
  shadow.append(popover as unknown as Node);
  doc.body.append(host, protectedHost);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  assert.equal(protectedText.data, 'Rename');
  assert.ok(dom.observers[0]?.targets.has(shadow));
  assert.equal(dom.observers[0]?.targets.has(protectedShadow), false);
  label.data = 'Open in Terminal';
  popover.setAttribute('data-state', 'open');
  dom.mutation({ type: 'attributes', target: popover, attributeName: 'data-state' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, '在终端中打开');

  popover.setAttribute('data-state', 'closed');
  dom.mutation({ type: 'attributes', target: popover, attributeName: 'data-state' });
  dom.deliver();
  assert.equal(dom.frames.size, 0);

  label.data = 'Copy Conversation Link';
  popover.removeAttribute('hidden');
  dom.mutation({ type: 'attributes', target: popover, attributeName: 'hidden', oldValue: '' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, '复制会话链接');

  host.setAttribute('data-aether-ui', '');
  dom.mutation({ type: 'attributes', target: host, attributeName: 'data-aether-ui' });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.data, 'Copy Conversation Link');
  assert.equal(dom.observers[0]?.targets.has(shadow), false);
  engine.unmount();
});

test('scopes ambiguous text and attributes to menus or controls and restores them on scope changes', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const groups = [
    {
      terms: [
        'Project',
        'file',
        'Repo',
        'Hide',
        'MOVE UP',
        'Move Down',
        'Resolve',
        'Keep Open',
        'Subtitle',
      ],
      role: 'menu',
    },
    {
      terms: [
        'Narrow',
        'Wide',
        'Fill',
        'Find',
        'Skip',
        'Create',
        'Ready',
        'Unknown',
        'Preview',
        'Send',
        'Fork',
        'Folders',
        'Download',
        'Dismiss',
        'Decline',
        'Comment',
        'Comments',
        'Connectors',
        'Voices',
        'SHOW LESS',
        'Uncommitted',
        'Branch',
        'Inbox',
        'Resolved',
        'Standalone',
        'Themes',
      ],
      role: 'tab',
    },
  ];
  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  for (const { terms, role } of groups) {
    const parent = doc.createElement('div');
    const children = terms.map((term) => {
      const child = doc.createElement('span');
      child.setAttribute('aria-label', term);
      child.append(doc.createTextNode(term));
      parent.append(child);
      return child;
    });
    doc.body.append(parent);
    dom.mutation({ type: 'childList', target: doc.body, addedNodes: [parent] });
    dom.deliver();
    dom.flushFrame();
    assert.deepEqual(
      children.map((child) => child.innerText),
      terms,
    );
    assert.deepEqual(
      children.map((child) => child.getAttribute('aria-label')),
      terms,
    );

    for (const nextRole of ['button', role, 'presentation']) {
      parent.setAttribute('role', nextRole);
      dom.mutation({ type: 'attributes', target: parent, attributeName: 'role' });
      dom.deliver();
      dom.flushFrame();
      for (const [index, child] of children.entries()) {
        const translates = nextRole === role || (role === 'tab' && nextRole === 'button');
        assert.equal(child.getAttribute('aria-label'), child.innerText);
        assert.equal(child.innerText !== terms[index], translates, terms[index]);
      }
    }
  }
  engine.unmount();
});

test('localizes native settings and multi-clause steps while preserving titles and conversation prose', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const labels = {
    'See less': '收起',
    'Explored files, ran commands, edited file': '已探索文件、已运行命令、已编辑文件',
    'This computer': '本机',
    Advanced: '高级',
    'Input Box': '输入框',
    Queue: '排队',
    'Not Set': '未设置',
    Change: '更改',
    'System Default': '系统默认',
    'Notification settings': '通知设置',
    Version: '版本',
    Contrast: '对比度',
  };
  const nodes = Object.entries(labels).map(([label, translation]) => {
    const node = doc.createElement('span');
    node.append(doc.createTextNode(label));
    node.setAttribute('title', label);
    doc.body.append(node);
    return { node, translation };
  });
  const row = doc.createElement('a');
  row.setAttribute('href', '/c/6f17935b-d1e2-4990-bf93-3d78c2d36263');
  const title = doc.createTextNode('Advanced');
  row.append(title);
  const more = doc.createElement('button');
  more.setAttribute('aria-label', 'MORE ACTIONS');
  const nested = doc.createElement('span');
  nested.append(doc.createTextNode('More actions'));
  more.append(nested);
  const archive = doc.createElement('span');
  archive.setAttribute('role', 'button');
  archive.setAttribute('title', 'Archive');
  archive.append(doc.createTextNode('Archive'));
  row.append(more, archive);
  const response = doc.createElement('div');
  response.setAttribute('data-markdown-root', '');
  response.append(doc.createTextNode('Explored files, ran commands, edited file'));
  doc.body.append(row, response);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  for (const { node, translation } of nodes) {
    assert.equal(node.innerText, translation);
    assert.equal(node.getAttribute('title'), translation);
  }
  assert.equal(title.data, 'Advanced');
  assert.equal(nested.innerText, '更多操作');
  assert.equal(more.getAttribute('aria-label'), '更多操作');
  assert.equal(archive.innerText, '归档');
  assert.equal(archive.getAttribute('title'), '归档');
  assert.equal(response.innerText, 'Explored files, ran commands, edited file');
  engine.unmount();
});

test('localizes split empty-state and delete labels, retaining each native text node for restoration', () => {
  const dom = rendererDom();
  const { doc } = dom;
  const empty = doc.createElement('div');
  empty.setAttribute('data-testid', 'sidecar-list-empty');
  const label = doc.createElement('p');
  const start = doc.createTextNode(' No ');
  const end = doc.createTextNode('automations yet ');
  label.append(start, end);
  empty.append(label);
  doc.body.append(empty);

  const deleteButton = doc.createElement('button');
  deleteButton.setAttribute('data-testid', 'delete-project-button');
  const icon = doc.createElement('svg');
  const deleteVerb = doc.createTextNode('Delete ');
  const deleteNoun = doc.createTextNode('Project');
  deleteButton.append(icon, deleteVerb, deleteNoun);
  doc.body.append(deleteButton);

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  dom.flushFrame();
  assert.equal(label.innerText, ' 暂无自动化任务 ');
  assert.equal(deleteButton.innerText, '删除项目');
  assert.deepEqual(label.children, [start, end]);
  assert.deepEqual(deleteButton.children, [icon, deleteVerb, deleteNoun]);

  end.data = 'scheduled jobs ';
  dom.mutation({ type: 'characterData', target: end });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.innerText, ' No scheduled jobs ');
  end.data = 'automations yet ';
  dom.mutation({ type: 'characterData', target: end });
  dom.deliver();
  dom.flushFrame();
  assert.equal(label.innerText, ' 暂无自动化任务 ');

  const firstParagraph = doc.createElement('p');
  empty.insertBefore(firstParagraph, label);
  dom.mutation({ type: 'childList', target: empty, addedNodes: [firstParagraph] });
  dom.deliver();
  dom.flushFrame();
  assert.equal(start.data, ' No ');
  assert.equal(end.data, 'automations yet ');

  engine.update({ ...original, config: { ...original.config, locale: 'native' } });
  assert.equal(deleteVerb.data, 'Delete ');
  assert.equal(deleteNoun.data, 'Project');
  firstParagraph.remove();
  engine.update(localized({ 'No automations yet': '无任务', 'Delete Project': '移除项目' }));
  dom.flushFrame();
  assert.equal(label.innerText, ' 无任务 ');
  assert.equal(deleteButton.innerText, '移除项目');
  engine.unmount();
  assert.equal(start.data, ' No ');
  assert.equal(end.data, 'automations yet ');
  assert.equal(deleteVerb.data, 'Delete ');
  assert.equal(deleteNoun.data, 'Project');
});

test('localizes SessionStart chrome while preserving identical Markdown, code and terminal text', (t) => {
  const dom = rendererDom();
  const { doc } = dom;
  const caption = 'Hook Json SessionStart';
  const notice = 'The following system message was injected by a SessionStart hook';
  const header = doc.createElement('div');
  header.setAttribute('data-testid', 'cascade-system-message-toolbar');
  const name = doc.createElement('span');
  name.append(doc.createTextNode(caption));
  const description = doc.createElement('p');
  description.append(doc.createTextNode(notice), doc.createTextNode(':'));
  header.append(name, description);
  doc.body.append(header);
  const markdown = doc.createElement('div');
  markdown.setAttribute('data-markdown-root', '');
  const code = doc.createElement('code');
  const terminal = doc.createElement('div');
  terminal.className = 'xterm';
  for (const node of [markdown, code, terminal]) {
    node.append(doc.createTextNode(caption), doc.createTextNode(notice + ':'));
    doc.body.append(node);
  }

  const engine = createI18nEngine(dom.document);
  engine.mount(original);
  t.after(() => engine.unmount());
  dom.flushFrame();
  assert.equal(name.innerText, 'SessionStart 钩子 JSON');
  assert.equal(description.innerText, '以下系统消息由 SessionStart 钩子注入：');
  for (const node of [markdown, code, terminal])
    assert.equal(node.innerText, caption + notice + ':');
  engine.unmount();
  assert.equal(description.innerText, notice + ':');
});
