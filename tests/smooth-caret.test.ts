import assert from 'node:assert/strict';
import test from 'node:test';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createSmoothCaret, createSmoothCaretController } from '../src/injected/smooth-caret.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const target = 'data-aether-smooth-caret-target';
const state: RendererState = { config: DEFAULT_CONFIG, assets: {} };

type StubNode = ReturnType<ReturnType<typeof rendererDom>['doc']['createElement']>;
const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

function fixture(t: { after(callback: () => void): void }) {
  const dom = rendererDom({ captureElementBlur: true });
  const { doc, window } = dom;
  const styled = {
    color: 'rgb(40, 50, 60)',
    overflowX: 'visible',
    overflowY: 'visible',
    fontSize: '16px',
    lineHeight: '20px',
    direction: 'ltr',
    textAlign: 'start',
    paddingTop: '0px',
    paddingLeft: '0px',
    paddingRight: '0px',
    getPropertyValue: () => '',
  };
  let start: StubNode | null = null;
  let caretRect = rect(50, 34, 0, 18);
  let collapsed = true;
  let offset = 0;
  let neighborRect = rect(0, 0, 0, 0);
  Object.assign(window, { getComputedStyle: () => styled });
  Object.assign(doc, {
    getSelection: () => ({
      isCollapsed: collapsed,
      rangeCount: start ? 1 : 0,
      getRangeAt: () => ({
        startContainer: start,
        startOffset: offset,
        getClientRects: () => (caretRect.height ? [caretRect] : []),
        getBoundingClientRect: () => caretRect,
        cloneRange: () => ({
          setStart() {},
          setEnd() {},
          getClientRects: () => (neighborRect.height ? [neighborRect] : []),
          getBoundingClientRect: () => neighborRect,
        }),
      }),
    }),
    createRange() {
      let text: StubNode | undefined;
      let position = 0;
      function measure() {
        const lines = text?.data.slice(0, position).split('\n') ?? [''];
        return rect(-10000 + (lines.at(-1)?.length ?? 0) * 8, (lines.length - 1) * 20, 0, 18);
      }
      return {
        setStart(node: StubNode, offset: number) {
          text = node;
          position = offset;
        },
        collapse() {},
        getClientRects: () => [measure()],
        getBoundingClientRect: measure,
      };
    },
  });
  const createElement = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const node = createElement(tag);
    const fallback = node.getBoundingClientRect.bind(node);
    node.getBoundingClientRect = () => {
      switch (node.getAttribute('data-aether-ui')) {
        case 'smooth-caret-mirror':
          return rect(-10000, 0, 140, 20);
        case 'smooth-caret-mirror-ruler':
          return rect(-10000, 0, 0, 20);
        default:
          return fallback();
      }
    };
    return node;
  };
  const box = doc.createElement('div');
  box.setAttribute('data-testid', 'agent-input-box');
  doc.body.append(box);
  const module = createSmoothCaret(dom.document);
  module.mount(state, { document: dom.document } as RendererContext);
  t.after(module.unmount);

  function field(tag: 'textarea' | 'div', parent = box) {
    const editor = doc.createElement(tag);
    editor.rect = rect(30, 30, 140, 60);
    Object.assign(editor, {
      clientLeft: 0,
      clientTop: 0,
      clientWidth: 140,
      clientHeight: 60,
      offsetWidth: 140,
      selectionStart: 0,
      selectionEnd: 0,
      scrollLeft: 0,
      scrollTop: 0,
    });
    parent.append(editor);
    return editor;
  }

  function dispatch(
    type: string,
    element: StubNode | null = doc.activeElement,
    init = {},
    throughWindow = false,
  ) {
    const event = Object.assign(new Event(type, { cancelable: true }), init);
    Object.defineProperty(event, 'target', { value: element });
    if (throughWindow) window.dispatchEvent(event);
    doc.dispatchEvent(event);
    return event;
  }

  function focus(editor: StubNode) {
    editor.focus();
    dispatch('focusin', editor);
  }

  function select(node: StubNode, box = caretRect, isCollapsed = true, startOffset = 0) {
    start = node;
    caretRect = box;
    collapsed = isCollapsed;
    offset = startOffset;
    dispatch('selectionchange');
  }

  const ui = (name: string) => doc.querySelector(`[data-aether-ui="${name}"]`);

  function assertRestored(editor: StubNode) {
    assert.equal(editor.hasAttribute(target), false);
    for (const name of [
      'smooth-caret',
      'smooth-caret-trail',
      'smooth-caret-clip',
      'smooth-caret-style',
      'smooth-caret-mirror',
    ])
      assert.equal(ui(name), null, name);
    assert.equal(dom.frames.size, 0);
  }

  return {
    ...dom,
    box,
    module,
    field,
    focus,
    select,
    dispatch,
    ui,
    assertRestored,
    setNeighborRect(rectangle: typeof neighborRect) {
      neighborRect = rectangle;
    },
  };
}

test('textarea takes over only on focus with a collapsed selection and restores on focusout', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  const other = f.doc.createElement('button');
  f.doc.body.append(other);
  f.assertRestored(editor);
  f.focus(editor);
  const caret = f.ui('smooth-caret');
  assert.ok(caret?.hasAttribute('data-settled'));
  assert.equal(editor.hasAttribute(target), true);
  assert.match(
    f.ui('smooth-caret-style')?.textContent ?? '',
    /caret-color: transparent !important/,
  );
  assert.equal(f.frames.size, 0);
  Object.assign(editor, { selectionEnd: 3 });
  f.dispatch('select');
  f.assertRestored(editor);
  Object.assign(editor, { selectionStart: 3 });
  f.dispatch('selectionchange');
  assert.ok(f.ui('smooth-caret'));
  other.focus();
  f.dispatch('focusout', editor);
  f.assertRestored(editor);
});

test('an outside pointer press blurs once and suppresses host refocus throughout the gesture', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = 'beginning to end';
  const message = f.doc.createElement('p');
  f.doc.body.append(message);
  const blur = t.mock.fn(() => {
    f.doc.body.focus();
    f.dispatch('focusout', editor);
  });
  Object.assign(editor, { blur });
  f.focus(editor);
  assert.equal(f.ui('smooth-caret')?.style.transform, 'translate(0px, 0px)');
  Object.assign(editor, { selectionStart: 1, selectionEnd: 1 });
  f.dispatch('input');
  assert.equal(f.frames.size, 1);

  f.window.addEventListener(
    'pointerdown',
    () => {
      assert.equal(f.doc.activeElement, f.doc.body);
      f.assertRestored(editor);
      f.focus(editor);
    },
    { once: true, capture: true },
  );
  for (const type of ['mousedown', 'mouseup', 'click']) {
    message.addEventListener(type, () => {
      Object.assign(editor, { selectionStart: 0, selectionEnd: 0 });
      f.focus(editor);
      f.assertRestored(editor);
      Object.assign(editor, {
        selectionStart: editor.value.length,
        selectionEnd: editor.value.length,
      });
      f.dispatch('selectionchange');
      f.assertRestored(editor);
    });
  }
  const press = f.dispatch('pointerdown', message, {}, true);
  assert.equal(press.defaultPrevented, false);
  assert.equal(blur.mock.callCount(), 1);
  f.assertRestored(editor);

  message.dispatchEvent(new Event('mousedown'));
  f.dispatch('pointerup', message);
  message.dispatchEvent(new Event('mouseup'));
  message.dispatchEvent(new Event('click'));
  f.dispatch('select', editor);
  f.assertRestored(editor);

  f.dispatch('pointerdown', editor);
  f.dispatch('pointerup', editor);
  assert.equal(f.ui('smooth-caret')?.style.transform, 'translate(128px, 0px)');
  assert.ok(f.ui('smooth-caret')?.hasAttribute('data-settled'));
  assert.equal(f.frames.size, 0);
  assert.equal(editor.hasAttribute(target), true);
  Object.assign(editor, { selectionStart: 0, selectionEnd: 0 });
  f.dispatch('input');
  assert.equal(f.frames.size, 1);
});

for (const edit of ['input', 'keydown']) {
  test(`Tab focus snaps a contenteditable selection into place until ${edit}`, (t) => {
    const f = fixture(t);
    const editor = f.field('div');
    editor.setAttribute('contenteditable', 'true');
    const text = f.doc.createTextNode('beginning to end');
    editor.append(text);
    const outside = f.doc.createElement('button');
    f.doc.body.append(outside);
    Object.assign(editor, {
      blur() {
        outside.focus();
        f.dispatch('focusout', editor);
      },
    });
    f.select(text, rect(30, 34, 0, 18));
    f.focus(editor);
    f.dispatch('pointerdown', outside);
    f.focus(editor);
    f.assertRestored(editor);

    outside.focus();
    f.dispatch('keydown', outside, { key: 'Tab' });
    f.setTime(200);
    f.focus(editor);
    const caret = f.ui('smooth-caret');
    const trail = f.ui('smooth-caret-trail');
    assert.ok(caret && trail);
    const trailStyle = trail.style as unknown as CSSStyleDeclaration;
    assert.equal(caret.style.transform, 'translate(0px, 4px)');
    assert.equal(trailStyle.display, 'none');
    assert.equal(f.frames.size, 0);

    f.setTime(319);
    f.select(text, rect(158, 34, 0, 18), true, text.data.length);
    assert.equal(caret.style.transform, 'translate(128px, 4px)');
    assert.equal(trailStyle.display, 'none');
    assert.equal(f.frames.size, 0);

    f.dispatch(edit, editor, { key: 'ArrowLeft' });
    f.select(text, rect(78, 34, 0, 18), true, 6);
    assert.equal(f.frames.size, 1);
    assert.equal(caret.hasAttribute('data-settled'), false);
    assert.equal(trailStyle.display, '');
  });
}

test('a composer control keeps focus and suppresses the pointer gesture until editing resumes', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = 'beginning to end';
  const blur = t.mock.fn();
  Object.assign(editor, { blur });
  const control = f.doc.createElement('div');
  control.setAttribute('role', 'combobox');
  const label = f.doc.createElement('span');
  control.append(label);
  f.box.append(control);
  f.focus(editor);

  const press = f.dispatch('pointerdown', f.box, {
    composedPath: () => [label, control, f.box],
  });
  assert.equal(press.defaultPrevented, false);
  assert.equal(blur.mock.callCount(), 0);
  assert.equal(f.doc.activeElement, editor);
  Object.assign(editor, { selectionStart: 9, selectionEnd: 9 });
  f.dispatch('selectionchange');
  f.dispatch('pointerup', control);
  f.dispatch('select', editor);
  f.assertRestored(editor);

  f.dispatch('keydown', editor);
  assert.equal(f.ui('smooth-caret')?.style.transform, 'translate(72px, 0px)');
  assert.equal(f.frames.size, 0);
});

test('refresh clears a running caret when the document loses focus before the blur event', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = 'hello';
  f.focus(editor);
  Object.assign(editor, { selectionStart: 5, selectionEnd: 5 });
  f.dispatch('input');
  assert.equal(f.frames.size, 1);

  f.doc.focused = false;
  f.dispatch('selectionchange');
  f.assertRestored(editor);
});

test('contenteditable uses a read-only range for empty lines, zero-width caret rects and selections', (t) => {
  const f = fixture(t);
  const editor = f.field('div');
  editor.setAttribute('role', 'textbox');
  editor.setAttribute('contenteditable', 'true');
  const br = f.doc.createElement('br');
  br.rect = rect(38, 34, 0, 18);
  editor.append(br);
  f.select(editor, rect(0, 0, 0, 0));
  f.focus(editor);
  assert.match(f.ui('smooth-caret')?.style.transform ?? '', /translate\(8px, 4px\)/);
  assert.deepEqual(editor.children, [br]);
  assert.equal(f.ui('smooth-caret-mirror'), null);

  f.select(editor, rect(50, 34, 0, 18), false);
  f.assertRestored(editor);
  f.select(editor, rect(50, 34, 0, 18));
  assert.match(f.ui('smooth-caret')?.style.transform ?? '', /translate\(20px, 4px\)/);
  f.dispatch('focusout');
  f.assertRestored(editor);
});

test('contenteditable finds the next line after a trailing newline and normalizes mixed glyph heights', (t) => {
  const f = fixture(t);
  const editor = f.field('div');
  editor.setAttribute('contenteditable', 'true');
  const text = f.doc.createTextNode('中a\n');
  text.textContent = text.data;
  editor.append(text);
  f.setNeighborRect(rect(59, 34, 0, 18));
  f.select(text, rect(0, 0, 0, 0), true, text.data.length);
  f.focus(editor);
  assert.equal(f.ui('smooth-caret')?.style.transform, 'translate(0px, 24px)');
  assert.equal(f.ui('smooth-caret')?.style.height, '18px');
  f.select(text, rect(30, 52, 0, 22), true, text.data.length);
  assert.equal(f.ui('smooth-caret')?.style.transform, 'translate(0px, 24px)');
  assert.equal(f.frames.size, 0);
  assert.deepEqual(editor.children, [text]);
});

test('inline textarea is supported while terminal and Monaco editors keep their native carets', (t) => {
  const f = fixture(t);
  const inline = f.doc.createElement('div');
  inline.setAttribute('data-aether-ui', 'edit-inline');
  f.doc.body.append(inline);
  const editor = f.field('textarea', inline);
  f.focus(editor);
  assert.equal(editor.hasAttribute(target), true);
  for (const className of ['xterm', 'monaco-editor']) {
    const protectedEditor = f.doc.createElement('div');
    protectedEditor.className = className;
    f.box.append(protectedEditor);
    const input = f.field('textarea', protectedEditor);
    f.focus(input);
    f.assertRestored(editor);
    f.assertRestored(input);
  }
});

test('supports the alternate composer containers', (t) => {
  const f = fixture(t);
  for (const id of ['composer-card', 'composer-container', 'composer', 'surface-composer-card']) {
    const composer = f.doc.createElement('div');
    if (id === 'surface-composer-card') composer.className = id;
    else composer.setAttribute('data-testid', id);
    f.doc.body.append(composer);
    const editor = f.field('textarea', composer);
    f.focus(editor);
    assert.equal(editor.hasAttribute(target), true, id);
  }
});

test('composition events and composing InputEvents give the native caret immediate control', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = '中文输入';
  f.focus(editor);
  Object.assign(editor, { selectionStart: 4, selectionEnd: 4 });
  f.dispatch('input');
  assert.equal(f.frames.size, 1);
  f.dispatch('compositionstart');
  f.assertRestored(editor);
  f.dispatch('input', editor, { isComposing: true });
  f.assertRestored(editor);
  f.dispatch('compositionend');
  assert.equal(editor.hasAttribute(target), true);
  assert.equal(f.frames.size, 1);

  f.dispatch('input', editor, { isComposing: true });
  f.assertRestored(editor);
  f.dispatch('input', editor, { isComposing: false });
  assert.equal(editor.hasAttribute(target), true);
});

test('scroll offsets move the caret behind the input clip without starting a frame loop', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = 'line one\nline two\nline three\n';
  Object.assign(editor, { selectionStart: editor.value.length, selectionEnd: editor.value.length });
  f.focus(editor);
  const clip = f.ui('smooth-caret-clip');
  assert.equal(clip?.style.height, '60px');
  assert.match(f.ui('smooth-caret')?.style.transform ?? '', /, 60px\)/);
  assert.match(f.ui('smooth-caret-style')?.textContent ?? '', /overflow: hidden/);
  Object.assign(editor, { scrollTop: 30, scrollLeft: 12 });
  f.dispatch('scroll');
  assert.match(f.ui('smooth-caret')?.style.transform ?? '', /translate\(-12px, 30px\)/);
  assert.equal(f.frames.size, 0);
});

test('draws a vertical caret and SVG comet immediately, updates the trail and hides it at rest', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = 'abcdefghij';
  f.focus(editor);
  const caret = f.ui('smooth-caret');
  const trail = f.ui('smooth-caret-trail');
  const core = f.ui('smooth-caret-trail-core');
  const glow = f.ui('smooth-caret-trail-glow');
  const gradient = f.ui('smooth-caret-trail-gradient');
  const css = f.ui('smooth-caret-style')?.textContent ?? '';
  assert.ok(caret && trail && core && glow && gradient);
  const caretStyle = caret.style as unknown as CSSStyleDeclaration;
  const trailStyle = trail.style as unknown as CSSStyleDeclaration;
  assert.equal(caretStyle.color, 'var(--aether-ui-accent, light-dark(#6482f6, #9ab7ff))');
  assert.match(css, /border-radius: 999px/);
  assert.match(css, /aether-smooth-caret-breathe 1\.1s ease-in-out 500ms infinite/);
  assert.match(css, /50% \{ opacity: \.08; \}/);
  assert.match(css, /background: CanvasText; box-shadow: none/);
  assert.equal(trail.localName, 'svg');
  assert.equal(trailStyle.display, 'none');
  const restingTransform = caret.style.transform;

  Object.assign(editor, { selectionStart: 10, selectionEnd: 10 });
  f.dispatch('input');
  assert.equal(f.frames.size, 1);
  assert.notEqual(caret.style.transform, restingTransform);
  assert.match(caret.style.transform ?? '', /^translate\([1-9]/);
  assert.equal(caretStyle.width, '2px');
  assert.equal(caret.style.height, '18px');
  assert.equal(caret.hasAttribute('data-settled'), false);
  assert.equal(trailStyle.display, '');
  assert.equal(gradient.getAttribute('gradientUnits'), 'userSpaceOnUse');
  assert.equal(core.getAttribute('fill'), `url(#${gradient.id})`);
  assert.equal(glow.getAttribute('filter'), `url(#${f.ui('smooth-caret-trail-filter')?.id})`);
  assert.equal(f.ui('smooth-caret-trail-blur')?.getAttribute('stdDeviation'), '2.6');
  const points = core.getAttribute('points');
  assert.ok(points);
  assert.equal(glow.getAttribute('points'), points);
  const stops = gradient.children;
  assert.deepEqual(
    stops.map((stop) => stop.getAttribute('offset')),
    ['0%', '42%', '76%', '100%'],
  );
  assert.ok(stops.every((stop) => stop.getAttribute('stop-color') === 'currentColor'));
  const opacity = Number(stops[0]?.getAttribute('stop-opacity'));
  assert.ok(opacity > 0);
  assert.deepEqual(
    stops.map((stop) => Number(stop.getAttribute('stop-opacity'))),
    [opacity, opacity * 0.42, opacity * 0.11, 0],
  );

  const x1 = gradient.getAttribute('x1');
  f.flushFrame(16);
  assert.notEqual(core.getAttribute('points'), points);
  assert.notEqual(gradient.getAttribute('x1'), x1);
  for (let time = 32; f.frames.size && time < 1500; time += 16) f.flushFrame(time);
  assert.equal(f.frames.size, 0);
  assert.equal(trailStyle.display, 'none');
  assert.equal(caret.hasAttribute('data-settled'), true);
  f.module.update({
    ...state,
    config: { ...DEFAULT_CONFIG, effects: { ...DEFAULT_CONFIG.effects, smoothCaretTrail: false } },
  });
  assert.equal(trail.isConnected, false);
  assert.equal(f.frames.size, 0);
});

test('springs stop on convergence and suspend immediately on hidden, blur, reduced motion or disable', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  editor.value = 'move to the next line\nhere';
  f.focus(editor);
  function move(offset: number) {
    Object.assign(editor, { selectionStart: offset, selectionEnd: offset });
    f.dispatch('input');
    assert.equal(f.frames.size, 1);
  }
  move(editor.value.length);
  const elementBlur = new Event('blur');
  Object.defineProperty(elementBlur, 'target', { value: editor });
  f.window.dispatchEvent(elementBlur);
  assert.equal(f.frames.size, 1);
  for (let time = 16; f.frames.size && time < 1500; time += 16) f.flushFrame(time);
  assert.equal(f.frames.size, 0);
  assert.ok(f.ui('smooth-caret')?.hasAttribute('data-settled'));
  f.dispatch('keyup');
  assert.equal(f.frames.size, 0);

  move(0);
  f.setHidden(true);
  f.assertRestored(editor);
  f.setHidden(false);
  move(1);
  f.setFocus(false);
  f.assertRestored(editor);
  f.setFocus(true);
  move(2);
  f.setReducedMotion(true);
  f.assertRestored(editor);
  f.setReducedMotion(false);
  move(3);
  f.module.update({
    ...state,
    config: { ...DEFAULT_CONFIG, effects: { ...DEFAULT_CONFIG.effects, smoothCaret: false } },
  });
  f.assertRestored(editor);
  f.dispatch('focusin');
  f.assertRestored(editor);
});

test('unmount clears observations, events, frames and owned DOM, including after an editor is removed', (t) => {
  const f = fixture(t);
  const editor = f.field('textarea');
  f.focus(editor);
  editor.remove();
  f.mutation({ type: 'childList', target: f.box, removedNodes: [editor] });
  f.deliver();
  f.assertRestored(editor);
  const next = f.field('textarea');
  f.focus(next);
  assert.ok(f.ui('smooth-caret'));
  f.module.unmount();
  f.assertRestored(next);
  assert.ok(f.observers.every((observer) => !observer.active));
  assert.ok(f.resizeObservers.every((observer) => !observer.target));
  f.setFocus(true);
  f.dispatch('focusin');
  f.assertRestored(next);
});

test('a shadow settings preview hosts its own overlay and applies live appearance settings', (t) => {
  const f = fixture(t);
  const mainEditor = f.field('textarea');
  f.focus(mainEditor);
  const mainGradient = f.ui('smooth-caret-trail-gradient');
  const mainFilter = f.ui('smooth-caret-trail-filter');
  assert.ok(mainGradient && mainFilter);
  f.dispatch('focusout', mainEditor);
  const host = f.doc.createElement('div');
  f.doc.body.append(host);
  const root = (host as StubNode & { attachShadow(): StubNode }).attachShadow();
  const wrap = f.doc.createElement('div');
  wrap.rect = rect(245, 180, 180, 100);
  Object.assign(wrap, { clientLeft: 0, clientTop: 1 });
  root.append(wrap);
  const field = f.field('textarea', wrap);
  field.rect = rect(259, 191, 140, 60);
  field.setAttribute('data-aether-smooth-caret-preview', '');
  const controller = createSmoothCaretController(f.document, {
    field: field as unknown as HTMLTextAreaElement,
    root: root as unknown as ShadowRoot,
  });
  t.after(controller.unmount);
  controller.update(DEFAULT_CONFIG.effects);
  field.focus();
  field.dispatchEvent(new Event('focusin'));
  const caret = root.querySelector('[data-aether-ui="smooth-caret"]');
  const clip = root.querySelector('[data-aether-ui="smooth-caret-clip"]');
  assert.ok(caret);
  assert.equal(clip?.parentNode, wrap);
  assert.equal(clip?.getAttribute('data-positioned'), 'relative');
  assert.equal(clip?.style.left, '14px');
  assert.equal(clip?.style.top, '10px');
  assert.equal(f.ui('smooth-caret'), null);
  assert.equal(field.hasAttribute(target), true);
  const previewGradient = root.querySelector('[data-aether-ui="smooth-caret-trail-gradient"]');
  const previewFilter = root.querySelector('[data-aether-ui="smooth-caret-trail-filter"]');
  assert.ok(previewGradient?.id && previewFilter?.id);
  assert.notEqual(previewGradient.id, mainGradient.id);
  assert.notEqual(previewFilter.id, mainFilter.id);
  controller.update({
    ...DEFAULT_CONFIG.effects,
    smoothCaretWidth: 4,
    smoothCaretColor: '#abcdef',
    smoothCaretTrail: false,
  });
  const style = caret.style as unknown as CSSStyleDeclaration;
  assert.equal(style.width, '4px');
  assert.equal(style.color, '#abcdef');
  assert.equal(root.querySelector('[data-aether-ui="smooth-caret-trail"]'), null);
  assert.equal(f.frames.size, 0);
  controller.unmount();
  assert.equal(field.hasAttribute(target), false);
  assert.equal(root.querySelector('[data-aether-ui="smooth-caret-style"]'), null);
  assert.equal(root.querySelector('[data-aether-ui="smooth-caret"]'), null);
});
