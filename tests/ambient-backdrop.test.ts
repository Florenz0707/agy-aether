import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import { createAmbientBackdrop } from '../src/injected/ambient-backdrop.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function fixture() {
  const dom = rendererDom();
  Object.assign(dom.window, { getComputedStyle: () => ({ color: '#6073b0' }) });
  dom.window.history.replaceState({}, '', '/?project=1234');
  const home = dom.doc.createElement('div');
  home.setAttribute('data-testid', 'overview-panel-host');
  const pane = dom.doc.createElement('div');
  pane.className = 'flex-1 min-w-0 h-full';
  home.append(pane);
  dom.doc.body.append(home);
  const activity = createActivitySignal(dom.document);
  const module = createAmbientBackdrop(dom.document, activity);
  const mount = (effects: Partial<RendererState['config']['effects']> = {}) => {
    const state = {
      config: { ...DEFAULT_CONFIG, effects: { ...DEFAULT_CONFIG.effects, ...effects } },
      assets: {},
    };
    module.mount(state, { document: dom.document } as RendererContext);
    return state;
  };
  return {
    ...dom,
    activity,
    module,
    home,
    pane,
    mount,
    glow: () => dom.doc.querySelector('[data-aether-ui="ambient-glow"]'),
    canvas: () => dom.doc.querySelector('[data-aether-ui="ambient-ripple"]'),
    pointer(target = pane, type: 'pointermove' | 'pointerdown' = 'pointerdown') {
      assert.equal(dom.pointer(target, type).defaultPrevented, false);
    },
    close() {
      module.unmount();
      activity.dispose();
    },
  };
}

test('switches from the configured Home backdrop to the conversation ripple and cleans up on disable', (t) => {
  const f = fixture();
  t.after(f.close);
  const state = f.mount();
  assert.ok(f.activity.getSnapshot().isHome);
  assert.equal(f.activity.getSnapshot().surface, f.home);
  assert.equal(f.glow()?.parentNode, f.home);
  assert.match(f.glow()?.style.cssText ?? '', /z-index:-1/);
  assert.match(f.glow()?.style.cssText ?? '', /pointer-events:none/);
  assert.equal(f.home.getAttribute('data-aether-ambient-surface'), '');
  assert.ok(f.doc.querySelector('[data-aether-ui="ambient-backdrop"]'));
  assert.equal(f.glow()?.style.background.match(/radial-gradient/g)?.length, 2);
  assert.match(f.glow()?.style.background ?? '', /light-dark\(/);
  assert.equal(Number(f.glow()?.style.opacity), 0.7 * 0.36);
  assert.equal(f.canvas()?.parentNode, f.home);
  assert.equal(f.canvas()?.width, 800);
  assert.equal(f.canvas()?.height, 600);
  assert.equal(f.canvas()?.canvasContext.ratio, 2);
  assert.equal(f.frames.size, 0);
  assert.equal(f.resizeObservers.filter(({ target }) => target).length, 1);
  f.home.rect = { left: 0, top: 0, right: 240, bottom: 100, width: 240, height: 100 };
  f.resizeObservers[0]?.callback();
  assert.equal(f.canvas()?.width, 480);

  f.window.history.pushState({}, '', '/c/current');
  const conversation = f.doc.createElement('div');
  conversation.setAttribute('data-testid', 'conversation-view');
  f.pane.append(conversation);
  const content = f.doc.createElement('div');
  conversation.append(content);
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.activity.getSnapshot().isHome, false);
  assert.equal(f.glow(), null);
  assert.equal(f.canvas()?.parentNode, conversation);
  f.pointer(content, 'pointermove');
  assert.equal(f.frames.size, 1);
  f.flushFrame(80);
  const glyphs = f.canvas()?.canvasContext.glyphs ?? [];
  assert.ok(glyphs.some(({ alpha }) => alpha > 0.17));
  assert.ok(new Set(glyphs.map(({ glyph }) => glyph)).size > 1);
  assert.ok(glyphs.every(({ glyph }) => /^[·∙∘+×✦]$/.test(glyph)));

  f.module.update({
    ...state,
    config: { ...state.config, effects: { ...state.config.effects, convRipple: 'off' } },
  });
  assert.equal(f.canvas(), null);
  assert.equal(f.frames.size, 0);
  assert.equal(
    f.resizeObservers.some(({ target }) => !!target),
    false,
  );
  f.pointer(content);
  assert.equal(f.frames.size, 0);

  conversation.remove();
  f.window.history.pushState({}, '', '/');
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.activity.getSnapshot().isHome, true);
  assert.equal(f.activity.getSnapshot().surface, f.home);
  assert.equal(f.glow()?.parentNode, f.home);
});

test('falls back to rectangles when the canvas context has no fillText', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const context = f.canvas()?.canvasContext;
  assert.ok(context);
  Reflect.deleteProperty(context, 'fillText');
  f.pointer();
  f.flushFrame(80);
  assert.ok(context.marks > 0);
  assert.equal(context.glyphs.length, 0);
});

test('ripples stop at zero and suspension removes listeners and cancels queued frames immediately', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const canvas = f.canvas();
  assert.ok(canvas);
  for (const className of ['xterm', 'monaco-editor']) {
    const editor = f.doc.createElement('div');
    editor.className = className;
    const child = f.doc.createElement('span');
    editor.append(child);
    f.pane.append(editor);
    f.pointer(child, 'pointermove');
    f.pointer(child);
  }
  const injected = f.doc.createElement('button');
  injected.setAttribute('data-aether-ui', 'other-module');
  f.pane.append(injected);
  f.pointer(injected);
  assert.equal(f.frames.size, 0);
  f.pointer(f.pane, 'pointermove');
  f.setTime(25);
  f.pointer(f.pane, 'pointermove');
  assert.equal(f.frames.size, 1);
  f.flushFrame(80);
  assert.ok(canvas.canvasContext.glyphs.some(({ alpha }) => alpha > 0.28));
  assert.equal(canvas.canvasContext.marks, 0);
  assert.equal(
    canvas.canvasContext.font,
    '500 11px ui-monospace, SFMono-Regular, Menlo, monospace',
  );
  assert.equal(canvas.canvasContext.textAlign, 'center');
  assert.equal(canvas.canvasContext.textBaseline, 'middle');
  f.flushFrame(3000);
  assert.equal(f.frames.size, 0);
  assert.equal(canvas.canvasContext.clears, 2);

  f.pointer();
  f.setHidden(true);
  assert.equal(f.frames.size, 0);
  assert.equal(f.canvas(), null);
  assert.ok(f.glow());
  f.pointer();
  assert.equal(f.frames.size, 0);
  f.setHidden(false);

  f.pointer();
  f.setFocus(false);
  assert.equal(f.canvas(), null);
  assert.equal(f.frames.size, 0);
  f.setFocus(true);
  assert.ok(f.canvas());

  f.pointer();
  f.setReducedMotion(true);
  assert.equal(f.canvas(), null);
  assert.equal(f.frames.size, 0);
  f.setReducedMotion(false);
  f.pointer();
  assert.equal(f.frames.size, 1);
  f.module.unmount();
  assert.equal(f.home.getAttribute('data-aether-ambient-surface'), null);
  assert.equal(f.doc.querySelector('[data-aether-ui="ambient-backdrop"]'), null);
  assert.equal(f.glow(), null);
  assert.equal(f.canvas(), null);
  assert.equal(f.frames.size, 0);
  assert.equal(
    f.resizeObservers.some(({ target }) => !!target),
    false,
  );
  f.pointer();
  assert.equal(f.frames.size, 0);
});
