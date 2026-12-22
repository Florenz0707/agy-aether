import type { MascotId, MascotScale } from '../shared/config.ts';
import type { MascotPacksSnapshot } from '../shared/mascot-pack.ts';
import { MASCOT_LABELS } from '../shared/mascot-sprites.ts';
import { createMascotVisual, getMascotPack } from './mascot-canvas.ts';

type Visual = ReturnType<typeof createMascotVisual>;

export function createSettingsMascotPreview(container: HTMLElement, signal: AbortSignal) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  let focused = doc.hasFocus();
  let frameId: number | undefined;
  let started: number | undefined;
  let imageEvents: AbortController | undefined;
  let visuals: { visual: Visual; scale: number; index: number; frames: number; frameMs: number }[] =
    [];

  function stop() {
    if (frameId !== undefined) win?.cancelAnimationFrame?.(frameId);
    frameId = undefined;
    started = undefined;
  }

  function tick(timestamp: number) {
    frameId = undefined;
    started ??= timestamp;
    for (const sample of visuals) {
      const index = Math.floor((timestamp - started) / sample.frameMs) % sample.frames;
      if (sample.index !== index) {
        sample.index = index;
        sample.visual.paint('idle', index, sample.scale, true);
      }
    }
    frameId = win?.requestAnimationFrame?.(tick);
  }

  function syncMotion(initial = false) {
    stop();
    const active = focused && !doc.hidden && !motion?.matches && !signal.aborted;
    for (const sample of visuals) {
      sample.index = 0;
      if (active || initial) sample.visual.paint('idle', 0, sample.scale, active);
      else sample.visual.pause();
    }
    if (active && visuals.some(({ frames }) => frames > 1)) {
      frameId = win?.requestAnimationFrame?.(tick);
    }
  }

  function clear() {
    stop();
    imageEvents?.abort();
    imageEvents = undefined;
    for (const { visual } of visuals) visual.destroy();
    visuals = [];
    container.replaceChildren();
  }

  doc.addEventListener('visibilitychange', () => syncMotion(), { signal });
  win?.addEventListener(
    'focus',
    () => {
      focused = true;
      syncMotion();
    },
    { signal },
  );
  win?.addEventListener(
    'blur',
    () => {
      focused = false;
      syncMotion();
    },
    { signal },
  );
  motion?.addEventListener('change', () => syncMotion(), { signal });
  signal.addEventListener('abort', clear, { once: true });

  return {
    show(ids: readonly MascotId[], packs: MascotPacksSnapshot | undefined, size: MascotScale) {
      clear();
      const events = new AbortController();
      imageEvents = events;
      visuals = ids.map((id) => {
        const pack = getMascotPack(packs?.packs, id);
        const visual = createMascotVisual(doc, id, pack, events.signal);
        const label =
          pack?.manifest.name ??
          MASCOT_LABELS[id as keyof typeof MASCOT_LABELS] ??
          MASCOT_LABELS.crab;
        visual.element.setAttribute('aria-label', label);
        visual.element.setAttribute('role', 'img');
        visual.element.removeAttribute('aria-hidden');
        const scale = Math.min(size === 'compact' ? 1 : 2, 40 / visual.width, 32 / visual.height);
        container.append(visual.element);
        return { visual, scale, index: 0, ...visual.animation('idle') };
      });
      syncMotion(true);
    },
    clear,
  };
}
