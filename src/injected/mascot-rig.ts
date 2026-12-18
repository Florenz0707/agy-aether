import type { MascotId } from '../shared/config.ts';
import {
  clampMascotRatio,
  resolveDualMascotPositions,
  type ActivityPhase,
} from '../shared/effects.ts';
import {
  getMascotSprite,
  MASCOT_LABELS,
  MASCOT_STATUS,
  type MascotSprite,
} from '../shared/mascot-sprites.ts';
import type { ActivitySignal, ActivitySnapshot } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';
import { drawMascotFrame, sizeMascotCanvas } from './mascot-canvas.ts';
import {
  clearMascotPositions,
  MASCOT_RESET_EVENT,
  readMascotPositions,
  saveMascotPositions,
} from './mascot-position.ts';

const anchor = 'data-aether-mascot-anchor';
const bubbleMs = 1800;
const dragThreshold = 4;
const stageSelector = '[data-aether-ui="mascot-rig"]';
const spriteSelector = '[data-aether-ui="mascot-sprite"]';
const bubbleSelector = '[data-aether-ui="mascot-bubble"]';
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
    background: transparent; color: inherit; line-height: 0; transform: translateX(-50%);
    pointer-events: none;
  }
  ${stageSelector} button${spriteSelector} { pointer-events: auto; cursor: grab; touch-action: none; }
  ${stageSelector} button${spriteSelector}:active { cursor: grabbing; }
  ${stageSelector} ${spriteSelector} canvas { display: block; }
  ${stageSelector} ${bubbleSelector} {
    position: absolute; bottom: calc(100% + 5px); left: 50%; transform: translateX(-50%);
    z-index: 1; display: block; padding: 4px 7px; border-radius: 7px; pointer-events: none;
    background: light-dark(#fffdf7, #25253a); color: light-dark(#302337, #fff3d9);
    border: 1px solid light-dark(#78627c, #8e7d9a); box-shadow: 0 2px 6px #1113;
    font: 11px/1.2 system-ui, sans-serif; white-space: nowrap;
  }
  @keyframes aether-mascot-bubble-fade { 0%, 72% { opacity: 1; } 100% { opacity: 0; } }
  ${stageSelector} ${bubbleSelector}[data-aether-fade] {
    animation: aether-mascot-bubble-fade ${bubbleMs}ms ease-out both;
  }
`;

type MascotConfig = RendererState['config']['mascot'];
type Slot = 0 | 1;

interface Mascot {
  sprite: MascotSprite;
  canvas: HTMLCanvasElement;
  element: HTMLElement;
  frame: number;
  ratio: number;
  phase?: ActivityPhase | undefined;
  timer?: ReturnType<typeof setTimeout> | undefined;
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

  if (
    win?.getComputedStyle?.(composer)?.position === 'static' ||
    composer.matches('[data-aether-glow-anchor]')
  )
    composer.setAttribute(anchor, '');
  composer.append(stage);

  let positions = readMascotPositions(doc);
  let drag: Drag | undefined;
  let travel = 0;
  let scale = 2;
  let bubble: HTMLElement | undefined;
  let bubbleTimer: ReturnType<typeof setTimeout> | undefined;
  let bounce: Animation | undefined;
  const sprites = [makeMascot(config.primary, 0)];
  if (config.mode === 'dual') sprites.push(makeMascot(config.secondary, 1));

  function makeMascot(id: MascotId, slot: Slot): Mascot {
    const canvas = doc.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const button = config.interactive ? doc.createElement('button') : undefined;
    const element = button ?? doc.createElement('span');
    element.setAttribute('data-aether-ui', 'mascot-sprite');
    element.append(canvas);
    stage.append(element);
    const sprite = getMascotSprite(id);
    sizeMascotCanvas(canvas, sprite, scale);
    if (button) {
      button.type = 'button';
      button.setAttribute('aria-label', MASCOT_LABELS[id]);
      interactive(button, slot);
    }
    return { sprite, canvas, element, frame: 0, ratio: 0.5 };
  }

  function place() {
    const { width } = composer.getBoundingClientRect();
    const first = sprites[0];
    const second = sprites[1];
    if (!first) return;
    const maxWidth = Math.max(first.sprite.width, second?.sprite.width ?? 0);
    const gap = second ? (first.sprite.width + second.sprite.width) / 2 : 0;
    // Reserve half a sprite at each edge and keep the full flank-to-flank gap in the usable span.
    const minimumWidth = maxWidth + gap / 0.9;
    const nextScale = width >= 2 * minimumWidth ? 2 : 1;
    if (nextScale !== scale) {
      scale = nextScale;
      for (const { canvas, sprite } of sprites) sizeMascotCanvas(canvas, sprite, scale);
    }
    stage.hidden = width < minimumWidth;
    if (stage.hidden) return;
    const inset = (maxWidth * scale) / 2;
    travel = width - 2 * inset;
    const primary = (drag?.slot === 0 ? drag.ratio : positions[0]) ?? (second ? 0.25 : 0.5);
    const secondary = (drag?.slot === 1 ? drag.ratio : positions[1]) ?? 0.75;
    const ratios = second
      ? resolveDualMascotPositions(primary, secondary, (gap * scale) / travel)
      : [clampMascotRatio(primary)];
    sprites.forEach((mascot, slot) => {
      mascot.ratio = ratios[slot] ?? 0.5;
      mascot.element.style.left = `${((inset + travel * mascot.ratio) / width) * 100}%`;
    });
  }

  function stopInteraction() {
    clearTimeout(bubbleTimer);
    bubbleTimer = undefined;
    bubble?.remove();
    bubble = undefined;
    bounce?.cancel();
    bounce = undefined;
  }

  function interact(button: HTMLButtonElement, slot: Slot) {
    const { phase, isRenderActive, reducedMotion } = getSnapshot();
    if (!isRenderActive) return;
    stopInteraction();
    const canvas = sprites[slot]?.canvas;
    if (!reducedMotion) {
      bounce = canvas?.animate(
        [
          { transform: 'translateY(0)' },
          { transform: 'translateY(-7px)', offset: 0.42 },
          { transform: 'translateY(0)' },
        ],
        { duration: 250, easing: 'ease-out' },
      );
    }
    bubble = doc.createElement('span');
    bubble.setAttribute('data-aether-ui', 'mascot-bubble');
    bubble.setAttribute('role', 'status');
    if (!reducedMotion) bubble.setAttribute('data-aether-fade', '');
    bubble.textContent = MASCOT_STATUS[phase];
    button.append(bubble);
    bubbleTimer = setTimeout(stopInteraction, bubbleMs);
  }

  function endDrag(commit: boolean) {
    if (!drag) return;
    const { button, id, moved, ratio, slot } = drag;
    drag = undefined;
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    if (commit && moved) {
      positions[slot] = ratio;
      saveMascotPositions(doc, positions);
    }
    place();
  }

  function reset() {
    endDrag(false);
    clearMascotPositions(doc);
    positions = [null, null];
    place();
  }

  function interactive(button: HTMLButtonElement, slot: Slot) {
    let suppressPointerClick = false;
    button.addEventListener(
      'pointerdown',
      (event) => {
        const mascot = sprites[slot];
        if (event.button !== 0 || drag || !mascot || !getSnapshot().isRenderActive) return;
        suppressPointerClick = false;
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
        if (event.detail === 0 || !suppressPointerClick) interact(button, slot);
        suppressPointerClick = false;
      },
      options,
    );
    button.addEventListener('dblclick', reset, options);
  }

  function stopFrame(mascot: Mascot) {
    clearTimeout(mascot.timer);
    mascot.timer = undefined;
  }

  function queueFrame(mascot: Mascot, phase: ActivityPhase) {
    const { sprite, canvas } = mascot;
    const { frames, frameMs } = sprite.animations[phase];
    mascot.timer = setTimeout(() => {
      mascot.frame = (mascot.frame + 1) % frames.length;
      drawMascotFrame(canvas, sprite, phase, mascot.frame, scale);
      queueFrame(mascot, phase);
    }, frameMs);
  }

  function syncFrames() {
    const { phase, isRenderActive, reducedMotion } = getSnapshot();
    if (!isRenderActive || reducedMotion) stopInteraction();
    if (!isRenderActive || stage.hidden) endDrag(false);
    for (const mascot of sprites) {
      const { sprite, canvas } = mascot;
      if (!isRenderActive || stage.hidden || reducedMotion || mascot.phase !== phase)
        stopFrame(mascot);
      if (!isRenderActive || stage.hidden) continue;
      if (mascot.phase !== phase || (reducedMotion && mascot.frame !== 0)) {
        mascot.frame = 0;
        mascot.phase = phase;
        drawMascotFrame(canvas, sprite, phase, mascot.frame, scale);
      }
      if (!reducedMotion && mascot.timer === undefined) queueFrame(mascot, phase);
    }
  }

  function layout() {
    place();
    syncFrames();
  }

  const observer = win?.ResizeObserver ? new win.ResizeObserver(layout) : undefined;
  observer?.observe(composer);
  if (!observer) win?.addEventListener('resize', layout, options);
  doc.addEventListener(MASCOT_RESET_EVENT, reset, options);
  win?.addEventListener(MASCOT_RESET_EVENT, reset, options);
  layout();

  return {
    composer,
    syncFrames,
    destroy() {
      events.abort();
      observer?.disconnect();
      endDrag(false);
      stopInteraction();
      for (const mascot of sprites) stopFrame(mascot);
      stage.remove();
      sheet.remove();
      composer.removeAttribute(anchor);
    },
  };
}

export function createMascotRig(doc: Document, activity: ActivitySignal): RendererModule {
  let config: MascotConfig | undefined;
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
      stage = attachStage(doc, composer, config, () => activity.getSnapshot());
    }
  }

  function update(state: RendererState) {
    const next = state.config.mascot;
    if (
      config?.mode === next.mode &&
      config.primary === next.primary &&
      config.secondary === next.secondary &&
      config.interactive === next.interactive
    )
      return;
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
      detach();
    },
  };
}
