import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createMascotRig } from '../src/injected/mascot-rig.ts';
import { DEFAULT_CONFIG, type BuiltinMascotId } from '../src/shared/config.ts';
import {
  ACTIVITY_HOLD_MS,
  ACTIVITY_SLEEP_MS,
  ACTIVITY_TYPING_HOLD_MS,
  type ActivityPhase,
} from '../src/shared/effects.ts';
import type { LoadedMascotPack, MascotPacksSnapshot } from '../src/shared/mascot-pack.ts';
import { getMascotSprite, MASCOT_LABELS } from '../src/shared/mascot-sprites.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const phases = [
  'idle',
  'typing',
  'thinking',
  'tool_running',
  'waiting_approval',
  'streaming',
  'completed',
  'resting',
  'error',
  'sleeping',
] as const satisfies readonly ActivityPhase[];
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
  let packs: MascotPacksSnapshot | undefined;
  const state = (patch: typeof mascot): RendererState => ({
    config: {
      ...DEFAULT_CONFIG,
      mascot: { ...DEFAULT_CONFIG.mascot, patrol: false, ...mascot, ...patch },
    },
    ...(packs ? { mascots: packs } : {}),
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
    input,
    phase,
    sprites,
    button,
    canvas,
    stage: () => composer.querySelector('[data-aether-ui="mascot-rig"]'),
    bubble: () => composer.querySelector(bubbleSelector),
    emotes: () => composer.querySelectorAll('[data-aether-ui="mascot-emote"]'),
    update: (patch: typeof mascot) => rig.update(state(patch)),
    setPacks(next: LoadedMascotPack[]) {
      packs = { dir: '/mascots', packs: next, errors: [] };
      rig.update(state({}));
    },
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

function assertMovementFacing(
  f: ReturnType<typeof fixture>,
  previousX: number,
  artFacing: 1 | -1,
  slot = 0,
) {
  const nextX = Number.parseFloat(style(f.button(slot)).left);
  if (nextX === previousX) return;
  const visual = f.button(slot).querySelector('[data-aether-ui="mascot-visual"]');
  assert.ok(visual);
  const direction = nextX > previousX ? 1 : -1;
  assert.equal(style(visual).transform, direction === artFacing ? '' : 'scaleX(-1)');
  return direction;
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

test('all twelve mascots have distinct pixel grids and animated poses in all phases and walk', () => {
  const silhouettes = new Set<string>();
  const expectedFacing = {
    crab: 1,
    cat: -1,
    whale: -1,
    dragon: -1,
    dog: -1,
    fox: -1,
    duck: -1,
    cockatiel: -1,
    slime: 1,
    bot: 1,
    turtle: 1,
    bunny: 1,
  } satisfies Record<BuiltinMascotId, 1 | -1>;
  assert.equal(Object.keys(MASCOT_LABELS).length, 12);
  for (const id of Object.keys(MASCOT_LABELS) as BuiltinMascotId[]) {
    const { width, height, palette, animations, facing } = getMascotSprite(id);
    assert.equal(facing, expectedFacing[id], id);
    assert.equal(height, 16);
    assert.ok(width >= 16 && width <= 20);
    silhouettes.add(animations.idle.frames[0]?.join('').replace(/[^.]/g, '#') ?? '');
    for (const phase of [...phases, 'walk'] as const) {
      const { frameMs, frames } = animations[phase];
      assert.ok(new Set(frames.map((frame) => frame.join(''))).size > 1);
      if (phase === 'idle') assert.equal(frameMs, 700);
      else if (phase === 'sleeping') assert.equal(frameMs, 1200);
      else assert.ok(frameMs > 0);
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
  assert.equal(silhouettes.size, 12);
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
  const spriteButton = '[data-aether-ui="mascot-rig"] button.aether-button' + spriteSelector;
  const surfaceRule = css.slice(css.indexOf(spriteButton + ',')).split('}')[0] ?? '';
  assert.ok(surfaceRule.startsWith(spriteButton + ','));
  for (const pseudo of ['hover', 'active']) {
    assert.ok(surfaceRule.includes(`${spriteButton}:enabled:not([data-loading]):${pseudo}`));
  }
  assert.match(surfaceRule, /background: transparent !important;/);
  assert.match(surfaceRule, /border-color: transparent !important;/);
  assert.match(surfaceRule, /box-shadow: none !important;/);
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

test('Git inset keeps single and dual pets, drag and ball inside the usable track', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.method(Math, 'random', () => 0.15);
  const f = fixture({ mode: 'single', primary: 'cat', secondary: 'dragon' });
  t.after(f.close);
  const width = 400;
  f.resize(width);
  const setInset = (inset: number | null) => {
    if (inset === null) f.composer.removeAttribute('data-aether-git-inset');
    else f.composer.setAttribute('data-aether-git-inset', String(inset));
    f.doc.dispatchEvent(new Event('aether:composer-top-inset-change'));
  };
  const x = (slot = 0) => (Number.parseFloat(style(f.button(slot)).left) * width) / 100;
  const assertPetsFit = (inset: number) => {
    let previousRight = inset;
    for (const slot of [0, 1].slice(0, f.sprites().length)) {
      const halfWidth = Number.parseFloat(style(f.canvas(slot)).width) / 2;
      assert.ok(x(slot) - halfWidth >= previousRight - 1e-9);
      previousRight = x(slot) + halfWidth;
      assert.ok(previousRight <= width);
    }
  };
  assert.equal(x(), width / 2);
  setInset(160);
  assert.equal(x(), 280);
  assertPetsFit(160);
  assert.equal(f.frames.size, 0);

  f.update({ mode: 'dual' });
  const left = mockCapture(f.button());
  pointer(left, 'pointerdown', 220);
  pointer(left, 'pointermove', -1000);
  assertPetsFit(160);
  pointer(left, 'pointerup', -1000);
  assert.equal(f.frames.size, 0);

  left.dispatchEvent(new Event('dblclick'));
  const ball = () => f.doc.querySelector('[data-aether-ui="mascot-ball"]');
  assert.ok(ball());
  const initialX = Number.parseFloat(ball()?.style.left ?? '');
  setInset(175);
  assert.ok(Number.parseFloat(ball()?.style.left ?? '') > initialX);
  for (let ms = 16; ms < 2400 && ball(); ms += 16) {
    const ballX = Number.parseFloat(ball()?.style.left ?? '');
    assert.ok(ballX - 3 >= 175 && ballX + 3 <= width);
    assertPetsFit(175);
    f.flushFrame(ms);
  }
  assert.equal(ball(), null);
  assert.equal(f.frames.size, 0);

  setInset(390);
  assert.equal(f.stage()?.hidden, true);
  assert.equal(f.frames.size, 0);
  setInset(null);
  assert.equal(f.stage()?.hidden, false);
  assert.ok(x() < 160);
  assertPetsFit(0);
  assert.equal(f.frames.size, 0);
});

test('activity phases use their own cadence and the real signal sleeps after 45s of idle', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const ctx = f.canvas().canvasContext;
  assert.equal(ctx.marks, paintedPixels('idle', 0));
  assert.equal(f.frames.size, 0);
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
    assert.equal(f.bubble(), null);
    assert.equal(f.emotes().length, 0);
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
  assert.equal(f.bubble(), null);
  assert.equal(f.emotes().length, 0);
  t.mock.timers.tick(1200);
  assert.equal(ctx.clears, draws);
  assert.equal(f.frames.size, 0);
});

test('click bounces and shows an unframed symbol that clears on a timer or suspension', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.phase('waiting_approval');
  const cancel = t.mock.fn();
  const animate = t.mock.fn(() => ({ cancel }));
  Object.assign(f.canvas(), { animate });
  click(f.button());
  assert.equal(animate.mock.callCount(), 1);
  assert.equal(f.bubble(), null);
  assert.match(f.emotes()[0]?.textContent ?? '', /^[♥♪]$/u);
  assert.equal(f.emotes()[0]?.childElementCount, 0);
  assert.equal(f.emotes()[0]?.getAttribute('aria-hidden'), 'true');
  const css = f.doc.querySelector('[data-aether-ui="mascot-rig-style"]')?.textContent ?? '';
  const emoteStyle = css.match(/\[data-aether-ui="mascot-emote"\]\s*\{([^}]*)\}/u)?.[1] ?? '';
  assert.match(emoteStyle, /animation:/u);
  assert.doesNotMatch(
    emoteStyle,
    /(?:background|border)(?:-\w+)?:\s*(?!(?:none|transparent|0)\s*;)/u,
  );
  t.mock.timers.tick(2_000);
  assert.equal(f.emotes().length, 0);
  assert.equal(cancel.mock.callCount(), 1);

  click(f.button());
  f.setFocus(false);
  assert.equal(f.emotes().length, 0);
  assert.equal(cancel.mock.callCount(), 2);
  f.setFocus(true);
  click(f.button());
  f.setReducedMotion(true);
  assert.equal(f.emotes().length, 0);
  click(f.button());
  assert.equal(f.emotes().length, 0);
  assert.equal(animate.mock.callCount(), 3);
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
  assert.equal(ctx.clears, ++draws);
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

test('hot-loaded sheet and GIF packs replace the fallback and suspend animated images', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture({ primary: 'custom:local' });
  t.after(f.close);

  const drawImage = t.mock.fn();
  const createElement = f.doc.createElement.bind(f.doc);
  const images: ReturnType<typeof createElement>[] = [];
  t.mock.method(f.doc, 'createElement', (tag: string) => {
    const node = createElement(tag);
    if (tag === 'img') {
      Object.defineProperties(node, {
        complete: { value: true },
        naturalWidth: { value: 32 },
        naturalHeight: { value: 32 },
        src: { set: (url: string) => node.setAttribute('src', url) },
      });
      images.push(node);
    }
    if (tag === 'canvas') Object.assign(node.canvasContext, { drawImage });
    return node;
  });
  assert.equal(f.button().getAttribute('aria-label'), '螃蟹');
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  f.setPacks([
    {
      id: 'local',
      manifest: {
        kind: 'spritesheet',
        name: '自制精灵',
        image: 'sprite.png',
        frameWidth: 16,
        frameHeight: 16,
        states: { idle: { row: 1, frames: 2 } },
      },
      assets: { 'sprite.png': png },
    },
  ]);
  assert.equal(f.button().getAttribute('aria-label'), '自制精灵');
  assert.equal(images[0]?.getAttribute('src'), png);
  assert.deepEqual(drawImage.mock.calls[0]?.arguments.slice(1), [0, 16, 16, 16, 0, 0, 16, 16]);
  f.phase('thinking');
  t.mock.timers.tick(160);
  assert.deepEqual(drawImage.mock.calls.at(-1)?.arguments.slice(1), [16, 16, 16, 16, 0, 0, 16, 16]);

  const gif = 'data:image/gif;base64,R0lGODlh';
  f.setPacks([
    {
      id: 'local',
      manifest: { kind: 'gif', name: '动图精灵', states: { idle: 'idle.gif' } },
      assets: { 'idle.gif': gif },
    },
  ]);
  const img = f.button().querySelector('img');
  assert.equal(img?.getAttribute('src'), gif);
  assert.equal(img?.hidden, false);
  f.setFocus(false);
  assert.equal(img?.hidden, true);
  assert.equal(img?.getAttribute('src'), null);
  assert.equal(f.canvas().hidden, false);
  f.setFocus(true);
  assert.equal(img?.getAttribute('src'), gif);
  f.setReducedMotion(true);
  assert.equal(img?.getAttribute('src'), null);
  f.setPacks([]);
  assert.equal(f.button().getAttribute('aria-label'), '螃蟹');
  assert.equal(f.button().querySelector('img'), null);
});

test('patrol faces the direction of travel for left- and right-facing artwork', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const random = t.mock.method(Math, 'random', () => 0.3);
  for (const [primary, artFacing] of [
    ['cat', -1],
    ['dog', -1],
    ['fox', -1],
    ['turtle', 1],
    ['bunny', 1],
  ] as const) {
    for (const direction of [1, -1] as const) {
      random.mock.mockImplementation(() => (direction === 1 ? 0.3 : 0.7));
      const f = fixture({ primary, patrol: true });
      try {
        const previousX = Number.parseFloat(style(f.button()).left);
        f.flushFrame(16);
        assert.equal(assertMovementFacing(f, previousX, artFacing), direction, primary);
      } finally {
        f.close();
      }
    }
  }
});

test('dual patrol eases into a face-to-face greeting and pauses without overlapping', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.method(Math, 'random', () => 0.3);
  const f = fixture(
    { mode: 'dual', patrol: true, primary: 'cat', secondary: 'turtle' },
    new Map([[positionKey, '[0.35,0.65]']]),
  );
  t.after(f.close);
  const hops = t.mock.fn(() => ({ cancel() {} }));
  f.sprites().forEach((_, slot) => Object.assign(f.canvas(slot), { animate: hops }));
  const centers = () => f.sprites().map((sprite) => Number.parseFloat(style(sprite).left) * 4);
  const gap =
    (Number.parseFloat(style(f.canvas(0)).width) + Number.parseFloat(style(f.canvas(1)).width)) / 2;
  const [start] = centers();
  function checkFrame(time: number) {
    const before = f.sprites().map((sprite) => Number.parseFloat(style(sprite).left));
    f.flushFrame(time);
    assertMovementFacing(f, before[0] ?? NaN, -1, 0);
    assertMovementFacing(f, before[1] ?? NaN, 1, 1);
  }
  let time = 0;
  while (time < 3_000 && f.emotes().length === 0) {
    checkFrame(time);
    assert.equal(f.bubble(), null);
    const [left = 0, right = 0] = centers();
    assert.ok(right - left >= gap - 1e-8);
    time += 16;
  }
  assert.ok((centers()[0] ?? 0) > (start ?? 0));
  assert.equal(hops.mock.callCount(), 2);
  assert.equal(f.emotes().length, 2);
  for (const emote of f.emotes()) assert.match(emote.textContent, /^[♪♥]$/u);
  assert.equal(f.frames.size, 0);
  t.mock.timers.tick(800);
  for (let ms = time + 800; ms < time + 1200; ms += 16) checkFrame(ms);
  const [left = 0, right = 0] = centers();
  assert.ok(right - left > gap);
});

test('chat typing and page interactions wake the rig without adding feedback nodes', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture({ patrol: true });
  t.after(f.close);
  const field = f.doc.createElement('textarea');
  f.input.append(field);
  function interact(type: string, target: EventTarget) {
    const event = new Event(type);
    Object.defineProperty(event, 'target', { value: target });
    f.doc.dispatchEvent(event);
  }
  t.mock.timers.tick(ACTIVITY_SLEEP_MS - 1);
  interact('wheel', f.doc.body);
  t.mock.timers.tick(1);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
  t.mock.timers.tick(ACTIVITY_SLEEP_MS - 1);
  assert.equal(f.activity.getSnapshot().phase, 'sleeping');
  assert.equal(f.frames.size, 0);
  const ctx = f.canvas().canvasContext;
  const before = ctx.marks;
  interact('input', field);
  assert.equal(f.activity.getSnapshot().phase, 'typing');
  assert.equal(ctx.marks - before, paintedPixels('typing', 0));
  assert.equal(f.frames.size, 0);
  assert.equal(f.bubble(), null);
  assert.equal(f.emotes().length, 0);
  t.mock.timers.tick(ACTIVITY_TYPING_HOLD_MS);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
  t.mock.timers.tick(ACTIVITY_SLEEP_MS);
  assert.equal(f.activity.getSnapshot().phase, 'sleeping');
  interact('pointerdown', f.card);
  assert.equal(f.activity.getSnapshot().phase, 'idle');
});

test('ball toss shows catch and miss effects and clears its frame loop and DOM', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  let values: number[] = [];
  t.mock.method(Math, 'random', () => values.shift() ?? 0.5);
  const f = fixture({ primary: 'cat' });
  t.after(f.close);
  const ball = () => f.doc.querySelector('[data-aether-ui="mascot-ball"]');
  const toss = () => f.button().dispatchEvent(new Event('dblclick'));
  let frameTime = 0;
  const firstArcs: number[] = [];
  for (const [label, rolls] of [
    ['✦', [0.9, 0.3, 0.75, 0.5, 0.05]],
    ['?', [0.01, 0.3, 0.75, 0.5, 0.99]],
  ] as const) {
    f.doc.dispatchEvent(new Event(resetEvent));
    values = [...rolls];
    toss();
    assert.ok(ball());
    const initialX = Number.parseFloat(ball()?.style.left ?? '');
    const heights: number[] = [];
    const trail: number[] = [];
    const chaseDirections = new Set<number>();
    for (let ms = 0; ms <= 2_250 && ball(); ms += 16) {
      const previousX = Number.parseFloat(style(f.button()).left);
      f.flushFrame((frameTime += 16));
      const direction = assertMovementFacing(f, previousX, -1);
      if (direction !== undefined) chaseDirections.add(direction);
      const node = ball();
      if (!node) break;
      heights.push(Number.parseFloat(node.style.bottom));
      trail.push(Number.parseFloat(node.style.left));
      assert.equal(f.bubble(), null);
    }
    assert.deepEqual([...chaseDirections], [label === '✦' ? 1 : -1]);
    const peaks = heights.filter(
      (height, index) =>
        height > (heights[index - 1] ?? height) && height > (heights[index + 1] ?? height),
    );
    assert.equal(peaks.length, label === '✦' ? 2 : 3);
    assert.ok(Math.max(...heights) > 20);
    firstArcs.push((trail[10] ?? NaN) - initialX);
    if (label === '✦') {
      assert.ok((trail.at(-1) ?? NaN) < Math.max(...trail));
      assert.equal(f.emotes()[0]?.textContent, label);
    } else assert.match(f.emotes()[0]?.textContent ?? '', /^[?…]$/u);
    assert.equal(ball(), null);
    assert.equal(f.frames.size, 0);
  }
  assert.ok((firstArcs[0] ?? 0) * (firstArcs[1] ?? 0) < 0);
  for (const suspend of [
    f.setHidden,
    (paused: boolean) => f.setFocus(!paused),
    f.setReducedMotion,
  ]) {
    toss();
    assert.ok(ball());
    assert.equal(f.frames.size, 1);
    suspend(true);
    assert.equal(ball(), null);
    assert.equal(f.emotes().length, 0);
    assert.equal(f.frames.size, 0);
    suspend(false);
  }
  toss();
  pointer(mockCapture(f.button()), 'pointerdown', 200);
  pointer(f.button(), 'pointermove', 225);
  assert.equal(ball(), null);
  assert.equal(f.frames.size, 0);
  pointer(f.button(), 'pointercancel', 225);
  toss();
  f.rig.unmount();
  assert.equal(ball(), null);
  assert.equal(f.frames.size, 0);
  assert.equal(f.doc.querySelectorAll('[data-aether-ui]').length, 0);
});

test('size modes prefer compact or normal pixels and fit a narrow composer', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = fixture({ mode: 'dual' });
  t.after(f.close);
  assert.equal(style(f.canvas()).width, '40px');
  f.update({ scale: 'compact' });
  assert.equal(style(f.canvas()).width, '20px');
  f.update({ scale: 'auto' });
  f.resize(65);
  assert.equal(style(f.canvas()).width, '20px');
  f.update({ scale: 'normal' });
  assert.ok(Number.parseFloat(style(f.canvas()).width) > 20);
  assert.ok(Number.parseFloat(style(f.canvas()).width) < 40);
  const rects = f.sprites().map((sprite, slot) => ({
    center: Number.parseFloat(style(sprite).left) * 0.65,
    half: Number.parseFloat(style(f.canvas(slot)).width) / 2,
  }));
  for (const { center, half } of rects) assert.ok(center >= half && center + half <= 65);
});
