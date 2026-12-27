import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import { composerValue } from '../src/injected/composer.ts';
import { createDraftGuard } from '../src/injected/draft-guard.ts';
import { DRAFTS_CLEAR_EVENT } from '../src/injected/draft-writer.ts';
import type { RendererState } from '../src/injected/index.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  BINDING,
  decodeRequest,
  type DraftEntry,
  type RpcRequest,
} from '../src/shared/protocol.ts';
import { EMPTY_QUOTA } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const key = 'composer:chat';
const seed = { key, text: '未发送草稿\n第二行', updatedAt: 1 };

function fixture(
  t: TestContext,
  {
    drafts = new Map<string, DraftEntry>(),
    url = '/c/chat',
    deferGet = false,
    tag = 'textarea',
  } = {},
) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dom = rendererDom();
  const { doc, document, window } = dom;
  window.history.replaceState(null, '', url);
  const conversation = doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  const form = doc.createElement('form');
  const root = doc.createElement('div');
  root.setAttribute('data-testid', 'agent-input-box');
  const input = doc.createElement(tag);
  if (tag !== 'textarea') input.setAttribute('contenteditable', 'true');
  const send = doc.createElement('button');
  send.setAttribute('data-testid', 'send-button');
  root.append(input, send);
  form.append(root);
  conversation.append(form);
  doc.body.append(conversation);

  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](json) {
      const request = decodeRequest(json);
      assert.ok(request);
      requests.push(request);
      switch (request.method) {
        case 'drafts:get':
          if (!deferGet) reply(request, drafts.get(request.params.key) ?? null);
          return;
        case 'drafts:save': {
          const saved = { ...request.params, updatedAt: requests.length };
          drafts.set(saved.key, saved);
          reply(request, saved);
          return;
        }
        case 'drafts:delete':
          reply(request, { deleted: drafts.delete(request.params.key) });
          return;
        default:
          assert.fail(request.method);
      }
    },
  });
  function reply(request: RpcRequest | undefined, result: unknown) {
    assert.ok(request);
    bridge.handleDownstream({ id: request.id, ok: true, result });
  }

  const guard = createDraftGuard(document);
  const state = (draftPersistence = true, enabled = true): RendererState => ({
    config: {
      ...DEFAULT_CONFIG,
      enabled,
      workflow: { ...DEFAULT_CONFIG.workflow, draftPersistence },
    },
    assets: {},
  });
  function mount() {
    guard.mount(state(), {
      document,
      bridge,
      listFonts: async () => [],
      refreshAssets: async () => {},
      refreshQuota: async () => EMPTY_QUOTA,
      getModuleHealth: () => [],
    });
  }

  type Node = typeof input;
  function event(target: Node, type: string, fields: Record<string, unknown> = {}) {
    const event = Object.assign(new Event(type, { bubbles: true }), fields);
    Object.defineProperty(event, 'target', { value: target });
    doc.dispatchEvent(event);
  }
  function type(text: string, fields?: Record<string, unknown>) {
    if (tag === 'textarea') input.value = text;
    else input.textContent = text;
    event(input, 'input', fields);
  }

  t.after(() => {
    guard.unmount();
    bridge.dispose();
  });
  return {
    ...dom,
    drafts,
    requests,
    input,
    root,
    send,
    form,
    conversation,
    state,
    mount,
    guard,
    event,
    type,
    reply,
    tick: (ms: number) => t.mock.timers.tick(ms),
    toast: () => doc.querySelector('.aether-toast'),
    calls: (method: RpcRequest['method']) =>
      requests.filter((request) => request.method === method),
  };
}

test('throttles to the latest input at 400 ms and commits IME text at compositionend', (t) => {
  const f = fixture(t);
  f.mount();
  f.type('one');
  f.tick(200);
  f.type('two');
  f.tick(199);
  assert.equal(f.calls('drafts:save').length, 0);
  f.tick(1);
  assert.equal(f.drafts.get(key)?.text, 'two');

  f.event(f.input, 'compositionstart');
  f.type('拼', { isComposing: true });
  f.tick(1000);
  assert.equal(f.calls('drafts:save').length, 1);
  f.input.value = '拼音🦀';
  f.event(f.input, 'compositionend');
  assert.equal(f.drafts.get(key)?.text, '拼音🦀');
  assert.equal(f.calls('drafts:save').length, 2);
});

test('deletes promptly when manually emptied and never applies a pending restoration', async (t) => {
  const f = fixture(t, { drafts: new Map([[key, seed]]), deferGet: true });
  f.mount();
  const get = f.requests[0];
  f.type('new input');
  f.type('   ');
  assert.equal(f.drafts.has(key), false);
  f.reply(get, seed);
  await Promise.resolve();
  f.tick(400);
  assert.equal(f.input.value, '   ');
  assert.equal(f.toast(), null);
  assert.equal(f.calls('drafts:save').length, 0);
});

for (const send of ['click', 'enter', 'submit'] as const) {
  test(`cleans the outgoing draft after ${send} is accepted`, async (t) => {
    const f = fixture(t, { drafts: new Map([[key, seed]]) });
    f.input.value = seed.text;
    f.mount();
    f.type('updated draft');
    if (send === 'click') {
      f.event(f.send, 'click');
      f.input.value = '';
    } else if (send === 'enter') {
      f.event(f.input, 'keydown', { key: 'Enter', shiftKey: true });
      f.event(f.input, 'keydown', { key: 'Enter', isComposing: true });
      assert.equal(f.calls('drafts:delete').length, 0);
      f.event(f.input, 'keydown', { key: 'Enter' });
      f.conversation.setAttribute('data-streaming', 'true');
      f.mutation({ type: 'attributes', target: f.conversation, attributeName: 'data-streaming' });
      f.deliver();
    } else {
      f.event(f.form, 'submit');
      f.type('');
    }
    await Promise.resolve();
    f.tick(400);
    assert.equal(f.calls('drafts:delete').length, 1);
    assert.equal(f.calls('drafts:save').length, 0);
    assert.equal(f.drafts.has(key), false);
    assert.equal(f.toast(), null);
  });
}

test('restores only into an empty composer after refresh and SPA switching, with one clear action', async (t) => {
  const another = { ...seed, key: 'composer:another', text: 'another draft' };
  const f = fixture(t, {
    drafts: new Map([
      [key, seed],
      [another.key, another],
    ]),
  });
  f.send.focus();
  let inputs = 0;
  f.input.addEventListener('input', (event) => {
    inputs++;
    f.event(f.input, event.type);
  });
  f.mount();
  await Promise.resolve();
  assert.equal(f.input.value, seed.text);
  assert.equal(f.doc.activeElement, f.send);
  assert.equal(inputs, 1);
  assert.match(f.toast()?.innerText ?? '', /已恢复上次未发送草稿/);

  f.window.history.pushState(null, '', '/c/another');
  f.input.value = '';
  f.mutation({ type: 'attributes', target: f.conversation, attributeName: 'data-testid' });
  f.deliver();
  await Promise.resolve();
  assert.equal(f.input.value, another.text);
  assert.equal(f.doc.querySelectorAll('.aether-toast').length, 1);
  const action = f.toast()?.querySelector('[aria-label="清空"]');
  assert.ok(action);
  assert.equal(action.getAttribute('data-variant'), 'ghost');
  action.click();
  assert.equal(f.input.value, '');
  assert.equal(f.drafts.has(another.key), false);
  assert.equal(f.toast(), null);

  f.window.history.pushState(null, '', '/c/chat');
  f.window.dispatchEvent(new Event('popstate'));
  await Promise.resolve();
  assert.equal(f.input.value, seed.text);
  assert.equal(f.toast(), null);
  f.tick(400);
  assert.equal(f.calls('drafts:save').length, 0);

  f.guard.unmount();
  f.input.value = '';
  f.mount();
  await Promise.resolve();
  assert.equal(f.input.value, seed.text);
  assert.ok(f.toast());
});

test('serializes Lexical lists, checkboxes, quotes, paragraphs and inline text before reload', async (t) => {
  const f = fixture(t, { tag: 'div' });
  f.input.setAttribute('data-lexical-editor', 'true');
  function element(tag: string, text = '') {
    const node = f.doc.createElement(tag);
    if (text) node.append(f.doc.createTextNode(text));
    return node;
  }
  const ordered = element('ol');
  const first = element('li', '第一项');
  const second = element('li', '第二项');
  ordered.append(first, second);
  f.input.append(ordered);
  assert.equal(composerValue(f.input as unknown as HTMLElement), '1. 第一项\n2. 第二项');
  ordered.setAttribute('start', '4');
  second.setAttribute('value', '9');
  second.append(element('br'));
  ordered.append(element('li', '下一项'));
  const nested = element('ul');
  const task = element('li', '完成');
  task.setAttribute('aria-checked', 'true');
  const nextTask = element('li', '待办');
  const checkbox = element('input');
  checkbox.setAttribute('type', 'checkbox');
  nextTask.prepend(checkbox);
  nested.append(task, nextTask);
  first.append(nested);
  const unordered = element('ul');
  unordered.append(element('li', '要点'));
  const quote = element('blockquote', '引用');
  quote.append(element('br'), f.doc.createTextNode('第二行'));
  const blank = element('p');
  blank.append(element('br'));
  const paragraph = element('div');
  const pill = element('span', '@AGENTS.md');
  pill.setAttribute('contenteditable', 'false');
  paragraph.append(element('code', '/skill'), f.doc.createTextNode(' '), pill);
  f.input.append(unordered, quote, blank, paragraph);
  const text =
    '4. 第一项\n  - [x] 完成\n  - [ ] 待办\n9. 第二项\n10. 下一项\n- 要点\n> 引用\n> 第二行\n\n/skill @AGENTS.md';
  assert.equal(composerValue(f.input as unknown as HTMLElement), text);
  f.mount();
  f.event(f.input, 'input');
  f.tick(400);
  assert.equal(f.drafts.get(key)?.text, text);

  paragraph.append(element('br'), element('br'));
  assert.equal(composerValue(f.input as unknown as HTMLElement), text + '\n\n');
});

for (const paste of ['handled', 'committed', 'ignored'] as const) {
  test(
    'restores numbered lines with paste ' + paste + ' and restores focus and selection',
    async (t) => {
      const text = '1. xxx\n2. xxx\n3. xxx';
      const f = fixture(t, {
        tag: 'div',
        drafts: new Map([[key, { ...seed, text: '1. xxx\r\n2. xxx\r3. xxx' }]]),
      });
      f.input.setAttribute('data-lexical-editor', 'true');
      const existing = f.doc.createTextNode('existing selection');
      f.send.append(existing);
      f.send.focus();
      const select = {
        anchorNode: existing,
        focusNode: existing,
        anchorOffset: 8,
        focusOffset: 2,
        selectAllChildren() {
          assert.fail('Lexical should select its contents through selectAll');
        },
        collapse() {},
        setBaseAndExtent: t.mock.fn(),
      };
      class Clipboard extends Event {
        readonly options: { clipboardData: Map<string, string> };
        constructor(type: string, options: EventInit & { clipboardData: Map<string, string> }) {
          super(type, options);
          this.options = options;
        }
      }
      class ClipboardData extends Map<string, string> {
        setData(type: string, data: string) {
          this.set(type, data);
        }
      }
      Object.assign(f.window, { ClipboardEvent: Clipboard, DataTransfer: ClipboardData });
      const pasted: string[] = [];
      f.input.addEventListener('paste', (event) => {
        const value = (event as Clipboard).options.clipboardData.get('text/plain');
        assert.ok(value);
        assert.equal(f.doc.activeElement, f.input);
        pasted.push(value);
        if (paste === 'handled') {
          event.preventDefault();
          queueMicrotask(() => f.input.append(f.doc.createTextNode(value)));
        } else if (paste === 'committed') f.input.append(f.doc.createTextNode(value));
      });
      const operations: string[] = [];
      let dirty = false;
      let selected = false;
      Object.assign(f.doc, {
        getSelection: () => select,
        execCommand(command: string, _showUi: boolean, value = '') {
          assert.equal(f.doc.activeElement, f.input);
          operations.push(command);
          if (command === 'selectAll') selected = true;
          else if (command === 'delete') {
            assert.ok(selected);
            if (!dirty) f.input.replaceChildren();
            selected = false;
          } else if (command === 'insertText') {
            dirty = true;
            queueMicrotask(() => {
              dirty = false;
            });
            f.input.append(f.doc.createTextNode(value.replaceAll('\n', '')));
          } else if (command === 'insertLineBreak' && paste === 'ignored')
            f.input.append(f.doc.createElement('br'));
          else return false;
          return true;
        },
      });
      f.mount();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(composerValue(f.input as unknown as HTMLElement), text);
      assert.deepEqual(
        operations,
        paste === 'ignored'
          ? ['insertText', 'insertLineBreak', 'insertText', 'insertLineBreak', 'insertText']
          : [],
      );
      assert.deepEqual(pasted, [text]);
      assert.equal(f.doc.activeElement, f.send);
      assert.deepEqual(select.setBaseAndExtent.mock.calls[0]?.arguments, [
        existing,
        8,
        existing,
        2,
      ]);
      f.event(f.input, 'input');
      const toast = f.toast();
      assert.match(toast?.innerText ?? '', /已恢复上次未发送草稿/);
      const clear = toast?.querySelector('[aria-label="清空"]');
      assert.ok(clear);
      clear.click();
      assert.deepEqual(operations.slice(-2), ['selectAll', 'delete']);
      assert.equal(composerValue(f.input as unknown as HTMLElement), '');
      assert.equal(f.drafts.has(key), false);
      assert.equal(f.doc.activeElement, f.send);
    },
  );
}

for (const action of ['clear', 'edit']) {
  test(`keeps the recovery Toast through a delayed Lexical commit, then handles ${action}`, async (t) => {
    const f = fixture(t, {
      tag: 'div',
      drafts: new Map([[key, { ...seed, text: seed.text.replace('\n', '\r\n') }]]),
    });
    let live = f.input;
    live.setAttribute('data-lexical-editor', 'true');
    let queued = '';
    let pending = false;
    Object.assign(f.doc, {
      getSelection: () => ({ selectAllChildren() {}, collapse() {} }),
      execCommand: (operation: string, _showUi: boolean, text: string) => {
        if (operation === 'selectAll') return true;
        const target = live;
        queued =
          operation === 'delete' ? '' : queued + (operation === 'insertLineBreak' ? '\n' : text);
        if (pending) return true;
        pending = true;
        setTimeout(() => {
          pending = false;
          target.textContent = queued;
          f.event(target, 'input');
        }, 12);
        return true;
      },
    });
    f.mount();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(f.toast(), null);
    f.tick(12);
    f.tick(20);
    await Promise.resolve();
    const toast = f.toast();
    assert.ok(toast);
    assert.match(toast.innerText, /已恢复上次未发送草稿/);
    const clear = toast.querySelector('[aria-label="清空"]');
    assert.ok(clear);
    f.event(live, 'input');
    assert.equal(f.toast(), toast);
    assert.equal(f.calls('drafts:save').length, 0);

    if (action === 'clear') {
      const original = live;
      live = f.doc.createElement('div');
      queued = '';
      live.setAttribute('data-lexical-editor', 'true');
      live.setAttribute('contenteditable', 'true');
      f.root.insertBefore(live, original);
      original.remove();
      f.mutation({
        type: 'childList',
        target: f.root,
        addedNodes: [live],
        removedNodes: [original],
      });
      f.deliver();
      await Promise.resolve();
      f.tick(12);
      await Promise.resolve();
      assert.equal(live.textContent, seed.text);
      assert.equal(f.toast(), toast);
      toast.dispatchEvent(new Event('mouseenter'));
      f.tick(5000);
      assert.equal(f.toast(), toast);
      clear.click();
      f.tick(12);
      assert.equal(live.textContent, '');
      assert.equal(f.drafts.has(key), false);
    } else {
      f.type('用户继续输入');
      f.tick(400);
      assert.equal(f.drafts.get(key)?.text, '用户继续输入');
      assert.equal(f.calls('drafts:save').length, 1);
    }
    assert.equal(f.toast(), null);
  });
}

test('never overwrites a host draft that appears before the restore reply', async (t) => {
  const f = fixture(t, { tag: 'div', deferGet: true });
  f.mount();
  f.input.textContent = 'existing host text';
  f.reply(f.requests[0], seed);
  await Promise.resolve();
  assert.equal(f.input.innerText, 'existing host text');
  assert.equal(f.toast(), null);
});

test('flushes once before refresh, pagehide, or switching to a new workspace scope', (t) => {
  const f = fixture(t, { url: '/?project=workspace-a' });
  f.mount();
  f.type('working');
  f.window.dispatchEvent(new Event('beforeunload'));
  f.window.dispatchEvent(new Event('pagehide'));
  f.tick(400);
  assert.equal(f.calls('drafts:save').length, 1);
  assert.equal(f.drafts.get('composer:new:workspace-a')?.text, 'working');

  f.type('last input in workspace A');
  f.input.value = '';
  f.window.history.pushState(null, '', '/?project=%2FUsers%2Fprivate%2Fworkspace');
  f.window.dispatchEvent(new Event('hashchange'));
  assert.equal(f.drafts.get('composer:new:workspace-a')?.text, 'last input in workspace A');
  const lookup = f.requests.at(-1);
  assert.equal(lookup?.method, 'drafts:get');
  if (lookup?.method === 'drafts:get')
    assert.match(lookup.params.key, /^composer:new:project-[0-9a-z]+$/);
});

test('ignores injected inputs and releases timers, observers, listeners and toast on disable or unmount', async (t) => {
  const f = fixture(t, { drafts: new Map([[key, seed]]) });
  const injected = f.doc.createElement('textarea');
  injected.setAttribute('data-aether-ui', 'edit-inline');
  f.root.insertBefore(injected, f.input);
  f.mount();
  await Promise.resolve();
  assert.equal(f.input.value, seed.text);
  assert.ok(f.toast());
  f.guard.update(f.state(false));
  assert.equal(f.toast(), null);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), [injected]);
  assert.ok(f.observers.every(({ active }) => !active));
  assert.ok(f.resizeObservers.every(({ target }) => !target));
  const requests = f.requests.length;
  f.type('disabled');
  f.event(injected, 'input');
  f.window.dispatchEvent(new Event('beforeunload'));
  f.tick(800);
  assert.equal(f.requests.length, requests);

  f.guard.update(f.state());
  f.type('pending');
  f.window.dispatchEvent(new Event(DRAFTS_CLEAR_EVENT));
  f.tick(400);
  assert.equal(f.calls('drafts:save').length, 0);
  f.type('pending before unmount');
  f.guard.unmount();
  f.type('unmounted');
  f.window.dispatchEvent(new Event('pagehide'));
  f.tick(800);
  assert.equal(f.calls('drafts:save').length, 0);
  assert.equal(f.frames.size, 0);
  assert.ok(f.observers.every(({ active }) => !active));
});
