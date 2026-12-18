import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import { createAmbientBackdrop } from '../src/injected/ambient-backdrop.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { ACTIVITY_SLEEP_MS } from '../src/shared/effects.ts';
import { rendererDom } from './renderer-dom-stub.ts';

function fixture() {
  const dom = rendererDom();
  Object.assign(dom.window, { getComputedStyle: () => ({ color: 'rgb(0, 0, 0)' }) });
  dom.window.history.replaceState({}, '', '/?project=1234');
  const home = dom.doc.createElement('div');
  home.setAttribute('data-testid', 'overview-panel-host');
  const pane = dom.doc.createElement('div');
  pane.className = 'flex-1 min-w-0 h-full';
  pane.style.background = 'var(--background)';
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
    pointer(target = pane, type: 'pointermove' | 'pointerdown' = 'pointerdown', x = 100, y = 110) {
      assert.equal(dom.pointer(target, type, x, y).defaultPrevented, false);
    },
    close() {
      module.unmount();
      activity.dispose();
    },
  };
}

test('switches from Home to the conversation backdrop and cleans up when both conversation effects are disabled', (t) => {
  const f = fixture();
  t.after(f.close);
  f.window.history.replaceState({}, '', 'file:///Applications/Antigravity.app/index.html');
  const state = f.mount();
  assert.ok(f.activity.getSnapshot().isHome);
  assert.equal(f.activity.getSnapshot().surface, f.home);
  assert.equal(f.glow()?.parentNode, f.doc.body);
  assert.match(f.glow()?.style.cssText ?? '', /z-index:9990;/);
  assert.match(f.glow()?.style.cssText ?? '', /pointer-events:none/);
  assert.equal(f.home.getAttribute('data-aether-ambient-surface'), null);
  assert.equal(f.glow()?.getAttribute('data-theme'), 'light');
  const css = f.doc.querySelector('[data-aether-ui="ambient-backdrop"]')?.textContent ?? '';
  assert.equal(css.match(/radial-gradient/g)?.length, 3);
  assert.equal(css.match(/light-dark\(/g)?.length, 3);
  assert.match(css, /animation-play-state: paused/);
  assert.match(css, /data-theme="light".*mix-blend-mode: multiply/);
  assert.match(css, /data-theme="dark".*mix-blend-mode: screen/);
  assert.deepEqual(
    f.glow()?.children.map((orb) => orb.getAttribute('data-orb')),
    ['indigo', 'cyan', 'lavender'],
  );
  assert.equal(f.glow()?.getAttribute('data-drifting'), '');
  assert.equal(Number(f.glow()?.style.opacity), 0.7 * 0.85);
  assert.equal(f.canvas()?.parentNode, f.doc.body);
  assert.match(f.canvas()?.style.cssText ?? '', /position:fixed;pointer-events:none;.*z-index:36;/);
  assert.equal(f.canvas()?.width, 800);
  assert.equal(f.canvas()?.height, 600);
  assert.equal(f.canvas()?.canvasContext.ratio, 2);
  assert.equal(f.frames.size, 0);
  assert.equal(f.resizeObservers.filter(({ target }) => target).length, 1);
  f.home.rect = { left: 160, top: 30, right: 400, bottom: 130, width: 240, height: 100 };
  f.resizeObservers[0]?.callback();
  assert.equal(f.canvas()?.width, 480);
  assert.equal(f.glow()?.style.left, '160px');
  assert.equal(f.canvas()?.style.top, '30px');

  f.window.history.pushState({}, '', '/c/current');
  const conversation = f.doc.createElement('div');
  conversation.setAttribute('data-testid', 'conversation-view');
  f.pane.append(conversation);
  const content = f.doc.createElement('div');
  conversation.append(content);
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.activity.getSnapshot().isHome, false);
  const sidebar = f.doc.createElement('aside');
  sidebar.rect = { left: 0, top: 0, right: 180, bottom: 300, width: 180, height: 300 };
  f.doc.body.append(sidebar);
  f.resizeObservers.at(-1)?.callback();
  assert.equal(f.glow()?.parentNode, f.doc.body);
  assert.equal(f.glow()?.style.left, '180px');
  assert.equal(f.glow()?.getAttribute('data-theme'), 'light');
  assert.equal(Number(f.glow()?.style.opacity), 0.7 * 0.85);
  assert.equal(f.canvas()?.parentNode, f.doc.body);
  f.setFocus(false);
  assert.equal(f.glow()?.getAttribute('data-drifting'), null);
  f.setFocus(true);
  assert.equal(f.glow()?.getAttribute('data-drifting'), '');
  sidebar.remove();
  f.resizeObservers.at(-1)?.callback();
  f.pointer(content, 'pointermove');
  assert.equal(f.frames.size, 1);
  f.flushFrame(80);
  const glyphs = f.canvas()?.canvasContext.glyphs ?? [];
  assert.ok(glyphs.some(({ alpha }) => alpha > 0.17));
  assert.ok(new Set(glyphs.map(({ glyph }) => glyph)).size > 1);
  assert.ok(glyphs.every(({ glyph }) => /^[·∙∘+×✦]$/.test(glyph)));

  f.module.update({
    ...state,
    config: {
      ...state.config,
      effects: { ...state.config.effects, convGlow: false, convRipple: 'off' },
    },
  });
  assert.equal(f.glow(), null);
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
  assert.equal(f.glow()?.parentNode, f.doc.body);
});

test('keeps the glow behind modal-blocked Home and Chat, preserving sidebar bounds and pausing ripples', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.home.id = 'root';
  const sidebar = f.doc.createElement('aside');
  sidebar.rect = { left: 0, top: 0, right: 180, bottom: 300, width: 180, height: 300 };
  f.home.append(sidebar);
  const state = f.mount({ homeGlow: true, convGlow: false });
  assert.ok(f.glow());
  assert.ok(f.canvas());
  f.pointer(f.pane, 'pointerdown', 200);
  assert.equal(f.frames.size, 1);

  f.home.setAttribute('inert', '');
  f.mutation({ type: 'attributes', target: f.home, attributeName: 'inert' });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().surface, null);
  assert.equal(f.glow()?.style.left, '180px');
  assert.equal(f.canvas(), null);
  assert.equal(f.frames.size, 0);

  f.home.removeAttribute('inert');
  f.pane.setAttribute('data-testid', 'conversation-view');
  f.window.history.pushState({}, '', '/c/current');
  f.module.update({
    ...state,
    config: {
      ...state.config,
      effects: { ...state.config.effects, homeGlow: false, convGlow: true },
    },
  });
  f.window.dispatchEvent(new Event('popstate'));
  assert.ok(f.canvas());
  f.home.setAttribute('aria-hidden', 'true');
  f.mutation({ type: 'attributes', target: f.home, attributeName: 'aria-hidden' });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(f.activity.getSnapshot().surface, null);
  assert.equal(f.glow()?.style.left, '180px');
  assert.equal(f.canvas(), null);
  sidebar.setAttribute('aria-hidden', 'true');
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(f.glow()?.style.left, '0px');
  f.setHidden(true);
  assert.equal(f.glow()?.getAttribute('data-drifting'), null);
  f.setHidden(false);
  f.setReducedMotion(true);
  assert.equal(f.glow()?.getAttribute('data-drifting'), null);
});

test('shows a glow without ripples on native settings and removes all layers when disabled', (t) => {
  const f = fixture();
  t.after(f.close);
  f.window.history.replaceState({}, '', '/settings');
  f.window.dispatchEvent(new Event('popstate'));
  const state = f.mount({ homeGlow: false, convGlow: true });
  assert.equal(f.activity.getSnapshot().surface, null);
  assert.ok(Number(f.glow()?.style.opacity) > 0);
  assert.equal(f.canvas(), null);

  f.module.update({
    ...state,
    config: { ...state.config, effects: { ...state.config.effects, convGlow: false } },
  });
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.equal(f.frames.size, 0);
  assert.ok(f.resizeObservers.every(({ target }) => target === null));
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

test('applies the trigger mode and requires both movement thresholds in the backdrop', (t) => {
  const f = fixture();
  t.after(f.close);
  const register = t.mock.method(f.doc, 'addEventListener');
  const remove = t.mock.method(f.doc, 'removeEventListener');
  const state = f.mount({ rippleTrigger: 'click-only' });
  assert.deepEqual(
    register.mock.calls.map(({ arguments: [name] }) => name),
    ['pointerdown'],
  );
  f.pointer(f.pane, 'pointermove');
  assert.equal(f.frames.size, 0);
  f.pointer();
  assert.equal(f.frames.size, 1);
  f.flushFrame(1500);
  assert.equal(f.frames.size, 0);

  f.module.update({
    ...state,
    config: {
      ...state.config,
      effects: { ...state.config.effects, rippleTrigger: 'click-and-move' },
    },
  });
  f.pointer(f.pane, 'pointermove');
  assert.equal(f.frames.size, 1);
  f.setTime(1679);
  f.pointer(f.pane, 'pointermove', 200, 110);
  f.setTime(1680);
  f.pointer(f.pane, 'pointermove', 131, 110);
  f.flushFrame(3000);
  assert.equal(f.frames.size, 0);
  f.pointer(f.pane, 'pointermove', 132, 110);
  assert.equal(f.frames.size, 1);
  assert.deepEqual(
    register.mock.calls.map(({ arguments: [name] }) => name),
    ['pointerdown', 'pointermove'],
  );
  f.module.update(state);
  assert.ok(
    remove.mock.calls.some(
      ({ arguments: [name, , options] }) =>
        name === 'pointermove' && typeof options === 'object' && options.capture,
    ),
  );
  f.flushFrame(4500);
  f.pointer(f.pane, 'pointermove', 200, 110);
  assert.equal(f.frames.size, 0);
});

test('captures pointer events across the document and trims full-width layers at the sidebar', (t) => {
  const f = fixture();
  t.after(f.close);
  const sidebar = f.doc.createElement('aside');
  sidebar.rect = { left: 0, top: 0, right: 180, bottom: 300, width: 180, height: 300 };
  const hidden = f.doc.createElement('aside');
  hidden.hidden = true;
  hidden.rect = { ...sidebar.rect, right: 250, width: 250 };
  f.home.removeAttribute('data-testid');
  f.home.id = 'root';
  f.pane.setAttribute('data-testid', 'agent-input-box');
  f.home.append(sidebar, hidden);
  const portal = f.doc.createElement('div');
  f.doc.body.append(portal);
  const add = t.mock.method(f.doc, 'addEventListener');
  const remove = t.mock.method(f.doc, 'removeEventListener');
  f.mount();
  assert.equal(f.activity.getSnapshot().surface, f.home);
  assert.equal(f.activity.getSnapshot().isHome, true);
  const registrations = add.mock.calls.map(({ arguments: args }) => args);
  assert.deepEqual(
    registrations.map(([name, , options]) => [name, options]),
    [
      ['pointerdown', { capture: true, passive: true }],
      ['pointermove', { capture: true, passive: true }],
    ],
  );
  assert.equal(f.glow()?.style.left, '180px');
  assert.equal(f.canvas()?.style.left, '180px');
  assert.equal(f.canvas()?.width, 440);
  f.pointer(portal, 'pointerdown', 179, 110);
  f.pointer(portal, 'pointermove', 400, 110);
  assert.equal(f.frames.size, 0);

  portal.addEventListener('pointerdown', (event) => event.stopPropagation());
  const event = Object.assign(new Event('pointerdown', { bubbles: true }), {
    clientX: 200,
    clientY: 110,
  });
  Object.defineProperty(event, 'target', { value: portal });
  // The stub does not dispatch DOM capture, so run that phase before the target stops bubbling.
  f.doc.dispatchEvent(event);
  portal.dispatchEvent(event);
  assert.equal(f.frames.size, 1);
  f.flushFrame(1500);
  f.pointer(portal, 'pointermove', 200, 110);
  assert.equal(f.frames.size, 1);

  f.module.unmount();
  assert.deepEqual(remove.mock.calls.map(({ arguments: args }) => args).reverse(), registrations);
  f.doc.dispatchEvent(event);
  f.pointer(portal, 'pointermove', 300, 110);
  assert.equal(f.frames.size, 0);
  assert.equal(f.canvas(), null);
  assert.equal(f.glow(), null);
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
  assert.equal(f.glow()?.getAttribute('data-drifting'), null);
  f.pointer();
  assert.equal(f.frames.size, 0);
  f.setHidden(false);
  assert.equal(f.glow()?.getAttribute('data-drifting'), '');

  f.pointer();
  f.setFocus(false);
  assert.equal(f.glow()?.getAttribute('data-drifting'), null);
  assert.equal(f.canvas(), null);
  assert.equal(f.frames.size, 0);
  f.setFocus(true);
  assert.ok(f.canvas());

  f.pointer();
  f.setReducedMotion(true);
  assert.equal(f.glow()?.getAttribute('data-drifting'), null);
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

test('scales the aurora smoothly and shifts fading ripples from indigo toward cyan', (t) => {
  const f = fixture();
  t.after(f.close);
  const state = f.mount({ ambientIntensity: 100 });
  const glow = f.glow();
  assert.equal(glow?.style.opacity, '0.85');
  f.module.update({
    ...state,
    config: { ...state.config, effects: { ...state.config.effects, ambientIntensity: 25 } },
  });
  assert.equal(f.glow(), glow);
  assert.equal(glow?.style.opacity, '0.2125');

  Object.assign(f.window, { getComputedStyle: () => ({ color: 'rgb(255, 255, 255)' }) });
  f.home.className = 'dark';
  f.mutation({ type: 'attributes', target: f.home, attributeName: 'class' });
  f.deliver();
  assert.equal(glow?.getAttribute('data-theme'), 'dark');
  assert.equal(glow?.style.opacity, '0.18');
  const context = f.canvas()?.canvasContext;
  assert.ok(context);
  f.pointer();
  f.flushFrame(40);
  const earlyColor = context.fillStyle;
  const earlyAlpha = Math.max(...context.glyphs.map(({ alpha }) => alpha));
  assert.match(earlyColor, /^hsla\(22\d, 80%/);
  context.glyphs.length = 0;
  f.flushFrame(650);
  assert.match(context.fillStyle, /^hsla\(19\d, 80%/);
  assert.ok(context.glyphs.length);
  assert.ok(Math.max(...context.glyphs.map(({ alpha }) => alpha)) < earlyAlpha);
  f.flushFrame(1500);
  assert.equal(f.frames.size, 0);

  f.module.update({
    ...state,
    config: { ...state.config, effects: { ...state.config.effects, ambientIntensity: 0 } },
  });
  assert.equal(f.glow(), null);
  assert.ok(f.canvas());
});

test('pauses the Home aurora after the idle timeout and keeps only the static layer', (t) => {
  const now = t.mock.method(Date, 'now', () => 1_000);
  const f = fixture();
  t.after(f.close);
  f.mount();
  const glow = f.glow();
  assert.equal(glow?.getAttribute('data-drifting'), '');
  f.pointer();
  assert.equal(f.frames.size, 1);
  now.mock.mockImplementation(() => 1_000 + ACTIVITY_SLEEP_MS);
  f.window.dispatchEvent(new Event('popstate'));
  assert.equal(f.activity.getSnapshot().phase, 'sleeping');
  assert.equal(f.glow(), glow);
  assert.equal(glow?.getAttribute('data-drifting'), null);
  assert.equal(f.frames.size, 0);
});

test('secondary pointer presses do not create a ripple but synthetic and primary presses do', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount({ rippleTrigger: 'click-only' });
  for (const button of [2, 1, 0]) {
    const event = Object.assign(new Event('pointerdown', { bubbles: true }), {
      button,
      clientX: 100,
      clientY: 110,
    });
    Object.defineProperty(event, 'target', { value: f.pane });
    f.doc.dispatchEvent(event);
    assert.equal(f.frames.size, button === 0 ? 1 : 0);
  }
  f.flushFrame(1500);
  assert.equal(f.frames.size, 0);
  f.pointer();
  assert.equal(f.frames.size, 1);
});
