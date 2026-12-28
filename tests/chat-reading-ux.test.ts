import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createChatReadingUx,
  USER_MSG_FLOATING_BOTTOM_OFFSET_PX,
} from '../src/injected/chat-reading-ux.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { DEFAULT_CONFIG, type AetherConfig } from '../src/shared/config.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function fixture(t: { after: (cleanup: () => void) => void }) {
  const dom = rendererDom();
  function element(tag: string, attributes: Record<string, string> = {}) {
    const node = dom.doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (name === 'class') node.className = value;
      else node.setAttribute(name, value);
    }
    return node;
  }
  const view = element('div', {
    'data-testid': 'conversation-view',
    'data-conversation-id': 'chat-1',
  });
  const response = element('div', { 'data-testid': 'agent-response', 'data-step-index': '7' });
  dom.doc.body.append(view);
  view.append(response);
  const controller = createChatReadingUx(dom.document);
  const state: RendererState = { config: structuredClone(DEFAULT_CONFIG), assets: {} };
  const ui = (name: string) => dom.doc.querySelector(`[data-aether-ui="${name}"]`);
  function click(name: string) {
    const control = ui(name);
    assert.ok(control, name);
    control.click();
  }
  async function deliver(change: Parameters<typeof dom.mutation>[0]) {
    dom.mutation(change);
    dom.deliver();
    await Promise.resolve();
  }
  t.after(() => controller.unmount());
  return {
    ...dom,
    view,
    response,
    element,
    controller,
    ui,
    click,
    deliver,
    mount() {
      controller.mount(state, {} as RendererContext);
    },
    update(patch: Partial<AetherConfig['reading']>) {
      Object.assign(state.config.reading, patch);
      controller.update(state);
    },
  };
}

const codeLines = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join('');

type Fixture = ReturnType<typeof fixture>;

function rect(node: Fixture['view'], top: number, bottom: number, left = 60, right = 360) {
  Object.assign(node.rect, { top, bottom, left, right, width: right - left, height: bottom - top });
}

function scroller(f: Fixture) {
  rect(f.view, 80, 440, 40, 500);
  const scrolls: ScrollToOptions[] = [];
  Object.assign(f.view.style, { overflowY: 'auto' });
  Object.assign(f.view, {
    clientTop: 4,
    clientHeight: 352,
    scrollHeight: 1800,
    scrollTop: 500,
    scrollTo(options: ScrollToOptions) {
      scrolls.push(options);
    },
  });
  return scrolls;
}

function message(f: Fixture, text: string, stepIndex: string) {
  const step = f.element('div', {
    'data-testid': 'user-input-step',
    'data-user-step-index': stepIndex,
  });
  const bubble = f.element('div', { 'data-testid': 'user-message-bubble' });
  const content = f.element('div', {
    'data-testid': 'user-message-content',
    class: 'line-clamp-5',
  });
  const actions = f.element('div', { 'data-testid': 'user-message-actions' });
  const timestamp = f.element('time');
  content.textContent = text;
  bubble.append(content, timestamp, actions);
  step.append(bubble);
  return { step, bubble, content, timestamp, actions };
}

test('folds long code by threshold, preserves manual state across streaming and redraw, and copies or anchors from the sticky bar', async (t) => {
  const f = fixture(t);
  const scrolls = scroller(f);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const copied: string[] = [];
  Object.assign(f.window.navigator, {
    clipboard: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
  });
  function createCode(count: number) {
    const block = f.element('div', { 'data-testid': 'code-block' });
    const pre = f.element('pre');
    const code = f.element('code', { class: 'language-ts' });
    code.textContent = codeLines(count);
    pre.append(code);
    block.append(pre);
    return { block, pre, code };
  }
  const first = createCode(26);
  f.response.append(first.block);
  f.mount();
  assert.equal(first.pre.getAttribute('data-aether-code-collapsed'), 'true');
  assert.equal(f.ui('code-expand-btn')?.innerText, '展开全部（共 26 行）');
  f.update({ codeBlockCollapseLines: 26 });
  assert.equal(f.ui('code-expand-btn'), null);
  assert.equal(first.pre.hasAttribute('data-aether-code-collapsed'), false);
  f.update({ codeBlockCollapseLines: 25 });
  f.click('code-expand-btn');
  assert.equal(f.ui('code-sticky-slot')?.parentElement, first.block);
  assert.equal(f.ui('code-sticky-bar')?.parentElement, f.ui('code-sticky-slot'));
  assert.equal(f.ui('code-collapse-btn')?.innerText, '收起');
  assert.equal(f.ui('code-language')?.textContent, 'ts');
  first.code.textContent = codeLines(40);
  await f.deliver({ type: 'characterData', target: first.code });
  assert.equal(f.ui('code-line-count')?.textContent, '40 行');
  assert.equal(first.pre.hasAttribute('data-aether-code-collapsed'), false);

  const next = createCode(42);
  const replacement = f.element('div', { 'data-testid': 'agent-response', 'data-step-index': '7' });
  replacement.append(next.block);
  f.view.replaceChildren(replacement);
  await f.deliver({
    type: 'childList',
    target: f.view,
    removedNodes: [f.response],
    addedNodes: [replacement],
  });
  assert.equal(f.ui('code-sticky-slot')?.parentElement, next.block);
  assert.equal(f.ui('code-line-count')?.textContent, '42 行');
  f.click('code-copy-btn');
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(copied, [codeLines(42)]);
  assert.equal(f.ui('code-copy-btn')?.innerText, '已复制');
  t.mock.timers.tick(1500);
  assert.equal(f.ui('code-copy-btn')?.innerText, '复制');
  rect(next.code, 5, 320);
  f.click('code-collapse-btn');
  assert.deepEqual(scrolls, [{ top: 409, behavior: 'smooth' }]);
  assert.equal(next.pre.getAttribute('data-aether-code-collapsed'), 'true');
  f.update({ codeBlockCollapse: false });
  assert.equal(f.ui('code-collapse-footer'), null);
  assert.equal(next.pre.hasAttribute('data-aether-code-collapsed'), false);
  assert.equal(first.block.hasAttribute('data-aether-code-expanded'), false);
});

test('deduplicates code wrappers, counts line-node markup, and protects terminals, editors, user messages and diffs', (t) => {
  const f = fixture(t);
  for (const attributes of [
    { class: 'xterm' },
    { class: 'monaco-editor' },
    { 'data-testid': 'user-message-bubble' },
    { 'data-testid': 'user-input-step' },
    { 'data-testid': 'agent-input-box' },
    { class: 'diff-view' },
    { 'data-aether-ui': 'foreign' },
  ]) {
    const protectedNode = f.element('div', attributes as Record<string, string>);
    const pre = f.element('pre');
    pre.textContent = codeLines(40);
    protectedNode.append(pre);
    f.response.append(protectedNode);
  }
  const wrapper = f.element('div', { class: 'code-block' });
  const pre = f.element('pre');
  const code = f.element('code');
  for (let i = 0; i < 26; i++) {
    const row = f.element('span', { 'data-line': String(i) });
    row.textContent = String(i);
    code.append(row);
  }
  pre.append(code);
  wrapper.append(pre);
  f.response.append(wrapper);
  const standalone = f.element('pre');
  standalone.textContent = codeLines(30);
  f.response.append(standalone);
  const outside = f.element('pre');
  outside.textContent = codeLines(40);
  f.doc.body.append(outside);
  const inline = f.element('code', { 'data-lang': 'ts' });
  inline.textContent = codeLines(40);
  f.response.append(inline);
  f.mount();
  assert.ok(pre.hasAttribute('data-aether-code-collapsed'));
  assert.ok(standalone.hasAttribute('data-aether-code-collapsed'));
  assert.equal(f.doc.querySelectorAll('[data-aether-code-collapsed]').length, 2);
  assert.equal(f.doc.querySelectorAll('[data-aether-ui="code-expand-btn"]').length, 2);
});

test('detects streamed code rows in standalone reply roots and pins the toolbar outside clipped cards', async (t) => {
  for (const { reply, card, tag, row } of [
    {
      reply: { 'data-markdown-root': '' },
      card: { 'data-testid': 'reply-CODE-BLOCK-card', 'data-lang': 'ts' },
      tag: 'div',
      row: 'div',
    },
    {
      reply: { 'data-testid': 'planner-response-text' },
      card: { 'data-lang': 'ts' },
      tag: 'div',
      row: 'div',
    },
    {
      reply: { class: 'post-body' },
      card: { class: 'shiki', 'data-language': 'ts' },
      tag: 'pre',
      row: 'span',
    },
    {
      reply: { class: 'post-md' },
      card: { 'data-language': 'ts' },
      tag: 'div',
      row: 'div',
    },
  ]) {
    await t.test(Object.keys(reply)[0] + ' ' + Object.values(reply)[0], async (subtest) => {
      const f = fixture(subtest);
      const scrolls = scroller(f);
      f.view.removeAttribute('data-testid');
      f.response.remove();
      const response = f.element('div', reply as Record<string, string>);
      const block = f.element(tag, card as Record<string, string>);
      const content = tag === 'pre' ? f.element('code') : block;
      if (content !== block) block.append(content);
      Object.assign(block.style, { overflowY: 'hidden' });
      response.append(block);
      f.view.append(response);
      const rows = Array.from({ length: 58 }, (_, i) => {
        const line = f.element(row, row === 'span' ? { class: 'block' } : {});
        const token = f.element('code');
        token.textContent = `  line ${i + 1}`;
        line.append(token);
        Object.defineProperty(line, 'textContent', { get: () => token.textContent });
        Object.defineProperty(line, 'innerText', { get: () => token.textContent });
        return line;
      });
      const copied: string[] = [];
      Object.assign(f.window.navigator, {
        clipboard: { writeText: async (text: string) => void copied.push(text) },
      });
      f.mount();
      assert.equal(f.ui('code-expand-btn'), null);
      content.append(...rows);
      await f.deliver({ type: 'childList', target: content, addedNodes: rows });
      assert.ok(block.hasAttribute('data-aether-code-collapsed'));
      assert.equal(f.ui('code-expand-btn')?.innerText, '展开全部（共 58 行）');
      rect(block, 120, 960, 90, 410);
      f.click('code-expand-btn');
      const slot = f.ui('code-sticky-slot');
      const bar = f.ui('code-sticky-bar');
      assert.ok(slot && bar);
      rect(bar, 120, 147);
      assert.equal(bar.parentElement, slot);
      assert.equal(f.ui('code-line-count')?.textContent, '58 行');
      assert.equal(f.ui('code-language')?.textContent, 'ts');
      assert.equal(f.ui('code-collapse-btn')?.innerText, '收起');

      rect(block, -125, 600, 90, 410);
      rect(content, -125, 600, 90, 410);
      f.view.dispatchEvent(new Event('scroll'));
      assert.equal(bar.parentElement, f.doc.body);
      assert.equal(bar.style.position, 'fixed');
      assert.equal(bar.style.top, '84px');
      assert.equal(bar.style.left, '90px');
      assert.equal((bar.style as unknown as CSSStyleDeclaration).width, '320px');
      assert.equal((bar.style as unknown as CSSStyleDeclaration).zIndex, '100');
      assert.equal(slot.style.height, '27px');
      assert.equal((block.style as unknown as CSSStyleDeclaration).overflowY, 'hidden');
      f.click('code-copy-btn');
      await Promise.resolve();
      await Promise.resolve();
      assert.deepEqual(copied, [rows.map((line) => line.innerText).join('\n')]);

      rect(block, -125, 135, 90, 410);
      f.window.dispatchEvent(new Event('resize'));
      assert.equal(bar.parentElement, slot);
      assert.equal(slot.style.height, '');
      rect(block, 120, 960, 90, 410);
      f.view.dispatchEvent(new Event('scroll'));
      assert.equal(bar.parentElement, slot);
      rect(block, -125, 600, 90, 410);
      f.view.dispatchEvent(new Event('scroll'));
      assert.equal(bar.parentElement, f.doc.body);
      f.click('code-collapse-btn');
      assert.deepEqual(scrolls, [{ top: 279, behavior: 'smooth' }]);
      assert.ok(block.hasAttribute('data-aether-code-collapsed'));
      assert.equal(bar.isConnected, false);
      assert.equal(slot.isConnected, false);

      rect(block, 120, 960, 90, 410);
      rect(content, 120, 960, 90, 410);
      f.click('code-expand-btn');
      f.click('code-collapse-btn');
      assert.equal(scrolls.length, 1);
    });
  }
});

test('rescans streaming state for rendered line breaks and falls back to measured code height', async (t) => {
  const f = fixture(t);
  const response = f.element('div', {
    'data-testid': 'planner-response-text',
    'aria-busy': 'true',
  });
  const rendered = f.element('pre');
  const measured = f.element('pre');
  let renderedText = 'single line';
  rendered.textContent = renderedText;
  Object.defineProperty(rendered, 'innerText', { get: () => renderedText });
  measured.textContent = 'unmarked visible lines';
  Object.assign(measured, { scrollHeight: 30 * 24 });
  response.append(rendered, measured);
  f.view.append(response);
  f.mount();
  assert.equal(rendered.hasAttribute('data-aether-code-collapsed'), false);
  assert.ok(measured.hasAttribute('data-aether-code-collapsed'));
  assert.equal(f.ui('code-expand-btn')?.innerText, '展开全部（共 30 行）');
  renderedText = codeLines(28);
  response.removeAttribute('aria-busy');
  await f.deliver({ type: 'attributes', target: response, attributeName: 'aria-busy' });
  assert.ok(rendered.hasAttribute('data-aether-code-collapsed'));
  assert.equal(f.ui('code-expand-btn')?.innerText, '展开全部（共 28 行）');
});

test('denoises diff rows and folds long context in div and valid table markup', async (t) => {
  const f = fixture(t);
  const div = f.element('div', { class: 'diff-view' });
  const added = f.element('div', { class: 'diff-added' });
  const number = f.element('span', { class: 'line-number' });
  added.append(number);
  div.append(added);
  const context = Array.from({ length: 10 }, (_, i) => {
    const row = f.element('div', { 'data-line-type': 'context' });
    row.textContent = `context ${i}`;
    return row;
  });
  const hunk = f.element('div', { class: 'hunk-header', 'data-diff-line': 'header' });
  const removed = f.element('div', { class: 'diff-removed' });
  const editor = f.element('div', { class: 'monaco-editor' });
  const editorRow = f.element('div', { class: 'diff-added' });
  editor.append(editorRow);
  div.append(...context, hunk, removed, editor);
  const table = f.element('table', { class: 'diff-table' });
  const body = f.element('tbody');
  const tableRows = Array.from({ length: 9 }, (_, i) => {
    const row = f.element('tr');
    const cell = f.element('td', { colspan: '2' });
    cell.textContent = `table ${i}`;
    row.append(cell, f.element('td'));
    return row;
  });
  body.append(...tableRows);
  table.append(body);
  f.view.append(div, table);
  f.mount();
  const root = f.doc.documentElement;
  assert.ok(root.hasAttribute('data-aether-diff-denoise'));
  assert.equal(added.getAttribute('data-aether-diff-row'), 'added');
  assert.equal(removed.getAttribute('data-aether-diff-row'), 'removed');
  assert.equal(hunk.hasAttribute('data-aether-diff-row'), false);
  assert.equal(editorRow.hasAttribute('data-aether-diff-row'), false);
  assert.ok(number.hasAttribute('data-aether-diff-number'));
  for (const rows of [context, tableRows]) {
    assert.deepEqual(
      rows.map((row) => row.hasAttribute('data-aether-diff-folded')),
      rows.map((_, index) => index >= 2 && index < rows.length - 2),
    );
  }
  const fold = body.querySelector('[data-aether-ui="diff-context-fold"]');
  assert.equal(fold?.localName, 'tr');
  assert.equal(fold?.children[0]?.localName, 'td');
  assert.equal(fold?.children[0]?.getAttribute('colspan'), '3');
  assert.match(fold?.innerText ?? '', /展开 5 行未改动上下文/);
  const toggle = div.querySelector('[data-aether-ui="diff-context-expand-btn"]');
  assert.equal(toggle?.innerText, '··· 展开 6 行未改动上下文 ···');
  toggle?.click();
  assert.equal(div.querySelector('[data-aether-ui="diff-context-fold"]'), null);
  const replacement = f.element('div', { 'data-line-type': 'context' });
  replacement.textContent = context[2]?.textContent ?? '';
  div.insertBefore(replacement, context[2] ?? null);
  context[2]?.remove();
  await f.deliver({
    type: 'childList',
    target: div,
    addedNodes: [replacement],
    removedNodes: context.slice(2, 3),
  });
  assert.equal(div.querySelector('[data-aether-diff-folded]'), null);
  f.update({ inlineDiffDenoise: false });
  for (const selector of [
    '[data-aether-diff-denoise]',
    '[data-aether-diff-row]',
    '[data-aether-diff-folded]',
    '[data-aether-diff-number]',
    '[data-aether-ui="diff-context-fold"]',
  ])
    assert.equal(f.doc.querySelector(selector), null);
  assert.equal(body.children.length, tableRows.length);
  assert.ok(body.children.every((row, index) => row === tableRows[index]));
});

test('fades the last two lines of collapsed code and message previews with alpha masks', (t) => {
  const f = fixture(t);
  f.mount();
  const css = f.ui('chat-reading-ux-style')?.textContent ?? '';
  for (const [selector, height] of [
    ['[data-aether-code-collapsed]', '3em'],
    ['[data-aether-msg-content][data-aether-msg-preview]', '3.2em'],
  ]) {
    const rule = css.split(`${selector} {`)[1]?.split('}')[0] ?? '';
    const gradient = `linear-gradient(to bottom, black calc(100% - ${height}), rgba(0, 0, 0, 0.45) calc(100% - 1.4em), transparent 100%)`;
    assert.ok(rule.includes(`\n  mask-image: ${gradient}`), selector);
    assert.ok(rule.includes(`\n  -webkit-mask-image: ${gradient}`), selector);
  }
  assert.match(css, /\[data-aether-ui="code-collapse-footer"\]\s*\{\s*background: transparent;/);
  assert.doesNotMatch(css, /\[data-aether-ui="code-collapse-footer"\]\s*::before/);
});

test('uses a 12-line message preview, respects measured wrapping, and restores the manual state after editing', async (t) => {
  const f = fixture(t);
  const long = message(f, codeLines(20), '3');
  const short = message(f, '短消息', '4');
  f.view.append(long.step, short.step);
  f.mount();
  const root = f.doc.documentElement;
  const key = '--aether-user-msg-preview-lines';
  assert.equal(root.style.getPropertyValue(key), '12');
  assert.ok(root.hasAttribute('data-aether-user-msg-expand'));
  assert.equal(long.content.hasAttribute('data-aether-msg-preview'), true);
  assert.equal(short.bubble.querySelector('[data-aether-ui="user-msg-expand-btn"]'), null);
  assert.equal(f.ui('user-msg-expand-btn')?.innerText, '展开全部（共 20 行）');
  const css = f.ui('chat-reading-ux-style')?.textContent ?? '';
  assert.match(
    css,
    /"user-msg-expand-btn"[^{}]+"code-copy-btn"[^{}]+\{\s*font-size: 11\.5px;\s*line-height: 1\.3;\s*min-block-size: 22px;\s*padding-block: 2px;\s*color: var\(--aether-ui-muted\);/,
  );
  assert.match(css, /"code-copy-btn"[^{}]+:enabled:hover\s*\{\s*color: var\(--aether-ui-fg\);/);
  assert.match(css, /"user-msg-floating-collapse"\]\s*\{\s*position: fixed;\s*z-index: 100;/);
  f.click('user-msg-expand-btn');
  assert.equal(f.ui('user-msg-expand-btn')?.innerText, '收起');
  assert.equal(long.content.hasAttribute('data-aether-msg-preview'), false);
  long.step.setAttribute('data-aether-editing-bubble', '');
  await f.deliver({
    type: 'attributes',
    target: long.step,
    attributeName: 'data-aether-editing-bubble',
  });
  assert.equal(f.ui('user-msg-expand-btn'), null);
  assert.equal(long.content.hasAttribute('data-aether-msg-preview'), false);
  long.step.removeAttribute('data-aether-editing-bubble');
  await f.deliver({
    type: 'attributes',
    target: long.step,
    attributeName: 'data-aether-editing-bubble',
  });
  assert.equal(f.ui('user-msg-expand-btn')?.innerText, '收起');
  const inline = f.element('div', { 'data-aether-ui': 'edit-inline' });
  long.bubble.append(inline);
  await f.deliver({ type: 'childList', target: long.bubble, addedNodes: [inline] });
  assert.equal(f.ui('user-msg-expand-btn'), null);
  inline.remove();
  await f.deliver({ type: 'childList', target: long.bubble, removedNodes: [inline] });
  f.click('user-msg-expand-btn');
  assert.equal(long.content.hasAttribute('data-aether-msg-preview'), true);
  f.update({ userMessagePreviewLines: 24 });
  assert.equal(f.ui('user-msg-expand-btn'), null);
  assert.equal(root.style.getPropertyValue(key), '24');
  Object.assign(short.content, { scrollHeight: 610 });
  await f.deliver({ type: 'characterData', target: short.content });
  assert.ok(short.bubble.querySelector('[data-aether-ui="user-msg-expand-btn"]'));
  f.update({ userMessageExpand: false });
  assert.equal(root.style.getPropertyValue(key), '');
  assert.equal(root.hasAttribute('data-aether-user-msg-expand'), false);
  assert.equal(long.bubble.children.length, 3);
  assert.equal(long.bubble.children[0], long.content);
  assert.equal(long.bubble.children[1], long.timestamp);
  assert.equal(long.bubble.children[2], long.actions);
  f.update({ userMessageExpand: true });
  f.controller.unmount();
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  assert.deepEqual([...long.content.attributes], [['data-testid', 'user-message-content']]);
  assert.equal(long.content.className, 'line-clamp-5');
  assert.equal(root.style.getPropertyValue(key), '');
  assert.equal(
    f.observers.some((observer) => observer.active),
    false,
  );
  assert.equal(f.frames.size, 0);
});

test('shows the floating collapse only over visible expanded messages and anchors either collapse after updating the preview', async (t) => {
  const f = fixture(t);
  const scrolls = scroller(f);
  Object.assign(f.window, { getComputedStyle: (element: Fixture['view']) => element.style });
  const listenView = t.mock.method(f.view, 'addEventListener');
  const unlistenView = t.mock.method(f.view, 'removeEventListener');
  const listenWindow = t.mock.method(f.window, 'addEventListener');
  const unlistenWindow = t.mock.method(f.window, 'removeEventListener');
  const long = message(f, codeLines(70), '3');
  f.view.append(long.step);
  f.mount();
  const toggle = f.ui('user-msg-expand-btn');
  assert.ok(toggle);
  const floating = 'user-msg-floating-collapse';
  assert.equal(listenView.mock.calls.length, 0);
  assert.equal(listenWindow.mock.calls.length, 0);
  rect(long.bubble, 76, 1100);
  rect(long.content, 76, 1070);
  rect(toggle, 1070, 1092);
  f.window.dispatchEvent(new Event('scroll'));
  assert.equal(f.ui(floating), null);
  toggle.click();
  assert.deepEqual(
    listenView.mock.calls.map(({ arguments: [name, , options] }) => [name, options]),
    [['scroll', { passive: true }]],
  );
  assert.deepEqual(
    listenWindow.mock.calls.map(({ arguments: [name, , options] }) => [name, options]),
    [
      ['scroll', { passive: true }],
      ['resize', { passive: true }],
    ],
  );
  rect(long.bubble, -210, 850, 80, 440);
  rect(toggle, 820, 842, 377, 424);
  f.view.dispatchEvent(new Event('scroll'));
  const collapse = f.ui(floating);
  assert.ok(collapse);
  assert.equal(collapse.innerText, '收起');
  assert.equal(collapse.parentElement, f.doc.body);
  const rightEdge = () => f.window.innerWidth - parseFloat(collapse.style.right);
  assert.equal(rightEdge(), toggle.getBoundingClientRect().right);
  assert.notEqual(rightEdge(), long.bubble.getBoundingClientRect().right);
  rect(toggle, 820, 842, 424, 424);
  f.view.dispatchEvent(new Event('scroll'));
  assert.equal(rightEdge(), long.bubble.getBoundingClientRect().right);
  rect(toggle, 820, 842, 510, 560);
  f.view.dispatchEvent(new Event('scroll'));
  assert.equal(rightEdge(), f.view.getBoundingClientRect().right);

  const visibleBottom = 436;
  assert.equal(USER_MSG_FLOATING_BOTTOM_OFFSET_PX, 40);
  rect(collapse, 0, 0);
  f.view.dispatchEvent(new Event('scroll'));
  assert.equal(collapse.style.top, `${visibleBottom - 24 - USER_MSG_FLOATING_BOTTOM_OFFSET_PX}px`);
  rect(collapse, 0, 28);
  f.view.dispatchEvent(new Event('scroll'));
  const defaultTop = `${visibleBottom - 28 - USER_MSG_FLOATING_BOTTOM_OFFSET_PX}px`;
  assert.equal(collapse.style.top, defaultTop);
  const offsetName = '--aether-user-msg-floating-bottom-offset';
  const rootStyle = f.doc.documentElement.style;
  rootStyle.setProperty(offsetName, ' 56px ');
  f.view.dispatchEvent(new Event('scroll'));
  assert.equal(collapse.style.top, `${visibleBottom - 28 - 56}px`);
  for (const invalid of ['-1px', '56%', '1e309px']) {
    rootStyle.setProperty(offsetName, invalid);
    f.view.dispatchEvent(new Event('scroll'));
    assert.equal(collapse.style.top, defaultTop, invalid);
  }
  rootStyle.removeProperty(offsetName);

  rect(toggle, 406, 428);
  f.view.dispatchEvent(new Event('scroll'));
  assert.equal(f.ui(floating), null);
  rect(toggle, 820, 842);
  f.window.dispatchEvent(new Event('resize'));
  assert.ok(f.ui(floating));
  rect(long.bubble, -900, 60);
  f.window.dispatchEvent(new Event('scroll'));
  assert.equal(f.ui(floating), null);

  rect(long.bubble, 76, 1100);
  rect(toggle, 406, 428);
  toggle.click();
  assert.ok(long.content.hasAttribute('data-aether-msg-preview'));
  assert.deepEqual(scrolls, []);
  assert.deepEqual(
    unlistenView.mock.calls.map((call) => call.arguments[0]),
    ['scroll'],
  );
  assert.deepEqual(
    unlistenWindow.mock.calls.map((call) => call.arguments[0]),
    ['scroll', 'resize'],
  );

  rect(toggle, 820, 842);
  toggle.click();
  f.click(floating);
  assert.equal(f.ui(floating), null);
  assert.deepEqual(scrolls, []);

  toggle.click();
  const readContentRect = long.content.getBoundingClientRect.bind(long.content);
  t.mock.method(long.content, 'getBoundingClientRect', () => {
    assert.ok(long.content.hasAttribute('data-aether-msg-preview'));
    return readContentRect();
  });
  rect(long.content, -100, 130);
  rect(toggle, 400, 422);
  f.view.dispatchEvent(new Event('scroll'));
  toggle.click();
  assert.deepEqual(scrolls, [{ top: 304, behavior: 'smooth' }]);

  rect(toggle, 820, 842);
  toggle.click();
  rect(long.content, -200, 30);
  f.click(floating);
  assert.deepEqual(scrolls, [
    { top: 304, behavior: 'smooth' },
    { top: 204, behavior: 'smooth' },
  ]);
  assert.equal(f.ui(floating), null);

  toggle.click();
  assert.ok(f.ui(floating));
  long.step.setAttribute('data-aether-editing-bubble', '');
  await f.deliver({
    type: 'attributes',
    target: long.step,
    attributeName: 'data-aether-editing-bubble',
  });
  assert.equal(f.ui(floating), null);
  long.step.removeAttribute('data-aether-editing-bubble');
  await f.deliver({
    type: 'attributes',
    target: long.step,
    attributeName: 'data-aether-editing-bubble',
  });
  const restored = f.ui('user-msg-expand-btn');
  assert.ok(restored);
  rect(restored, 820, 842);
  f.view.dispatchEvent(new Event('scroll'));
  assert.ok(f.ui(floating));
  f.controller.unmount();
  assert.equal(f.ui(floating), null);
  assert.equal(listenView.mock.calls.length, unlistenView.mock.calls.length);
  assert.equal(listenWindow.mock.calls.length, unlistenWindow.mock.calls.length);
  assert.equal(f.frames.size, 0);
});
