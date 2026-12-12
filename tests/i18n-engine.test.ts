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
