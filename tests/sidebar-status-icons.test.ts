import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createSidebarStatusIcons } from '../src/injected/sidebar-status-icons.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const state: RendererState = { config: DEFAULT_CONFIG, assets: {} };
const worker = {
  id: 'worker',
  conversationId: 'one',
  kind: 'codex',
  target: 'gpt',
  status: 'running',
  permission: 'read-only',
  createdAt: 0,
  finishedAt: null,
} as const;
const active = { ...state, workers: [worker] };
const iconSelector = '[data-aether-ui="sidebar-status-icon"]';
const mark = 'data-aether-status-icon';

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const dom = rendererDom();
  const row = dom.doc.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  row.setAttribute('data-conversation-id', 'one');
  const slot = dom.doc.createElement('div');
  slot.className = 'agy-row-status group-hover:opacity-0';
  const time = dom.doc.createTextNode('12m');
  slot.append(time);
  const actions = dom.doc.createElement('div');
  actions.className = 'agy-row-actions';
  const shortcut = dom.doc.createElement('span');
  shortcut.className = 'agy-row-shortcut-badge';
  row.append(slot, actions, shortcut);
  dom.doc.body.append(row);
  const activity = createActivitySignal(dom.document);
  const icons = createSidebarStatusIcons(dom.document, activity);
  const createSvg = t.mock.method(dom.doc, 'createElementNS');
  icons.mount(state, { document: dom.document } as RendererContext);
  t.after(() => {
    icons.unmount();
    activity.dispose();
  });

  return {
    ...dom,
    row,
    slot,
    time,
    actions,
    shortcut,
    icons,
    createSvg,
    icon: () => row.querySelector(iconSelector),
    sheet: () => dom.doc.querySelector('style[data-aether-ui="sidebar-status-icons"]'),
    flush(...targets: { target: typeof row; attributeName: string }[]) {
      for (const target of targets) dom.mutation({ type: 'attributes', ...target });
      dom.deliver();
      t.mock.timers.tick(32);
    },
  };
}

test('renders the five SVGs in priority order and preserves the idle time', (t) => {
  const f = fixture(t);
  const { row, slot, time } = f;
  assert.equal(f.icon(), null);
  assert.deepEqual(slot.children, [time]);
  assert.equal(slot.innerText, '12m');

  const unread = f.doc.createElement('span');
  unread.setAttribute('data-testid', 'status-unread-dot');
  unread.setAttribute('aria-hidden', 'true');
  slot.append(unread);
  row.setAttribute('data-status', 'running');
  const error = f.doc.createElement('span');
  error.setAttribute('data-testid', 'status-canceled');
  slot.append(error);
  row.setAttribute('data-approval-required', 'true');
  f.icons.update(active);

  function expectIcon(kind: string) {
    const icon = f.icon();
    assert.ok(icon);
    assert.equal(icon.parentElement, slot);
    assert.equal(slot.getAttribute(mark), kind);
    assert.deepEqual(Object.fromEntries(icon.attributes), {
      viewBox: '0 0 16 16',
      width: '16',
      height: '16',
      'aria-hidden': 'true',
      'data-aether-ui': 'sidebar-status-icon',
      'data-aether-status-kind': kind,
    });
    assert.equal(icon.localName, 'svg');
    return icon;
  }

  f.flush({ target: row, attributeName: 'data-approval-required' });
  assert.deepEqual(
    expectIcon('approval').children.map((node) => node.getAttribute('r')),
    ['4.8', '3.4', '2.1'],
  );

  row.removeAttribute('data-approval-required');
  f.flush({ target: row, attributeName: 'data-approval-required' });
  assert.deepEqual(
    expectIcon('error').children.map((node) => node.getAttribute('r')),
    ['4.3', '2.25'],
  );

  error.setAttribute('hidden', '');
  f.flush({ target: error, attributeName: 'hidden' });
  const trace = expectIcon('running').children;
  assert.deepEqual(
    trace.map((path) => path.getAttribute('stroke-width')),
    ['1.45', '1.65'],
  );
  for (const path of trace) {
    assert.equal(path.localName, 'path');
    assert.equal(path.getAttribute('d'), 'M1.5 8.5H4.2L5.8 4.2L8.1 11.8L10.1 6.3L11.5 8.5H14.5');
    assert.equal(path.getAttribute('stroke-linejoin'), 'round');
  }
  assert.equal(trace[1]?.getAttribute('stroke-dasharray'), '12 12');

  row.removeAttribute('data-status');
  f.flush({ target: row, attributeName: 'data-status' });
  const orbit = expectIcon('subagent').children;
  assert.equal(orbit[0]?.getAttribute('stroke-dasharray'), '2.2 2');
  assert.equal(orbit[1]?.getAttribute('r'), '2.1');
  assert.equal(orbit[2]?.localName, 'g');
  assert.equal(orbit[2]?.firstElementChild?.getAttribute('cy'), '2.6');
  assert.equal(orbit[2]?.firstElementChild?.getAttribute('r'), '1.45');
  assert.ok(
    f.createSvg.mock.calls.every(({ arguments: args }) => args[0] === 'http://www.w3.org/2000/svg'),
  );

  const writes = t.mock.method(slot, 'setAttribute');
  const appends = t.mock.method(slot, 'append');
  f.icons.update({ ...active, workers: [{ ...worker, heartbeatAt: 1 }] });
  f.flush({ target: row, attributeName: 'class' });
  assert.equal(writes.mock.callCount(), 0);
  assert.equal(appends.mock.callCount(), 0);

  f.icons.update({ ...state, workers: [{ ...worker, status: 'completed', finishedAt: 1 }] });
  assert.deepEqual(
    expectIcon('unread').children.map((node) => node.getAttribute('r')),
    ['4.2', '2.3'],
  );
  unread.removeAttribute('data-testid');
  f.flush({ target: unread, attributeName: 'data-testid' });
  assert.equal(slot.getAttribute(mark), null);
  assert.equal(row.getAttribute(mark), null);
  assert.equal(f.icon(), null);
  assert.deepEqual(slot.children, [time, unread, error]);
  assert.deepEqual(row.children, [slot, f.actions, f.shortcut]);
});

test('stops motion on blur, hidden documents and reduced motion without replacing the icon', (t) => {
  const f = fixture(t);
  f.row.setAttribute('data-status', 'running');
  f.flush({ target: f.row, attributeName: 'data-status' });
  const icon = f.icon();
  assert.ok(icon);
  const css = () => f.sheet()?.textContent ?? '';
  assert.match(css(), /animation: aether-status-pulse-trace 3s linear infinite/);
  assert.match(css(), /animation: aether-status-orbit 2\.4s linear infinite/);
  assert.match(css(), /light-dark\(#d49a42, #f3c87a\)/);

  for (const suspend of [f.setFocus, f.setHidden, f.setReducedMotion]) {
    const inactive = suspend !== f.setFocus;
    suspend(inactive);
    assert.doesNotMatch(css(), /animation:/);
    assert.match(css(), /stroke-dasharray: none/);
    assert.equal(f.icon(), icon);
    suspend(!inactive);
    assert.match(css(), /animation: aether-status-pulse-trace/);
  }
});

test('restores a worker time on completion and cleans up after slot replacement, disabling and unmount', (t) => {
  const f = fixture(t);
  const { row, slot, time } = f;
  f.icons.update(active);
  assert.equal(f.icon()?.parentElement, slot);
  f.icons.update(state);
  assert.equal(f.icon(), null);
  assert.equal(slot.getAttribute(mark), null);
  assert.deepEqual(slot.children, [time]);

  f.icons.update(active);
  slot.remove();
  f.mutation({ type: 'childList', target: row, removedNodes: [slot] });
  f.flush();
  assert.equal(slot.getAttribute(mark), null);
  assert.deepEqual(slot.children, [time]);
  assert.equal(f.icon()?.parentElement, row);
  assert.equal(row.getAttribute(mark), 'subagent');

  row.prepend(slot);
  f.mutation({ type: 'childList', target: row, addedNodes: [slot] });
  f.flush();
  assert.equal(f.icon()?.parentElement, slot);
  assert.equal(row.getAttribute(mark), null);
  assert.ok(f.sheet());

  f.icons.update({
    ...active,
    config: { ...state.config, effects: { ...state.config.effects, sidebarStatusIcons: false } },
  });
  function assertRestored() {
    assert.equal(f.sheet(), null);
    assert.equal(f.icon(), null);
    assert.equal(slot.getAttribute(mark), null);
    assert.equal(row.getAttribute(mark), null);
    assert.deepEqual(slot.children, [time]);
    assert.deepEqual(row.children, [slot, f.actions, f.shortcut]);
  }
  assertRestored();
  f.icons.update(active);
  assert.ok(f.icon());
  f.icons.unmount();
  assertRestored();
  f.flush({ target: row, attributeName: 'class' });
  assertRestored();
});
