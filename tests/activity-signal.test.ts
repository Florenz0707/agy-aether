import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import { ACTIVITY_SLEEP_MS, ACTIVITY_TYPING_HOLD_MS } from '../src/shared/effects.ts';
import { rendererDom } from './renderer-dom-stub.ts';

test('finds the document composer under settings inertness while respecting other inert roots', (t) => {
  const { doc, document, window } = rendererDom();
  window.history.replaceState({}, '', '/c/current');
  const app = doc.createElement('div');
  app.setAttribute('inert', '');
  app.setAttribute('data-aether-modal-inert', '');
  const conversation = doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  const inactive = doc.createElement('div');
  inactive.setAttribute('inert', '');
  const inactiveComposer = doc.createElement('div');
  inactiveComposer.setAttribute('data-testid', 'agent-input-box');
  inactive.append(inactiveComposer);
  conversation.append(inactive);
  const composer = doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  app.append(conversation, composer);
  doc.body.append(app);

  const activity = createActivitySignal(document);
  t.after(activity.dispose);
  assert.equal(activity.getSnapshot().surface, conversation);
  assert.equal(activity.getSnapshot().composer, composer);
});

test('composer and inline editing keep a typing hold and page activity delays and interrupts sleep', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const dom = rendererDom();
  const composer = dom.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  const richInput = dom.doc.createElement('div');
  richInput.setAttribute('contenteditable', 'true');
  composer.append(richInput);
  const inline = dom.doc.createElement('div');
  inline.setAttribute('data-aether-ui', 'edit-inline');
  const editInput = dom.doc.createElement('textarea');
  inline.append(editInput);
  const search = dom.doc.createElement('input');
  dom.doc.body.append(composer, inline, search);

  const activity = createActivitySignal(dom.document);
  t.after(activity.dispose);
  const phase = () => activity.getSnapshot().phase;
  function event(type: string, target: typeof composer) {
    // Forward the original target to the document in the DOM stub.
    dom.doc.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: target }));
  }

  event('keydown', search);
  assert.equal(phase(), 'idle');
  event('keydown', richInput);
  assert.equal(phase(), 'typing');
  t.mock.timers.tick(1_000);
  event('input', richInput);
  t.mock.timers.tick(ACTIVITY_TYPING_HOLD_MS - 1);
  assert.equal(phase(), 'typing');
  t.mock.timers.tick(1);
  assert.equal(phase(), 'idle');

  t.mock.timers.tick(ACTIVITY_SLEEP_MS - 500);
  event('wheel', search);
  t.mock.timers.tick(500);
  assert.equal(phase(), 'idle');
  t.mock.timers.tick(ACTIVITY_SLEEP_MS - 500);
  assert.equal(phase(), 'sleeping');
  event('pointerdown', search);
  assert.equal(phase(), 'idle');
  t.mock.timers.tick(ACTIVITY_SLEEP_MS);
  assert.equal(phase(), 'sleeping');

  event('compositionstart', editInput);
  assert.equal(phase(), 'typing');
  t.mock.timers.tick(ACTIVITY_TYPING_HOLD_MS - 1);
  event('compositionupdate', editInput);
  t.mock.timers.tick(ACTIVITY_TYPING_HOLD_MS - 1);
  assert.equal(phase(), 'typing');
  t.mock.timers.tick(1);
  assert.equal(phase(), 'idle');

  t.mock.timers.tick(ACTIVITY_SLEEP_MS);
  activity.dispose();
  event('focusin', search);
  event('input', editInput);
  assert.equal(phase(), 'sleeping');
});
