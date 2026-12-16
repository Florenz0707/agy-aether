import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findActiveConversationId,
  findComposerTelemetryAnchor,
  findComposerTelemetryPlacement,
  i18nSidebarAction,
  isI18nConversationTitle,
  isI18nLabelInScope,
  telemetryAnchorSelector,
} from '../src/injected/selectors.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const uuid = '6f17935b-d1e2-4990-bf93-3d78c2d36263';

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
