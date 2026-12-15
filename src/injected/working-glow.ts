import {
  APPROVAL_GLOW_PALETTE,
  COMPOSER_GLOW_THEMES,
  GLOW_FADE_MS,
  SIDEBAR_GLOW_STYLES,
} from '../shared/effects.ts';
import type { ActivitySignal } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';

const composerAttr = 'data-aether-composer-glow';
const stateAttr = 'data-aether-glow-state';
const sidebarAttr = 'data-aether-sidebar-glow';
const anchorAttr = 'data-aether-glow-anchor';
const compositor = `[${composerAttr}]`;
const sidebar = `[${sidebarAttr}]`;
const approval = `[${stateAttr}="approval"], [${sidebarAttr}="approval"], [data-aether-fade-color="approval"]`;
const fade = `[${stateAttr}="fading"]`;

type Effects = RendererState['config']['effects'];
type Mark = {
  kind: 'composer' | 'sidebar';
  state: 'running' | 'approval';
  timer?: ReturnType<typeof setTimeout>;
};

const paletteCss = Object.entries(COMPOSER_GLOW_THEMES)
  .map(([theme, [light, dark]]) => {
    const colors = light
      .split(' ')
      .map((value, index) => `light-dark(${value}, ${dark.split(' ')[index]})`);
    return `[${composerAttr}="${theme}"] {
    --aether-glow-stops: transparent 8%, ${colors[0]} 28%, ${colors[1]} 48%, ${colors[2]} 67%, transparent 91%;
    --aether-glow-accent: ${colors[0]};
  }`;
  })
  .join('\n');

function glowCss(config: Effects, reducedMotion: boolean) {
  const speed = Math.max(0.25, Math.min(2, config.composerGlowSpeed));
  const [sweep, inner, outer] = SIDEBAR_GLOW_STYLES;
  return `
@property --aether-glow-angle { syntax:"<angle>"; inherits:false; initial-value:25deg; }
@keyframes aether-composer-flow { to { --aether-glow-angle:385deg; } }
@keyframes aether-glow-breathe { 0%, 100% { opacity:.45; } 50% { opacity:1; } }
@keyframes aether-sidebar-sweep { from { transform:translateX(-9%); } to { transform:translateX(9%); } }
@keyframes aether-glow-fade { to { opacity:0; } }
[${anchorAttr}] { position:relative; }

${paletteCss}
${sidebar} { --aether-glow-accent:light-dark(#5269c6, #9eb2ff); }
${approval} {
  --aether-glow-accent:light-dark(${APPROVAL_GLOW_PALETTE.join(', ')});
  --aether-glow-stops:transparent, var(--aether-glow-accent) 24% 76%, transparent;
}
${compositor}::before, ${compositor}::after, ${sidebar}::after {
  content:"";
  position:absolute;
  pointer-events:none;
  box-sizing:border-box;
  border-radius:inherit;
}
${compositor}::before {
  inset:-2px;
  z-index:0;
  box-shadow:0 0 18px color-mix(in srgb, var(--aether-glow-accent) 48%, transparent);
}
${compositor}::after {
  inset:-1px;
  z-index:2;
  padding:2px;
  background:conic-gradient(from var(--aether-glow-angle), var(--aether-glow-stops));
  mask-image:linear-gradient(#000 0 0), linear-gradient(#000 0 0);
  mask-clip:content-box, border-box;
  -webkit-mask-composite:xor;
  mask-composite:exclude;
}
${sidebar}::after {
  z-index:2;
}
${sidebar}[data-aether-sidebar-style="${sweep}"]::after {
  inset:auto 8% 0;
  height:2px;
  background:linear-gradient(90deg, transparent, var(--aether-glow-accent), transparent);
}
${sidebar}[data-aether-sidebar-style="${inner}"]::after {
  inset:0;
  box-shadow:inset 0 0 10px color-mix(in srgb, var(--aether-glow-accent) 40%, transparent);
}
${sidebar}[data-aether-sidebar-style="${outer}"]::after {
  inset:0;
  box-shadow:0 0 8px color-mix(in srgb, var(--aether-glow-accent) 45%, transparent);
}
${sidebar}[${sidebarAttr}="approval"]::after {
  inset:0;
  height:auto;
  background:none;
  box-shadow:inset 0 0 0 1px var(--aether-glow-accent), 0 0 7px color-mix(in srgb, var(--aether-glow-accent) 38%, transparent);
}
${
  reducedMotion
    ? ''
    : `
${compositor}[${stateAttr}="running"]::after {
  animation:aether-composer-flow ${3.6 / speed}s linear infinite;
}
${compositor}[${stateAttr}="approval"]::before, ${compositor}[${stateAttr}="approval"]::after,
${sidebar}[${sidebarAttr}="approval"]::after,
${sidebar}[${sidebarAttr}="running"]:not([data-aether-sidebar-style="${sweep}"])::after {
  animation:aether-glow-breathe 2.1s ease-in-out infinite;
}
${sidebar}[${sidebarAttr}="running"][data-aether-sidebar-style="${sweep}"]::after {
  animation:aether-sidebar-sweep 2.4s ease-in-out infinite alternate, aether-glow-breathe 2.4s ease-in-out infinite;
}
${compositor}${fade}::before, ${compositor}${fade}::after, ${sidebar}${fade}::after {
  animation:aether-glow-fade ${GLOW_FADE_MS}ms ease-out forwards;
}
`
}`;
}

export function createWorkingGlow(doc: Document, activity: ActivitySignal): RendererModule {
  const marks = new Map<Element, Mark>();
  let effects: Effects | undefined;
  let unsubscribe: (() => void) | undefined;
  let sheet: HTMLStyleElement | undefined;
  let css = '';

  function clear(element: Element) {
    clearTimeout(marks.get(element)?.timer);
    marks.delete(element);
    element.removeAttribute(composerAttr);
    element.removeAttribute(stateAttr);
    element.removeAttribute(sidebarAttr);
    element.removeAttribute(anchorAttr);
    element.removeAttribute('data-aether-sidebar-style');
    element.removeAttribute('data-aether-fade-color');
  }

  function reset() {
    for (const element of marks.keys()) clear(element);
    sheet?.remove();
    sheet = undefined;
    css = '';
  }

  function mark(element: Element, next: Mark, config: Effects) {
    const previous = marks.get(element);
    if (previous?.kind !== next.kind) {
      if (previous) clear(element);
      if (doc.defaultView?.getComputedStyle(element).position === 'static') {
        element.setAttribute(anchorAttr, '');
      }
    }
    clearTimeout(previous?.timer);
    marks.set(element, next);
    element.removeAttribute('data-aether-fade-color');
    if (next.kind === 'composer') {
      element.setAttribute(composerAttr, config.composerGlowStyle);
      element.setAttribute(stateAttr, next.state);
    } else {
      element.setAttribute(sidebarAttr, next.state);
      element.setAttribute('data-aether-sidebar-style', config.sidebarGlowStyle);
      element.removeAttribute(stateAttr);
    }
  }

  function sync() {
    const config = effects;
    const { composer, phase, sidebarStates, isRenderActive, reducedMotion } =
      activity.getSnapshot();
    if (!config || (!config.composerGlow && !config.sidebarGlow) || !isRenderActive) {
      reset();
      return;
    }
    const currentCss = glowCss(config, reducedMotion);
    if (!sheet) {
      sheet = doc.createElement('style');
      sheet.setAttribute('data-aether-ui', 'working-glow');
      (doc.head ?? doc.documentElement).append(sheet);
    }
    if (css !== currentCss) {
      css = currentCss;
      sheet.textContent = css;
    }

    const working = phase === 'thinking' || phase === 'tool_running' || phase === 'streaming';
    const active = new Map<Element, Mark>();
    if (composer && config.composerGlow && (working || phase === 'waiting_approval')) {
      active.set(composer, {
        kind: 'composer',
        state: phase === 'waiting_approval' ? 'approval' : 'running',
      });
    }
    if (config.sidebarGlow) {
      for (const [row, state] of sidebarStates) active.set(row, { kind: 'sidebar', state });
    }
    for (const [element, next] of active) mark(element, next, config);
    for (const [element, previous] of marks) {
      if (active.has(element)) continue;
      const enabled =
        previous.kind === 'composer'
          ? config.composerGlow && element === composer
          : config.sidebarGlow;
      if (!enabled || !element.isConnected || reducedMotion) clear(element);
      else if (previous.timer === undefined) {
        if (previous.kind === 'composer' && previous.state === 'approval') {
          element.setAttribute('data-aether-fade-color', 'approval');
        }
        element.setAttribute(stateAttr, 'fading');
        previous.timer = setTimeout(() => clear(element), GLOW_FADE_MS);
      }
    }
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
      reset();
    },
  };
}
