import { createRippleField, stepRipples, type RippleImpulse } from '../shared/effects.ts';
import type { ActivitySignal } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';

const layerStyle = 'position:fixed;pointer-events:none;z-index:-1;display:block;margin:0;';
const surfaceAttr = 'data-aether-ambient-surface';
type LayerBounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
const maxRipples = 8;
const moveInterval = 95;
const rippleGlyphs = ['·', '∙', '∘', '+', '×', '✦'] as const;

export function createAmbientBackdrop(doc: Document, activity: ActivitySignal): RendererModule {
  const win = doc.defaultView;
  let effects: RendererState['config']['effects'] | undefined;
  let unsubscribe: (() => void) | undefined;
  let surface: Element | null = null;
  let observer: ResizeObserver | undefined;
  let style: HTMLStyleElement | undefined;
  let glow: HTMLDivElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let ink: CanvasRenderingContext2D | null = null;
  let bounds: LayerBounds | undefined;
  let ratio = 1;
  let strength = 0;
  let frame: number | undefined;
  let ripples: RippleImpulse[] = [];
  let lastMove = -Infinity;

  function clearFrame() {
    if (frame !== undefined) win?.cancelAnimationFrame(frame);
    frame = undefined;
    ripples = [];
  }

  function removeCanvas() {
    clearFrame();
    if (!canvas) return;
    surface?.removeEventListener('pointermove', pointer);
    surface?.removeEventListener('pointerdown', pointer);
    canvas.remove();
    canvas = undefined;
    ink = null;
    lastMove = -Infinity;
  }

  function resetSurface() {
    removeCanvas();
    glow?.remove();
    glow = undefined;
    observer?.disconnect();
    observer = undefined;
    win?.removeEventListener('resize', layout);
    win?.removeEventListener('scroll', layout, true);
    surface?.removeAttribute(surfaceAttr);
    surface = null;
    bounds = undefined;
    style?.remove();
    style = undefined;
  }

  function place(layer: HTMLElement, rect: LayerBounds) {
    layer.style.left = `${rect.left}px`;
    layer.style.top = `${rect.top}px`;
    layer.style.width = `${rect.width}px`;
    layer.style.height = `${rect.height}px`;
  }

  function layout() {
    if (!surface || !win) return;
    const rect = surface.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    bounds = {
      left,
      top,
      width: Math.max(0, Math.min(rect.right, win.innerWidth) - left),
      height: Math.max(0, Math.min(rect.bottom, win.innerHeight) - top),
    };
    if (glow) place(glow, bounds);
    if (!canvas) return;
    place(canvas, bounds);
    ratio = Math.max(1, Math.min(2, win.devicePixelRatio || 1));
    const width = Math.ceil(bounds.width * ratio);
    const height = Math.ceil(bounds.height * ratio);
    const fillStyle = ink?.fillStyle;
    if (width !== canvas.width) canvas.width = width;
    if (height !== canvas.height) canvas.height = height;
    if (!ink) return;
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    ink.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ink.textAlign = 'center';
    ink.textBaseline = 'middle';
    if (fillStyle) ink.fillStyle = fillStyle;
  }

  function render(now: number) {
    frame = undefined;
    if (!win || !ink || !bounds) return;
    const { width, height } = bounds;
    ink.clearRect(0, 0, width, height);
    ripples = stepRipples(ripples, now);
    if (!ripples.length) return;

    const intensityAt = createRippleField(ripples, now);
    const spacing = Math.max(17, Math.ceil(Math.sqrt((width * height) / 5_000)));
    const canDrawText = typeof ink.fillText === 'function';
    for (let y = spacing / 2; y < height; y += spacing) {
      for (let x = spacing / 2; x < width; x += spacing) {
        const intensity = intensityAt(x, y);
        if (intensity < 0.035) continue;
        ink.globalAlpha = intensity * strength;
        const alignedX = Math.round(x * ratio) / ratio;
        const alignedY = Math.round(y * ratio) / ratio;
        if (canDrawText) {
          const band = Math.min(
            rippleGlyphs.length - 1,
            Math.floor(intensity * rippleGlyphs.length),
          );
          ink.fillText(rippleGlyphs[band] ?? rippleGlyphs[0], alignedX, alignedY);
        } else {
          ink.fillRect(alignedX - 1, alignedY - 1, 2, 2);
        }
      }
    }
    frame = win.requestAnimationFrame(render);
  }

  function pointer(event: Event) {
    if (!ink || !bounds || !canvas || !win || event.defaultPrevented) return;
    const target = event.target as Element | null;
    if (target?.closest?.('[data-aether-ui], .xterm, .monaco-editor')) return;
    const now = win.performance.now();
    const press = event.type === 'pointerdown';
    if (!press && now - lastMove < moveInterval) return;
    if (!press) lastMove = now;
    const { clientX, clientY } = event as PointerEvent;
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return;
    ripples = [
      ...stepRipples(ripples, now).slice(1 - maxRipples),
      {
        x,
        y,
        startedAt: now,
        strength: press ? 1 : 0.68,
      },
    ];
    if (frame === undefined) {
      ink.fillStyle = win.getComputedStyle(canvas).color || '#5362a6';
      frame = win.requestAnimationFrame(render);
    }
  }

  function layer<K extends 'div' | 'canvas'>(tag: K, name: string) {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', name);
    node.setAttribute('aria-hidden', 'true');
    node.style.cssText = layerStyle;
    surface?.prepend(node);
    return node;
  }

  function sync() {
    const { surface: next, isHome, isRenderActive, reducedMotion } = activity.getSnapshot();
    const intensity = isHome && effects?.homeGlow ? effects.ambientIntensity / 100 : 0;
    const level = isHome ? (effects?.homeRipple ? 'medium' : 'off') : effects?.convRipple;
    const animate = !!level && level !== 'off' && isRenderActive && !reducedMotion;
    if (!win || !next || (!intensity && !animate)) {
      resetSurface();
      return;
    }
    if (next !== surface) {
      resetSurface();
      surface = next;
      // Keep the negative-z layers above this surface's background and underneath its content.
      style = doc.createElement('style');
      style.setAttribute('data-aether-ui', 'ambient-backdrop');
      style.textContent = `[${surfaceAttr}]{isolation:isolate}`;
      (doc.head ?? doc.documentElement).append(style);
      surface.setAttribute(surfaceAttr, '');
      if (win.ResizeObserver) {
        observer = new win.ResizeObserver(layout);
        observer.observe(surface);
      }
      win.addEventListener('resize', layout, { passive: true });
      win.addEventListener('scroll', layout, { capture: true, passive: true });
    }

    if (intensity) {
      glow ??= layer('div', 'ambient-glow');
      const radius = 42 + intensity * 27;
      glow.style.background = `radial-gradient(ellipse ${radius}% 58% at 46% 42%,
        var(--aether-ambient-color, light-dark(#7486df, #7488f5)) 0%,
        color-mix(in srgb, var(--aether-ambient-color, light-dark(#8797e7, #5d6cce)) 50%, transparent) 42%,
        transparent 84%),
        radial-gradient(ellipse 48% 56% at 65% 52%,
        light-dark(#b095e3, #8566d2) 0%, transparent 87%)`;
      glow.style.opacity = String(intensity * 0.36);
    } else {
      glow?.remove();
      glow = undefined;
    }

    strength = level === 'medium' ? 0.56 : 0.34;
    if (!animate) removeCanvas();
    else if (!canvas) {
      canvas = layer('canvas', 'ambient-ripple');
      canvas.style.color = 'var(--aether-ripple-color, light-dark(#38498a, #adbcff))';
      ink = canvas.getContext('2d');
      if (ink) {
        surface.addEventListener('pointermove', pointer, { passive: true });
        surface.addEventListener('pointerdown', pointer, { passive: true });
      } else {
        removeCanvas();
        if (!glow) resetSurface();
      }
    }
    layout();
  }

  return {
    mount(state) {
      effects = state.config.effects;
      unsubscribe = activity.subscribe(sync);
      sync();
    },
    update(state) {
      if (effects === state.config.effects) return;
      effects = state.config.effects;
      sync();
    },
    unmount() {
      unsubscribe?.();
      unsubscribe = undefined;
      effects = undefined;
      resetSurface();
    },
  };
}
