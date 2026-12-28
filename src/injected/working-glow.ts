import {
  APPROVAL_GLOW_PALETTE,
  COMPOSER_GLOW_THEMES,
  GLOW_FADE_MS,
  SIDEBAR_GLOW_STYLES,
  SUBAGENT_GLOW_PALETTE,
} from '../shared/effects.ts';
import type { ActivitySignal } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';
import { composerGitAnchorAttribute, findSidebarConversationRowsByIds } from './selectors.ts';

export const composerAttr = 'data-aether-composer-glow';
export const stateAttr = 'data-aether-glow-state';
export const sidebarAttr = 'data-aether-sidebar-glow';
export const sidebarStyleAttr = 'data-aether-sidebar-style';
const anchorAttr = 'data-aether-glow-anchor';
const fade = `[${stateAttr}="fading"]`;
const nativeSpinner =
  ":is(.animate-spin, [data-testid='status-loading-spinner'], [aria-label*='loading' i])";
const protectedIcon = `:is([${sidebarAttr}="approval"], [data-approval-required="true"], [data-testid="attention-dot"], [data-status-kind="blocked"], [data-testid="status-blocked"], [data-status*="approval" i], [data-status="error" i], [data-status="failed" i], [data-testid*="approval" i], [data-testid*="error" i], [aria-label*="approval" i], [aria-label*="error" i], [aria-label*="failed" i], [aria-label*="审批"], [aria-label*="错误"], [aria-label*="失败"], [data-aether-ui="sidebar-status-icon"])`;
const hideNativeSpinnerCss = (scope: string) => `
${scope}[${sidebarAttr}="running"]:not(${fade}) ${nativeSpinner}:not(${protectedIcon}, ${protectedIcon} *, :has(${protectedIcon})) {
  display:none !important;
}
`;

type Effects = RendererState['config']['effects'];
type Mark = (
  | { kind: 'composer'; state: 'running' | 'approval' }
  | { kind: 'sidebar'; state: 'running' | 'approval' | 'subagent' }
) & { timer?: ReturnType<typeof setTimeout> };

const paletteCss = (scope: string) =>
  Object.entries(COMPOSER_GLOW_THEMES)
    .map(([theme, [light, dark]]) => {
      const colors = light
        .split(' ')
        .map((value, index) => `light-dark(${value}, ${dark.split(' ')[index]})`);
      return `${scope}[${composerAttr}="${theme}"] {
    --aether-glow-stops: transparent 8%, ${colors[0]} 28%, ${colors[1]} 48%, ${colors[2]} 67%, transparent 91%;
    --aether-glow-accent: ${colors[0]};
  }`;
    })
    .join('\n');

export const GLOW_ANGLE_PROPERTY_CSS =
  '@property --aether-glow-angle { syntax:"<angle>"; inherits:false; initial-value:25deg; }';

export function buildGlowCss(config: Effects, reducedMotion: boolean, scope = '') {
  const compositor = `${scope}[${composerAttr}]`;
  const sidebar = `${scope}[${sidebarAttr}]`;
  const approval = `${scope}[${stateAttr}="approval"], ${sidebar}[${sidebarAttr}="approval"], ${scope}[data-aether-fade-color="approval"]`;
  const subagent = `${scope}[${sidebarAttr}="subagent"]`;
  const sidebarWorking = `${scope}:is([${sidebarAttr}="running"], [${sidebarAttr}="subagent"])`;
  const speed = Math.max(0.25, Math.min(2, config.composerGlowSpeed));
  const sidebarSpeed = config.sidebarGlowSpeed;
  const sidebarColor =
    config.sidebarGlowColor === 'sync' ? config.composerGlowStyle : config.sidebarGlowColor;
  const [sidebarLight, sidebarDark] = COMPOSER_GLOW_THEMES[sidebarColor];
  const thickness = config.composerGlowThickness;
  const [sweep, inner, outer] = SIDEBAR_GLOW_STYLES;
  return `
@keyframes aether-composer-flow { to { --aether-glow-angle:385deg; } }
@keyframes aether-glow-breathe { 0%, 100% { opacity:.45; } 50% { opacity:1; } }
@keyframes aether-sidebar-sweep { from { transform:translateX(-9%); } to { transform:translateX(9%); } }
@keyframes aether-glow-fade { to { opacity:0; } }
${scope}[${anchorAttr}] { position:relative; }

${paletteCss(scope)}
${sidebar} { --aether-glow-accent:light-dark(${sidebarLight.split(' ')[0]}, ${sidebarDark.split(' ')[0]}); }
${approval} {
  --aether-glow-accent:light-dark(${APPROVAL_GLOW_PALETTE.join(', ')});
  --aether-glow-stops:transparent, var(--aether-glow-accent) 24% 76%, transparent;
}
${subagent}, ${scope}[data-aether-fade-color="subagent"] {
  --aether-glow-accent:light-dark(${SUBAGENT_GLOW_PALETTE.join(', ')});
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
  inset:-${thickness}px;
  z-index:2;
  padding:${thickness}px;
  background:conic-gradient(from var(--aether-glow-angle, 25deg), var(--aether-glow-stops));
  mask-image:linear-gradient(#000 0 0), linear-gradient(#000 0 0);
  mask-clip:content-box, border-box;
  -webkit-mask-composite:xor;
  mask-composite:exclude;
}
${sidebar}::after {
  z-index:2;
}
${sidebar}[${sidebarStyleAttr}="${sweep}"]::after {
  inset:auto 8% 0;
  height:2px;
  background:linear-gradient(90deg, transparent, var(--aether-glow-accent), transparent);
}
${sidebar}[${sidebarStyleAttr}="${inner}"]::after {
  inset:0;
  box-shadow:inset 0 0 10px color-mix(in srgb, var(--aether-glow-accent) 40%, transparent);
}
${sidebar}[${sidebarStyleAttr}="${outer}"]::after {
  inset:0;
  box-shadow:0 0 8px color-mix(in srgb, var(--aether-glow-accent) 45%, transparent);
}
${sidebar}[${sidebarAttr}="approval"]::after {
  inset:0;
  height:auto;
  background:none;
  box-shadow:inset 0 0 0 1px var(--aether-glow-accent), 0 0 7px color-mix(in srgb, var(--aether-glow-accent) 38%, transparent);
}
${config.sidebarGlow && config.sidebarHideNativeSpinner ? hideNativeSpinnerCss(scope) : ''}
${
  reducedMotion
    ? ''
    : `
${compositor}[${stateAttr}="running"]::after {
  animation:aether-composer-flow ${3.6 / speed}s linear infinite;
}
${compositor}[${stateAttr}="approval"]::before, ${compositor}[${stateAttr}="approval"]::after {
  animation:aether-glow-breathe 2.1s ease-in-out infinite;
}
${sidebar}[${sidebarAttr}="approval"]::after,
${sidebarWorking}:not([${sidebarStyleAttr}="${sweep}"])::after {
  animation:aether-glow-breathe ${2.1 / sidebarSpeed}s ease-in-out infinite;
}
${sidebarWorking}[${sidebarStyleAttr}="${sweep}"]::after {
  animation:aether-sidebar-sweep ${2.4 / sidebarSpeed}s ease-in-out infinite alternate, aether-glow-breathe ${2.4 / sidebarSpeed}s ease-in-out infinite;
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
  let workers: RendererState['workers'];
  let workerConversationIds = new Set<string>();

  function updateWorkers(next: RendererState['workers']) {
    if (workers === next) return false;
    workers = next;
    const ids = new Set<string>();
    for (const { status, conversationId } of next ?? []) {
      if (status === 'running' && conversationId) ids.add(conversationId);
    }
    if (
      ids.size === workerConversationIds.size &&
      [...ids].every((id) => workerConversationIds.has(id))
    )
      return false;
    workerConversationIds = ids;
    return true;
  }

  function clear(element: Element) {
    clearTimeout(marks.get(element)?.timer);
    marks.delete(element);
    element.removeAttribute(composerAttr);
    element.removeAttribute(stateAttr);
    element.removeAttribute(sidebarAttr);
    element.removeAttribute(anchorAttr);
    element.removeAttribute(sidebarStyleAttr);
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
    const [styleAttr, style] =
      next.kind === 'composer'
        ? [composerAttr, config.composerGlowStyle]
        : [sidebarStyleAttr, config.sidebarGlowStyle];
    if (
      previous?.kind === next.kind &&
      previous.state === next.state &&
      previous.timer === undefined &&
      element.getAttribute(styleAttr) === style
    )
      return;
    if (previous?.kind !== next.kind) {
      if (previous) clear(element);
      if (
        doc.defaultView?.getComputedStyle?.(element)?.position === 'static' ||
        element.hasAttribute(composerGitAnchorAttribute)
      ) {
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
      element.setAttribute(sidebarStyleAttr, config.sidebarGlowStyle);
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
    const currentCss = GLOW_ANGLE_PROPERTY_CSS + buildGlowCss(config, reducedMotion);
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
      for (const row of findSidebarConversationRowsByIds(doc, workerConversationIds)) {
        if (!active.has(row)) active.set(row, { kind: 'sidebar', state: 'subagent' });
      }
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
        if (
          previous.state === 'subagent' ||
          (previous.kind === 'composer' && previous.state === 'approval')
        ) {
          element.setAttribute('data-aether-fade-color', previous.state);
        }
        element.setAttribute(stateAttr, 'fading');
        previous.timer = setTimeout(() => clear(element), GLOW_FADE_MS);
      }
    }
  }

  return {
    mount(state) {
      effects = state.config.effects;
      updateWorkers(state.workers);
      unsubscribe = activity.subscribe(sync);
      sync();
    },
    update(state) {
      const workersChanged = updateWorkers(state.workers);
      if (effects === state.config.effects && !workersChanged) return;
      effects = state.config.effects;
      sync();
    },
    unmount() {
      unsubscribe?.();
      unsubscribe = undefined;
      effects = undefined;
      updateWorkers(undefined);
      reset();
    },
  };
}
