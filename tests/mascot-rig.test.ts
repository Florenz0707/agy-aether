import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createMascotRig } from '../src/injected/mascot-rig.ts';
import { DEFAULT_CONFIG, type MascotId } from '../src/shared/config.ts';
import { ACTIVITY_HOLD_MS, ACTIVITY_SLEEP_MS, type ActivityPhase } from '../src/shared/effects.ts';
import { getMascotSprite, MASCOT_LABELS, MASCOT_STATUS } from '../src/shared/mascot-sprites.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const phases = Object.keys(MASCOT_STATUS) as ActivityPhase[];
const positionKey = 'agy-aether:mascot-pos';
const resetEvent = 'aether:mascot-reset-position';
const spriteSelector = '[data-aether-ui="mascot-sprite"]';
const bubbleSelector = '[data-aether-ui="mascot-bubble"]';

function fixture(
  mascot: Partial<RendererState['config']['mascot']> = {},
  values = new Map<string, string>(),
) {
  const dom = rendererDom();
  Object.assign(dom.window, {
    getComputedStyle: () => ({ position: 'static' }),
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  dom.window.history.replaceState({}, '', '/c/one');
  const view = dom.doc.createElement('main');
  view.setAttribute('data-testid', 'conversation-view');
  const banner = dom.doc.createElement('div');
  banner.setAttribute('data-testid', 'agent-error-banner');
  const input = dom.doc.createElement('div');
  input.setAttribute('data-testid', 'agent-input-box');
  const composer = dom.doc.createElement('div');
  composer.className = 'surface-composer';
  const card = dom.doc.createElement('div');
  card.className = 'surface-composer-card';
  composer.append(card);
  input.append(composer);
  view.append(input);
  dom.doc.body.append(view);

  const activity = createActivitySignal(dom.document);
  const rig = createMascotRig(dom.document, activity);
  const state = (patch: typeof mascot): RendererState => ({
    config: { ...DEFAULT_CONFIG, mascot: { ...DEFAULT_CONFIG.mascot, ...mascot, ...patch } },
    assets: {},
  });
  rig.mount(state({}), { document: dom.document } as RendererContext);
  const sprites = () => composer.querySelectorAll(spriteSelector);
  function button(slot = 0) {
    const sprite = sprites()[slot];
    assert.ok(sprite);
    return sprite;
  }
  function canvas(slot = 0) {
    const node = button(slot).querySelector('canvas');
    assert.ok(node);
    return node;
  }
  function phase(phase: ActivityPhase) {
    if (phase === 'error') view.append(banner);
    else banner.remove();
    if (phase === 'idle') view.removeAttribute('data-status');
    else view.setAttribute('data-status', phase);
    dom.window.dispatchEvent(new Event('popstate'));
    if (phase !== 'idle') assert.equal(activity.getSnapshot().phase, phase);
  }

  return {
    ...dom,
    activity,
    rig,
    values,
    composer,
    card,
    phase,
    sprites,
    button,
    canvas,
    stage: () => composer.querySelector('[data-aether-ui="mascot-rig"]'),
    bubble: () => composer.querySelector(bubbleSelector),
    update: (patch: typeof mascot) => rig.update(state(patch)),
    resize(width: number) {
      composer.rect = { ...composer.rect, width, right: composer.rect.left + width };
      for (const observer of dom.resizeObservers) {
        if (observer.target) observer.callback();
      }
    },
    close() {
      rig.unmount();
      activity.dispose();
    },
  };
}

function style(node: ReturnType<ReturnType<typeof fixture>['canvas']>) {
  return (node as unknown as HTMLElement).style;
}

function pointer(
  button: ReturnType<ReturnType<typeof fixture>['button']>,
  type: string,
  x: number,
) {
  button.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x }));
}

function click(button: ReturnType<ReturnType<typeof fixture>['button']>) {
  button.dispatchEvent(Object.assign(new Event('click'), { detail: 1 }));
}

function mockCapture(button: ReturnType<ReturnType<typeof fixture>['button']>) {
  let capture: number | undefined;
  return Object.assign(button, {
    setPointerCapture: (id: number) => (capture = id),
    hasPointerCapture: (id: number) => capture === id,
    releasePointerCapture: () => (capture = undefined),
  });
}

function paintedPixels(phase: ActivityPhase, frame: number) {
  return getMascotSprite('crab').animations[phase].frames[frame]?.join('').replaceAll('.', '')
    .length;
}

test('four original mascots have distinct, full pixel grids and animated poses in all phases', () => {
  const silhouettes = new Set<string>();
  assert.deepEqual(Object.values(MASCOT_LABELS), ['螃蟹', '小猫', '小鲸鱼', '白龙']);
  for (const id of Object.keys(MASCOT_LABELS) as MascotId[]) {
    const { width, height, palette, animations } = getMascotSprite(id);
    assert.equal(height, 16);
    assert.ok(width >= 16 && width <= 20);
    silhouettes.add(animations.idle.frames[0]?.join('').replace(/[^.]/g, '#') ?? '');
    for (const phase of phases) {
      const { frameMs, frames } = animations[phase];
      assert.ok(MASCOT_STATUS[phase].length > 0);
      assert.ok(new Set(frames.map((frame) => frame.join(''))).size > 1);
      if (phase === 'idle') assert.equal(frameMs, 700);
      else if (phase === 'sleeping') assert.equal(frameMs, 1200);
      else assert.ok(frameMs >= 240 && frameMs <= 360);
      for (const frame of frames) {
        assert.equal(frame.length, height);
        assert.ok(frame.join('').includes('#'));
        for (const row of frame) {
          assert.equal(row.length, width);
          for (const pixel of row)
            if (pixel !== '.') assert.match(palette[pixel] ?? '', /^#[\da-f]{6}$/i);
        }
      }
    }
  }
  assert.equal(silhouettes.size, 4);
});

test('off, single and dual modes mount to the composer shell and dock inside narrow composers', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture({ mode: 'off' });
  t.after(f.close);
  assert.equal(f.stage(), null);
  assert.equal(f.resizeObservers.length, 0);

  f.update({ mode: 'single', primary: 'whale' });
  assert.equal(f.stage()?.parentElement, f.composer);
  assert.equal(f.card.querySelector(spriteSelector), null);
  assert.equal(f.sprites().length, 1);
  assert.equal(f.button().getAttribute('aria-label'), '小鲸鱼');
  assert.equal(f.canvas().width, 18);
  assert.equal(f.canvas().height, 16);
  assert.equal(style(f.canvas()).width, '36px');
  assert.equal(style(f.canvas()).height, '32px');
  assert.equal(style(f.canvas()).imageRendering, 'pixelated');
  const css = f.doc.querySelector('[data-aether-ui="mascot-rig-style"]')?.textContent ?? '';
  assert.match(css, /bottom: 100%;[^}]*pointer-events: none/s);
  assert.match(
    css,
    /html\[data-aether-telemetry-open\] \[data-aether-ui="mascot-rig"\] \{ z-index: 0 !important; \}/,
  );

  f.update({ mode: 'dual', primary: 'crab', secondary: 'dragon' });
  assert.equal(f.sprites().length, 2);
  for (const width of [400, 100, 80, 48]) {
    f.resize(width);
    const leftCenter = (Number.parseFloat(style(f.button(0)).left) * width) / 100;
    const rightCenter = (Number.parseFloat(style(f.button(1)).left) * width) / 100;
    const halfWidth = Number.parseFloat(style(f.canvas()).width) / 2;
    assert.equal(f.stage()?.hidden, false);
    assert.ok(leftCenter < width / 2 && rightCenter > width / 2);
    assert.ok(leftCenter >= halfWidth && rightCenter + halfWidth <= width);
    assert.ok(rightCenter - leftCenter + 1e-9 >= 2 * halfWidth);
  }

  const old = f.canvas();
  const draws = old.canvasContext.clears;
  f.update({ mode: 'off' });
  assert.equal(f.stage(), null);
  assert.equal(f.doc.querySelector('[data-aether-ui="mascot-rig-style"]'), null);
  assert.equal(f.composer.getAttribute('data-aether-mascot-anchor'), null);
  assert.equal(
    f.resizeObservers.every((observer) => !observer.target),
    true,
  );
  t.mock.timers.tick(5_000);
  assert.equal(old.canvasContext.clears, draws);
});

test('activity phases use their own cadence and the real signal sleeps after 45s of idle', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const ctx = f.canvas().canvasContext;
  assert.equal(ctx.marks, paintedPixels('idle', 0));
  for (const phase of [
    'thinking',
    'tool_running',
    'waiting_approval',
    'streaming',
    'completed',
    'error',
  ] as const) {
    const before = ctx.marks;
    f.phase(phase);
    assert.equal(ctx.marks - before, paintedPixels(phase, 0));
    const frameMs = getMascotSprite('crab').animations[phase].frameMs;
    const draws = ctx.clears;
    t.mock.timers.tick(frameMs - 1);
    assert.equal(ctx.clears, draws);
    const frame0 = ctx.marks;
    t.mock.timers.tick(1);
    assert.equal(ctx.clears, draws + 1);
    assert.equal(ctx.marks - frame0, paintedPixels(phase, 1));
  }

  f.phase('idle');
  t.mock.timers.tick(ACTIVITY_HOLD_MS - getMascotSprite('crab').animations.error.frameMs);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
  t.mock.timers.tick(ACTIVITY_SLEEP_MS - 1);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
  t.mock.timers.tick(1);
  assert.equal(f.activity.getSnapshot().phase, 'sleeping');
  const draws = ctx.clears;
  t.mock.timers.tick(1199);
  assert.equal(ctx.clears, draws);
  const frame0 = ctx.marks;
  t.mock.timers.tick(1);
  assert.equal(ctx.clears, draws + 1);
  assert.equal(ctx.marks - frame0, paintedPixels('sleeping', 1));
  assert.equal(f.frames.size, 0);
});

test('click bounces and shows a text-only status bubble for 1.8s', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.phase('waiting_approval');
  const cancel = t.mock.fn();
  const animate = t.mock.fn(() => ({ cancel }));
  Object.assign(f.canvas(), { animate });
  click(f.button());
  assert.equal(animate.mock.callCount(), 1);
  assert.equal(f.bubble()?.textContent, '等你确认～');
  assert.equal(f.bubble()?.childElementCount, 0);
  assert.equal(f.bubble()?.getAttribute('data-aether-fade'), '');
  t.mock.timers.tick(1799);
  assert.ok(f.bubble());
  t.mock.timers.tick(1);
  assert.equal(f.bubble(), null);
  assert.equal(cancel.mock.callCount(), 1);

  click(f.button());
  f.setFocus(false);
  assert.equal(f.bubble(), null);
  assert.equal(cancel.mock.callCount(), 2);
  f.setFocus(true);
  f.setReducedMotion(true);
  click(f.button());
  assert.ok(f.bubble());
  assert.equal(f.bubble()?.getAttribute('data-aether-fade'), null);
  assert.equal(animate.mock.callCount(), 2);
  f.update({ interactive: false });
  assert.equal(f.bubble(), null);
  assert.equal(f.button().tag, 'span');
});

test('drag clamps and persists ratios, cancellation rolls back, and all reset paths restore defaults', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  let button = mockCapture(f.button());
  assert.equal(style(button).left, '50%');
  pointer(button, 'pointerdown', 200);
  pointer(button, 'pointermove', 10_000);
  assert.equal(f.values.size, 0);
  pointer(button, 'pointerup', 10_000);
  assert.equal(button.hasPointerCapture(1), false);
  assert.deepEqual(JSON.parse(f.values.get(positionKey) ?? 'null'), [0.95, null]);
  click(button);
  assert.equal(f.bubble(), null);

  f.update({ mode: 'off' });
  f.update({ mode: 'single' });
  button = mockCapture(f.button());
  const persisted = style(button).left;
  assert.ok(Number.parseFloat(persisted) > 85);
  pointer(button, 'pointerdown', 350);
  pointer(button, 'pointermove', -10_000);
  assert.ok(Number.parseFloat(style(button).left) < 15);
  pointer(button, 'pointercancel', -10_000);
  assert.equal(style(button).left, persisted);

  pointer(button, 'pointerdown', 350);
  pointer(button, 'pointermove', -10_000);
  pointer(button, 'pointerup', -10_000);
  assert.deepEqual(JSON.parse(f.values.get(positionKey) ?? 'null'), [0.05, null]);
  button.dispatchEvent(new Event('dblclick'));
  assert.equal(f.values.size, 0);
  assert.equal(style(button).left, '50%');
  for (const target of [f.doc, f.window]) {
    pointer(button, 'pointerdown', 200);
    pointer(button, 'pointermove', 310);
    pointer(button, 'pointerup', 310);
    assert.notEqual(style(button).left, '50%');
    target.dispatchEvent(new Event(resetEvent));
    assert.equal(f.values.size, 0);
    assert.equal(style(button).left, '50%');
  }
});

test('dragging a dual mascot against the other keeps both visible and separated after remount', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture({ mode: 'dual', primary: 'crab', secondary: 'dragon' });
  t.after(f.close);
  f.resize(100);
  const button = mockCapture(f.button(0));
  pointer(button, 'pointerdown', 25);
  pointer(button, 'pointermove', 74);
  const centers = f.sprites().map((sprite) => Number.parseFloat(style(sprite).left));
  assert.ok(Math.abs((centers[0] ?? 0) - (centers[1] ?? 0)) >= 40 - 1e-9);
  pointer(button, 'pointerup', 74);
  assert.ok(f.values.has(positionKey));
  f.update({ mode: 'off' });
  f.update({ mode: 'dual' });
  assert.deepEqual(
    f.sprites().map((sprite) => Number.parseFloat(style(sprite).left)),
    centers,
  );
});

test('hidden and blur freeze immediately, reduced motion uses a static frame zero', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const ctx = f.canvas().canvasContext;
  f.phase('streaming');
  t.mock.timers.tick(280);
  let draws = ctx.clears;
  for (const suspend of [f.setHidden, (paused: boolean) => f.setFocus(!paused)]) {
    suspend(true);
    t.mock.timers.tick(5_000);
    assert.equal(ctx.clears, draws);
    suspend(false);
    t.mock.timers.tick(280);
    assert.equal(ctx.clears, ++draws);
  }
  f.setHidden(true);
  f.phase('thinking');
  t.mock.timers.tick(5_000);
  assert.equal(ctx.clears, draws);
  f.setHidden(false);
  assert.equal(ctx.clears, ++draws);
  t.mock.timers.tick(360);
  assert.equal(ctx.clears, ++draws);
  const before = ctx.marks;
  f.setReducedMotion(true);
  assert.equal(ctx.marks - before, paintedPixels('thinking', 0));
  t.mock.timers.tick(5_000);
  assert.equal(ctx.clears, ++draws);
  f.phase('tool_running');
  t.mock.timers.tick(5_000);
  assert.equal(ctx.clears, ++draws);
  f.setReducedMotion(false);
  t.mock.timers.tick(240);
  assert.equal(ctx.clears, ++draws);
  assert.equal(f.frames.size, 0);
});

test('unmount cancels drag, timers and effects and removes every owned node and listener', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture({}, new Map([[positionKey, 'invalid JSON']]));
  t.after(f.close);
  const old = mockCapture(f.button());
  assert.equal(style(old).left, '50%');
  const canvas = f.canvas();
  const cancel = t.mock.fn();
  Object.assign(canvas, { animate: () => ({ cancel }) });
  click(old);
  pointer(old, 'pointerdown', 200);
  const draws = canvas.canvasContext.clears;
  f.rig.unmount();
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(old.hasPointerCapture(1), false);
  assert.equal(f.doc.querySelectorAll('[data-aether-ui]').length, 0);
  assert.equal(f.composer.attributes.size, 0);
  assert.equal(
    f.resizeObservers.every((observer) => !observer.target),
    true,
  );

  f.window.dispatchEvent(new Event(resetEvent));
  f.doc.dispatchEvent(new Event(resetEvent));
  old.dispatchEvent(new Event('dblclick'));
  click(old);
  f.phase('thinking');
  t.mock.timers.tick(10_000);
  assert.equal(f.values.get(positionKey), 'invalid JSON');
  assert.equal(canvas.canvasContext.clears, draws);
  assert.equal(f.doc.querySelectorAll('[data-aether-ui]').length, 0);
});
