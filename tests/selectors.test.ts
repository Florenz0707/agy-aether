import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findActiveConversationId,
  findComposerTelemetryAnchor,
  findComposerTelemetryPlacement,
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
