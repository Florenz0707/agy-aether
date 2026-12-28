import type { BuiltinMascotId, MascotId } from '../shared/config.ts';
import {
  clampMascotRatio,
  resolveDualMascotPositions,
  type ActivityPhase,
} from '../shared/effects.ts';
import {
  createBallToss,
  MASCOT_TRACK_MAX,
  MASCOT_TRACK_MIN,
  stepBallToss,
  stepMascotPatrol,
  type MascotPacksSnapshot,
  type MascotPatrol,
} from '../shared/mascot-pack.ts';
import { MASCOT_LABELS } from '../shared/mascot-sprites.ts';
import type { ActivitySignal, ActivitySnapshot } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';
import { createMascotVisual, getMascotPack, type MascotPose } from './mascot-canvas.ts';
import {
  clearMascotPositions,
  MASCOT_RESET_EVENT,
  readMascotPositions,
  saveMascotPositions,
} from './mascot-position.ts';
import {
  composerGitAnchorAttribute,
  composerGitInsetAttribute,
  composerTopInsetEvent,
} from './selectors.ts';
import { createButton } from './ui-kit.ts';

const anchor = 'data-aether-mascot-anchor';
const emoteMs = 760;
const dragThreshold = 4;
const ballSize = 6;
const stageSelector = '[data-aether-ui="mascot-rig"]';
const spriteSelector = '[data-aether-ui="mascot-sprite"]';
const emoteSelector = '[data-aether-ui="mascot-emote"]';
const css = `
  [${anchor}] { position: relative; }
  ${stageSelector} {
    position: absolute; bottom: 100%; inset-inline: 0; height: 34px; z-index: 3;
    pointer-events: none; user-select: none;
  }
  html[data-aether-telemetry-open] ${stageSelector} { z-index: 0 !important; }
  ${stageSelector}[hidden] { display: none; }
  ${stageSelector} ${spriteSelector} {
    position: absolute; bottom: 0; display: block; margin: 0; padding: 0; border: 0;
    min-block-size: 0; inline-size: auto; box-shadow: none;
    background: transparent; color: inherit; line-height: 0; transform: translateX(-50%);
    pointer-events: none;
  }
  ${stageSelector} button${spriteSelector} { pointer-events: auto; cursor: grab; touch-action: none; }
  ${stageSelector} button${spriteSelector}:active { cursor: grabbing; }
  ${stageSelector} button.aether-button${spriteSelector},
  ${stageSelector} button.aether-button${spriteSelector}:enabled:not([data-loading]):hover,
  ${stageSelector} button.aether-button${spriteSelector}:enabled:not([data-loading]):active {
    background: transparent !important;
    border-color: transparent !important;
    box-shadow: none !important;
  }
  ${stageSelector} button${spriteSelector}:focus-visible {
    outline: 2px solid light-dark(#6482f6, #9ab7ff); outline-offset: 2px;
  }
  ${stageSelector} ${spriteSelector} .aether-button-label { display: block; }
  @media (prefers-reduced-motion: no-preference) {
    ${stageSelector} button.aether-button${spriteSelector}:active {
      transform: translateX(-50%) scale(.96);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    ${stageSelector} button.aether-button${spriteSelector}:active { transform: translateX(-50%); }
    ${stageSelector} ${emoteSelector} { display: none; animation: none; }
  }
  @media (forced-colors: active) {
    ${stageSelector} button${spriteSelector}:focus-visible { outline-color: Highlight; }
  }
  ${stageSelector} [data-aether-ui="mascot-visual"] { display: block; }
  ${stageSelector} [data-aether-ui="mascot-image"] { object-fit: contain; object-position: bottom; }
  ${stageSelector} [data-aether-ui="mascot-ball"] {
    position: absolute; width: ${ballSize}px; height: ${ballSize}px; transform: translateX(-50%);
    background: #ffc76b; box-shadow: inset -2px -2px #e38151, inset 1px 1px #fff2bf;
    clip-path: polygon(16% 0, 84% 0, 84% 16%, 100% 16%, 100% 84%,
      84% 84%, 84% 100%, 16% 100%, 16% 84%, 0 84%, 0 16%, 16% 16%);
  }
  ${stageSelector} ${emoteSelector} {
    position: absolute; bottom: calc(100% + 2px); left: 50%;
    display: block; pointer-events: none; color: light-dark(#7654a5, #d7baf8);
    font: 600 12px/1 system-ui, sans-serif; white-space: nowrap;
    animation: aether-mascot-emote-float ${emoteMs}ms ease-out both;
  }
  @keyframes aether-mascot-emote-float {
    0% { opacity: 0; transform: translate(-50%, 0); }
    18% { opacity: 1; }
    100% { opacity: 0; transform: translate(-50%, -11px); }
  }
`;

type MascotConfig = RendererState['config']['mascot'];
type Slot = 0 | 1;

interface Mascot {
  visual: ReturnType<typeof createMascotVisual>;
  element: HTMLElement;
  frame: number;
  ratio: number;
  phase?: MascotPose | undefined;
  animate?: boolean | undefined;
  timer?: ReturnType<typeof setTimeout> | undefined;
  reaction?:
    | { emote: HTMLElement; motion: Animation | undefined; timer: ReturnType<typeof setTimeout> }
    | undefined;
}

interface Drag {
  id: number;
  slot: Slot;
  button: HTMLButtonElement;
  startX: number;
  startRatio: number;
  ratio: number;
  moved: boolean;
}

function attachStage(
  doc: Document,
  composer: Element,
  config: MascotConfig,
  packs: MascotPacksSnapshot | undefined,
  getSnapshot: () => ActivitySnapshot,
) {
  const win = doc.defaultView;
  const events = new AbortController();
  const options = { signal: events.signal };
  const stage = doc.createElement('div');
  stage.setAttribute('data-aether-ui', 'mascot-rig');
  const sheet = doc.createElement('style');
  sheet.setAttribute('data-aether-ui', 'mascot-rig-style');
  sheet.textContent = css;
  (doc.head ?? doc.documentElement).append(sheet);

  const previousAnchor = composer.getAttribute(anchor);
  if (
    win?.getComputedStyle?.(composer)?.position === 'static' ||
    composer.matches(`[data-aether-glow-anchor], [${composerGitAnchorAttribute}]`)
  )
    composer.setAttribute(anchor, '');
  composer.append(stage);

  let positions = readMascotPositions(doc);
  let drag: Drag | undefined;
  let travel = 0;
  let scale = 2;
  let motionFrame: number | undefined;
  let motionTimer: ReturnType<typeof setTimeout> | undefined;
  let lastStep: number | undefined;
  let width = 0;
  let leftInset = 0;
  let minGap = 0;
  let patrol: MascotPatrol | undefined;
  let ball: { node: HTMLElement; slot: Slot; state: ReturnType<typeof createBallToss> } | undefined;
  const sprites = [makeMascot(config.primary, 0)];
  if (config.mode === 'dual') sprites.push(makeMascot(config.secondary, 1));

  function makeMascot(id: MascotId, slot: Slot): Mascot {
    const pack = getMascotPack(packs?.packs, id);
    const visual = createMascotVisual(doc, id, pack, events.signal);
    const button = config.interactive
      ? createButton(doc, {
          variant: 'ghost',
          size: 'icon',
          ariaLabel:
            pack?.manifest.name ?? MASCOT_LABELS[id as BuiltinMascotId] ?? MASCOT_LABELS.crab,
          icon: visual.element,
          signal: events.signal,
        }).element
      : undefined;
    const element = button ?? doc.createElement('span');
    element.setAttribute('data-aether-ui', 'mascot-sprite');
    if (button) interactive(button, slot);
    else element.append(visual.element);
    stage.append(element);
    return { visual, element, frame: 0, ratio: 0.5 };
  }

  function measure() {
    width = composer.getBoundingClientRect().width;
    const reservedLeft = Math.max(0, Number(composer.getAttribute(composerGitInsetAttribute)) || 0);
    const usableWidth = Math.max(0, width - reservedLeft);
    const first = sprites[0];
    const second = sprites[1];
    if (!first) return;
    const maxWidth = Math.max(
      first.visual.width,
      second?.visual.width ?? 0,
      config.interactive ? ballSize : 0,
    );
    const gap = second ? (first.visual.width + second.visual.width) / 2 : 0;
    const track = config.patrol || config.interactive ? MASCOT_TRACK_MAX - MASCOT_TRACK_MIN : 0.9;
    const minimumWidth = maxWidth + gap / track;
    const preferred = config.scale === 'compact' ? 1 : 2;
    const available = usableWidth / minimumWidth;
    scale =
      config.scale === 'normal'
        ? Math.min(preferred, available)
        : available >= preferred
          ? preferred
          : 1;
    stage.hidden = available < 1;
    if (stage.hidden) return;
    const rightInset = (maxWidth * scale) / 2;
    leftInset = reservedLeft + rightInset;
    travel = Math.max(0, width - leftInset - rightInset);
    minGap = second ? (gap * scale) / travel : 0;
    for (const mascot of sprites) mascot.visual.size(scale);
  }

  function place(trackMovement = false) {
    if (stage.hidden) return;
    const second = sprites[1];
    const typing = getSnapshot().phase === 'typing';
    const primary =
      (drag?.slot === 0 ? drag.ratio : (patrol?.pets[0]?.x ?? positions[0])) ??
      (second ? 0.25 : 0.5);
    const secondary =
      (drag?.slot === 1 ? drag.ratio : (patrol?.pets[1]?.x ?? positions[1])) ?? 0.75;
    const ratios = second
      ? resolveDualMascotPositions(primary, secondary, minGap)
      : [clampMascotRatio(primary)];
    sprites.forEach((mascot, slot) => {
      const previousRatio = mascot.ratio;
      mascot.ratio = ratios[slot] ?? 0.5;
      const left = `${((leftInset + travel * mascot.ratio) / width) * 100}%`;
      if (mascot.element.style.left !== left) mascot.element.style.left = left;
      let direction = typing ? (mascot.ratio > 0.5 ? -1 : 1) : patrol?.pets[slot]?.direction;
      // Compare the rendered positions after applying the layout's gap and track limits.
      if (trackMovement && mascot.ratio !== previousRatio) {
        direction = mascot.ratio > previousRatio ? 1 : -1;
      }
      const facing =
        direction !== undefined && direction !== mascot.visual.facing ? 'scaleX(-1)' : '';
      const visual = mascot.visual.element;
      if (visual.style.transform !== facing) visual.style.transform = facing;
    });
  }

  function clearReaction(mascot: Mascot) {
    const { reaction } = mascot;
    if (!reaction) return;
    clearTimeout(reaction.timer);
    reaction.emote.remove();
    reaction.motion?.cancel();
    mascot.reaction = undefined;
  }

  function stopInteraction() {
    for (const mascot of sprites) clearReaction(mascot);
  }

  function react(slot: number, symbol: '♥' | '♪' | '✦' | '?' | '…', puzzled = false) {
    const mascot = sprites[slot];
    if (!mascot) return;
    clearReaction(mascot);
    const emote = doc.createElement('span');
    emote.setAttribute('data-aether-ui', 'mascot-emote');
    emote.setAttribute('aria-hidden', 'true');
    emote.textContent = symbol;
    mascot.element.append(emote);

    const { visual } = mascot;
    const node = visual.element.querySelector<HTMLElement>('img:not([hidden])') ?? visual.canvas;
    const motion = node.animate?.(
      puzzled
        ? [
            { transform: 'rotate(0)' },
            { transform: 'rotate(-9deg)', offset: 0.35 },
            { transform: 'rotate(5deg)', offset: 0.65 },
            { transform: 'rotate(0)' },
          ]
        : [
            { transform: 'translateY(0)' },
            { transform: 'scale(1.08, .88)', offset: 0.18 },
            { transform: 'translateY(-6px) scale(.96, 1.04)', offset: 0.48 },
            { transform: 'translateY(0)' },
          ],
      { duration: puzzled ? 360 : 320, easing: 'ease-out' },
    );
    mascot.reaction = { emote, motion, timer: setTimeout(() => clearReaction(mascot), emoteMs) };
  }

  function interact(slot: Slot) {
    const { phase, isRenderActive, reducedMotion } = getSnapshot();
    if (!isRenderActive || reducedMotion || stage.hidden || drag || phase === 'sleeping') return;
    react(slot, '♥');
  }

  function endDrag(commit: boolean) {
    if (!drag) return;
    const { button, id, moved, ratio, slot } = drag;
    drag = undefined;
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    if (commit && moved) {
      positions[slot] = ratio;
      const pet = patrol?.pets[slot];
      if (pet && patrol) {
        pet.x = trackX(ratio);
        pet.velocity = 0;
        delete pet.targetX;
        separatePatrol(patrol);
      }
      saveMascotPositions(doc, positions);
    }
    place();
    syncFrames();
  }

  function reset() {
    endDrag(false);
    clearMascotPositions(doc);
    positions = [null, null];
    cancelMotion();
    clearBall();
    stopInteraction();
    patrol = undefined;
    place();
    syncFrames();
  }

  function interactive(button: HTMLButtonElement, slot: Slot) {
    let suppressPointerClick = false;
    button.addEventListener(
      'pointerdown',
      (event) => {
        const mascot = sprites[slot];
        if (event.button !== 0 || drag || !mascot || !getSnapshot().isRenderActive) return;
        suppressPointerClick = false;
        cancelMotion();
        clearBall();
        stopInteraction();
        button.setPointerCapture(event.pointerId);
        drag = {
          id: event.pointerId,
          slot,
          button,
          startX: event.clientX,
          startRatio: mascot.ratio,
          ratio: mascot.ratio,
          moved: false,
        };
        syncFrames();
      },
      options,
    );
    button.addEventListener(
      'pointermove',
      (event) => {
        if (!drag || drag.id !== event.pointerId || travel <= 0) return;
        const dx = event.clientX - drag.startX;
        if (!drag.moved && Math.abs(dx) < dragThreshold) return;
        drag.moved = true;
        suppressPointerClick = true;
        drag.ratio = clampMascotRatio(drag.startRatio + dx / travel);
        place();
      },
      options,
    );
    button.addEventListener(
      'pointerup',
      (event) => {
        if (drag?.id === event.pointerId) endDrag(true);
      },
      options,
    );
    const cancel = (event: PointerEvent) => {
      if (drag?.id === event.pointerId) endDrag(false);
    };
    button.addEventListener('pointercancel', cancel, options);
    button.addEventListener('lostpointercapture', cancel, options);
    button.addEventListener(
      'click',
      (event) => {
        if (event.detail === 0 || !suppressPointerClick) interact(slot);
        suppressPointerClick = false;
      },
      options,
    );
    button.addEventListener('dblclick', () => toss(slot), options);
  }

  function stopFrame(mascot: Mascot) {
    clearTimeout(mascot.timer);
    mascot.timer = undefined;
  }

  function queueFrame(mascot: Mascot, pose: MascotPose) {
    const { frames, frameMs } = mascot.visual.animation(pose);
    if (frames < 2) return;
    mascot.timer = setTimeout(() => {
      mascot.frame = (mascot.frame + 1) % frames;
      mascot.visual.paint(pose, mascot.frame, scale, true);
      queueFrame(mascot, pose);
    }, frameMs);
  }

  function canPatrol(phase: ActivityPhase) {
    return (
      config.patrol && (phase === 'idle' || phase === 'resting' || phase === 'waiting_approval')
    );
  }

  function syncFrames(trackMovement = false) {
    const { phase, isRenderActive, reducedMotion } = getSnapshot();
    const visible = isRenderActive && !stage.hidden;
    if (!visible || reducedMotion || phase === 'sleeping') {
      cancelMotion();
      clearBall();
      stopInteraction();
    }
    if ((!visible || reducedMotion) && drag) endDrag(false);
    if (phase === 'typing') clearBall();
    const patrolling = canPatrol(phase);
    if (!ball && !patrolling) cancelMotion();
    if (visible && !reducedMotion && !drag && (ball || patrolling)) scheduleMotion();
    place(trackMovement);
    for (const [slot, mascot] of sprites.entries()) {
      const pet = patrol?.pets[slot];
      const walking =
        visible &&
        !reducedMotion &&
        !drag &&
        ((ball?.slot === slot && !ball.state.landed) || (patrolling && !ball && !!pet?.velocity));
      const pose = walking ? 'walk' : phase;
      const animate =
        visible &&
        !reducedMotion &&
        !drag &&
        (walking ||
          (phase !== 'idle' && phase !== 'sleeping' && phase !== 'waiting_approval') ||
          (phase === 'waiting_approval' && !patrolling));
      if (!animate || mascot.phase !== pose) stopFrame(mascot);
      if (!visible) {
        if (mascot.visual.pause()) mascot.animate = undefined;
        continue;
      }
      if (mascot.animate !== animate || mascot.phase !== pose) {
        mascot.frame = 0;
        mascot.phase = pose;
        mascot.animate = animate;
        mascot.visual.paint(pose, 0, scale, animate);
      }
      if (animate && mascot.timer === undefined) queueFrame(mascot, pose);
    }
  }

  function cancelMotion() {
    if (motionFrame !== undefined) win?.cancelAnimationFrame?.(motionFrame);
    motionFrame = undefined;
    clearTimeout(motionTimer);
    motionTimer = undefined;
    lastStep = undefined;
    for (const pet of patrol?.pets ?? []) pet.velocity = 0;
  }

  function clearBall() {
    ball?.node.remove();
    ball = undefined;
  }

  function trackX(x: number) {
    return Math.min(MASCOT_TRACK_MAX, Math.max(MASCOT_TRACK_MIN, x));
  }

  function separatePatrol(state: MascotPatrol) {
    const [first, second] = state.pets;
    if (!first || !second || Math.abs(first.x - second.x) >= minGap) return;
    const [left, right] = first.x <= second.x ? [first, second] : [second, first];
    const gap = Math.min(minGap, MASCOT_TRACK_MAX - MASCOT_TRACK_MIN);
    left.x = Math.max(
      MASCOT_TRACK_MIN,
      Math.min(MASCOT_TRACK_MAX - gap, (left.x + right.x - gap) / 2),
    );
    right.x = left.x + gap;
  }

  function initPatrol() {
    patrol ??= {
      pets: sprites.map(({ ratio }, slot) => ({
        x: trackX(ratio),
        direction: slot === 0 ? 1 : -1,
        restMs: 0,
      })),
      greetMs: 0,
    };
    separatePatrol(patrol);
    return patrol;
  }

  function advancePatrol(state: MascotPatrol, elapsed: number, phase: ActivityPhase) {
    const result = stepMascotPatrol(
      state,
      elapsed,
      Math.random,
      minGap,
      phase === 'resting' ? 0.65 : 1,
    );
    patrol = result;
    return result.greeted;
  }

  function scheduleMotion() {
    if (!win?.requestAnimationFrame || motionFrame !== undefined || motionTimer !== undefined)
      return;
    const state = initPatrol();
    const rest = ball
      ? 0
      : Math.min(...state.pets.map((pet) => Math.min(pet.restMs, pet.glanceMs || Infinity)));
    if (rest <= 0) {
      motionFrame = win.requestAnimationFrame(stepMotion);
      return;
    }
    lastStep = undefined;
    motionTimer = setTimeout(() => {
      motionTimer = undefined;
      const { phase } = getSnapshot();
      advancePatrol(state, rest, phase);
      syncFrames(true);
    }, rest);
  }

  function drawBall() {
    if (!ball) return;
    ball.node.style.left = `${leftInset + travel * ball.state.x}px`;
    ball.node.style.bottom = `${4 + ball.state.y}px`;
  }

  function pursuitX(state: MascotPatrol, slot: Slot, target: number) {
    const pet = state.pets[slot];
    const other = state.pets[slot === 0 ? 1 : 0];
    if (!pet || !other) return trackX(target);
    return trackX(
      pet.x <= other.x ? Math.min(target, other.x - minGap) : Math.max(target, other.x + minGap),
    );
  }

  function stepMotion(now: number) {
    motionFrame = undefined;
    const { phase, isRenderActive, reducedMotion } = getSnapshot();
    if (!isRenderActive || reducedMotion || stage.hidden || drag) return;
    const elapsed = lastStep === undefined ? 16 : Math.min(64, Math.max(0, now - lastStep));
    lastStep = now;
    const state = initPatrol();
    if (!ball) {
      const greeted = canPatrol(phase) && advancePatrol(state, elapsed, phase);
      syncFrames(true);
      if (greeted) {
        react(0, '♪');
        react(1, '♪');
      }
      return;
    }

    const { slot, state: previous } = ball;
    const pet = state.pets[slot];
    if (!pet) return;
    if (!previous.landed) {
      const target = pursuitX(state, slot, previous.targetX);
      const delta = target - pet.x;
      const speed = Math.min(0.00073, Math.abs(pet.velocity ?? 0) + elapsed * 0.0000045);
      pet.velocity = Math.sign(delta) * speed;
      const nextX = pet.x + Math.sign(delta) * Math.min(Math.abs(delta), elapsed * speed);
      if (nextX !== pet.x) pet.direction = nextX > pet.x ? 1 : -1;
      pet.x = nextX;
    }
    const next = stepBallToss(previous, elapsed, pet.x, Math.random);
    ball.state = next;
    if (next.done) {
      clearBall();
      for (const companion of state.pets) {
        companion.restMs = 1200;
        companion.glanceMs = 0;
        companion.velocity = 0;
        delete companion.targetX;
      }
      cancelMotion();
    } else drawBall();
    syncFrames(true);
    if (!previous.landed && next.landed) react(slot, next.returned ? '✦' : '?', !next.returned);
  }

  function toss(slot: Slot) {
    const { phase, isRenderActive, reducedMotion } = getSnapshot();
    if (
      !isRenderActive ||
      reducedMotion ||
      stage.hidden ||
      drag ||
      ball ||
      phase === 'sleeping' ||
      phase === 'typing'
    )
      return;
    const state = initPatrol();
    const pet = state.pets[slot];
    if (!pet) return;
    const tossState = createBallToss(pet.x, pet.direction, Math.random);
    const otherSlot = slot === 0 ? 1 : 0;
    const other = state.pets[otherSlot];
    const target = tossState.targetX;
    if (other) {
      const chaseCost = (index: Slot, x: number) => {
        const reachable = pursuitX(state, index, target);
        return Math.abs(x - reachable) + 2 * Math.abs(target - reachable);
      };
      if (chaseCost(otherSlot, other.x) < chaseCost(slot, pet.x)) slot = otherSlot;
    }
    for (const companion of state.pets) {
      companion.velocity = 0;
      delete companion.targetX;
    }
    const node = doc.createElement('span');
    node.setAttribute('data-aether-ui', 'mascot-ball');
    node.setAttribute('aria-hidden', 'true');
    stage.append(node);
    ball = { node, slot, state: tossState };
    drawBall();
    cancelMotion();
    stopInteraction();
    syncFrames();
  }

  function layout() {
    measure();
    if (patrol) separatePatrol(patrol);
    place();
    syncFrames();
    drawBall();
  }

  const observer = win?.ResizeObserver ? new win.ResizeObserver(layout) : undefined;
  observer?.observe(composer);
  if (!observer) win?.addEventListener('resize', layout, options);
  doc.addEventListener(MASCOT_RESET_EVENT, reset, options);
  doc.addEventListener(composerTopInsetEvent, layout, options);
  win?.addEventListener(MASCOT_RESET_EVENT, reset, options);
  layout();

  return {
    composer,
    syncFrames,
    destroy() {
      events.abort();
      observer?.disconnect();
      if (drag) {
        const { button, id } = drag;
        drag = undefined;
        if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
      }
      cancelMotion();
      clearBall();
      stopInteraction();
      for (const mascot of sprites) {
        stopFrame(mascot);
        mascot.visual.destroy();
      }
      stage.remove();
      sheet.remove();
      if (previousAnchor === null) composer.removeAttribute(anchor);
      else composer.setAttribute(anchor, previousAnchor);
    },
  };
}

export function createMascotRig(doc: Document, activity: ActivitySignal): RendererModule {
  let config: MascotConfig | undefined;
  let packs: MascotPacksSnapshot | undefined;
  let stage: ReturnType<typeof attachStage> | undefined;
  let unsubscribe: (() => void) | undefined;

  function detach() {
    stage?.destroy();
    stage = undefined;
  }

  function sync() {
    const { composer } = activity.getSnapshot();
    if (!config || config.mode === 'off' || !composer) {
      detach();
      return;
    }
    if (stage?.composer === composer) stage.syncFrames();
    else {
      detach();
      stage = attachStage(doc, composer, config, packs, () => activity.getSnapshot());
    }
  }

  function update(state: RendererState) {
    const next = state.config.mascot;
    if (
      config?.mode === next.mode &&
      config.primary === next.primary &&
      config.secondary === next.secondary &&
      config.interactive === next.interactive &&
      config.patrol === next.patrol &&
      config.scale === next.scale &&
      getMascotPack(packs?.packs, next.primary) ===
        getMascotPack(state.mascots?.packs, next.primary) &&
      (next.mode !== 'dual' ||
        getMascotPack(packs?.packs, next.secondary) ===
          getMascotPack(state.mascots?.packs, next.secondary))
    ) {
      packs = state.mascots;
      return;
    }
    packs = state.mascots;
    detach();
    config = next;
    if (next.mode === 'off') {
      unsubscribe?.();
      unsubscribe = undefined;
    } else unsubscribe ??= activity.subscribe(sync);
    sync();
  }

  return {
    mount: update,
    update,
    unmount() {
      unsubscribe?.();
      unsubscribe = undefined;
      config = undefined;
      packs = undefined;
      detach();
    },
  };
}
