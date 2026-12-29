import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import { collectUiDiagnostics, createFileContextMenu } from '../src/injected/file-context-menu.ts';
import type { RendererState } from '../src/injected/index.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import { EMPTY_QUOTA } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function mouseEvent(type: string, target: object, init: Partial<MouseEvent> = {}) {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), init);
  Object.defineProperty(event, 'target', { value: target });
  return event;
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

function fixture(options?: Parameters<typeof rendererDom>[0]) {
  const dom = rendererDom(options);
  const conversation = dom.doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  conversation.setAttribute('data-conversation-id', 'chat-a');
  conversation.setAttribute('data-workspace-path', '/Users/alice/project');
  const reference = dom.doc.createElement('code');
  const prose = dom.doc.createElement('p');
  prose.textContent = '对话正文';
  conversation.append(reference, prose);
  const outside = dom.doc.createElement('p');
  outside.textContent = '/elsewhere/outside.ts';
  dom.doc.body.append(conversation, outside);
  Object.assign(dom.doc, { title: '测试对话' });
  const copies: string[] = [];
  Object.assign(dom.window.navigator, {
    clipboard: { writeText: async (value: string) => void copies.push(value) },
  });
  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  });
  const ui = createFileContextMenu(dom.document);
  const state: RendererState = { config: structuredClone(DEFAULT_CONFIG), assets: {} };
  ui.mount(state, {
    document: dom.document,
    bridge,
    listFonts: async () => [],
    refreshAssets: async () => {},
    getModuleHealth: () => [],
    refreshQuota: async () => EMPTY_QUOTA,
  });
  const menu = () => dom.doc.querySelector('[data-aether-ui="file-context-menu"]');

  return {
    ...dom,
    ui,
    state,
    conversation,
    reference,
    prose,
    outside,
    copies,
    requests,
    menu,
    submenu: () => dom.doc.querySelector('[data-aether-ui="file-context-submenu"]'),
    toast: () => dom.doc.querySelector('.aether-toast')?.innerText,
    close() {
      ui.unmount();
      bridge.dispose();
    },
    context(target = reference, shiftKey = false, clientX = 110, clientY = 120) {
      const event = mouseEvent('contextmenu', target, { shiftKey, clientX, clientY });
      dom.doc.dispatchEvent(event);
      return event;
    },
    button(label: string) {
      const button = menu()
        ?.querySelectorAll('button')
        .find((item) => item.innerText === label);
      assert.ok(button, label);
      return button;
    },
    reply(method: RpcRequest['method'], result: unknown) {
      const request = requests.at(-1);
      assert.equal(request?.method, method);
      bridge.handleDownstream({ id: request.id, ok: true, result });
      return request;
    },
    reject(method: RpcRequest['method'], error: string) {
      const request = requests.at(-1);
      assert.equal(request?.method, method);
      bridge.handleDownstream({ id: request.id, ok: false, error });
    },
  };
}

test('copies absolute and workspace-relative paths from file URLs, attributes and text', async (t) => {
  const f = fixture();
  t.after(f.close);
  const link = f.doc.createElement('a');
  link.setAttribute('href', 'file:///Users/alice/project/src/with%20space.ts:12:4');
  f.reference.append(link);
  assert.equal(f.context(link).defaultPrevented, true);
  f.button('复制绝对路径').click();
  await flush();
  assert.deepEqual(f.copies, ['/Users/alice/project/src/with space.ts']);
  assert.match(f.toast() ?? '', /已复制绝对路径/);

  f.context(link);
  f.button('复制相对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), 'src/with space.ts');
  assert.match(f.toast() ?? '', /已复制相对路径/);

  f.reference.setAttribute('data-file-path', '/private/other/file.md:2');
  f.context();
  f.button('复制相对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), 'file.md');

  f.reference.removeAttribute('data-file-path');
  f.reference.textContent = 'src/core/foo.ts:42';
  f.context();
  f.button('复制绝对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), '/Users/alice/project/src/core/foo.ts');

  f.reference.setAttribute('title', '~/notes/file.md');
  f.context();
  f.button('复制绝对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), '/Users/alice/notes/file.md');

  f.reference.removeAttribute('title');
  f.conversation.removeAttribute('data-workspace-path');
  link.remove();
  f.context();
  assert.equal(f.button('复制绝对路径').disabled, true);
  f.button('复制相对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), 'src/core/foo.ts');
});

test('reveals files in Finder and opens detected editors with line and column', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.reference.textContent = '/Users/alice/project/src/foo.ts:12:4';
  f.context();
  f.button('在 Finder 中显示').click();
  assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
    path: '/Users/alice/project/src/foo.ts',
    editor: 'reveal',
  });
  await flush();
  assert.match(f.toast() ?? '', /已在 Finder 中显示/);

  f.context();
  const trigger = f.button('打开方式 ▸');
  trigger.dispatchEvent(new Event('mouseenter'));
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  f.reply('workspace:detectEditors', [
    { id: 'vscode', label: 'VS Code', command: 'code', supportsLine: true },
    { id: 'default', label: '系统默认', command: 'open', supportsLine: false },
  ]);
  await flush();
  const editor = f.button('VS Code');
  const submenu = f.submenu();
  assert.ok(submenu && submenu.contains(editor));
  trigger.dispatchEvent(new Event('mouseleave'));
  submenu.dispatchEvent(new Event('mouseenter'));
  editor.click();
  assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
    path: '/Users/alice/project/src/foo.ts',
    line: 12,
    column: 4,
    editor: 'vscode',
  });
  await flush();
  assert.match(f.toast() ?? '', /已使用 VS Code 打开/);

  f.reference.setAttribute('data-path', 'src/again.ts:42');
  f.context();
  f.button('打开方式 ▸').click();
  await flush();
  assert.equal(f.requests.filter(({ method }) => method === 'workspace:detectEditors').length, 1);
  f.button('系统默认').click();
  assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
    path: '/Users/alice/project/src/again.ts',
    line: 42,
    editor: 'default',
  });
});

test('passes through project, conversation, sidebar and titlebar context menus before file lookup', (t) => {
  const f = fixture();
  t.after(f.close);
  const path = '/Users/alice/project/src/app.ts';
  let fiberReads = 0;
  for (const [tag, testId] of [
    ['div', 'sidebar'],
    ['aside'],
    ['nav'],
    ['div', 'project-name'],
    ['div', 'workspace-name'],
    ['div', 'partition-member'],
    ['div', 'conversation-row-sidebar'],
    ['div', 'conversation-row-history'],
    ['div', 'titlebar'],
    ['div', 'titlebar-actions'],
    ['div', 'agent-input-box'],
  ] as const) {
    const surface = f.doc.createElement(tag);
    if (testId === 'partition-member') surface.setAttribute('data-aether-partition-member', '');
    else if (testId) surface.setAttribute('data-testid', testId);
    surface.setAttribute('data-project-path', '/Users/alice/project');
    const child = f.doc.createElement('span');
    child.setAttribute('title', path);
    Object.defineProperty(child, '__reactFiber$host', {
      enumerable: true,
      get() {
        fiberReads++;
        return { memoizedProps: { path, projectPath: '/Users/alice/project' } };
      },
    });
    surface.append(child);
    f.doc.body.append(surface);

    const event = f.context(child);
    assert.equal(event.defaultPrevented, false, testId ?? tag);
    assert.equal(event.cancelBubble, false, testId ?? tag);
    assert.equal(f.menu(), null, testId ?? tag);
    const diagnostics = collectUiDiagnostics(f.document, f.state.config);
    assert.equal(diagnostics.recentContextEvents.at(-1)?.decision?.reason, 'excluded');
    surface.remove();
  }
  assert.equal(fiberReads, 0);
});

test('preserves native context menus in chat inputs and on selected text', (t) => {
  const f = fixture();
  t.after(f.close);
  const textarea = f.doc.createElement('textarea');
  const editable = f.doc.createElement('div');
  const editableText = f.doc.createElement('span');
  editable.setAttribute('contenteditable', 'true');
  editable.append(editableText);
  f.conversation.append(textarea, editable);

  assert.equal(f.context(textarea).defaultPrevented, false);
  assert.equal(f.menu(), null);
  assert.equal(f.context(editableText).defaultPrevented, false);
  assert.equal(f.menu(), null);

  let selection = ' 对话正文 ';
  Object.assign(f.window, { getSelection: () => ({ toString: () => selection }) });
  assert.equal(f.context(f.prose).defaultPrevented, false);
  assert.equal(f.menu(), null);

  selection = '';
  assert.equal(f.context(f.prose).defaultPrevented, true);
  f.button('导出当前对话为 Markdown');
});

test('exports conversation with a success toast and reports failures inside the menu', async (t) => {
  const f = fixture();
  t.after(f.close);
  assert.equal(f.context(f.prose).defaultPrevented, true);
  assert.equal(f.menu()?.querySelectorAll('button').length, 1);
  f.button('导出当前对话为 Markdown').click();
  assert.deepEqual(
    f.reply('conversation:exportMarkdown', { path: '/downloads/chat.md', bytes: 80, turns: 1 })
      .params,
    { conversationId: 'chat-a', title: '测试对话' },
  );
  await flush();
  assert.match(f.toast() ?? '', /已导出 Markdown：\/downloads\/chat.md/);

  f.context(f.prose);
  f.button('导出当前对话为 Markdown').click();
  f.reject('conversation:exportMarkdown', '无可导出的内容');
  await flush();
  const status = f.menu()?.querySelector('[data-aether-ui="file-context-status"]');
  assert.match(status?.innerText ?? '', /导出 Markdown 失败：无可导出的内容/);
  assert.doesNotMatch(f.toast() ?? '', /导出 Markdown 失败/);
});

test('preserves native menus and closes on Escape, outside clicks, and disable', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.reference.textContent = '/Users/alice/project/src/foo.ts';
  assert.equal(f.context(f.reference, true).defaultPrevented, false);
  assert.equal(f.context(f.outside).defaultPrevented, false);
  assert.equal(f.menu(), null);
  f.context(f.reference, false, 1199, 799);
  assert.equal(f.menu()?.style.left, '792px');
  assert.equal(f.menu()?.style.top, '492px');
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, true);
  assert.equal(f.menu(), null);
  f.context();
  f.doc.dispatchEvent(mouseEvent('pointerdown', f.outside, { button: 0 }));
  assert.equal(f.menu(), null);
  f.context();
  const ownButton = f.button('复制相对路径');
  assert.equal(f.context(ownButton).defaultPrevented, false);
  assert.ok(f.menu()?.contains(ownButton));
  f.context();
  assert.equal(f.doc.body.querySelectorAll('[data-aether-ui="file-context-menu"]').length, 1);
  f.button('复制绝对路径').click();
  await flush();
  f.context();
  f.button('打开方式 ▸').click();
  f.state.config.workflow.fileContextMenu = false;
  f.ui.update(f.state);
  f.reply('workspace:detectEditors', []);
  await flush();
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.equal(f.context().defaultPrevented, false);
  f.state.config.workflow.fileContextMenu = true;
  f.ui.update(f.state);
  assert.equal(f.context().defaultPrevented, true);
  f.ui.unmount();
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.equal(f.context().defaultPrevented, false);
});

test('keeps the file menu open through element focus changes and closes on window blur', (t) => {
  const f = fixture({ captureElementBlur: true });
  t.after(f.close);
  const reference = f.doc.createElement('button');
  reference.textContent = '/Users/alice/project/src/foo.ts';
  f.conversation.append(reference);
  reference.focus();
  const capturedTargets: (EventTarget | null)[] = [];
  f.window.addEventListener(
    'blur',
    (event) => {
      if (event.target === f.window) return;
      assert.equal(event.eventPhase, Event.CAPTURING_PHASE);
      capturedTargets.push(event.target);
    },
    { capture: true },
  );
  assert.equal(f.context(reference).defaultPrevented, true);
  const menu = f.menu();
  assert.ok(menu);
  const first = menu.querySelector('button:not([disabled])');
  assert.ok(first);
  assert.equal(f.doc.activeElement, first);
  assert.deepEqual(capturedTargets, [reference]);

  assert.equal(f.key({ key: 'ArrowDown' }).defaultPrevented, true);
  assert.notEqual(f.doc.activeElement, first);
  assert.ok(menu.contains(f.doc.activeElement));
  assert.equal(f.menu(), menu);
  assert.equal(f.key({ key: 'ArrowUp' }).defaultPrevented, true);
  assert.equal(f.doc.activeElement, first);
  assert.equal(f.menu(), menu);
  assert.equal(capturedTargets.length, 3);

  f.setFocus(false);
  assert.equal(f.menu(), null);
  assert.equal(f.submenu(), null);
});

test('keeps the editor submenu open while crossing to it and closes after 150 ms outside', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.reference.textContent = 'src/main.ts';
  f.context();
  const trigger = f.button('打开方式 ▸');
  trigger.dispatchEvent(new Event('focus'));
  f.reply('workspace:detectEditors', []);
  await flush();
  const panel = f.submenu();
  assert.ok(panel);
  trigger.dispatchEvent(new Event('mouseleave'));
  t.mock.timers.tick(149);
  assert.equal(f.submenu(), panel);
  panel.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(1);
  assert.equal(f.submenu(), panel);
  panel.dispatchEvent(new Event('mouseleave'));
  t.mock.timers.tick(150);
  assert.equal(f.submenu(), null);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
});

test('handles contextmenu at window capture before document and deduplicates the event', (t) => {
  const f = fixture();
  t.after(f.close);
  f.reference.textContent = 'src/foo.ts';
  const event = mouseEvent('contextmenu', f.reference, { clientX: 22, clientY: 24 });
  const stop = t.mock.method(event, 'stopPropagation');
  // Let the test forward the event to document despite the production propagation stops.
  const stopImmediate = t.mock.method(event, 'stopImmediatePropagation', () => {});
  f.window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.cancelBubble, true);
  const menu = f.menu();
  assert.ok(menu);
  f.doc.dispatchEvent(event);
  assert.equal(f.menu(), menu);
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(stopImmediate.mock.callCount(), 1);
});

test('finds file rows and Changes targets outside chat from a row or SVG icon', async (t) => {
  const f = fixture();
  t.after(f.close);
  const row = f.doc.createElement('div');
  row.setAttribute('role', 'treeitem');
  const icon = f.doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const label = f.doc.createElement('span');
  label.textContent = 'task-progress.ts';
  row.append(icon, label);
  const change = f.doc.createElement('button');
  change.setAttribute('data-testid', 'changes-file-row');
  change.setAttribute('aria-label', 'src/foo.ts (Modified)');
  f.doc.body.append(row, change);

  for (const [target, expected] of [
    [row, 'task-progress.ts'],
    [icon, 'task-progress.ts'],
    [change, 'src/foo.ts'],
  ] as const) {
    assert.equal(f.context(target).defaultPrevented, true);
    assert.equal(f.menu()?.querySelectorAll('button').length, 4);
    f.button('复制相对路径').click();
    await flush();
    assert.equal(f.copies.at(-1), expected);
  }

  change.setAttribute('aria-label', 'Open /Users/alice/project/src/foo.ts');
  assert.equal(f.context(change).defaultPrevented, true);
  f.button('复制绝对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), '/Users/alice/project/src/foo.ts');

  change.setAttribute('aria-label', 'Open the description of src/foo.ts');
  assert.equal(f.context(change).defaultPrevented, false);
  assert.equal(f.context(row, true).defaultPrevented, false);
});

test('prefers React file paths over basenames and resolves workspace roots from Fiber and sidebar', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.removeAttribute('data-workspace-path');
  const root = f.doc.createElement('div');
  root.setAttribute('id', 'root');
  Object.assign(root, {
    __reactContainer$host: { memoizedProps: { workspaceRoot: 'file:///Users/alice/repo' } },
  });
  const row = f.doc.createElement('div');
  row.setAttribute('role', 'tab');
  row.textContent = 'README.md';
  Object.assign(row, {
    __reactProps$host: { title: 'README.md' },
    __reactFiber$host: { return: { memoizedProps: { node: { relativePath: 'docs/README.md' } } } },
  });
  root.append(row);
  f.doc.body.append(root);
  assert.equal(f.context(row).defaultPrevented, true);
  f.button('复制绝对路径').click();
  await flush();
  assert.deepEqual(f.copies, ['/Users/alice/repo/docs/README.md']);

  const sidebar = f.doc.createElement('aside');
  sidebar.setAttribute('data-project-path', '/Users/alice/sidebar-project');
  f.doc.body.append(sidebar);
  row.remove();
  f.doc.body.append(row);
  root.remove();
  f.context(row);
  f.button('复制绝对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), '/Users/alice/sidebar-project/docs/README.md');
});

test('preserves editor URL source locations in fragments', async (t) => {
  const f = fixture();
  t.after(f.close);
  const link = f.doc.createElement('a');
  f.conversation.append(link);
  for (const [href, column] of [
    ['file:///Users/alice/project/src/foo.ts#L12-L20', undefined],
    ['antigravity://file/Users/alice/project/src/foo.ts#L12C4', 4],
    ['vscode://file/Users/alice/project/src/foo.ts#L12', undefined],
    ['cursor://file/Users/alice/project/src/foo.ts#12', undefined],
    ['file:///Users/alice/project/src/foo.ts#L12-20', undefined],
    ['vscode-file://vscode-app/Users/alice/project/src/foo.ts#12-20', undefined],
    ['antigravity-file:///Users/alice/project/src/foo.ts#L12C4-L20C8', 4],
  ] as const) {
    link.setAttribute('href', href);
    assert.equal(f.context(link).defaultPrevented, true);
    f.button('打开方式 ▸').click();
    if (!f.requests.some(({ method }) => method === 'workspace:openFile')) {
      f.reply('workspace:detectEditors', [
        { id: 'vscode', label: 'VS Code', command: 'code', supportsLine: true },
      ]);
    }
    await flush();
    f.button('VS Code').click();
    assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
      path: '/Users/alice/project/src/foo.ts',
      line: 12,
      ...(column === undefined ? {} : { column }),
      editor: 'vscode',
    });
    await flush();
  }
});

test('keeps the menu open through trailing Ctrl+Click and secondary pointer events', (t) => {
  const f = fixture();
  t.after(f.close);
  f.reference.textContent = 'src/main.ts';
  f.doc.dispatchEvent(mouseEvent('contextmenu', f.reference, { button: 0, ctrlKey: true }));
  const menu = f.menu();
  assert.ok(menu);
  f.doc.dispatchEvent(mouseEvent('click', f.reference, { button: 0, ctrlKey: true }));
  assert.equal(f.menu(), menu);
  f.doc.dispatchEvent(mouseEvent('click', f.reference, { button: 0 }));
  assert.equal(f.menu(), menu);
  f.doc.dispatchEvent(mouseEvent('pointerdown', f.reference, { button: 2 }));
  assert.equal(f.menu(), menu);
  f.doc.dispatchEvent(mouseEvent('pointerdown', f.outside, { button: 0, ctrlKey: true }));
  f.doc.dispatchEvent(mouseEvent('click', f.outside, { button: 0 }));
  assert.equal(f.menu(), menu);
  f.doc.dispatchEvent(mouseEvent('pointerdown', f.outside, { button: 0 }));
  assert.equal(f.menu(), null);
});

test('preserves native menus on file references inside editors and terminals', (t) => {
  const f = fixture();
  t.after(f.close);
  const terminal = f.doc.createElement('div');
  terminal.className = 'xterm';
  const editable = f.doc.createElement('div');
  editable.setAttribute('contenteditable', '');
  f.conversation.append(terminal, editable);
  f.reference.textContent = 'src/main.ts';
  for (const parent of [terminal, editable]) {
    parent.append(f.reference);
    assert.equal(f.context().defaultPrevented, false);
    assert.equal(f.menu(), null);
  }
});

test('limits Markdown export to conversation surfaces and respects selections there', (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.remove();
  const surface = f.doc.createElement('main');
  surface.className = 'surface-conversation';
  surface.setAttribute('data-testid', 'active-conversation');
  surface.setAttribute('data-conversation-id', 'chat-a');
  const response = f.doc.createElement('div');
  response.setAttribute('data-testid', 'planner-response-text');
  response.textContent = '正文提及 README.md';
  surface.append(response);
  f.doc.body.append(surface);

  assert.equal(f.context(response).defaultPrevented, true);
  assert.equal(f.menu()?.querySelectorAll('button').length, 1);
  f.button('导出当前对话为 Markdown');
  Object.assign(f.window, { getSelection: () => ({ toString: () => 'README.md' }) });
  assert.equal(f.context(response).defaultPrevented, false);
  assert.equal(f.menu(), null);
});

test('uses composed paths for shadow file references and for pointer presses inside the menu', async (t) => {
  const f = fixture();
  t.after(f.close);
  const host = f.doc.createElement('section');
  const label = f.doc.createElement('span');
  label.textContent = 'Read src/shadow.ts#L12';
  f.doc.body.append(host);
  const context = mouseEvent('contextmenu', host);
  Object.assign(context, { composedPath: () => [label, host, f.doc, f.window] });
  f.window.dispatchEvent(context);
  assert.equal(context.defaultPrevented, true);
  const menu = f.menu();
  assert.ok(menu);
  const inside = mouseEvent('pointerdown', host, { button: 0 });
  Object.assign(inside, { composedPath: () => [f.button('复制相对路径'), menu, f.doc] });
  f.doc.dispatchEvent(inside);
  assert.equal(f.menu(), menu);
  f.button('复制相对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), 'src/shadow.ts');
});

test('parses short file labels, tool verbs, line locations and diff badges without matching prose', async (t) => {
  const f = fixture();
  t.after(f.close);
  for (const [tag, text, expected, column] of [
    ['span', 'Read task-progress.ts#L12-L20 +12 -3', 'task-progress.ts', undefined],
    ['button', 'Edited settings-modal.ts#L12C4 (+12, -3)', 'settings-modal.ts', 4],
    ['div', '读取 src/Dockerfile:12:4 (Modified)', 'src/Dockerfile', 4],
    ['div', 'Makefile (Added)', 'Makefile', undefined],
    ['span', 'package.json', 'package.json', undefined],
    ['button', 'LICENSE', 'LICENSE', undefined],
  ] as const) {
    const element = f.doc.createElement(tag);
    element.textContent = text;
    f.conversation.append(element);
    assert.equal(f.context(element).defaultPrevented, true, text);
    if (text.includes('12')) {
      f.button('打开方式 ▸').click();
      if (!f.requests.some(({ method }) => method === 'workspace:openFile')) {
        f.reply('workspace:detectEditors', [
          { id: 'vscode', label: 'VS Code', command: 'code', supportsLine: true },
        ]);
      }
      await flush();
      f.button('VS Code').click();
      assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
        path: `/Users/alice/project/${expected}`,
        line: 12,
        ...(column === undefined ? {} : { column }),
        editor: 'vscode',
      });
    } else {
      f.button('复制相对路径').click();
      await flush();
      assert.equal(f.copies.at(-1), expected);
    }
    await flush();
    element.remove();
  }
  for (const text of [
    'Read the guide in README.md',
    '这是普通正文，结尾是 README.md',
    'A sentence about Node.js',
  ]) {
    const element = f.doc.createElement('div');
    element.textContent = text;
    f.doc.body.append(element);
    assert.equal(f.context(element).defaultPrevented, false, text);
    element.remove();
  }
});

test('joins a file row directory, upgrades unique basenames and infers the workspace from file links', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.removeAttribute('data-workspace-path');
  const row = f.doc.createElement('div');
  const name = f.doc.createElement('span');
  const directory = f.doc.createElement('span');
  name.textContent = 'task-progress.ts';
  directory.textContent = './src/injected';
  row.append(name, directory);
  f.doc.body.append(row);

  const link = f.doc.createElement('a');
  const path = '/Users/alice/repo/src/injected/task-progress.ts';
  link.setAttribute('href', `file://${path}#L12`);
  link.setAttribute('title', path);
  f.doc.body.append(link);

  for (const target of [row, name, directory]) {
    assert.equal(f.context(target).defaultPrevented, true);
    f.button('复制绝对路径').click();
    await flush();
    assert.equal(f.copies.at(-1), path);
    f.context(target);
    f.button('复制相对路径').click();
    await flush();
    assert.equal(f.copies.at(-1), 'src/injected/task-progress.ts');
  }
  directory.remove();
  f.context(name);
  f.button('复制绝对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), path);

  const other = f.doc.createElement('span');
  other.setAttribute('data-file-path', '/other/task-progress.ts');
  f.doc.body.append(other);
  f.context(name);
  assert.equal(f.button('复制绝对路径').disabled, true);
});

test('reads nested case-insensitive file and workspace props across deep DOM and Fiber chains', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.removeAttribute('data-workspace-path');
  const root = f.doc.createElement('div');
  root.id = 'root';
  f.doc.body.append(root);
  const data = { arguments: { TARGETPATH: 'src/deep.ts' }, payload: {} };
  data.payload = data;
  let fiber: object = { memoizedProps: { TOOLCALL: { data } } };
  for (let i = 0; i < 20; i++) fiber = { return: fiber };
  const row = f.doc.createElement('div');
  Object.assign(row, { __reactFiber$host: fiber });
  let parent = row;
  for (let i = 0; i < 14; i++) {
    const child = f.doc.createElement('div');
    parent.append(child);
    parent = child;
  }
  parent.textContent = 'deep.ts';
  root.append(row);

  let workspace: object = {
    memoizedProps: {
      value: {
        metadata: {
          WorkspaceFolders: [{ uri: { scheme: 'file', path: '/Users/alice/repo' } }, '/other'],
        },
      },
    },
  };
  for (let i = 0; i < 22; i++) workspace = { return: workspace };
  Object.assign(root, { __reactContainer$host: { stateNode: { current: { child: workspace } } } });
  assert.equal(f.context(parent).defaultPrevented, true);
  f.button('复制绝对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), '/Users/alice/repo/src/deep.ts');
});

test('distinguishes macOS automatic word selection from an existing user selection', (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.remove();
  f.doc.body.setAttribute('data-conversation-id', 'chat-a');
  const markdown = f.doc.createElement('div');
  const prose = f.doc.createElement('p');
  prose.textContent = '请帮我看看这里的问题';
  markdown.append(prose, f.reference);
  f.doc.body.append(markdown);
  let selection = '';
  Object.assign(f.window, { getSelection: () => ({ toString: () => selection }) });

  for (const scope of ['data-markdown-root', 'post-body', 'post-md', 'prose']) {
    if (scope === 'data-markdown-root') markdown.setAttribute(scope, '');
    else markdown.className = scope;
    for (const press of [{ button: 2 }, { button: 0, ctrlKey: true }]) {
      selection = '';
      f.doc.dispatchEvent(mouseEvent('pointerdown', prose, press));
      selection = '问题';
      assert.equal(f.context(prose).defaultPrevented, true);
      assert.equal(f.menu()?.querySelectorAll('button').length, 1);
      f.button('导出当前对话为 Markdown');

      selection = '看看这里的问题';
      f.doc.dispatchEvent(mouseEvent('pointerdown', prose, press));
      assert.equal(f.context(prose).defaultPrevented, false);
      assert.equal(f.menu(), null);
    }
    markdown.removeAttribute('data-markdown-root');
  }

  f.reference.textContent = 'src/injected/file-context-menu.ts';
  f.doc.dispatchEvent(mouseEvent('pointerdown', f.reference, { button: 2 }));
  assert.equal(f.context().defaultPrevented, true);
  f.button('复制相对路径');
  assert.equal(f.context(f.reference, true).defaultPrevented, false);
  assert.equal(f.menu(), null);

  selection = '';
  f.doc.dispatchEvent(mouseEvent('pointerdown', prose, { button: 2 }));
  f.doc.dispatchEvent(mouseEvent('pointerdown', prose, { button: 0 }));
  selection = '问题';
  assert.equal(f.context(prose).defaultPrevented, false);
});

test('reads Changed Files rows with nested labels, icons, badges and multiline text', async (t) => {
  const f = fixture();
  t.after(f.close);
  const row = f.doc.createElement('div');
  row.setAttribute('role', 'row');
  const icon = f.doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const labels = f.doc.createElement('div');
  const name = f.doc.createElement('span');
  const directory = f.doc.createElement('span');
  name.textContent = 'file-context-menu.ts';
  directory.textContent = 'src/injected';
  labels.append(name, directory);
  row.append(icon, labels);
  for (const text of ['+12', '-3', 'M']) {
    const badge = f.doc.createElement('span');
    badge.textContent = text;
    row.append(badge);
  }
  const card = f.doc.createElement('a');
  card.textContent = 'file-context-menu.ts\r\n./src/injected\t+12 -3\nU\n42';
  f.doc.body.append(row, card);

  for (const [kind, target] of Object.entries({ row, icon, name, directory, card })) {
    assert.equal(f.context(target).defaultPrevented, true, kind);
    f.button('复制相对路径').click();
    await flush();
    assert.equal(f.copies.at(-1), 'src/injected/file-context-menu.ts');
  }

  for (const dir of ['src', 'tests', 'docs', 'scripts', 'lib', 'app']) {
    directory.textContent = dir;
    assert.equal(f.context(directory).defaultPrevented, true);
    f.button('复制相对路径').click();
    await flush();
    assert.equal(f.copies.at(-1), `${dir}/file-context-menu.ts`);
  }
});

test('extracts tool-card filenames and source locations from compact metadata', async (t) => {
  const f = fixture();
  t.after(f.close);
  const card = f.doc.createElement('button');
  f.conversation.append(card);
  for (const [text, path, line, column] of [
    ['foo.ts:10-20', 'foo.ts', 10],
    ['foo.ts:10:5-20:8', 'foo.ts', 10, 5],
    ['已读取 foo.ts (lines 1-100) modified open', 'foo.ts', 1],
    ['正在编辑 foo.ts (line 10) accept', 'foo.ts', 10],
    ['已查看 foo.ts (L1-100) diff', 'foo.ts', 1],
    ['已修改 foo.ts lines 1-100 新增', 'foo.ts', 1],
    ['已创建 foo.ts line 10 未跟踪', 'foo.ts', 10],
    ['已删除 foo.ts deleted reject', 'foo.ts'],
    ['正在读取 foo.ts renamed', 'foo.ts'],
    ['正在查看 foo.ts untracked', 'foo.ts'],
    ['正在修改 foo.ts added', 'foo.ts'],
    ['Read file-context-menu.ts L1-200', 'file-context-menu.ts', 1],
    ['Analyzed src/injected/selectors.ts#L10-20 (11 lines)', 'src/injected/selectors.ts', 10],
    ['Viewed task-progress.ts\n184 lines', 'task-progress.ts'],
    ['Edited task-progress.ts +12 -3', 'task-progress.ts'],
    ['Viewed settings-modal.ts · 184 lines', 'settings-modal.ts'],
    ['读取 file-context-menu.ts 第 1-200 行', 'file-context-menu.ts', 1],
    ['file-context-menu.ts\n1–200', 'file-context-menu.ts', 1],
    ['Read\tsrc/injected/selectors.ts:12:4', 'src/injected/selectors.ts', 12, 4],
    ['Edited file-context-menu.ts#10', 'file-context-menu.ts', 10],
    ['Read file-context-menu.ts · L12-20 · 1.5 KB', 'file-context-menu.ts', 12],
  ] as const) {
    card.textContent = text;
    assert.equal(f.context(card).defaultPrevented, true, text);
    f.button('打开方式 ▸').click();
    if (!f.requests.some(({ method }) => method === 'workspace:openFile')) {
      f.reply('workspace:detectEditors', [
        { id: 'vscode', label: 'VS Code', command: 'code', supportsLine: true },
      ]);
    }
    await flush();
    f.button('VS Code').click();
    assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
      path: `/Users/alice/project/${path}`,
      ...(line === undefined ? {} : { line }),
      ...(column === undefined ? {} : { column }),
      editor: 'vscode',
    });
    await flush();
  }

  for (const text of [
    '测试对话正文',
    '请帮我看看这里的问题',
    'Please check src/injected/selectors.ts before editing.',
    'Read the guide first. Then edit src/injected/selectors.ts.',
    'Read src/injected/selectors.ts\x00\n184 lines',
  ]) {
    card.textContent = text;
    assert.equal(f.context(card).defaultPrevented, true);
    assert.equal(f.menu()?.querySelectorAll('button').length, 1, text);
    f.button('导出当前对话为 Markdown');
  }
});

test('uses a different absolute file in the same project directory to enable file actions', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.removeAttribute('data-workspace-path');
  f.reference.textContent = 'src/injected/task-progress.ts';
  const link = f.doc.createElement('a');
  link.setAttribute('href', 'file:///Users/alice/project/src/core/foo.ts');
  f.doc.body.append(link);
  const path = '/Users/alice/project/src/injected/task-progress.ts';

  assert.equal(f.context().defaultPrevented, true);
  for (const label of ['复制绝对路径', '在 Finder 中显示', '打开方式 ▸']) {
    assert.equal(Boolean(f.button(label).disabled), false, label);
  }
  f.button('复制绝对路径').click();
  await flush();
  assert.deepEqual(f.copies, [path]);
  f.context();
  f.button('在 Finder 中显示').click();
  assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
    path,
    editor: 'reveal',
  });
  await flush();
  f.context();
  f.button('打开方式 ▸').click();
  f.reply('workspace:detectEditors', [
    { id: 'vscode', label: 'VS Code', command: 'code', supportsLine: true },
  ]);
  await flush();
  f.button('VS Code').click();
  assert.deepEqual(f.reply('workspace:openFile', { opened: true }).params, {
    path,
    editor: 'vscode',
  });

  const conflicting = f.doc.createElement('span');
  conflicting.setAttribute('data-file-path', '/Users/alice/other/src/core/bar.ts');
  f.doc.body.append(conflicting);
  f.context();
  assert.equal(f.button('复制绝对路径').disabled, true);
  assert.equal(f.button('在 Finder 中显示').disabled, true);
  assert.equal(f.button('打开方式 ▸').disabled, true);
});

test('skips exceptional React data and keeps valid DOM file evidence usable', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.removeAttribute('data-workspace-path');
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  Object.assign(f.conversation, { __reactProps$host: proxy });
  Object.defineProperty(f.reference, '__reactProps$host', {
    get() {
      throw new Error('unavailable props');
    },
  });
  Object.assign(f.reference, { __reactFiber$host: { memoizedProps: proxy, return: proxy } });
  f.reference.textContent = 'src/injected/file-context-menu.ts';
  const anchor = f.doc.createElement('span');
  anchor.setAttribute('data-file-path', '/Users/alice/project/src/core/foo.ts');
  f.doc.body.append(anchor);
  assert.equal(f.context().defaultPrevented, true);
  f.button('复制绝对路径').click();
  await flush();
  assert.deepEqual(f.copies, ['/Users/alice/project/src/injected/file-context-menu.ts']);
});

test('uses a composer-derived conversation surface when selection is unavailable', (t) => {
  const f = fixture();
  t.after(f.close);
  f.conversation.remove();
  const pane = f.doc.createElement('section');
  f.window.history.replaceState(null, '', '/conversation/chat-a');
  const composer = f.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  pane.append(f.prose, composer);
  f.doc.body.append(pane);
  Object.assign(f.window, {
    getSelection() {
      throw new Error('selection temporarily unavailable');
    },
  });

  assert.equal(f.context(f.prose).defaultPrevented, true);
  f.button('导出当前对话为 Markdown');
  const diagnostics = collectUiDiagnostics(f.document, f.state.config);
  assert.equal(diagnostics.effectSurface.isHome, false);
  assert.equal(diagnostics.recentContextEvents.at(-1)?.decision?.inChatScope, false);
  assert.equal(diagnostics.recentContextEvents.at(-1)?.decision?.inEffectSurface, true);
  assert.equal(diagnostics.recentContextEvents.at(-1)?.decision?.currentSelection, false);

  for (const testId of ['sidebar', 'titlebar', 'titlebar-actions', 'agent-input-box']) {
    const excluded = f.doc.createElement('section');
    excluded.setAttribute('data-testid', testId);
    excluded.append(f.prose);
    pane.append(excluded);
    assert.equal(f.context(f.prose).defaultPrevented, false, testId);
    assert.equal(f.menu(), null);
  }
});

test('finds a sole reference from Changed Files padding and ignores recognized row badges', async (t) => {
  const f = fixture();
  t.after(f.close);
  const row = f.doc.createElement('tr');
  const name = f.doc.createElement('span');
  name.textContent = 'foo.ts';
  const directory = f.doc.createElement('span');
  directory.textContent = 'src';
  row.append(name, directory);
  for (const text of [
    'Modified',
    'Added',
    'Deleted',
    'Untracked',
    'Renamed',
    'Staged',
    'Unstaged',
    '已修改',
    '新增',
    '已删除',
    '未跟踪',
    'Diff',
    'Open',
    'Accept',
    'Reject',
    'Stage',
    'Unstage',
    'Discard',
    'Revert',
    'View',
    '查看',
    '打开',
    '还原',
    '撤销',
    '1 file',
    '10 lines',
    '0.2s',
    '12ms',
    'L1-20',
  ]) {
    const badge = f.doc.createElement('span');
    badge.textContent = text;
    row.append(badge);
  }
  f.conversation.append(row);
  assert.equal(f.context(row).defaultPrevented, true);
  f.button('复制相对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), 'src/foo.ts');

  const card = f.doc.createElement('div');
  card.setAttribute('role', 'button');
  card.setAttribute('data-testid', 'tool-card');
  const padding = f.doc.createElement('div');
  const wrapper = f.doc.createElement('div');
  const link = f.doc.createElement('a');
  link.setAttribute('href', 'file:///Users/alice/project/src/wrapped.ts');
  wrapper.append(link);
  card.append(padding, wrapper);
  f.conversation.append(card);

  assert.equal(f.context(padding).defaultPrevented, true);
  f.button('复制相对路径').click();
  await flush();
  assert.equal(f.copies.at(-1), 'src/wrapped.ts');

  const otherLink = f.doc.createElement('a');
  otherLink.setAttribute('href', 'file:///Users/alice/project/src/another.ts');
  wrapper.append(otherLink);
  assert.equal(f.context(padding).defaultPrevented, true);
  assert.equal(f.menu()?.querySelectorAll('button').length, 1);
  f.button('导出当前对话为 Markdown');

  otherLink.remove();
  const paragraph = f.doc.createElement('p');
  paragraph.textContent = 'Please check the implementation before editing this reference.';
  card.append(paragraph);
  assert.equal(f.context(padding).defaultPrevented, true);
  assert.equal(f.menu()?.querySelectorAll('button').length, 1);
});

test('captures window secondary presses once and backs up selection tracking on mousedown', (t) => {
  const f = fixture();
  t.after(f.close);
  let selection = '';
  Object.assign(f.window, { getSelection: () => ({ toString: () => selection }) });
  const press = mouseEvent('pointerdown', f.prose, { button: 2 });
  f.window.dispatchEvent(press);
  f.doc.dispatchEvent(press);
  selection = 'automatically selected word';
  f.doc.dispatchEvent(mouseEvent('mousedown', f.prose, { button: 2 }));
  assert.equal(f.context(f.prose).defaultPrevented, true);

  const events = collectUiDiagnostics(f.document, f.state.config).recentContextEvents;
  assert.deepEqual(
    events.map(({ kind }) => kind),
    ['pointerdown', 'mousedown', 'contextmenu'],
  );
  assert.equal(events.at(-1)?.decision?.hadSelection, false);
  assert.equal(events.at(-1)?.decision?.currentSelection, true);

  f.window.dispatchEvent(mouseEvent('mousedown', f.prose, { button: 2 }));
  selection = '';
  assert.equal(f.context(f.prose).defaultPrevented, false);
  assert.equal(f.menu(), null);
  assert.equal(
    collectUiDiagnostics(f.document, f.state.config).recentContextEvents.at(-1)?.decision
      ?.hadSelection,
    true,
  );
});

test('captures added same-origin iframes and uses top workspace, conversation and coordinates', async (t) => {
  const f = fixture();
  t.after(f.close);
  const child = rendererDom();
  const iframe = f.doc.createElement('iframe');
  iframe.rect = { left: 210, top: 140, right: 610, bottom: 440, width: 400, height: 300 };
  Object.assign(iframe, { contentDocument: child.document, contentWindow: child.window });
  const crossOrigin = f.doc.createElement('iframe');
  Object.defineProperty(crossOrigin, 'contentDocument', {
    get() {
      throw new Error('cross-origin');
    },
  });
  const view = child.doc.createElement('section');
  view.setAttribute('data-testid', 'conversation-view');
  const code = child.doc.createElement('code');
  code.textContent = './src/frame.ts';
  view.append(code);
  child.doc.body.append(view);
  f.conversation.append(iframe, crossOrigin);
  f.mutation({ type: 'childList', target: f.conversation, addedNodes: [iframe, crossOrigin] });
  f.deliver();
  iframe.dispatchEvent(new Event('load'));

  const event = mouseEvent('contextmenu', code, { button: 2, clientX: 30, clientY: 40 });
  child.window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(child.doc.querySelector('[data-aether-ui="file-context-menu"]'), null);
  assert.equal(f.menu()?.style.left, '240px');
  assert.equal(f.menu()?.style.top, '180px');
  f.button('导出当前对话为 Markdown');
  f.button('复制绝对路径').click();
  await flush();
  assert.deepEqual(f.copies, ['/Users/alice/project/src/frame.ts']);

  const snapshot = collectUiDiagnostics(f.document, f.state.config);
  assert.deepEqual(snapshot.iframes, { total: 2, sameOrigin: 1 });
  assert.equal(snapshot.recentContextEvents.length, 1);
  assert.equal(snapshot.recentContextEvents[0]?.source, 'iframe');

  const sidebar = f.doc.createElement('aside');
  f.conversation.append(sidebar);
  sidebar.append(iframe);
  const excluded = mouseEvent('contextmenu', code, { button: 2 });
  child.window.dispatchEvent(excluded);
  assert.equal(excluded.defaultPrevented, false);
  assert.equal(f.menu(), null);
  assert.equal(
    collectUiDiagnostics(f.document, f.state.config).recentContextEvents.at(-1)?.decision?.reason,
    'excluded',
  );

  f.state.config.workflow.fileContextMenu = false;
  f.ui.update(f.state);
  const inactive = mouseEvent('contextmenu', code, { button: 2 });
  child.window.dispatchEvent(inactive);
  assert.equal(inactive.defaultPrevented, false);
  assert.equal(f.menu(), null);
  assert.equal(
    f.observers.some(({ active }) => active),
    false,
  );
  assert.equal(
    child.observers.some(({ active }) => active),
    false,
  );
});

test('retains only five structural events and clears diagnostics on disable and unmount', (t) => {
  const f = fixture();
  t.after(f.close);
  const target = f.doc.createElement('x-private-email-token');
  target.setAttribute('role', 'private-role-secret');
  target.setAttribute('data-testid', 'private-ticket-alice');
  target.setAttribute('data-file-path', '/private/workspace/hidden-file.ts');
  target.setAttribute('title', 'private tooltip');
  target.setAttribute('href', 'https://private.example/?key=secret');
  target.textContent = 'a private chat body';
  Object.assign(target, { __reactProps$private: { payload: { content: 'secret' } } });
  let ancestor = target;
  const chain = [target];
  for (let count = 0; count < 10; count++) {
    const wrapper = f.doc.createElement('div');
    wrapper.append(ancestor);
    ancestor = wrapper;
    chain.push(wrapper);
  }
  f.conversation.append(ancestor);

  for (let count = 0; count < 7; count++) {
    const event = mouseEvent('contextmenu', target, { button: 2 });
    Object.assign(event, { composedPath: () => [...chain, f.conversation] });
    if (count === 6) event.preventDefault();
    f.doc.dispatchEvent(event);
  }

  const snapshot = collectUiDiagnostics(f.document, f.state.config);
  const json = JSON.stringify(snapshot);
  for (const sensitive of ['private', 'hidden-file', 'secret', 'chat-a', 'Users/alice']) {
    assert.equal(json.includes(sensitive), false, sensitive);
  }
  assert.equal(snapshot.recentContextEvents.length, 5);
  const [earliest] = snapshot.recentContextEvents;
  assert.equal(earliest?.defaultPrevented, false);
  const last = snapshot.recentContextEvents.at(-1);
  assert.equal(last?.defaultPrevented, true);
  assert.equal(last?.targetChain.length, 8);
  assert.equal(last?.targetChain[0]?.textShape, 'len<=24');
  assert.equal(last?.targetChain[0]?.hasHref, true);
  assert.equal(last?.targetChain[0]?.hasTitle, true);
  assert.equal(last?.targetChain[0]?.hasFileAttr, true);
  assert.equal(last?.targetChain[0]?.hasReactProps, true);
  assert.equal(last?.decision?.fileKind, 'abs');
  assert.equal(last?.decision?.opened, true);
  assert.equal(snapshot.effectSurface.hasConversationId, true);

  f.state.config.workflow.fileContextMenu = false;
  f.ui.update(f.state);
  assert.deepEqual(collectUiDiagnostics(f.document, f.state.config).recentContextEvents, []);
  f.state.config.workflow.fileContextMenu = true;
  f.ui.update(f.state);
  f.context(f.prose);
  assert.equal(collectUiDiagnostics(f.document, f.state.config).recentContextEvents.length, 1);
  f.ui.unmount();
  assert.deepEqual(collectUiDiagnostics(f.document, f.state.config).recentContextEvents, []);
});
