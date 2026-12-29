import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findActiveConversationId,
  findActiveWorkspacePath,
  findBackdropSurface,
  findComposerTelemetryAnchor,
  findComposerTelemetryPlacement,
  findComposerWorkerPlacement,
  findEffectSurface,
  findSidebarStatusRows,
  i18nSidebarAction,
  isI18nConversationTitle,
  isI18nLabelInScope,
  readSidebarNativeStatus,
  telemetryAnchorSelector,
} from '../src/injected/selectors.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const uuid = '6f17935b-d1e2-4990-bf93-3d78c2d36263';

test('detects native sidebar error and unread markers including decorative dots', () => {
  const { doc, document } = rendererDom();
  const row = doc.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  const history = doc.createElement('div');
  history.setAttribute('data-testid', 'conversation-row-history');
  doc.body.append(row, history);
  const rows = findSidebarStatusRows(document);
  assert.deepEqual(rows, [row]);
  const [sidebarRow] = rows;
  assert.ok(sidebarRow);
  const marker = doc.createElement('span');
  marker.setAttribute('aria-hidden', 'true');
  row.append(marker);
  const cases = [
    ['unread', 'data-testid', 'status-unread-dot'],
    ['unread', 'data-testid', 'status-unread'],
    ['unread', 'data-status-kind', 'unread'],
    ['unread', 'aria-label', 'UNREAD'],
    ['unread', 'aria-label', '未读'],
    ['error', 'data-testid', 'status-canceled'],
    ['error', 'data-testid', 'status-killed'],
    ['error', 'data-status', 'Error'],
    ['error', 'data-status', 'FAILED'],
    ['error', 'data-status-kind', 'error'],
    ['error', 'aria-label', 'Execution Error'],
    ['error', 'aria-label', 'Execution Failed'],
    ['error', 'aria-label', '出现错误'],
    ['error', 'aria-label', '运行失败'],
  ] as const;
  for (const [kind, attribute, value] of cases) {
    marker.setAttribute(attribute, value);
    assert.equal(readSidebarNativeStatus(sidebarRow), kind);
    marker.setAttribute('hidden', '');
    assert.equal(readSidebarNativeStatus(sidebarRow), undefined);
    marker.removeAttribute('hidden');
    marker.removeAttribute(attribute);
  }
});

test('places telemetry immediately after the model selector wrapper in the composer flex row', () => {
  const { document, doc, window } = rendererDom();
  const outsideModel = doc.createElement('button');
  outsideModel.setAttribute('data-testid', 'model-selector-trigger');
  const card = doc.createElement('div');
  card.className = 'surface-composer-card';
  const row = doc.createElement('div');
  const wrapper = doc.createElement('div');
  const model = doc.createElement('button');
  model.setAttribute('data-testid', 'model-selector-trigger');
  const send = doc.createElement('button');
  wrapper.append(model);
  row.append(wrapper, send);
  card.append(row);
  doc.body.append(outsideModel, card);
  Object.assign(window, {
    getComputedStyle: (node: typeof row) => ({ display: node === row ? 'inline-flex' : 'block' }),
  });

  assert.ok(card.matches(telemetryAnchorSelector));
  assert.ok(model.matches(telemetryAnchorSelector));
  const placement = findComposerTelemetryPlacement(document);
  assert.equal(placement?.parent, row);
  assert.equal(placement?.before, send);
  assert.equal(findComposerTelemetryAnchor(document), row);

  const explicit = doc.createElement('div');
  explicit.setAttribute('data-testid', 'composer-toolbar');
  doc.body.append(explicit);
  assert.equal(findComposerTelemetryPlacement(document)?.parent, explicit);
  assert.equal(findComposerTelemetryPlacement(document)?.before, null);
});

test('falls back to the model selector parent without computed styles and to the editable composer parent', () => {
  const { document, doc } = rendererDom();
  assert.equal(findComposerTelemetryPlacement(document), null);
  const toolbar = doc.createElement('div');
  const model = doc.createElement('button');
  model.setAttribute('data-testid', 'model-selector-trigger');
  const sibling = doc.createTextNode(' ');
  toolbar.append(model, sibling);
  doc.body.append(toolbar);
  assert.equal(findComposerTelemetryPlacement(document)?.parent, toolbar);
  assert.equal(findComposerTelemetryPlacement(document)?.before, sibling);

  model.remove();
  const editor = doc.createElement('div');
  editor.setAttribute('data-testid', 'agent-input-box');
  editor.setAttribute('contenteditable', 'true');
  toolbar.append(editor);
  assert.equal(findComposerTelemetryPlacement(document)?.parent, toolbar);
  assert.equal(findComposerTelemetryPlacement(document)?.before, null);
});

test('finds the right composer permission control or the start of its voice and send group', () => {
  const { document, doc } = rendererDom();
  const toolbar = doc.createElement('div');
  toolbar.setAttribute('data-testid', 'agent-input-toolbar');
  const left = doc.createElement('div');
  left.setAttribute('data-testid', 'composer-telemetry-anchor');
  const model = doc.createElement('button');
  model.setAttribute('data-testid', 'model-selector-trigger');
  model.textContent = 'Gemini Fast';
  left.append(model);
  const right = doc.createElement('div');
  const first = doc.createElement('div');
  first.append(doc.createElement('button'));
  const permission = doc.createElement('button');
  const voice = doc.createElement('button');
  voice.setAttribute('aria-label', '语音输入');
  const send = doc.createElement('button');
  send.setAttribute('data-testid', 'agent-input-send-button');
  right.append(first, permission, voice, send);
  toolbar.append(left, right);
  doc.body.append(toolbar);

  permission.textContent = '本地权限';
  assert.deepEqual(findComposerWorkerPlacement(document), { parent: right, before: permission });
  permission.textContent = '';
  for (const label of [
    '自动',
    '始终询问',
    '安全模式',
    'Planning',
    'Fast',
    'Auto',
    'Permission',
    'Ask',
    'Review',
  ]) {
    permission.setAttribute('aria-label', label);
    assert.deepEqual(
      findComposerWorkerPlacement(document),
      { parent: right, before: permission },
      label,
    );
  }
  permission.setAttribute('hidden', '');
  assert.deepEqual(findComposerWorkerPlacement(document), { parent: right, before: first });
  send.remove();
  assert.deepEqual(findComposerWorkerPlacement(document), { parent: right, before: first });
  voice.remove();
  assert.deepEqual(findComposerWorkerPlacement(document), { parent: left, before: null });
});

test('extracts the active conversation from native paths, hash routes, and query parameters', () => {
  const { document, doc, window } = rendererDom();
  doc.body.setAttribute('data-conversation-id', 'stale');
  for (const url of [
    `/c/${uuid}`,
    `/c/${uuid}/details?tab=files`,
    `/#/C/${uuid}?tab=files`,
    `/conversation/${uuid}`,
    `/conversations/${uuid}`,
    `/cascade/${uuid}`,
    `/?conversationId=${uuid}`,
    `/#/home?cascade_id=${uuid}`,
    `/?cascadeId=%2Fbad#/home?cascadeId=${uuid}`,
  ]) {
    window.history.replaceState(null, '', url);
    assert.equal(findActiveConversationId(document), uuid, url);
  }
  doc.body.removeAttribute('data-conversation-id');
  window.history.replaceState(null, '', '/c/%2Fbad');
  assert.equal(findActiveConversationId(document), null);
});

test('resolves host React Fiber props from the composer, mounted root, and body', () => {
  for (const [target, key, props] of [
    ['composer', '__reactFiber$test', { overview: { cascadeId: uuid } }],
    ['root', '__reactContainer$test', { value: { cascadeContext: { cascadeId: uuid } } }],
    ['body', '__reactFiber$test', { cascadeContext: { state: { conversationId: uuid } } }],
    ['composer', '__reactFiber$test', { effectiveCascadeId: uuid }],
  ] as const) {
    const { document, doc } = rendererDom();
    const root = doc.createElement('div');
    const composer = doc.createElement('div');
    root.id = 'root';
    composer.setAttribute('data-testid', 'agent-input-box');
    root.append(composer);
    doc.body.append(root);
    const fiber = { memoizedProps: props };
    const node = { composer, root, body: doc.body }[target];
    Object.assign(node, {
      [key]: target === 'root' ? { stateNode: { current: { child: fiber } } } : { return: fiber },
    });
    assert.equal(findActiveConversationId(document), uuid, target);
  }
});

test('finds the active workspace and conversation before traversing deep history fibers', () => {
  const { document, doc } = rendererDom();
  const root = doc.createElement('div');
  root.id = 'root';
  const provider = {
    memoizedProps: {
      value: { cascadeContext: { cascadeId: uuid, workspacePath: '/work/active' } },
    },
  };
  let history: { child?: unknown; memoizedProps?: unknown } = {
    memoizedProps: { workspacePath: '/work/history', effectiveCascadeId: 'older-chat' },
  };
  for (let i = 0; i < 6500; i++) history = { child: history };
  Object.assign(root, {
    __reactContainer$test: { stateNode: { current: { child: { ...history, sibling: provider } } } },
  });
  doc.body.append(root);

  assert.equal(findActiveWorkspacePath(document), '/work/active');
  assert.equal(findActiveConversationId(document), uuid);
});

test('recognizes floating menu and row controls while protecting conversation and project titles', () => {
  const { doc } = rendererDom();
  const row = doc.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  const title = doc.createElement('span');
  title.setAttribute('data-testid', 'conversation-title');
  const button = doc.createElement('button');
  title.append(button);
  row.append(title);
  doc.body.append(row);
  assert.equal(isI18nConversationTitle(title as unknown as Element), true);
  assert.equal(isI18nConversationTitle(button as unknown as Element), false);
  assert.equal(i18nSidebarAction(button as unknown as Element), button);

  const project = doc.createElement('span');
  project.setAttribute('data-testid', 'workspace-name');
  const projectAction = doc.createElement('button');
  project.append(projectAction);
  assert.equal(isI18nLabelInScope(project as unknown as Element, 'Plugins'), false);
  assert.equal(isI18nLabelInScope(project as unknown as Element, 'Mark Unread'), false);
  assert.equal(isI18nLabelInScope(projectAction as unknown as Element, 'Plugins'), true);

  for (const [attribute, value] of [
    ['data-radix-popper-content-wrapper', ''],
    ['data-floating-ui-portal', ''],
    ['data-slot', 'dropdown-menu-content'],
    ['data-slot', 'context-menu-content'],
    ['data-radix-dropdown-menu-sub-content', ''],
    ['data-radix-context-menu-sub-content', ''],
    ['data-radix-menu-sub-content', ''],
    ['data-radix-popover-content', ''],
    ['data-slot', 'dropdown-menu-sub-content'],
    ['data-slot', 'context-menu-sub-content'],
    ['data-slot', 'popover-content'],
    ['data-slot', 'menubar-content'],
    ['data-slot', 'menubar-sub-content'],
    ['data-testid', 'context-menu-popup'],
    ['data-testid', 'context-menu-submenu-popup'],
    ['popover', ''],
    ['role', 'menubar'],
    ['data-menu-content', ''],
    ['data-popover-content', ''],
    ['role', 'dialog'],
    ['role', 'menu'],
    ['role', 'tooltip'],
  ] as const) {
    const popup = doc.createElement('div');
    const action = doc.createElement('button');
    const label = doc.createElement('span');
    popup.setAttribute(attribute, value);
    popup.append(action);
    action.append(label);
    row.append(popup);
    const element = label as unknown as Element;
    assert.equal(isI18nConversationTitle(element), false);
    assert.equal(i18nSidebarAction(element), action);
    for (const text of [
      'Rename',
      'Pin',
      'Mark Unread',
      'Mark Read',
      'Split',
      'Plugins',
      'Archive',
      'Move Up',
    ]) {
      assert.equal(isI18nLabelInScope(element, text), true, `${attribute}: ${text}`);
    }
  }
});

test('detects desktop entry routes and empty conversation shells without treating active turns as Home', () => {
  const { document, doc, window } = rendererDom();
  const main = doc.createElement('main');
  const view = doc.createElement('div');
  view.setAttribute('data-testid', 'conversation-view');
  main.append(view);
  doc.body.append(main);
  for (const url of [
    'file:///Applications/Antigravity.app/Contents/Resources/index.html',
    'vscode-file://vscode-app/Applications/Antigravity.app/workbench.html',
    'app://antigravity/index.html',
    'antigravity://app/',
    'https://app.local/',
    '/home',
    '/new',
    '/start',
    '/welcome',
    '/launchpad',
    '/local-shell',
  ]) {
    window.history.replaceState(null, '', url);
    assert.deepEqual(
      findEffectSurface(document),
      { element: main, isHome: true, conversationId: null },
      url,
    );
  }
  view.remove();
  window.history.replaceState(null, '', 'antigravity://app/desktop');
  assert.equal(findEffectSurface(document).element, main);
  assert.equal(findEffectSurface(document).isHome, true);
  main.append(view);
  for (const url of ['/settings', '/projects/abc']) {
    window.history.replaceState(null, '', url);
    assert.equal(findEffectSurface(document).isHome, false, url);
  }
  for (const url of [
    `/c/${uuid}`,
    `/new?conversationId=${uuid}`,
    `/index.html#/home?cascadeId=${uuid}`,
  ]) {
    window.history.replaceState(null, '', url);
    assert.deepEqual(findEffectSurface(document), {
      element: view,
      isHome: false,
      conversationId: uuid,
    });
  }
  window.history.replaceState(null, '', '/new');
  const home = doc.createElement('div');
  home.className = 'surface-home';
  main.append(home);
  view.setAttribute('data-conversation-id', uuid);
  assert.equal(findEffectSurface(document).isHome, false);
  view.removeAttribute('data-conversation-id');
  const turn = doc.createElement('div');
  turn.setAttribute('data-testid', 'user-input-step');
  view.append(turn);
  assert.deepEqual(findEffectSurface(document), {
    element: view,
    isHome: false,
    conversationId: null,
  });
  turn.remove();
  assert.equal(findEffectSurface(document).element, home);
  assert.equal(findEffectSurface(document).isHome, true);
});

test('finds a plain composer workspace beside a collapsed overview and ignores recent cards', () => {
  const { document, doc, window } = rendererDom();
  window.history.replaceState(null, '', '/new');
  const app = doc.createElement('div');
  const sidebar = doc.createElement('aside');
  const collapsed = doc.createElement('div');
  collapsed.setAttribute('data-testid', 'overview-panel-host');
  collapsed.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  const workspace = doc.createElement('div');
  const wrapper = doc.createElement('div');
  const composer = doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  const recent = doc.createElement('div');
  recent.setAttribute('data-conversation-id', uuid);
  wrapper.append(composer);
  workspace.append(wrapper, recent);
  app.append(sidebar, collapsed, workspace);
  doc.body.append(app);
  assert.deepEqual(findEffectSurface(document), {
    element: workspace,
    isHome: true,
    conversationId: null,
  });

  workspace.setAttribute('data-testid', 'home-view');
  assert.equal(findEffectSurface(document).isHome, true);
  const turn = doc.createElement('div');
  turn.setAttribute('data-testid', 'user-input-step');
  const conversation = doc.createElement('div');
  conversation.setAttribute('data-conversation-id', uuid);
  conversation.append(turn);
  workspace.append(conversation);
  assert.equal(findEffectSurface(document).isHome, false);
  assert.equal(findEffectSurface(document).conversationId, uuid);
});

test('uses a visible composer to distinguish project entry from project lists and settings', () => {
  const { document, doc, window } = rendererDom();
  const app = doc.createElement('div');
  app.id = 'root';
  const composer = doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  doc.body.append(app);
  for (const url of ['/projects/abc', '/p/abc']) {
    window.history.replaceState(null, '', url);
    assert.equal(findEffectSurface(document).isHome, false);
    app.append(composer);
    assert.deepEqual(findEffectSurface(document), {
      element: app,
      isHome: true,
      conversationId: null,
    });
    composer.remove();
  }
  app.append(composer);
  window.history.replaceState(null, '', '/projects/abc');
  composer.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  assert.equal(findEffectSurface(document).isHome, false);
  window.history.replaceState(null, '', '/settings');
  composer.rect = app.rect;
  assert.equal(findEffectSurface(document).isHome, false);
});

test('finds a passive backdrop on settings and behind modal-blocked host views', () => {
  const { document, doc, window } = rendererDom();
  const app = doc.createElement('div');
  app.id = 'root';
  const home = doc.createElement('main');
  home.setAttribute('data-testid', 'home-view');
  app.append(home);
  doc.body.append(app);
  window.history.replaceState(null, '', '/home');
  app.setAttribute('inert', '');
  assert.equal(findEffectSurface(document).element, null);
  assert.deepEqual(findBackdropSurface(document), { element: home, isHome: true });

  app.removeAttribute('inert');
  app.setAttribute('aria-hidden', 'true');
  home.setAttribute('data-testid', 'conversation-view');
  const turn = doc.createElement('div');
  turn.setAttribute('data-testid', 'user-input-step');
  home.append(turn);
  assert.equal(findEffectSurface(document).element, null);
  assert.deepEqual(findBackdropSurface(document), { element: home, isHome: false });

  window.history.replaceState(null, '', '#/settings/appearance');
  assert.deepEqual(findBackdropSurface(document), { element: home, isHome: false });
  home.className = 'hidden';
  assert.deepEqual(findBackdropSurface(document), { element: app, isHome: false });
  home.className = '';
  home.setAttribute('data-aether-ui', 'preview');
  assert.deepEqual(findBackdropSurface(document), { element: app, isHome: false });
  home.removeAttribute('data-aether-ui');
  home.rect = { ...home.rect, width: 79 };
  assert.deepEqual(findBackdropSurface(document), { element: app, isHome: false });
  app.setAttribute('hidden', '');
  assert.deepEqual(findBackdropSurface(document), { element: doc.body, isHome: false });
});
