import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { findNativeTurnOutline } from '../src/injected/selectors.ts';
import { createTurnOutline } from '../src/injected/turn-outline.ts';
import type { ConversationSearchHit } from '../src/shared/conversation-search.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const railSelector = "[data-aether-ui='turn-outline']";
const dotSelector = "[data-aether-ui='turn-outline-dot']";
const searchSelector = "[data-aether-ui='turn-outline-search']";
const pulseAttribute = 'data-aether-turn-search-hit';
const nativeHidden = 'data-aether-native-outline-hidden';
const nativeStyle = '[data-aether-ui="native-turn-outline-style"]';

function fixture(withHistory = false) {
  const dom = rendererDom();
  const { doc } = dom;
  const view = doc.createElement('section');
  view.setAttribute('data-testid', 'conversation-view');
  view.setAttribute('data-conversation-id', 'chat-a');
  doc.body.append(view);
  const state: RendererState = { config: structuredClone(DEFAULT_CONFIG), assets: {} };
  const requests: Extract<RpcRequest, { method: 'conversation:search' }>[] = [];
  const summaryRequests: Extract<RpcRequest, { method: 'conversation:turnSummaries' }>[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(
        request?.method === 'conversation:search' ||
          request?.method === 'conversation:turnSummaries',
      );
      if (request?.method === 'conversation:search') requests.push(request);
      else summaryRequests.push(request);
    },
  });
  const ui = createTurnOutline(dom.document, withHistory ? bridge : undefined);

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

  function addReply(text: string, container = view) {
    const anchor = doc.createElement('div');
    anchor.setAttribute('data-testid', 'agent-response');
    const body = doc.createElement('p');
    body.textContent = text;
    anchor.append(body);
    const scrolls: ScrollIntoViewOptions[] = [];
    Object.assign(anchor, {
      scrollIntoView(options: ScrollIntoViewOptions) {
        scrolls.push(options);
      },
    });
    container.append(anchor);
    dom.mutation({ type: 'childList', target: container, addedNodes: [anchor] });
    dom.deliver();
    return { anchor, body, scrolls };
  }

  function nativeRail(count: number, parent = view, explicit = true) {
    const container = doc.createElement('nav');
    Object.assign(container.rect, { left: 4, right: 30, width: 26, top: 5, bottom: 160 });
    if (explicit) container.setAttribute('data-testid', 'host-turn-minimap');
    const buttons = Array.from({ length: count }, (_, index) => {
      const button = doc.createElement('button');
      const top = index * 20 + 10;
      Object.assign(button.rect, {
        width: 12,
        height: 12,
        left: 10,
        right: 22,
        top,
        bottom: top + 12,
      });
      button.setAttribute('aria-label', `第 ${index + 1} 轮`);
      return button;
    });
    container.append(...buttons.slice().reverse());
    parent.append(container);
    dom.mutation({ type: 'childList', target: parent, addedNodes: [container] });
    dom.deliver();
    return { container, buttons };
  }

  return {
    ...dom,
    state,
    ui,
    bridge,
    requests,
    summaryRequests,
    view,
    addTurn,
    addReply,
    nativeRail,
    rail: () => doc.querySelector(railSelector),
    dots: () => doc.querySelector(railSelector)?.shadowRoot?.querySelectorAll(dotSelector) ?? [],
    search: () => doc.querySelector(railSelector)?.shadowRoot?.querySelector(searchSelector),
    panel: () =>
      doc.querySelector(railSelector)?.shadowRoot?.querySelector("[role='dialog']") ?? null,
  };
}

test('replaces the native sibling rail, keeps virtual turn order, and restores its visibility', (t) => {
  const f = fixture();
  t.after(f.ui.unmount);
  const mounted = f.addTurn('only the latest user message', 10);
  f.ui.update(f.state);
  const native = f.nativeRail(4, f.doc.body);
  assert.equal(native.container.hasAttribute(nativeHidden), true);
  const css = f.doc.querySelector(nativeStyle)?.textContent ?? '';
  assert.match(
    css,
    /visibility: hidden !important; opacity: 0 !important; pointer-events: none !important;/,
  );
  assert.doesNotMatch(css, /display:/);
  assert.equal(f.dots().length, 4);
  let jumps = 0;
  native.buttons[1]?.addEventListener('click', () => jumps++);
  assert.equal(f.dots()[1]?.getAttribute('aria-label'), '第 2 轮：用户输入');
  f.dots()[1]?.click();
  assert.equal(jumps, 1);
  assert.deepEqual(mounted.scrolls, []);

  native.container.remove();
  f.mutation({ type: 'childList', target: f.doc.body, removedNodes: [native.container] });
  f.deliver();
  assert.equal(native.container.hasAttribute(nativeHidden), false);
  assert.equal(f.doc.querySelector(nativeStyle), null);
  assert.equal(f.dots().length, 1);
  const replacement = f.nativeRail(2);
  assert.equal(replacement.container.hasAttribute(nativeHidden), true);
  f.state.config.workflow.turnOutline = false;
  f.ui.update(f.state);
  assert.equal(replacement.container.hasAttribute(nativeHidden), false);
  assert.equal(f.doc.querySelector(nativeStyle), null);
  f.state.config.workflow.turnOutline = true;
  f.ui.update(f.state);
  assert.equal(replacement.container.hasAttribute(nativeHidden), true);
  f.ui.unmount();
  assert.equal(replacement.container.hasAttribute(nativeHidden), false);
  assert.equal(f.doc.querySelector(nativeStyle), null);
});

test('refreshes virtual turn tooltips with conversation summaries and ignores superseded requests', async (t) => {
  const f = fixture(true);
  t.after(f.ui.unmount);
  t.after(f.bridge.dispose);
  const mounted = f.addTurn(
    '<SYSTEM_MESSAGE>系统说明</SYSTEM_MESSAGE><USER_REQUEST> 实时\n用户输入 </USER_REQUEST>模型回复',
    10,
  );
  mounted.anchor.setAttribute('data-turn-index', '2');
  const native = f.nativeRail(4);
  native.buttons[0]?.setAttribute('title', '第 1 轮（共 4 轮）');
  native.buttons[1]?.setAttribute('title', '<ADDITIONAL_METADATA>内部信息</ADDITIONAL_METADATA>');
  native.buttons[1]?.setAttribute(
    'aria-label',
    '<CONTEXT_SUMMARY>旧上下文</CONTEXT_SUMMARY><USER_REQUEST>原生用户摘要</USER_REQUEST>模型输出',
  );
  native.buttons[2]?.setAttribute('title', '旧的原生摘要');
  native.buttons[3]?.setAttribute('title', 'Agent says: model output');
  f.ui.update(f.state);
  const [initial] = f.summaryRequests;
  assert.ok(initial);
  assert.deepEqual(initial.params, { conversationId: 'chat-a' });
  assert.deepEqual(
    f.dots().map((dot) => dot.getAttribute('aria-label')),
    ['第 1 轮：用户输入', '第 2 轮：原生用户摘要', '第 3 轮：实时 用户输入', '第 4 轮：用户输入'],
  );
  f.dots()[0]?.dispatchEvent(new Event('mouseenter'));
  const tooltip = () => f.rail()?.shadowRoot?.querySelector('[role="tooltip"]')?.innerText;
  assert.equal(tooltip(), '用户输入');
  f.bridge.handleDownstream({
    id: initial.id,
    ok: true,
    result: { summaries: ['历史用户输入', '历史第二轮', '历史第三轮', ''] },
  });
  await flush();
  assert.equal(tooltip(), '历史用户输入');
  assert.match(f.dots()[1]?.getAttribute('aria-label') ?? '', /原生用户摘要$/);
  assert.match(f.dots()[2]?.getAttribute('aria-label') ?? '', /实时 用户输入$/);
  assert.match(f.dots()[3]?.getAttribute('aria-label') ?? '', /用户输入$/);
  assert.equal(f.summaryRequests.length, 1);

  native.container.remove();
  f.nativeRail(5);
  const countChange = f.summaryRequests[1];
  assert.ok(countChange);
  assert.deepEqual(countChange.params, initial.params);
  f.view.setAttribute('data-conversation-id', 'chat-b');
  f.mutation({ type: 'attributes', target: f.view, attributeName: 'data-conversation-id' });
  f.deliver();
  const switched = f.summaryRequests[2];
  assert.ok(switched);
  assert.deepEqual(switched.params, { conversationId: 'chat-b' });
  f.bridge.handleDownstream({ id: countChange.id, ok: true, result: { summaries: ['过期摘要'] } });
  await flush();
  assert.equal(f.dots()[0]?.getAttribute('aria-label'), '第 1 轮：用户输入');
  f.bridge.handleDownstream({ id: switched.id, ok: false, error: 'transcript unavailable' });
  await flush();
  assert.equal(f.dots()[0]?.getAttribute('aria-label'), '第 1 轮：用户输入');
  assert.equal(f.summaryRequests.length, 3);
});

test('structural rail detection rejects message controls, composer actions and horizontal rows', () => {
  const f = fixture();
  const message = f.addTurn('message', 0);
  f.nativeRail(2, message.anchor);
  const composer = f.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  f.view.append(composer);
  f.nativeRail(2, composer, false);
  const actions = f.nativeRail(2, f.view, false);
  actions.buttons[0]?.setAttribute('aria-label', 'Copy message');
  const horizontal = f.nativeRail(2, f.view, false);
  Object.assign(horizontal.buttons[1]?.rect ?? {}, { left: 22, right: 34, top: 10, bottom: 22 });
  const own = f.nativeRail(2, f.view);
  own.container.setAttribute('data-aether-ui', 'test');
  const view = f.document.querySelector('[data-testid="conversation-view"]');
  assert.ok(view);
  assert.equal(findNativeTurnOutline(f.document, view), null);
  const native = f.nativeRail(3, f.view, false);
  const found = findNativeTurnOutline(f.document, view);
  assert.equal(found?.container, native.container);
  assert.deepEqual(found?.buttons, native.buttons);
  const explicit = f.nativeRail(2, f.view);
  assert.equal(findNativeTurnOutline(f.document, view)?.container, explicit.container);
});

test('shows search starting with one turn and renders accessible, plain-text summaries', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.ui.unmount);
  f.ui.update(f.state);
  assert.equal(f.rail(), null);
  const first = f.addTurn('第一轮<ADDITIONAL_METADATA>内部信息</ADDITIONAL_METADATA>\n  问题', 15);
  assert.equal(f.dots().length, 1);
  const search = f.search();
  assert.ok(search);
  assert.equal(search.parentElement?.firstElementChild, search);
  assert.equal(search.getAttribute('data-variant'), 'ghost');
  assert.equal(search.getAttribute('data-size'), 'icon');
  assert.equal(search.getAttribute('aria-label'), '搜索对话内容');
  const css =
    f.rail()?.shadowRoot?.querySelector('[data-aether-ui="turn-outline-search-style"]')
      ?.textContent ?? '';
  const resultRule =
    css.match(
      /\[data-aether-ui="turn-outline-search-result"\]\.aether-button\s*\{([^}]+)\}/,
    )?.[1] ?? '';
  for (const declaration of [
    'height: auto',
    'block-size: auto',
    'min-block-size: 0',
    'align-items: start',
    'line-height: 1.45',
    'padding: 6px 8px',
  ])
    assert.ok(resultRule.includes(`${declaration};`), declaration);
  assert.match(css, /turn-outline-search-results"\]\s*\{[^}]+gap: 4px;/);
  assert.match(css, /turn-outline-search-snippet"\]\s*\{[^}]+overflow-wrap: anywhere;/);
  search.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.rail()?.shadowRoot?.querySelector("[role='tooltip']")?.innerText, '搜索对话内容');
  search.dispatchEvent(new Event('mouseleave'));
  const long = '<b>' + '问'.repeat(70);
  const second = f.addTurn(long, 180);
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
  assert.equal(f.dots().length, 1);
  second.anchor.remove();
  f.mutation({ type: 'childList', target: f.view, removedNodes: [second.anchor] });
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

test('debounces literal case-insensitive searches across rendered turns and filters by role', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.ui.unmount);
  f.addTurn('How about <B>[v1]?', 10);
  const reply = f.addReply('Agent says: Try <b>[V1] first.');
  const hidden = f.doc.createElement('span');
  hidden.className = 'sr-only';
  hidden.textContent = 'plugin-only [v1]';
  const ariaHidden = f.doc.createElement('span');
  ariaHidden.setAttribute('aria-hidden', 'true');
  ariaHidden.textContent = 'plugin-only [v1]';
  reply.anchor.prepend(hidden, ariaHidden);
  const injected = f.doc.createElement('aside');
  injected.setAttribute('data-aether-ui', 'example-helper');
  injected.textContent = 'plugin-only [v1]';
  const nestedAnchor = f.doc.createElement('div');
  nestedAnchor.setAttribute('data-testid', 'agent-response');
  nestedAnchor.textContent = 'plugin-only reply';
  injected.append(nestedAnchor);
  reply.anchor.append(injected);
  f.addTurn('Next', 100);
  const streamed = f.addReply('Answer');
  const span = f.doc.createElement('em');
  span.textContent = ' <B>[v1] second.';
  streamed.body.append(f.doc.createTextNode('智能体说 ： Answer'), span);

  f.ui.update(f.state);
  f.search()?.click();
  const panel = f.panel();
  const input = panel?.querySelector('input');
  assert.ok(panel && input);
  assert.equal(f.doc.activeElement, input);
  const count = () => panel.querySelector('[role="status"]')?.innerText;
  const results = () => panel.querySelectorAll('[role="option"]');
  function type(value: string) {
    input!.value = value;
    input!.dispatchEvent(new Event('input'));
  }
  assert.equal(count(), '输入关键词搜索');
  type('discarded');
  t.mock.timers.tick(80);
  type('<b>[v1]');
  t.mock.timers.tick(119);
  assert.equal(results().length, 0);
  t.mock.timers.tick(1);
  assert.equal(count(), '3 条匹配');
  assert.deepEqual(
    results().map((row) => row.querySelector('mark')?.innerText),
    ['<B>[v1]', '<b>[V1]', '<B>[v1]'],
  );
  assert.deepEqual(
    results().map((row) => row.innerText),
    ['#1 · 用户How about <B>[v1]?', '#1 · AITry <b>[V1] first.', '#2 · AIAnswer <B>[v1] second.'],
  );
  assert.equal(panel.querySelector('b'), null);
  const [, users, ai] = panel.querySelectorAll('[role="radio"]');
  users?.click();
  assert.equal(count(), '1 条匹配');
  assert.match(results()[0]?.innerText ?? '', /^#1 · 用户/);
  ai?.click();
  assert.equal(count(), '2 条匹配');
  assert.ok(results().every((row) => /^#[12] · AI/.test(row.innerText)));
  type('plugin-only');
  t.mock.timers.tick(120);
  assert.equal(count(), '未找到匹配内容');

  streamed.body.replaceChildren(f.doc.createTextNode('plugin-only from the host'));
  f.mutation({ type: 'childList', target: streamed.body, addedNodes: streamed.body.childNodes });
  f.deliver();
  t.mock.timers.tick(120);
  assert.equal(count(), '1 条匹配');
  assert.equal(results()[0]?.querySelector('mark')?.innerText, 'plugin-only');
  const clear = panel.querySelector('[aria-label="清除关键词"]');
  assert.ok(clear && !clear.hidden);
  clear.click();
  assert.equal(input.value, '');
  assert.equal(count(), '输入关键词搜索');
  assert.equal(clear.hidden, true);
  assert.equal(f.doc.activeElement, input);
});

test('positions the search within the viewport and locates hits with keyboard or pointer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.ui.unmount);
  const first = f.addTurn('needle from user', 20);
  const reply = f.addReply('needle from AI');
  f.ui.update(f.state);
  const search = f.search();
  assert.ok(search);
  search.rect.left = 1160;
  search.rect.right = 1174;
  search.rect.top = 760;
  search.click();
  const panel = f.panel();
  const input = panel?.querySelector('input');
  assert.ok(panel && input);
  assert.equal(panel.style.left, '752px');
  assert.equal(panel.style.top, '492px');
  f.pointer(input, 'pointerdown');
  assert.ok(f.panel());
  input.value = 'needle';
  input.dispatchEvent(new Event('input'));
  t.mock.timers.tick(120);
  const [userResult, aiResult] = panel.querySelectorAll('[role="option"]');
  assert.ok(userResult && aiResult);

  const key = (value: string) =>
    input.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: value }));
  key('ArrowDown');
  assert.equal(userResult.getAttribute('aria-selected'), 'true');
  key('ArrowDown');
  assert.equal(userResult.getAttribute('aria-selected'), 'false');
  assert.equal(aiResult.getAttribute('aria-selected'), 'true');
  assert.equal(input.getAttribute('aria-activedescendant'), aiResult.id);
  key('ArrowUp');
  key('Enter');
  assert.deepEqual(first.scrolls, [{ behavior: 'smooth', block: 'center' }]);
  assert.equal(first.anchor.hasAttribute(pulseAttribute), true);
  t.mock.timers.tick(800);

  f.setReducedMotion(true);
  aiResult.click();
  assert.deepEqual(reply.scrolls, [{ behavior: 'instant', block: 'center' }]);
  assert.equal(first.anchor.hasAttribute(pulseAttribute), false);
  assert.equal(reply.anchor.hasAttribute(pulseAttribute), true);
  t.mock.timers.tick(2399);
  assert.equal(reply.anchor.hasAttribute(pulseAttribute), true);
  t.mock.timers.tick(1);
  assert.equal(reply.anchor.hasAttribute(pulseAttribute), false);
  assert.equal(f.doc.querySelector('[data-aether-ui="turn-outline-search-pulse-style"]'), null);
  assert.equal(f.frames.size, 0);
});

test('search clears pending queries, listeners and any pulse on navigation, disable or unmount', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.ui.unmount);
  const target = f.addTurn('reset keyword', 20);
  f.ui.update(f.state);

  function openAndType() {
    f.search()?.click();
    const panel = f.panel();
    const input = panel?.querySelector('input');
    assert.ok(panel && input);
    input.value = 'reset';
    input.dispatchEvent(new Event('input'));
    return { panel, input };
  }

  function closeAndCheck(close: () => void) {
    const { panel, input } = openAndType();
    close();
    t.mock.timers.tick(120);
    assert.equal(f.panel(), null);
    assert.equal(input.value, '');
    assert.equal(panel.querySelectorAll('[role="option"]').length, 0);
    assert.equal(panel.querySelector('[role="status"]')?.innerText, '');
  }

  closeAndCheck(() => {
    assert.equal(f.key({ key: 'Escape' }).defaultPrevented, true);
    assert.equal(f.doc.activeElement, f.search());
  });
  closeAndCheck(() => f.pointer(f.doc.body, 'pointerdown'));
  closeAndCheck(() => {
    f.view.setAttribute('data-conversation-id', 'chat-b');
    f.mutation({ type: 'attributes', target: f.view, attributeName: 'data-conversation-id' });
    f.deliver();
  });
  closeAndCheck(() => {
    f.window.history.pushState(null, '', '/conversation/chat-c');
    f.window.dispatchEvent(new Event('popstate'));
  });
  closeAndCheck(() => {
    f.window.history.replaceState(null, '', '/conversation/chat-d');
    f.addTurn('replacement turn', 80);
  });
  const { panel } = openAndType();
  t.mock.timers.tick(120);
  const result = panel.querySelector('[role="option"]');
  assert.ok(result);
  result.click();
  assert.equal(target.anchor.hasAttribute(pulseAttribute), true);
  f.setFocus(false);
  assert.equal(target.anchor.hasAttribute(pulseAttribute), false);
  f.setFocus(true);
  result.click();
  assert.equal(target.anchor.hasAttribute(pulseAttribute), true);
  f.state.config.workflow.turnOutline = false;
  f.ui.update(f.state);
  assert.equal(f.rail(), null);
  assert.equal(target.anchor.hasAttribute(pulseAttribute), false);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, false);
  result.click();
  assert.equal(target.scrolls.length, 2);

  f.state.config.workflow.turnOutline = true;
  f.ui.update(f.state);
  closeAndCheck(f.ui.unmount);
  assert.ok(f.observers.every((observer) => !observer.active));
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), []);
  assert.equal(f.frames.size, 0);
});

test('merges history with live replies and loads an unmounted hit before centering it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  t.after(f.ui.unmount);
  t.after(f.bridge.dispose);
  const scrollport = f.doc.createElement('div');
  Object.assign(scrollport.style, { overflowY: 'auto' });
  Object.assign(scrollport, { clientHeight: 500, scrollHeight: 2600 });
  f.view.append(scrollport);
  f.addTurn('most recent question', 20, scrollport);
  const recent = f.addReply('Needle from a saved reply', scrollport);
  const live = f.addReply('needle from the live stream', scrollport);
  const native = f.nativeRail(4);
  let jumps = 0;
  native.buttons[3]?.addEventListener('click', () => jumps++);
  let early: ReturnType<typeof f.addReply> | undefined;
  let top = 1400;
  const steps: number[] = [];
  Object.defineProperty(scrollport, 'scrollTop', {
    get: () => top,
    set(next: number) {
      steps.push(next);
      top = next;
      if (steps.length === 2) {
        const removedNodes = [...scrollport.childNodes];
        scrollport.replaceChildren();
        f.mutation({ type: 'childList', target: scrollport, removedNodes });
        f.deliver();
      } else if (steps.length === 3) {
        early = f.addReply('智能体说：The early NEEDLE reply', scrollport);
        f.addTurn('The following question', 40, scrollport);
      }
    },
  });

  f.ui.update(f.state);
  f.search()?.click();
  const panel = f.panel();
  const input = panel?.querySelector('input');
  assert.ok(panel && input);
  const results = () => panel.querySelectorAll('[role="option"]');
  input.value = 'needle';
  input.dispatchEvent(new Event('input'));
  t.mock.timers.tick(120);
  assert.equal(results().length, 2);
  const [request] = f.requests;
  assert.ok(request);
  assert.deepEqual(request.params, { conversationId: 'chat-a', query: 'needle', scope: 'all' });
  f.bridge.handleDownstream({
    id: request.id,
    ok: true,
    result: {
      hits: [
        {
          turn: 4,
          role: 'AI',
          before: 'The early ',
          match: 'NEEDLE',
          after: ' reply',
          anchorText: 'The early NEEDLE reply',
        },
        {
          turn: 21,
          role: 'AI',
          before: '',
          match: 'Needle',
          after: ' from a saved reply',
          anchorText: 'Needle from a saved reply',
        },
      ],
    },
  });
  await flush();
  assert.deepEqual(
    results().map((row) => row.innerText),
    [
      '#4 · AIThe early NEEDLE reply',
      '#21 · AINeedle from a saved reply',
      '#21 · AIneedle from the live stream',
    ],
  );
  results()[1]?.click();
  results()[2]?.click();
  assert.deepEqual(recent.scrolls, [{ behavior: 'smooth', block: 'center' }]);
  assert.deepEqual(live.scrolls, [{ behavior: 'smooth', block: 'center' }]);
  assert.deepEqual(steps, []);

  results()[0]?.click();
  assert.equal(panel.querySelector('[role="status"]')?.innerText, '正在定位历史消息…');
  for (let attempt = 0; attempt < 2; attempt++) {
    t.mock.timers.tick(115);
    await flush();
  }
  assert.equal(jumps, 1);
  assert.deepEqual(steps, []);
  t.mock.timers.tick(115);
  await flush();
  for (let step = 0; step < 3; step++) {
    t.mock.timers.tick(64);
    await flush();
  }
  assert.deepEqual(steps, [975, 550, 125]);
  assert.ok(early);
  assert.deepEqual(early.scrolls, [{ behavior: 'smooth', block: 'center' }]);
  assert.equal(early.anchor.hasAttribute(pulseAttribute), true);
  assert.equal(f.requests.length, 1, 'virtual scrolling only refreshes the DOM matches');

  results()[1]?.click();
  assert.deepEqual(steps, [975, 550, 125, 550], 'scrolls down toward newer history');
  f.doc.dispatchEvent(new Event('wheel'));
  t.mock.timers.tick(500);
  await flush();
  assert.deepEqual(steps, [975, 550, 125, 550], 'manual scrolling cancels automatic steps');
});

test('ignores obsolete history responses and falls back to visible content on RPC failure', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  t.after(f.ui.unmount);
  t.after(f.bridge.dispose);
  f.addTurn('Current keyword', 20);
  f.ui.update(f.state);
  f.search()?.click();
  const panel = f.panel();
  const input = panel?.querySelector('input');
  assert.ok(panel && input);
  function type(query: string) {
    input!.value = query;
    input!.dispatchEvent(new Event('input'));
    t.mock.timers.tick(120);
  }

  type('old');
  type('keyword');
  const [old, current] = f.requests;
  assert.ok(old && current);
  f.bridge.handleDownstream({ id: current.id, ok: false, error: 'transcript unavailable' });
  f.bridge.handleDownstream({
    id: old.id,
    ok: true,
    result: {
      hits: [{ turn: 1, role: 'AI', before: '', match: 'old', after: '', anchorText: 'old' }],
    },
  });
  await flush();
  assert.equal(panel.querySelector('[role="status"]')?.innerText, '1 条匹配');
  assert.deepEqual(
    panel.querySelectorAll('mark').map((mark) => mark.innerText),
    ['keyword'],
  );
});

test('deduplicates identical visible messages by turn and locates the selected occurrence', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  t.after(f.ui.unmount);
  t.after(f.bridge.dispose);
  Object.assign(f.view, { scrollTop: 0 });
  const first = f.addTurn('repeat', 20);
  const second = f.addTurn('repeat', 80);
  f.ui.update(f.state);
  f.search()?.click();
  const panel = f.panel();
  const input = panel?.querySelector('input');
  assert.ok(panel && input);
  input.value = 'repeat';
  input.dispatchEvent(new Event('input'));
  t.mock.timers.tick(120);
  const [request] = f.requests;
  assert.ok(request);
  const hit = { role: '用户', before: '', match: 'repeat', after: '', anchorText: 'repeat' };
  f.bridge.handleDownstream({
    id: request.id,
    ok: true,
    result: {
      hits: [
        { ...hit, turn: 1 },
        { ...hit, turn: 2 },
      ],
    },
  });
  await flush();
  const results = panel.querySelectorAll('[role="option"]');
  assert.equal(results.length, 2);
  results[1]?.click();
  assert.deepEqual(first.scrolls, []);
  assert.deepEqual(second.scrolls, [{ behavior: 'smooth', block: 'center' }]);
});

async function historyResults(
  t: TestContext,
  f: ReturnType<typeof fixture>,
  hit: ConversationSearchHit,
) {
  f.ui.update(f.state);
  f.search()?.click();
  const panel = f.panel();
  const input = panel?.querySelector('input');
  assert.ok(panel && input);
  input.value = hit.match;
  input.dispatchEvent(new Event('input'));
  t.mock.timers.tick(120);
  const [request] = f.requests;
  assert.ok(request);
  f.bridge.handleDownstream({ id: request.id, ok: true, result: { hits: [hit] } });
  await flush();
  return panel;
}

test('centers and highlights the contextual occurrence across text nodes and clears it on close', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  t.after(f.ui.unmount);
  t.after(f.bridge.dispose);
  const scrollport = f.doc.createElement('div');
  const scrolls: ScrollToOptions[] = [];
  Object.assign(scrollport, {
    scrollTop: 300,
    clientTop: 2,
    clientHeight: 400,
    scrollHeight: 1_600,
    scrollTo: (options: ScrollToOptions) => scrolls.push(options),
  });
  Object.assign(scrollport.style, { overflowY: 'auto' });
  scrollport.rect.top = 100;
  f.view.append(scrollport);
  const reply = f.addReply('', scrollport);
  reply.body.append(f.doc.createTextNode('An earlier needle remains.'));
  const line = f.doc.createElement('p');
  const hidden = f.doc.createElement('span');
  hidden.setAttribute('aria-hidden', 'true');
  hidden.append(f.doc.createTextNode('Context NEEDLE here.'));
  const srOnly = f.doc.createElement('span');
  srOnly.className = 'sr-only';
  srOnly.append(f.doc.createTextNode('Context NEEDLE here.'));
  const owned = f.doc.createElement('span');
  owned.setAttribute('data-aether-ui', 'test');
  owned.append(f.doc.createTextNode('Context NEEDLE here.'));
  const start = f.doc.createTextNode('Context  \n    NEE');
  const strong = f.doc.createElement('strong');
  const end = f.doc.createTextNode('DLE here.');
  strong.append(end);
  line.append(hidden, srOnly, owned, start, strong);
  reply.anchor.append(line);

  type StubNode = typeof start;
  let hasRect = true;
  const rect = { top: 660, width: 20, height: 20 };
  const empty = { top: 0, width: 0, height: 0 };
  class StubRange {
    startContainer?: StubNode;
    endContainer?: StubNode;
    startOffset = 0;
    endOffset = 0;
    setStart(node: StubNode, offset: number) {
      this.startContainer = node;
      this.startOffset = offset;
    }
    setEnd(node: StubNode, offset: number) {
      this.endContainer = node;
      this.endOffset = offset;
    }
    getClientRects() {
      return hasRect ? [empty, rect, { ...rect, top: 680 }] : [];
    }
    getBoundingClientRect() {
      return empty;
    }
  }
  const highlights = new Map<string, { range: StubRange }>();
  class StubHighlight {
    range: StubRange;
    constructor(range: StubRange) {
      this.range = range;
    }
  }
  Object.assign(f.window, {
    NodeFilter: { SHOW_TEXT: 4 },
    CSS: { highlights },
    Highlight: StubHighlight,
  });
  Object.assign(f.doc, {
    createRange: () => new StubRange(),
    createTreeWalker(root: StubNode, mask: number) {
      assert.equal(mask, 4);
      function descendants(node: StubNode): StubNode[] {
        return node.nodeType === 3 ? [node] : node.childNodes.flatMap(descendants);
      }
      const texts = descendants(root).values();
      return { nextNode: () => texts.next().value ?? null };
    },
  });
  const panel = await historyResults(t, f, {
    turn: 1,
    role: 'AI',
    before: 'Context ',
    match: 'needle',
    after: ' here.',
    anchorText: 'An earlier needle remains. Context NEEDLE here.',
  });
  const result = panel.querySelector('[role="option"]');
  assert.ok(result);
  result.click();
  assert.deepEqual(scrolls, [{ top: 668, behavior: 'smooth' }]);
  assert.deepEqual(reply.scrolls, []);
  assert.equal(line.hasAttribute(pulseAttribute), true);
  assert.equal(reply.anchor.hasAttribute(pulseAttribute), false);
  assert.deepEqual(line.childNodes, [hidden, srOnly, owned, start, strong]);
  const name = 'aether-search-hit';
  const highlighted = highlights.get(name)?.range;
  assert.ok(highlighted);
  assert.equal(highlighted.startContainer, start);
  assert.equal(highlighted.startOffset, 'Context  \n    '.length);
  assert.equal(highlighted.endContainer, end);
  assert.equal(highlighted.endOffset, 'DLE'.length);
  assert.match(
    f.doc.querySelector('[data-aether-ui="turn-outline-search-pulse-style"]')?.textContent ?? '',
    /::highlight\(aether-search-hit\)/,
  );
  t.mock.timers.tick(2399);
  assert.equal(highlights.size, 1);
  t.mock.timers.tick(1);
  assert.equal(highlights.size, 0);

  f.setReducedMotion(true);
  result.click();
  assert.deepEqual(scrolls.at(-1), { top: 668, behavior: 'instant' });
  const lineScrolls: ScrollIntoViewOptions[] = [];
  Object.assign(line, {
    scrollIntoView: (options: ScrollIntoViewOptions) => lineScrolls.push(options),
  });
  hasRect = false;
  result.click();
  assert.deepEqual(lineScrolls, [{ block: 'center', behavior: 'instant' }]);
  assert.equal(highlights.size, 0);
  hasRect = true;
  result.click();
  assert.equal(highlights.size, 1);
  f.search()?.click();
  assert.equal(f.panel(), null);
  assert.equal(highlights.size, 0);
  assert.equal(line.hasAttribute(pulseAttribute), false);
});

test('matches rendered Markdown content when the historical query only appears in the link URL', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  t.after(f.ui.unmount);
  t.after(f.bridge.dispose);
  const target = f.addTurn('Guide read the manual then run build', 10);
  const panel = await historyResults(t, f, {
    turn: 1,
    role: '用户',
    before: '# Guide 1. **[read the manual](',
    match: 'project-docs',
    after: ')** - then run `build`',
    anchorText: '# Guide 1. **[read the manual](project-docs)** - then run `build`',
  });
  panel.querySelector('[role="option"]')?.click();
  assert.deepEqual(target.scrolls, [{ behavior: 'smooth', block: 'center' }]);
  assert.equal(target.anchor.hasAttribute(pulseAttribute), true);
  assert.equal(panel.querySelector('[role="status"]')?.innerText, '1 条匹配');
});

test('jumps through the hidden native rail and centers a folded historical message', async (t) => {
  for (const preview of ['Visible preview with NEEDLE', 'Visible preview only…']) {
    await t.test(preview, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const f = fixture(true);
      t.after(f.ui.unmount);
      t.after(f.bridge.dispose);
      const native = f.nativeRail(5);
      f.addTurn('Recent question', 10);
      const scrollport = Object.assign(f.doc.createElement('div'), {
        clientHeight: 300,
        scrollHeight: 2600,
        scrollTop: 1400,
      });
      f.view.append(scrollport);
      Object.assign(scrollport.style, { overflowY: 'auto' });
      f.addTurn('Another question', 100, scrollport);
      let target: ReturnType<typeof f.addTurn> | undefined;
      let jumps = 0;
      native.buttons[1]?.addEventListener('click', () => {
        jumps++;
        setTimeout(() => {
          target = f.addTurn(preview, 20, scrollport);
          f.addReply('A reply from a different role with needle', scrollport);
        }, 170);
      });
      const panel = await historyResults(t, f, {
        turn: 2,
        role: '用户',
        before: 'Full Markdown before the ',
        match: 'needle',
        after: ' with details that are folded',
        anchorText: 'Full Markdown before the needle with details that are folded',
      });
      panel.querySelector('[role="option"]')?.click();
      assert.equal(jumps, 1);
      assert.equal(panel.querySelector('[role="status"]')?.innerText, '正在定位历史消息…');
      for (let attempt = 0; attempt < 3; attempt++) {
        t.mock.timers.tick(115);
        await flush();
      }
      assert.deepEqual(target?.scrolls, [{ behavior: 'smooth', block: 'center' }]);
      assert.equal(target?.anchor.hasAttribute(pulseAttribute), true);
      assert.equal(scrollport.scrollTop, 1400, 'the stepped scrolling fallback never ran');
      assert.doesNotMatch(panel.querySelector('[role="status"]')?.innerText ?? '', /未能定位/);
    });
  }
});
