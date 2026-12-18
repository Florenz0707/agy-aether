import {
  createRippleField,
  shouldEmitMoveRipple,
  stepRipples,
  type RippleImpulse,
} from '../shared/effects.ts';
import type { ActivitySignal } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';
import { findBackdropSurface } from './selectors.ts';

const layerStyle = 'position:fixed;pointer-events:none;display:block;margin:0;';
const pointerOptions = { capture: true, passive: true };
const excludedPointerTargets = '[data-aether-ui], .xterm, .monaco-editor';
type LayerBounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
const maxRipples = 8;
const rippleGlyphs = ['·', '∙', '∘', '+', '×', '✦'] as const;

export const AMBIENT_GLOW_CSS = `
[data-aether-ui="ambient-glow"] {
  overflow: hidden;
  contain: strict;
}
[data-aether-ui="ambient-glow"][data-theme="light"] { mix-blend-mode: multiply; }
[data-aether-ui="ambient-glow"][data-theme="dark"] { mix-blend-mode: screen; }
[data-aether-ui="ambient-glow"][data-drifting] { transition: opacity 240ms ease-out; }
.aether-aurora-orb {
  position: absolute; inline-size: 72%; block-size: 79%; border-radius: 50%;
  filter: blur(clamp(14px, 3vw, 48px));
  animation: var(--aurora-drift) var(--aurora-period) ease-in-out infinite alternate;
  animation-play-state: paused;
}
[data-aether-ui="ambient-glow"][data-drifting] .aether-aurora-orb { animation-play-state: running; }
.aether-aurora-orb[data-orb="indigo"] {
  inset: -16% auto auto -2%;
  background: radial-gradient(ellipse, var(--aether-ambient-color, light-dark(#8897ebc7, #6479f4c9)), transparent 73%);
  --aurora-drift: aether-aurora-indigo; --aurora-period: 19s;
}
.aether-aurora-orb[data-orb="cyan"] {
  inset: -5% -8% auto auto;
  background: radial-gradient(ellipse, light-dark(#6acbc5a6, #2c9baab0), transparent 73%);
  --aurora-drift: aether-aurora-cyan; --aurora-period: 23s;
}
.aether-aurora-orb[data-orb="lavender"] {
  inset: auto auto -18% 22%;
  background: radial-gradient(ellipse, light-dark(#c3a2eba6, #a37de0ab), transparent 76%);
  --aurora-drift: aether-aurora-lavender; --aurora-period: 29s;
}
@keyframes aether-aurora-indigo {
  from { transform: translate(-3%, -2%) scale(.96); opacity: .76; }
  to { transform: translate(8%, 9%) scale(1.13); opacity: 1; }
}
@keyframes aether-aurora-cyan {
  from { transform: translate(2%, -1%) scale(1.09); opacity: .74; }
  to { transform: translate(-9%, 10%) scale(.94); opacity: 1; }
}
@keyframes aether-aurora-lavender {
  from { transform: translate(-4%, 3%) scale(.96); opacity: .72; }
  to { transform: translate(7%, -9%) scale(1.11); opacity: .98; }
}
@media (prefers-reduced-motion: reduce) {
  .aether-aurora-orb { animation: none; }
}
`;

const hueSteps = 12;
const luminanceSteps = 8;
function ripplePalette(dark: boolean) {
  return Array.from({ length: hueSteps }, (_, phase) =>
    Array.from({ length: luminanceSteps }, (_, energy) => {
      const hue = Math.round(232 - (48 * phase) / (hueSteps - 1));
      const lightness = dark ? 65 + energy * 3 : 29 + energy * 2;
      return `hsla(${hue}, ${dark ? 80 : 61}%, ${lightness}%, 1)`;
    }),
  );
}
const darkInk = ripplePalette(true);
const lightInk = ripplePalette(false);

export function appendAuroraOrbs(doc: Document, glow: HTMLElement) {
  for (const color of ['indigo', 'cyan', 'lavender']) {
    const orb = doc.createElement('div');
    orb.className = 'aether-aurora-orb';
    orb.setAttribute('data-aether-ui', 'aurora-orb');
    orb.setAttribute('data-orb', color);
    glow.append(orb);
  }
}

export function createCharacterRipple(win: Window, canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context || !win.requestAnimationFrame) return undefined;
  const ink = context;
  let bounds: LayerBounds | undefined;
  let frame: number | undefined;
  let ratio = 1;
  let strength = 0.56;
  let palette = lightInk;
  let ripples: RippleImpulse[] = [];
  let lastMove: { x: number; y: number; time: number } | undefined;

  function layout(rect: LayerBounds) {
    bounds = rect;
    ratio = Math.max(1, Math.min(2, win.devicePixelRatio || 1));
    const width = Math.ceil(rect.width * ratio);
    const height = Math.ceil(rect.height * ratio);
    if (width !== canvas.width) canvas.width = width;
    if (height !== canvas.height) canvas.height = height;
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    ink.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ink.textAlign = 'center';
    ink.textBaseline = 'middle';
  }

  function render(now: number) {
    frame = undefined;
    if (!bounds) return;
    const { width, height } = bounds;
    ink.clearRect(0, 0, width, height);
    ripples = stepRipples(ripples, now);
    if (!ripples.length) return;

    const intensityAt = createRippleField(ripples, now);
    const maturedAt = createRippleField(
      ripples.map((ripple) => ({
        ...ripple,
        strength: ripple.strength * -Math.expm1((ripple.startedAt - now) / 380),
      })),
      now,
    );
    const spacing = Math.max(17, Math.ceil(Math.sqrt((width * height) / 5_000)));
    const canDrawText = typeof ink.fillText === 'function';
    for (let y = spacing / 2; y < height; y += spacing) {
      for (let x = spacing / 2; x < width; x += spacing) {
        const intensity = intensityAt(x, y);
        if (intensity < 0.02) continue;
        const phase = Math.min(
          hueSteps - 1,
          Math.round((maturedAt(x, y) / intensity) * (hueSteps - 1)),
        );
        const energy = Math.round(intensity * (luminanceSteps - 1));
        const color = palette[phase]?.[energy];
        if (color && ink.fillStyle !== color) ink.fillStyle = color;
        ink.globalAlpha = intensity ** 0.9 * strength;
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
    if (!bounds || event.defaultPrevented) return;
    const now = win.performance.now();
    const press = event.type === 'pointerdown';
    const button = (event as PointerEvent).button;
    if (press && typeof button === 'number' && button !== 0) return;
    const { clientX, clientY } = event as PointerEvent;
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    if (!(x >= 0 && y >= 0 && x < bounds.width && y < bounds.height)) return;
    if (!press) {
      if (
        !shouldEmitMoveRipple(
          lastMove?.x ?? clientX,
          lastMove?.y ?? clientY,
          clientX,
          clientY,
          lastMove?.time ?? -Infinity,
          now,
        )
      )
        return;
      lastMove = { x: clientX, y: clientY, time: now };
    }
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
      const theme = win.getComputedStyle?.(canvas).color;
      palette = theme === 'rgb(255, 255, 255)' ? darkInk : lightInk;
      frame = win.requestAnimationFrame(render);
    }
  }

  return {
    layout,
    pointer,
    setStrength(value: number) {
      strength = value;
    },
    resetMove() {
      lastMove = undefined;
    },
    stop() {
      if (frame !== undefined) win.cancelAnimationFrame(frame);
      frame = undefined;
      if (ripples.length && bounds) ink.clearRect(0, 0, bounds.width, bounds.height);
      ripples = [];
      lastMove = undefined;
    },
  };
}

export function createAmbientBackdrop(doc: Document, activity: ActivitySignal): RendererModule {
  const win = doc.defaultView;
  let effects: RendererState['config']['effects'] | undefined;
  let unsubscribe: (() => void) | undefined;
  let surface: Element | null = null;
  let observer: ResizeObserver | undefined;
  let themeObserver: MutationObserver | undefined;
  const themePreference = win?.matchMedia?.('(prefers-color-scheme: dark)');
  let style: HTMLStyleElement | undefined;
  let glow: HTMLDivElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let ripple: ReturnType<typeof createCharacterRipple>;
  let moveListening = false;
  let sleeping = false;
  let wasHome = false;

  function removeCanvas() {
    ripple?.stop();
    if (!canvas) return;
    if (moveListening) doc.removeEventListener('pointermove', pointer, pointerOptions);
    moveListening = false;
    doc.removeEventListener('pointerdown', pointer, pointerOptions);
    canvas.remove();
    canvas = undefined;
    ripple = undefined;
  }

  function resetSurface() {
    removeCanvas();
    glow?.remove();
    glow = undefined;
    observer?.disconnect();
    observer = undefined;
    win?.removeEventListener('resize', layout);
    win?.removeEventListener('scroll', layout, true);
    themeObserver?.disconnect();
    themeObserver = undefined;
    themePreference?.removeEventListener('change', syncTheme);
    surface = null;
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
    let left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(rect.bottom, win.innerHeight);
    for (const sidebar of doc.querySelectorAll("[data-testid='sidebar'], aside")) {
      if (
        sidebar.closest('[hidden], .hidden, [data-aether-ui]') ||
        sidebar.getAttribute('aria-hidden') === 'true'
      )
        continue;
      const sidebarStyle = win.getComputedStyle?.(sidebar);
      if (sidebarStyle?.display === 'none' || sidebarStyle?.visibility === 'hidden') continue;
      const box = sidebar.getBoundingClientRect();
      if (
        box.left <= 24 &&
        box.width >= 120 &&
        box.width < win.innerWidth * 0.6 &&
        box.right > left &&
        box.bottom > Math.max(top, box.top) &&
        box.top < bottom &&
        box.left < rect.right
      ) {
        left = box.right;
      }
    }
    const bounds = {
      left,
      top,
      width: Math.max(0, Math.min(rect.right, win.innerWidth) - left),
      height: Math.max(0, bottom - top),
    };
    if (glow) place(glow, bounds);
    if (!canvas) return;
    place(canvas, bounds);
    ripple?.layout(bounds);
  }

  function syncTheme() {
    if (!glow || !surface || !win || !effects) return;
    const scheme = win.getComputedStyle?.(surface).colorScheme;
    const explicit = scheme?.match(/^(?:only )?(light|dark)$/)?.[1];
    if (glow.style.colorScheme !== (explicit ?? '')) glow.style.colorScheme = explicit ?? '';
    const dark = explicit
      ? explicit === 'dark'
      : win.getComputedStyle?.(glow).color === 'rgb(255, 255, 255)';
    const theme = dark ? 'dark' : 'light';
    if (glow.getAttribute('data-theme') !== theme) glow.setAttribute('data-theme', theme);
    const opacity = String((effects.ambientIntensity / 100) * (dark ? 0.72 : 0.85));
    if (glow.style.opacity !== opacity) glow.style.opacity = opacity;
  }

  function pointer(event: Event) {
    const target = event.target as Element | null;
    if (
      target?.closest?.(excludedPointerTargets) ||
      event.composedPath().some((node) => (node as Element).matches?.(excludedPointerTargets))
    )
      return;
    ripple?.pointer(event);
  }

  function layer<K extends 'div' | 'canvas'>(tag: K, name: string) {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', name);
    node.setAttribute('aria-hidden', 'true');
    node.style.cssText = `${layerStyle}z-index:${tag === 'canvas' ? 36 : 9990};`;
    (doc.body ?? doc.documentElement).append(node);
    return node;
  }

  function sync() {
    const snapshot = activity.getSnapshot();
    const { phase, isRenderActive, reducedMotion } = snapshot;
    const { element: next, isHome } = snapshot.surface
      ? { element: snapshot.surface, isHome: snapshot.isHome }
      : findBackdropSurface(doc);
    const glowEnabled = isHome ? effects?.homeGlow : effects?.convGlow;
    const intensity = glowEnabled ? (effects?.ambientIntensity ?? 0) / 100 : 0;
    const level = isHome ? (effects?.homeRipple ? 'medium' : 'off') : effects?.convRipple;
    const motion = isRenderActive && !reducedMotion;
    const animate = !!snapshot.surface && !!level && level !== 'off' && motion;
    if ((!sleeping && phase === 'sleeping') || wasHome !== isHome) ripple?.stop();
    sleeping = phase === 'sleeping';
    wasHome = isHome;
    if (!win || !next || (!intensity && !animate)) {
      resetSurface();
      return;
    }
    if (next !== surface) {
      resetSurface();
      surface = next;
      style = doc.createElement('style');
      style.setAttribute('data-aether-ui', 'ambient-backdrop');
      style.textContent = AMBIENT_GLOW_CSS;
      (doc.head ?? doc.documentElement).append(style);
      if (win.MutationObserver) {
        themeObserver = new win.MutationObserver(syncTheme);
        for (let node: Element | null = surface; node; node = node.parentElement) {
          themeObserver.observe(node, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme'],
          });
        }
      }
      themePreference?.addEventListener('change', syncTheme);
      if (win.ResizeObserver) {
        observer = new win.ResizeObserver(layout);
        observer.observe(surface);
      }
      win.addEventListener('resize', layout, { passive: true });
      win.addEventListener('scroll', layout, { capture: true, passive: true });
    }

    if (intensity) {
      if (!glow) {
        glow = layer('div', 'ambient-glow');
        glow.style.color = 'light-dark(black, white)';
        appendAuroraOrbs(doc, glow);
      }
      syncTheme();
      if (motion && !sleeping) glow.setAttribute('data-drifting', '');
      else glow.removeAttribute('data-drifting');
    } else {
      glow?.remove();
      glow = undefined;
    }

    if (!animate) removeCanvas();
    else if (!canvas) {
      canvas = layer('canvas', 'ambient-ripple');
      // Read the host's effective scheme through the resolved light-dark() branch.
      canvas.style.color = 'light-dark(black, white)';
      ripple = createCharacterRipple(win, canvas);
      if (ripple) {
        doc.addEventListener('pointerdown', pointer, pointerOptions);
      } else {
        removeCanvas();
        if (!glow) resetSurface();
      }
    }
    ripple?.setStrength(level === 'medium' ? 0.56 : 0.34);
    const listenForMove = !!ripple && effects?.rippleTrigger === 'click-and-move';
    if (listenForMove !== moveListening) {
      moveListening = listenForMove;
      if (listenForMove) doc.addEventListener('pointermove', pointer, pointerOptions);
      else doc.removeEventListener('pointermove', pointer, pointerOptions);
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
      if (effects?.rippleTrigger !== state.config.effects.rippleTrigger) ripple?.resetMove();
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
