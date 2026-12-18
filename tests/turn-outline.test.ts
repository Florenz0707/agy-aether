import assert from 'node:assert/strict';
import test from 'node:test';
import type { RendererState } from '../src/injected/index.ts';
import { createTurnOutline } from '../src/injected/turn-outline.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const railSelector = "[data-aether-ui='turn-outline']";
const dotSelector = "[data-aether-ui='turn-outline-dot']";

function fixture() {
  const dom = rendererDom();
  const { doc } = dom;
  const view = doc.createElement('section');
  view.setAttribute('data-testid', 'conversation-view');
  doc.body.append(view);
  const state: RendererState = { config: structuredClone(DEFAULT_CONFIG), assets: {} };
  const ui = createTurnOutline(dom.document);

  function addTurn(text: string, top: number, container = view) {
    const anchor = doc.createElement('div');
    anchor.setAttribute('data-testid', 'user-input-step');
    anchor.rect.top = top;
    const content = doc.createElement('p');
    content.setAttribute('data-testid', 'user-message-content');
    content.textContent = text;
    anchor.append(content);
    const scrolls: ScrollIntoViewOptions[] = [];
    Object.assign(anchor, {
      scrollIntoView(options: ScrollIntoViewOptions) {
        scrolls.push(options);
      },
    });
    container.append(anchor);
    dom.mutation({ type: 'childList', target: container, addedNodes: [anchor] });
    dom.deliver();
    return { anchor, content, scrolls };
  }

  return {
    ...dom,
    state,
    ui,
    view,
    addTurn,
    rail: () => doc.querySelector(railSelector),
    dots: () => doc.querySelector(railSelector)?.shadowRoot?.querySelectorAll(dotSelector) ?? [],
  };
}

test('shows the outline only for a multi-turn conversation and renders accessible, plain-text summaries', (t) => {
  const f = fixture();
  t.after(f.ui.unmount);
  const first = f.addTurn('第一轮\n  问题', 15);
  f.ui.update(f.state);
  assert.equal(f.rail(), null);
  const long = '<b>' + '问'.repeat(70);
  f.addTurn(long, 180);
  const [firstDot, secondDot] = f.dots();
  assert.ok(firstDot && secondDot);
  assert.equal(firstDot.getAttribute('aria-label'), '第 1 轮：第一轮 问题');
  assert.equal(firstDot.getAttribute('aria-current'), 'true');
  const summary = '<b>' + '问'.repeat(56) + '…';
  assert.equal(secondDot.getAttribute('aria-label'), `第 2 轮：${summary}`);

  secondDot.dispatchEvent(new Event('mouseenter'));
  const tooltip = f.rail()?.shadowRoot?.querySelector("[role='tooltip']");
  assert.ok(tooltip);
  assert.equal(tooltip.innerText, summary);
  assert.equal(tooltip.querySelector('b'), null);
  assert.equal(tooltip.hasAttribute('data-aether-ui'), true);

  secondDot.dispatchEvent(new Event('mouseleave'));
  assert.equal(f.rail()?.shadowRoot?.querySelector("[role='tooltip']"), null);

  first.anchor.remove();
  f.mutation({ type: 'childList', target: f.view, removedNodes: [first.anchor] });
  f.deliver();
  assert.equal(f.rail(), null);
});

test('scrolls to turns, reacts to viewport movement and respects reduced motion', (t) => {
  const f = fixture();
  t.after(f.ui.unmount);
  f.addTurn('One', 20);
  const second = f.addTurn('Two', 240);
  f.ui.update(f.state);
  const [firstDot, secondDot] = f.dots();
  assert.ok(firstDot && secondDot);
  secondDot.click();
  f.setReducedMotion(true);
  secondDot.click();
  assert.deepEqual(second.scrolls, [
    { behavior: 'smooth', block: 'start' },
    { behavior: 'auto', block: 'start' },
  ]);
  second.anchor.rect.top = 25;
  const scroll = new Event('scroll');
  Object.defineProperty(scroll, 'target', { value: f.view });
  f.doc.dispatchEvent(scroll);
  assert.equal(firstDot.hasAttribute('aria-current'), false);
  assert.equal(secondDot.getAttribute('aria-current'), 'true');
  assert.equal(f.frames.size, 0);
});

test('updates edited and removed turns, follows a replaced conversation, and removes styles and tooltips on stop', () => {
  const f = fixture();
  const first = f.addTurn('One', 20);
  const second = f.addTurn('Two', 80);
  f.ui.update(f.state);
  const [firstDot, secondDot] = f.dots();
  assert.ok(firstDot && secondDot);

  second.content.textContent = 'Edited';
  f.mutation({ type: 'characterData', target: second.content });
  f.deliver();
  assert.equal(secondDot.getAttribute('aria-label'), '第 2 轮：Edited');
  const third = f.addTurn('Three', 140);
  first.anchor.remove();
  f.mutation({ type: 'childList', target: f.view, removedNodes: [first.anchor] });
  f.deliver();
  assert.deepEqual(
    f.dots().map((dot) => dot.getAttribute('aria-label')),
    ['第 1 轮：Edited', '第 2 轮：Three'],
  );

  const branch = f.doc.createElement('section');
  branch.setAttribute('data-testid', 'conversation-view');
  branch.append(second.anchor, third.anchor);
  f.view.remove();
  f.doc.body.append(branch);
  f.mutation({
    type: 'childList',
    target: f.doc.body,
    removedNodes: [f.view],
    addedNodes: [branch],
  });
  f.deliver();
  assert.equal(f.dots().length, 2);

  f.window.innerWidth = 700;
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(f.rail()?.hidden, true);
  f.window.innerWidth = 1000;
  f.window.dispatchEvent(new Event('resize'));
  const rail = f.rail();
  assert.ok(rail);
  assert.equal(rail.hidden, false);

  const [branchDot] = f.dots();
  assert.ok(branchDot);
  branchDot.dispatchEvent(new Event('focus'));
  assert.ok(rail.shadowRoot?.querySelector("[role='tooltip']"));
  f.setFocus(false);
  assert.equal(rail.shadowRoot?.querySelector("[role='tooltip']"), null);
  assert.equal(f.frames.size, 0);

  f.state.config.workflow.turnOutline = false;
  f.ui.update(f.state);
  assert.equal(f.rail(), null);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);

  f.state.config.workflow.turnOutline = true;
  f.ui.update(f.state);
  const [dot] = f.dots();
  assert.ok(dot);
  dot.dispatchEvent(new Event('focus'));
  const root = f.rail()?.shadowRoot;
  assert.ok(root);
  assert.ok(root.querySelector("[role='tooltip']"));
  f.ui.unmount();
  assert.equal(root.querySelector("[role='tooltip']"), null);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  assert.equal(
    f.observers.some((observer) => observer.active),
    false,
  );
  assert.equal(
    f.resizeObservers.some((observer) => observer.target),
    false,
  );
  assert.equal(f.frames.size, 0);
});
