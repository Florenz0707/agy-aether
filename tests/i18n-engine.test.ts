import assert from 'node:assert/strict';
import test from 'node:test';
import { createI18nEngine } from '../src/injected/i18n-engine.ts';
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
