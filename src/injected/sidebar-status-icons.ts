import type { ActivitySignal } from './activity-signal.ts';
import type { RendererModule, RendererState } from './index.ts';
import {
  findSidebarStatusRows,
  readSidebarNativeStatus,
  sidebarRowConversationId,
} from './selectors.ts';

type StatusKind = 'approval' | 'error' | 'running' | 'subagent' | 'unread';

const svgNamespace = 'http://www.w3.org/2000/svg';
const statusSlot = '.agy-row-status';
const statusAttr = 'data-aether-status-icon';
const icon = '[data-aether-ui="sidebar-status-icon"]';
const replacedSlot = `${statusSlot}[${statusAttr}]:has(> ${icon})`;
const shape = (kind: StatusKind, part: string) =>
  `${icon}[data-aether-status-kind="${kind}"] .aether-status-${part}`;
const pulse = shape('running', 'pulse');
const ripple = shape('approval', 'ripple');
const core = shape('approval', 'core');
const orbit = shape('subagent', 'orbit');

const staticCss = `
${replacedSlot} { font-size: 0 !important; line-height: 0 !important; color: transparent; }
${replacedSlot} > :not(${icon}) { display: none !important; }
${icon} { display: block; flex: none; pointer-events: none; }
[${statusAttr}] > ${icon} { color: light-dark(#6482f6, #9ab7ff); }
${icon}[data-aether-status-kind="approval"] { color: light-dark(#d49a42, #f3c87a); }
${icon}[data-aether-status-kind="subagent"] { color: light-dark(#007c96, #57dcf7); }
${icon}[data-aether-status-kind="error"] { color: light-dark(#d14343, #f27878); }
${pulse} { stroke-dasharray: none; }
${ripple}, ${core}, ${orbit} { transform-origin: center; transform-box: view-box; }
[${statusAttr}]:not(${statusSlot}) > ${icon} { margin-inline-start: auto; }
[${statusAttr}]:not(${statusSlot}):is(:hover, :focus-within) > ${icon} { opacity: 0; }
@media (forced-colors: active) {
  [${statusAttr}] > ${icon}[data-aether-status-kind] { color: CanvasText; }
}
`;

const motionCss = `
@media (prefers-reduced-motion: no-preference) {
  ${pulse} { stroke-dasharray: 12 12; animation: aether-status-pulse-trace 3s linear infinite; }
  ${ripple} { animation: aether-status-ripple 2s cubic-bezier(0.2, 0.7, 0.3, 1) infinite; }
  ${core} { animation: aether-status-beacon 2.1s ease-in-out infinite; }
  ${orbit} { animation: aether-status-orbit 2.4s linear infinite; }
}
@keyframes aether-status-pulse-trace {
  0% { stroke-dashoffset: 24; opacity: 0.45; }
  45% { opacity: 1; }
  100% { stroke-dashoffset: -24; opacity: 0.45; }
}
@keyframes aether-status-ripple {
  from { transform: scale(0.76); opacity: 0.55; }
  to { transform: scale(1.3); opacity: 0; }
}
@keyframes aether-status-beacon {
  0%, 100% { transform: scale(0.92); opacity: 0.62; }
  50% { transform: scale(1.05); opacity: 0.96; }
}
@keyframes aether-status-orbit { to { transform: rotate(360deg); } }
`;

function createIcon(doc: Document, kind: StatusKind) {
  function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) {
    const element = doc.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    return element;
  }

  const node = svg('svg', {
    viewBox: '0 0 16 16',
    width: '16',
    height: '16',
    'aria-hidden': 'true',
    'data-aether-ui': 'sidebar-status-icon',
    'data-aether-status-kind': kind,
  });
  const circle = (r: string, attrs: Record<string, string>) =>
    svg('circle', { cx: '8', cy: '8', r, ...attrs });
  const fill = { fill: 'currentColor' };
  const ring = { fill: 'none', stroke: 'currentColor' };

  switch (kind) {
    case 'running': {
      const trace = {
        d: 'M1.5 8.5H4.2L5.8 4.2L8.1 11.8L10.1 6.3L11.5 8.5H14.5',
        ...ring,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      };
      node.append(
        svg('path', { ...trace, 'stroke-opacity': '0.24', 'stroke-width': '1.45' }),
        svg('path', {
          ...trace,
          class: 'aether-status-pulse',
          'stroke-width': '1.65',
          'stroke-dasharray': '12 12',
        }),
      );
      break;
    }
    case 'approval':
      node.append(
        circle('4.8', {
          ...ring,
          class: 'aether-status-ripple',
          'stroke-opacity': '0.7',
          'stroke-width': '1.35',
        }),
        circle('3.4', { ...fill, 'fill-opacity': '0.16' }),
        circle('2.1', { ...fill, class: 'aether-status-core' }),
      );
      break;
    case 'subagent': {
      const satellite = svg('g', { class: 'aether-status-orbit' });
      satellite.append(circle('1.45', { ...fill, cy: '2.6' }));
      node.append(
        circle('5.4', {
          ...ring,
          'stroke-opacity': '0.26',
          'stroke-width': '1.2',
          'stroke-dasharray': '2.2 2',
        }),
        circle('2.1', { ...fill, 'fill-opacity': '0.88' }),
        satellite,
      );
      break;
    }
    case 'unread':
      node.append(circle('4.2', { ...fill, 'fill-opacity': '0.18' }), circle('2.3', fill));
      break;
    case 'error':
      node.append(
        circle('4.3', { ...ring, 'stroke-opacity': '0.45', 'stroke-width': '1.2' }),
        circle('2.25', fill),
      );
      break;
  }
  return node;
}

export function createSidebarStatusIcons(doc: Document, activity: ActivitySignal): RendererModule {
  const rendered = new Map<
    Element,
    { node: SVGSVGElement; container: Element; kind: StatusKind }
  >();
  let enabled = false;
  let workers: RendererState['workers'];
  let runningWorkers = new Set<string>();
  let unsubscribe: (() => void) | undefined;
  let style: HTMLStyleElement | undefined;
  let animated: boolean | undefined;

  function clear(row: Element) {
    const entry = rendered.get(row);
    entry?.node.remove();
    entry?.container.removeAttribute(statusAttr);
    rendered.delete(row);
  }

  function sync() {
    if (!enabled) {
      for (const row of rendered.keys()) clear(row);
      style?.remove();
      style = undefined;
      animated = undefined;
      return;
    }

    const { sidebarStates, isRenderActive, reducedMotion } = activity.getSnapshot();
    const animate = isRenderActive && !reducedMotion;
    if (!style) {
      style = doc.createElement('style');
      style.setAttribute('data-aether-ui', 'sidebar-status-icons');
      (doc.head ?? doc.documentElement).append(style);
    }
    if (animate !== animated) {
      animated = animate;
      style.textContent = staticCss + (animate ? motionCss : '');
    }

    const active = new Set<Element>();
    for (const row of findSidebarStatusRows(doc)) {
      const activityKind = sidebarStates.get(row);
      const nativeKind = readSidebarNativeStatus(row);
      const id = runningWorkers.size ? sidebarRowConversationId(row) : undefined;
      const subagent = id !== undefined && runningWorkers.has(id);
      let kind: StatusKind | undefined;
      if (activityKind === 'approval') kind = 'approval';
      else if (nativeKind === 'error') kind = 'error';
      else if (activityKind === 'running') kind = 'running';
      else if (subagent) kind = 'subagent';
      else kind = nativeKind;
      if (!kind) continue;

      active.add(row);
      const container = row.querySelector(statusSlot) ?? row;
      const previous = rendered.get(row);
      if (previous?.kind === kind && previous.container === container) {
        if (previous.node.parentElement !== container) container.append(previous.node);
        if (container.getAttribute(statusAttr) !== kind) container.setAttribute(statusAttr, kind);
        continue;
      }

      const node = createIcon(doc, kind);
      clear(row);
      container.setAttribute(statusAttr, kind);
      container.append(node);
      rendered.set(row, { node, container, kind });
    }
    for (const row of rendered.keys()) {
      if (!active.has(row)) clear(row);
    }
  }

  function update(state: RendererState) {
    const nextEnabled = state.config.effects.sidebarStatusIcons;
    const enabledChanged = nextEnabled !== enabled;
    enabled = nextEnabled;
    let workersChanged = false;
    if (workers !== state.workers) {
      workers = state.workers;
      const ids = new Set<string>();
      for (const { status, conversationId } of workers ?? []) {
        if (status === 'running' && conversationId) ids.add(conversationId);
      }
      workersChanged =
        ids.size !== runningWorkers.size || [...ids].some((id) => !runningWorkers.has(id));
      runningWorkers = ids;
    }
    if (enabledChanged || (enabled && workersChanged)) sync();
  }

  return {
    mount(state) {
      unsubscribe = activity.subscribe(sync);
      update(state);
    },
    update,
    unmount() {
      unsubscribe?.();
      unsubscribe = undefined;
      enabled = false;
      workers = undefined;
      runningWorkers.clear();
      sync();
    },
  };
}
