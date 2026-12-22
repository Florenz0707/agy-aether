import type { AetherConfig } from '../shared/config.ts';
import type { WorkerSummary } from '../shared/subagents.ts';
import {
  formatDuration,
  formatModelShortName,
  formatPercent,
  formatResetCountdown,
  formatTokens,
  resolveQuotaColorMap,
  resolveQuotaTone,
  type ContextCategory,
  type QuotaSnapshot,
  type TelemetrySnapshot,
  type TurnMetrics,
  type TurnToolCall,
  type TokenUnit,
  type QuotaTone,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findActiveConversationId,
  findAssistantResponseAnchors,
  findComposerTelemetryPlacement,
  findResponseToolbar,
  findResponseToolbarRow,
  isConversationStreaming,
  isCurrentAssistantReply,
  isHorizontalFlex,
  isResponseArea,
  responseLabelAttributes,
  responseControlSelector,
  responseToolbarSelector,
  resolveAssistantResponseStepIndex,
  getResponseTurnIndex,
  sessionAnchorAttributes,
  sessionAnchorSelector,
  telemetryAnchorSelector,
} from './selectors.ts';

import {
  attachTooltip,
  createButton,
  createPopConfirm,
  createProgressBar,
  createStackedBar,
  ensureUiKitStyle,
  type StackedBarSegment,
} from './ui-kit.ts';

const own = '[data-aether-ui]';
const uiStyleSelector = 'style[data-aether-ui="ui-kit-style"]';
const svg = 'http://www.w3.org/2000/svg';
const dashboardTitle = 'Aether 遥测仪表盘';
const quotaWindows = [
  { key: '5h', label: '5 小时窗口', short: '5h', flag: 'showQuota5h' },
  { key: 'weekly', label: '一周窗口', short: '周', flag: 'showQuotaWeekly' },
] as const;
const contextSegments = {
  system: { label: '系统', color: 'var(--aether-ui-accent)' },
  tools: { label: '工具', color: 'var(--aether-telemetry-cyan)' },
  history: { label: '对话历史', color: 'var(--aether-telemetry-violet)' },
  current: { label: '本轮输入', color: 'var(--aether-telemetry-amber)' },
} as const satisfies Record<ContextCategory['kind'], Omit<StackedBarSegment, 'value'>>;

type TelemetryFlags = AetherConfig['telemetry'];
const quotaColors = {
  healthy: 'var(--aether-telemetry-green)',
  normal: 'var(--aether-ui-accent)',
  warning: 'var(--aether-telemetry-amber)',
  critical: 'var(--aether-ui-danger)',
} satisfies Record<QuotaTone, string>;
export const quotaThemeColors = {
  healthy: 'var(--aether-ui-success)',
  normal: 'var(--aether-ui-accent)',
  warning: 'var(--aether-ui-warning)',
  critical: 'var(--aether-ui-danger)',
} satisfies Record<QuotaTone, string>;

export function readableQuotaColor(color: string) {
  return `color-mix(in srgb, ${color} 40%, light-dark(#171717, #f7f7f7))`;
}

const css = `
.aether-telemetry {
  --aether-telemetry-quiet: color-mix(in srgb, var(--aether-ui-muted) 17%, transparent);
  --aether-telemetry-green: light-dark(#258267, #73c5a6);
  --aether-telemetry-cyan: light-dark(#278799, #70bfcd);
  --aether-telemetry-violet: light-dark(#8263b3, #b6a0de);
  --aether-telemetry-amber: light-dark(#94611d, #e1b36d);
  position: relative; display: inline-flex; align-items: center; gap: 4px;
  flex: 0 1 auto; min-inline-size: 0; margin: 2px 4px;
  font: 11px/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
.aether-telemetry-metrics {
  display: flex; flex-wrap: wrap; align-items: center; color: var(--aether-ui-muted);
}
.aether-telemetry-metrics[hidden] { display: none; }
.aether-telemetry-metric {
  display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; padding-inline: 5px;
}
.aether-telemetry-metric + .aether-telemetry-metric {
  border-inline-start: 1px solid var(--aether-telemetry-quiet);
}
.aether-telemetry-metric strong { color: var(--telemetry-tone, var(--aether-ui-fg)); font-weight: 600; }
.aether-telemetry-dot {
  display: inline-block; flex: none; inline-size: 5px; block-size: 5px;
  border-radius: 50%; background: var(--telemetry-tone, currentColor);
}
/* Blend custom colors toward a contrasting foreground on either theme. */
${Object.entries(quotaColors)
  .map(
    ([tone, fallback]) => `
.aether-telemetry [data-tone="${tone}"] { --telemetry-tone: ${fallback}; }
`,
  )
  .join('')}
${Object.entries(quotaThemeColors)
  .map(
    ([tone, fallback]) => `
.aether-telemetry [data-quota][data-tone="${tone}"] {
  --telemetry-tone: var(--aether-quota-${tone}-safe, ${fallback});
}
`,
  )
  .join('')}
.aether-telemetry[data-indicator-tone="muted"]:not(.aether-telemetry-popover)
  .aether-telemetry-metric [data-tone]:not([data-tone="critical"]) {
  --telemetry-tone: var(--aether-ui-muted);
}
.aether-telemetry [data-tone="muted"] { --telemetry-tone: var(--aether-ui-muted); }
.aether-telemetry .aether-button[data-size="icon"] {
  flex: none; inline-size: 28px; min-block-size: 28px; color: var(--aether-ui-muted);
}
.aether-telemetry .aether-button[aria-expanded="true"] {
  color: var(--aether-ui-fg); background: color-mix(in srgb, var(--aether-ui-fg) 8%, transparent);
}
.aether-telemetry.aether-telemetry-popover {
  position: fixed; z-index: 2147483640; left: 8px; bottom: 8px;
  width: min(404px, 90vw, calc(100vw - 16px)); max-height: min(560px, 62vh); overflow: auto;
  display: grid; gap: 10px; margin: 0; padding: 12px; border-radius: 16px;
  border: 1px solid var(--aether-ui-border); background: var(--aether-ui-popover);
  box-shadow: light-dark(0 12px 32px #19274c26, 0 14px 36px #0009);
}
.aether-telemetry.aether-telemetry-popover[hidden] { display: none; }
.aether-telemetry :is(h2, h3, h4, p) { margin: 0; }
.aether-telemetry h2 { font-size: 13px; }
.aether-telemetry h3 { font-size: 12px; }
.aether-telemetry h4 { font-size: 11.5px; font-weight: 600; overflow-wrap: anywhere; }
.aether-telemetry-row {
  display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px;
}
.aether-telemetry-note { color: var(--aether-ui-muted); }
.aether-telemetry-note[data-tone="warning"] { color: var(--aether-ui-warning); }
.aether-telemetry-status {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px;
  color: var(--aether-ui-fg); background: color-mix(in srgb, var(--aether-ui-fg) 7%, transparent);
}
.aether-telemetry-card {
  display: grid; gap: 8px; min-inline-size: 0; padding: 10px 11px; border-radius: 11px;
  background: var(--aether-ui-card); border: 1px solid var(--aether-telemetry-quiet);
  box-shadow: 0 1px 3px light-dark(#16223e10, #0004);
}
.aether-telemetry .aether-telemetry-workers-trigger {
  min-block-size: 22px; padding: 0 5px; white-space: nowrap;
  color: var(--aether-ui-muted); font: inherit;
}
.aether-telemetry-worker-activity {
  color: var(--aether-ui-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.aether-telemetry-worker + .aether-telemetry-worker {
  border-block-start: 1px solid var(--aether-telemetry-quiet); padding-block-start: 8px;
}
.aether-telemetry-quota-group, .aether-telemetry-meter { display: grid; gap: 4px; min-inline-size: 0; }
.aether-telemetry-quota-group + .aether-telemetry-quota-group {
  border-block-start: 1px solid var(--aether-telemetry-quiet); padding-block-start: 8px;
}
.aether-telemetry-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 10px; }
.aether-telemetry-usage { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.aether-telemetry-usage .aether-telemetry-row { display: grid; gap: 2px; }
.aether-telemetry-legend-label { display: inline-flex; align-items: center; gap: 4px; }
.aether-telemetry-meter[data-tone] strong { color: var(--telemetry-tone); }
.aether-telemetry-meter[data-tone] .aether-progress-fill { background: var(--telemetry-tone); }
.aether-telemetry .aether-stacked-bar { block-size: 8px; }
.aether-telemetry-rate { font-size: 15px; font-weight: 600; }
.aether-telemetry-sparkline { width: 82px; height: 24px; color: var(--aether-telemetry-cyan); }
.aether-telemetry-sparkline[data-empty] { color: var(--aether-ui-muted); opacity: .55; }
.aether-ui[data-aether-ui='turn-metrics'] {
  display: inline-flex; align-items: center; min-inline-size: 0;
  margin-inline-start: auto; white-space: nowrap; color: var(--aether-ui-muted, GrayText);
  font: 12px/1.45 system-ui, sans-serif; font-weight: 400; font-variant-numeric: tabular-nums;
}
.aether-ui[data-aether-ui='turn-metrics'][data-after-meta] { margin-inline-start: 8px; }
[data-aether-ui='turn-metrics'] > span {
  min-inline-size: 0; overflow: hidden; text-overflow: ellipsis;
}
.aether-ui[data-aether-ui='turn-timing'] {
  color: var(--aether-ui-muted, GrayText);
  font: 11px/1.45 system-ui, sans-serif; font-weight: 400;
}
.aether-ui[data-aether-ui='turn-timing'] .aether-button,
.aether-ui[data-aether-ui='turn-timing-list'] .aether-button {
  flex: none; min-block-size: 22px; padding: 0 4px;
  color: var(--aether-ui-muted, GrayText); font: inherit;
  font-weight: 400;
}
.aether-telemetry-chevron { display: inline-block; white-space: pre; }
[data-aether-ui='turn-timing'] .aether-button[aria-expanded="true"] .aether-telemetry-chevron {
  transform: rotate(90deg);
}
.aether-ui[data-aether-ui='turn-timing-list'] {
  display: grid; gap: 4px; margin: 4px 0 6px; padding: 4px 0 4px 10px; list-style: none;
  border-inline-start: 1px solid var(--aether-ui-border);
  color: var(--aether-ui-muted, GrayText); font: 13px/1.55 system-ui, sans-serif;
  font-weight: 400; font-variant-numeric: tabular-nums;
}
.aether-ui[data-aether-ui='turn-metrics'] *,
.aether-ui[data-aether-ui='turn-timing'] *,
.aether-ui[data-aether-ui='turn-timing-list'] * {
  font-weight: 400;
}
[data-aether-ui='turn-timing-list'][hidden] {
  display: none;
}
.aether-telemetry-tool { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.aether-telemetry-tool-name { font-weight: 400; overflow-wrap: anywhere; }
.aether-telemetry-tool-actions { display: flex; gap: 8px; }

`;

function formatToolDuration(ms: number) {
  if (ms < 1_000) return '<1s';
  if (ms < 60_000) return `${Math.min(59.9, Number((ms / 1_000).toFixed(1)))}s`;
  return formatDuration(ms);
}

type AggregatedTool = { name: string; count: number; durationMs: number | null };

export function aggregateTurnTools(tools: TurnToolCall[]): AggregatedTool[] {
  const groups: AggregatedTool[] = [];
  for (const { name, durationMs } of tools) {
    const previous = groups.at(-1);
    if (previous?.name === name) {
      previous.count++;
      if (durationMs !== null) previous.durationMs = (previous.durationMs ?? 0) + durationMs;
    } else {
      groups.push({ name, count: 1, durationMs });
    }
  }
  return groups;
}

function formatTotalToolDuration(ms: number) {
  if (ms < 1_000) return '<1 秒';
  const seconds = Math.floor(ms / 1_000);
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分钟 ${seconds % 60} 秒`;
}

function lastNativeChild(parent: Element) {
  return Array.from(parent.children).findLast((child) => !child.matches(own));
}

function hasNativeResponseControl(element: Element) {
  return (
    element.matches(responseControlSelector) ||
    Array.from(element.querySelectorAll(responseControlSelector)).some(
      (control) => !control.closest(own),
    )
  );
}

function recentSpeed(value: number | null, unit: TokenUnit) {
  return value === null ? '— tok/s' : `${formatTokens(value, unit)} tok/s`;
}

function quotaStatus(quota: QuotaSnapshot | undefined) {
  if (!quota) return { label: '等待连接', tone: 'muted' };
  if (quota.offline)
    return {
      label: quota.groups.length ? '离线缓存' : '离线',
      tone: 'warning',
      marker: 'data-offline',
    };
  if (quota.stale) return { label: '缓存', tone: 'warning', marker: 'data-stale' };
  return { label: '实时已连接', tone: 'healthy' };
}

function matchedTurns(anchors: Element[], turns: TurnMetrics[]) {
  const byStep = new Map(turns.map((turn, index) => [turn.stepIndex, index]));
  const used = new Set<number>();
  const result = new Map<Element, number>();
  const candidates = anchors.map((anchor) => ({
    anchor,
    step: resolveAssistantResponseStepIndex(anchor),
    ordinal: getResponseTurnIndex(anchor),
  }));
  function assign(anchor: Element, index: number | undefined) {
    if (index === undefined || !turns[index] || used.has(index)) return;
    result.set(anchor, index);
    used.add(index);
  }
  for (const { anchor, step } of candidates) {
    if (step !== null) assign(anchor, byStep.get(step));
  }
  for (const { anchor, ordinal } of candidates) {
    if (!result.has(anchor) && ordinal !== null) assign(anchor, ordinal);
  }
  let start = 0;
  let pending: Element[] = [];
  function fill(end: number) {
    if (!pending.length) return;
    const available = [];
    for (let i = start; i < end; i++) if (!used.has(i)) available.push(i);
    const chosen = available.slice(Math.max(0, available.length - pending.length));
    for (const [index, anchor] of pending.entries()) assign(anchor, chosen[index]);
    pending = [];
  }
  for (const { anchor, step, ordinal } of candidates) {
    const identified = result.get(anchor);
    if (identified !== undefined) {
      fill(identified);
      start = Math.max(start, identified + 1);
    } else if (
      step === null &&
      ordinal === null &&
      !anchor.matches("[data-streaming='true'], [data-status='streaming'], [aria-busy='true']")
    )
      pending.push(anchor);
  }
  fill(turns.length);
  return [...result].flatMap(([anchor, index]) => {
    const turn = turns[index];
    return turn ? [[anchor, turn] as const] : [];
  });
}

function footerDuration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
}

function summary(turn: TurnMetrics, { turnFooterFields: fields, tokenUnit }: TelemetryFlags) {
  const model = fields.model && formatModelShortName(turn.model);
  return [
    fields.tokens && `${formatTokens(turn.totalTokens, tokenUnit)} Token`,
    fields.duration && turn.durationMs !== null && footerDuration(turn.durationMs),
    fields.cacheHit && `缓存 ${(turn.cacheHitRate * 100).toFixed(1)}%`,
    model && `${model}`,
    fields.subagent &&
      turn.subagentTokens > 0 &&
      `子智能体 ${formatTokens(turn.subagentTokens, tokenUnit)} Token`,
  ]
    .filter(Boolean)
    .join(' · ');
}

const workerBackendLabels = { codex: 'Codex', claude: 'Claude', 'direct-api': 'Direct API' };

export function createTelemetryUi(
  doc: Document,
  { managedActivation = false } = {},
): RendererModule {
  let context: RendererContext;
  let state: RendererState;
  let events: AbortController | undefined;
  let observer: MutationObserver | undefined;
  let routeTimer: ReturnType<typeof setInterval> | undefined;
  let lastHref: string | undefined;
  let style: HTMLStyleElement | undefined;
  let view: ReturnType<typeof createComposerView> | undefined;
  let activeId: string | null | undefined;
  let activeRequest = 0;
  let activationPending = false;
  let stateTelemetry: RendererState['telemetry'];
  let snapshot: TelemetrySnapshot | null = null;
  const footers = new Map<Element, ReturnType<typeof createFooter>>();
  const timings = new Map<Element, ReturnType<typeof createTiming>>();
  const expandedSteps = new Set<number>();
  const fullToolSteps = new Set<number>();
  let timingId = 0;
  let clock:
    | { anchor: Element; stepIndex: number | null; startedAt: number; initialDuration: number }
    | undefined;
  let turnTimer: ReturnType<typeof setInterval> | undefined;
  let tickTurn: (() => void) | undefined;
  let blurred = false;

  function stopTurnTimer() {
    clearInterval(turnTimer);
    turnTimer = undefined;
    tickTurn = undefined;
  }

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, value = '') {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', '');
    if (value) node.textContent = value;
    return node;
  }

  function styled<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text?: string) {
    const node = element(tag, text);
    node.className = `aether-telemetry-${name}`;
    return node;
  }

  function dashboardIcon() {
    const icon = doc.createElementNS(svg, 'svg');
    icon.setAttribute('data-aether-ui', '');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '16');
    icon.setAttribute('height', '16');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.7');
    for (const x of ['3', '13']) {
      for (const y of ['3', '13']) {
        const rect = doc.createElementNS(svg, 'rect');
        rect.setAttribute('data-aether-ui', '');
        rect.setAttribute('x', x);
        rect.setAttribute('y', y);
        rect.setAttribute('width', '8');
        rect.setAttribute('height', '8');
        rect.setAttribute('rx', '2');
        icon.append(rect);
      }
    }
    return icon;
  }

  function sparkline(turns: TurnMetrics[]) {
    const values = turns
      .flatMap(({ durationMs, outputTokens }) =>
        durationMs && durationMs > 0 && outputTokens > 0
          ? [(outputTokens / durationMs) * 1_000]
          : [],
      )
      .slice(-16);
    const icon = doc.createElementNS(svg, 'svg');
    icon.setAttribute('class', 'aether-telemetry-sparkline');
    icon.setAttribute('data-aether-ui', '');
    icon.setAttribute('viewBox', '0 0 82 24');
    icon.setAttribute('aria-hidden', 'true');
    let data = 'M2 12H80';
    if (values.length < 2) {
      icon.setAttribute('data-empty', '');
    } else {
      const low = Math.min(...values);
      const span = Math.max(...values) - low;
      let previousX = 2;
      let previousY = 12;
      data = values
        .map((value, index) => {
          const x = Math.round(2 + (78 * index) / (values.length - 1));
          const y = span ? Math.round(21 - (18 * (value - low)) / span) : 12;
          const mid = (previousX + x) / 2;
          const command = index ? `C${mid} ${previousY} ${mid} ${y} ${x} ${y}` : `M${x} ${y}`;
          previousX = x;
          previousY = y;
          return command;
        })
        .join(' ');
    }
    const path = doc.createElementNS(svg, 'path');
    path.setAttribute('data-aether-ui', '');
    path.setAttribute('d', data);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    icon.append(path);
    return icon;
  }

  function row(...children: Node[]) {
    const node = styled('div', 'row');
    node.append(...children);
    return node;
  }

  function card(title: string, note?: string) {
    const node = styled('section', 'card');
    const heading = element('h3', title);
    node.append(note ? row(heading, styled('span', 'note', note)) : heading);
    return node;
  }

  function meter(label: string, value: number | undefined, ariaLabel = label) {
    const node = styled('div', 'meter');
    const bar = createProgressBar(doc, { value: (value ?? 0) * 100, ariaLabel }).element;
    if (value === undefined) bar.setAttribute('aria-hidden', 'true');
    node.append(
      row(
        styled('span', 'note', label),
        element('strong', value === undefined ? '—' : formatPercent(value)),
      ),
      bar,
    );
    return node;
  }

  function stackedData(
    label: string,
    segments: StackedBarSegment[],
    barSegments = segments,
    compact = false,
  ) {
    const unit = state.config.telemetry.tokenUnit;
    const bar = createStackedBar(doc, { ariaLabel: label, segments: barSegments }).element;
    const descriptions = barSegments
      .filter(({ value }) => Number.isFinite(value) && value > 0)
      .map(({ label, value }) => `${label} ${formatTokens(value, unit)}`);
    bar.setAttribute('aria-label', [label, ...descriptions].join(' · '));
    for (const [index, child] of Array.from(bar.children).entries())
      child.setAttribute('title', descriptions[index] ?? '');
    const legend = styled('div', 'grid');
    if (compact) legend.className += ' aether-telemetry-usage';
    for (const segment of segments) {
      const key = styled('span', 'legend-label');
      const dot = styled('span', 'dot');
      dot.style.background = segment.color;
      key.append(dot, element('span', segment.label));
      legend.append(row(key, element('strong', formatTokens(segment.value, unit))));
    }
    return [bar, legend];
  }

  function createComposerView() {
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const root = element('div');
    root.className = 'aether-ui aether-telemetry';
    root.setAttribute('data-aether-ui', 'telemetry');
    const metrics = styled('div', 'metrics');
    metrics.setAttribute('role', 'group');
    metrics.setAttribute('aria-label', '聊天栏实时遥测');
    const details = styled('div', 'popover');
    details.className = 'aether-ui aether-telemetry aether-telemetry-popover';
    details.id = 'aether-telemetry-popover';
    details.setAttribute('data-aether-ui', 'telemetry-popover');
    details.setAttribute('role', 'region');
    details.setAttribute('aria-label', dashboardTitle);
    details.hidden = true;
    const { element: button } = createButton(doc, {
      variant: 'ghost',
      size: 'icon',
      icon: dashboardIcon(),
      ariaLabel: dashboardTitle,
      onClick: () => setOpen(details.hidden),
      signal,
    });
    const tooltip = attachTooltip(doc, button, { text: dashboardTitle, placement: 'top' });
    signal.addEventListener('abort', tooltip.destroy, { once: true });
    button.setAttribute('aria-controls', details.id);
    button.setAttribute('aria-expanded', 'false');
    root.append(button, metrics);

    let timer: ReturnType<typeof setInterval> | undefined;
    let countdowns: { node: HTMLElement; resetAt: number }[] = [];
    let workerTimer: ReturnType<typeof setInterval> | undefined;
    let runningWorkers: WorkerSummary[] = [];
    let workerTrigger: HTMLButtonElement | undefined;
    let workerLabel: HTMLElement | undefined;
    let workerCard: HTMLElement | undefined;
    let confirmation: ReturnType<typeof createPopConfirm> | undefined;
    let confirmingId: string | undefined;
    let openedByWorker = false;
    const workerRows = new Map<string, ReturnType<typeof createWorkerRow>>();

    function createWorkerRow({ id: sessionId, runId, createdAt }: WorkerSummary) {
      const node = styled('div', 'worker');
      const label = element('h4');
      const duration = styled('p', 'note');
      const activity = styled('p', 'worker-activity');
      const cancel = createButton(doc, {
        label: '中止任务',
        variant: 'ghost',
        size: 'sm',
        signal,
        onClick: () => {
          confirmation?.close();
          confirmingId = sessionId;
          confirmation = createPopConfirm(doc, {
            anchor: cancel.element,
            container: node,
            title: '中止外部任务？',
            confirmLabel: '中止任务',
            tone: 'danger',
            onConfirm: async () => {
              cancel.setLoading(true);
              try {
                const worker = await context.bridge.call('subagents:cancelWorker', { sessionId });
                if (!worker || worker.status === 'running') throw new Error('任务尚未中止');
                cancel.setDisabled(true);
              } finally {
                cancel.setLoading(false);
              }
            },
          });
        },
      });
      node.append(row(label, cancel.element), duration, activity);
      return { node, label, duration, activity, runId, createdAt };
    }

    function tickWorkers() {
      const now = Date.now();
      const first = runningWorkers[0];
      if (!first || !workerLabel) return;
      const elapsed = (worker: WorkerSummary) =>
        footerDuration(Math.max(0, now - worker.createdAt));
      const status =
        runningWorkers.length === 1
          ? `${workerBackendLabels[first.kind]} 运行中`
          : `${runningWorkers.length} 个外部任务运行中`;
      const label = `${status} · ${elapsed(first)}`;
      if (workerLabel.textContent !== label) workerLabel.textContent = label;
      for (const worker of runningWorkers) {
        const item = workerRows.get(worker.id);
        if (!item) continue;
        const limit = worker.timeoutMs === undefined ? '—' : footerDuration(worker.timeoutMs);
        const duration = `已运行 ${elapsed(worker)} / 超时上限 ${limit}`;
        if (item.duration.textContent !== duration) item.duration.textContent = duration;
      }
    }

    function clearWorkerDetails() {
      confirmation?.close();
      confirmation = undefined;
      confirmingId = undefined;
      workerRows.clear();
      workerCard?.remove();
      workerCard = undefined;
    }

    function clearWorkers() {
      clearInterval(workerTimer);
      workerTimer = undefined;
      runningWorkers = [];
      workerTrigger?.remove();
      workerTrigger = undefined;
      workerLabel = undefined;
      clearWorkerDetails();
      if (openedByWorker) setOpen(false);
    }

    function syncWorkerDetails() {
      if (details.hidden || !runningWorkers.length) return;
      if (!workerCard) {
        workerCard = card('外部子智能体');
        workerCard.setAttribute('data-aether-ui', 'telemetry-workers');
        details.insertBefore(workerCard, details.firstChild?.nextSibling ?? null);
      }
      const current = new Map(runningWorkers.map((worker) => [worker.id, worker]));
      for (const [id, item] of workerRows) {
        const worker = current.get(id);
        if (worker && worker.runId === item.runId && worker.createdAt === item.createdAt) continue;
        if (confirmingId === id) {
          confirmation?.close();
          confirmation = undefined;
          confirmingId = undefined;
        }
        item.node.remove();
        workerRows.delete(id);
      }
      for (const worker of runningWorkers) {
        let item = workerRows.get(worker.id);
        if (!item) {
          item = createWorkerRow(worker);
          workerRows.set(worker.id, item);
          workerCard.append(item.node);
        }
        const backend = workerBackendLabels[worker.kind];
        const label = worker.role ? `${worker.role} · ${backend}` : backend;
        if (item.label.textContent !== label) item.label.textContent = label;
        const activity = worker.lastActivity ?? '尚无进展';
        if (item.activity.textContent !== activity) {
          item.activity.textContent = activity;
          item.activity.title = activity;
        }
      }
    }

    function syncWorkers() {
      if (doc.hidden || blurred || !(doc.hasFocus?.() ?? true)) {
        clearWorkers();
        return;
      }
      runningWorkers = state.workers?.filter(({ status }) => status === 'running') ?? [];
      if (!runningWorkers.length) {
        clearWorkers();
        return;
      }
      if (!workerTrigger) {
        workerLabel = element('span');
        workerTrigger = createButton(doc, {
          variant: 'ghost',
          size: 'sm',
          icon: workerLabel,
          signal,
          onClick: () => setOpen(details.hidden, true),
        }).element;
        workerTrigger.className += ' aether-telemetry-workers-trigger';
        workerTrigger.setAttribute('data-aether-ui', 'telemetry-workers-trigger');
        workerTrigger.setAttribute('aria-controls', details.id);
        workerTrigger.setAttribute('aria-expanded', String(!details.hidden));
        root.append(workerTrigger);
      }
      syncWorkerDetails();
      tickWorkers();
      workerTimer ??= setInterval(tickWorkers, 1_000);
    }

    function tick() {
      if (doc.hidden) return;
      const now = Date.now();
      for (const { node, resetAt } of countdowns) {
        const text = `重置 ${formatResetCountdown(resetAt, now)}`;
        if (node.textContent !== text) node.textContent = text;
      }
    }

    function renderDetails() {
      countdowns = [];
      const { tokenUnit, quotaThresholds } = state.config.telemetry;
      const quota = state.quota;
      const status = quotaStatus(quota);
      const badge = styled('span', 'status');
      badge.setAttribute('data-tone', status.tone);
      badge.append(styled('span', 'dot'), element('span', status.label));

      const quotas = card('模型配额');
      if (quota?.offline || quota?.stale) {
        const message = quota.offline
          ? quota.groups.length
            ? '配额服务离线，正在显示最近缓存的数据。'
            : '配额服务离线，暂无缓存数据。'
          : '配额暂未更新，正在显示最近缓存的数据。';
        const note = styled('p', 'note', message);
        note.setAttribute('data-tone', 'warning');
        quotas.append(note);
      }
      for (const group of quota?.groups ?? []) {
        const groupNode = styled('div', 'quota-group');
        const grid = styled('div', 'grid');
        for (const { key, label } of quotaWindows) {
          const bucket = group.buckets.find(({ window }) => window === key);
          const item = meter(label, bucket?.remainingFraction, `${group.label} ${label}剩余配额`);
          if (bucket) {
            item.setAttribute('data-quota', '');
            item.setAttribute(
              'data-tone',
              resolveQuotaTone(bucket.remainingFraction, quotaThresholds),
            );
            if (bucket.resetAt !== null) {
              const countdown = styled('span', 'note');
              countdowns.push({ node: countdown, resetAt: bucket.resetAt });
              item.append(countdown);
            }
          }
          grid.append(item);
        }
        groupNode.append(element('h4', group.label), grid);
        quotas.append(groupNode);
      }
      if (!quota?.groups.length) quotas.append(styled('p', 'note', '暂无配额数据'));

      const usage = snapshot;
      const contextCard = card(
        '上下文窗口',
        usage
          ? `${formatTokens(usage.contextUsedTokens, tokenUnit)} / ${formatTokens(usage.contextMaxTokens, tokenUnit)} Token · 压缩 ${usage.compactions} 次`
          : undefined,
      );
      const performance = card(
        '速率与会话用量',
        usage ? `合计 ${formatTokens(usage.totalTokens, tokenUnit)} Token` : undefined,
      );
      const speed = styled('div', 'meter');
      speed.append(
        styled('span', 'note', 'Token 生成速率'),
        row(
          styled('strong', 'rate', recentSpeed(usage?.speedTokensPerSec ?? null, tokenUnit)),
          sparkline(usage?.turns ?? []),
        ),
      );
      performance.append(
        speed,
        meter('Prompt 缓存命中率', usage?.cacheHitRate),
        row(
          styled('span', 'note', '首字耗时（TTFT）'),
          element('strong', formatDuration(usage?.latestTtftMs ?? null)),
        ),
      );
      if (usage) {
        const categories = Object.entries(contextSegments).map(([kind, segment]) => ({
          ...segment,
          value: usage.contextCategories.find((category) => category.kind === kind)?.tokens ?? 0,
        }));
        const categorized = categories.reduce((sum, { value }) => sum + value, 0);
        const contextBar = [
          ...categories,
          {
            label: '未分类',
            value: usage.contextUsedTokens - categorized,
            color: 'var(--aether-ui-muted)',
          },
          {
            label: '可用',
            value: usage.contextMaxTokens - Math.max(usage.contextUsedTokens, categorized),
            color: 'transparent',
          },
        ];
        contextCard.append(...stackedData('上下文占比分布', categories, contextBar));
        const totals = [
          { label: '输入', value: usage.inputTokens, color: 'var(--aether-ui-accent)' },
          {
            label: '缓存读取',
            value: usage.cacheReadTokens,
            color: 'var(--aether-telemetry-cyan)',
          },
          { label: '输出', value: usage.outputTokens, color: 'var(--aether-telemetry-violet)' },
        ];
        performance.append(...stackedData('会话用量分布', totals, totals, true));
        const measured = usage.turns.filter(({ durationMs }) => durationMs !== null);
        const duration = measured.reduce((sum, turn) => sum + (turn.durationMs ?? 0), 0);
        const generated = measured.reduce((sum, turn) => sum + turn.outputTokens, 0);
        const model = formatModelShortName(
          usage.turns.findLast((turn) => turn.model)?.model ?? usage.model,
        );
        performance.append(
          row(
            styled(
              'span',
              'note',
              `${usage.turns.length} 轮 · 总耗时 ${formatDuration(measured.length ? duration : null)}`,
            ),
            styled(
              'span',
              'note',
              `平均速率 ${recentSpeed(duration ? (generated * 1000) / duration : null, tokenUnit)}`,
            ),
          ),
        );
        if (model)
          performance.append(row(styled('span', 'note', '实际模型'), element('strong', model)));
      } else {
        contextCard.append(styled('p', 'note', '暂无会话数据'));
      }

      for (const child of Array.from(details.children)) {
        if (child !== workerCard) child.remove();
      }
      details.insertBefore(row(element('h2', dashboardTitle), badge), workerCard ?? null);
      details.append(quotas, contextCard, performance);
      tick();
    }

    function fitPopover() {
      const win = doc.defaultView;
      if (!win || details.hidden || !(win.innerWidth > 0 && win.innerHeight > 0)) return;
      const anchor = button.getBoundingClientRect?.();
      const width = details.getBoundingClientRect?.().width;
      if (!anchor || !(anchor.width > 0) || !width) return;
      const left = Math.max(8, Math.min(anchor.left, win.innerWidth - width - 8));
      details.style.left = `${left}px`;
      details.style.bottom = `${win.innerHeight - anchor.top + 8}px`;
    }

    function setOpen(open: boolean | string, fromWorker = false) {
      if (open === !details.hidden) return;
      tooltip.hide();
      details.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      workerTrigger?.setAttribute('aria-expanded', String(open));
      if (open) {
        openedByWorker = fromWorker;
        (doc.body ?? doc.documentElement).append(details);
        doc.documentElement.setAttribute('data-aether-telemetry-open', '');
        retryActivation();
        renderDetails();
        syncWorkerDetails();
        tickWorkers();
        fitPopover();
        timer = setInterval(tick, 1_000);
        const { showQuota5h, showQuotaWeekly } = state.config.telemetry;
        if (!showQuota5h && !showQuotaWeekly) void context.refreshQuota().catch(() => {});
      } else {
        openedByWorker = false;
        clearWorkerDetails();
        details.remove();
        doc.documentElement.removeAttribute('data-aether-telemetry-open');
        clearInterval(timer);
        timer = undefined;
        countdowns = [];
        details.replaceChildren();
      }
    }

    doc.addEventListener(
      'pointerdown',
      ({ target }) => {
        const node = target as Node | null;
        if (!root.contains(node) && !details.contains(node)) setOpen(false);
      },
      { signal },
    );
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.defaultPrevented || event.key !== 'Escape' || details.hidden) return;
        event.preventDefault();
        (openedByWorker ? (workerTrigger ?? button) : button).focus();
        setOpen(false);
      },
      { signal },
    );
    doc.addEventListener('visibilitychange', tick, { signal });
    doc.defaultView?.addEventListener('resize', fitPopover, { signal });
    doc.defaultView?.addEventListener('scroll', fitPopover, { capture: true, signal });

    function render() {
      const flags = state.config.telemetry;
      const quota = state.quota;
      const status = quotaStatus(quota);
      const colors = resolveQuotaColorMap(flags.quotaColors);
      for (const container of [root, details]) {
        container.setAttribute('data-indicator-tone', flags.indicatorTone);
        for (const [tone, color] of Object.entries(colors)) {
          container.style.setProperty(`--aether-quota-${tone}`, color ?? 'initial');
          container.style.setProperty(
            `--aether-quota-${tone}-safe`,
            color ? readableQuotaColor(`var(--aether-quota-${tone})`) : 'initial',
          );
        }
      }
      const items: HTMLElement[] = [];
      function metric(label: string, value: string, tone?: string, showDot = false) {
        const item = styled('span', 'metric');
        const number = element('strong', value);
        number.setAttribute(
          'data-tone',
          tone ?? (flags.indicatorTone === 'muted' ? 'muted' : 'default'),
        );
        if (tone && showDot) {
          const dot = styled('span', 'dot');
          dot.setAttribute('data-tone', tone);
          item.append(dot);
        }
        item.append(element('span', `${label} `), number);
        items.push(item);
        return item;
      }
      if (flags.showSpeed)
        metric('速度', recentSpeed(snapshot?.speedTokensPerSec ?? null, flags.tokenUnit));
      for (const { flag, key, short } of quotaWindows) {
        if (!flags[flag]) continue;
        const buckets =
          quota?.groups.flatMap((group) => group.buckets).filter(({ window }) => window === key) ??
          [];
        const value = buckets.length
          ? Math.min(...buckets.map(({ remainingFraction }) => remainingFraction))
          : undefined;
        const item = metric(
          short,
          value === undefined ? '—' : formatPercent(value),
          value === undefined ? 'muted' : resolveQuotaTone(value, flags.quotaThresholds),
        );
        item.querySelector('strong')?.setAttribute('data-quota', '');
        if (status.marker) {
          item.setAttribute(status.marker, '');
          if (key === '5h' || !flags.showQuota5h)
            item.append(styled('span', 'note', ` ${status.label}`));
        }
      }
      if (flags.showCacheHit) metric('命中', snapshot ? formatPercent(snapshot.cacheHitRate) : '—');
      if (flags.showContext) {
        const percent = snapshot?.contextPercent;
        metric(
          '上下文',
          percent === undefined ? '—' : formatPercent(percent / 100),
          percent !== undefined && percent >= 80
            ? percent >= 95
              ? 'critical'
              : 'warning'
            : undefined,
          true,
        );
      }
      metrics.replaceChildren(...items);
      metrics.hidden = !items.length;
      if (!details.hidden) {
        renderDetails();
        fitPopover();
      }
    }

    return {
      root,
      render,
      syncWorkers,
      clearWorkers,
      close() {
        lifecycle.abort();
        clearWorkers();
        setOpen(false);
        root.remove();
      },
    };
  }

  function setActive(conversationId: string | null) {
    if (activeId !== conversationId) {
      stopTurnTimer();
      clock = undefined;
      clearTimings();
      for (const footer of footers.values()) footer.remove();
      footers.clear();
    }
    activeId = conversationId;
    snapshot =
      (managedActivation && !conversationId) || stateTelemetry?.conversationId === conversationId
        ? (stateTelemetry ?? null)
        : null;
    if (managedActivation) return;
    const initial = snapshot;
    const request = ++activeRequest;
    activationPending = true;
    void context.bridge
      .call('telemetry:setActive', { conversationId })
      .then((value) => {
        if (!events || request !== activeRequest) return;
        activationPending = false;
        if (value && conversationId && value.conversationId !== conversationId) return;
        // A push may have populated the view before an empty activation reply arrived.
        snapshot = value ?? (snapshot === initial ? null : snapshot);
        view?.render();
        renderTurns();
      })
      .catch(() => {
        if (request !== activeRequest) return;
        activationPending = false;
        activeId = undefined;
      });
  }

  function retryActivation() {
    if (managedActivation || snapshot !== null || activationPending) return;
    const conversationId = activeId ?? findActiveConversationId(doc);
    if (conversationId) setActive(conversationId);
  }

  function createFooter(stepIndex: number | null) {
    const node = element('div');
    node.className = 'aether-ui';
    node.setAttribute('data-aether-ui', 'turn-metrics');
    if (stepIndex !== null) node.setAttribute('tabindex', '0');
    const label = element('span');
    const tooltip = attachTooltip(doc, node, { text: '', placement: 'top' });
    node.append(label);
    return {
      node,
      stepIndex,
      setLabel(value: string) {
        if (label.textContent !== value) label.textContent = value;
      },
      update(title: string) {
        if (node.title !== title) {
          node.title = title;
          tooltip.update({ text: title });
        }
      },
      remove() {
        tooltip.destroy();
        node.remove();
      },
    };
  }

  function clearTimings() {
    for (const timing of timings.values()) timing.remove();
    timings.clear();
    expandedSteps.clear();
    fullToolSteps.clear();
  }

  function createTiming(stepIndex: number) {
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const node = element('div');
    node.className = 'aether-ui';
    node.setAttribute('data-aether-ui', 'turn-timing');
    const staticLabel = element('span');
    const list = element('ul');
    list.className = 'aether-ui';
    list.id = `aether-turn-tools-${++timingId}`;
    list.setAttribute('data-aether-ui', 'turn-timing-list');
    list.setAttribute('aria-label', '本轮工具调用');

    const count = element('span');
    const icon = styled('span', 'chevron');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = ' ▸';
    const content = element('span');
    content.append(count, icon);
    const { element: button } = createButton(doc, {
      icon: content,
      size: 'sm',
      variant: 'ghost',
      signal,
      onClick() {
        if (expandedSteps.has(stepIndex)) expandedSteps.delete(stepIndex);
        else expandedSteps.add(stepIndex);
        syncTools();
      },
    });
    button.setAttribute('aria-controls', list.id);
    const moreRow = styled('li', 'tool-actions');
    const { element: collapseButton } = createButton(doc, {
      label: '收起',
      size: 'sm',
      variant: 'ghost',
      signal,
      onClick() {
        expandedSteps.delete(stepIndex);
        fullToolSteps.delete(stepIndex);
        syncTools();
        button.focus();
      },
    });
    const moreLabel = element('span');
    const { element: moreButton } = createButton(doc, {
      icon: moreLabel,
      size: 'sm',
      variant: 'ghost',
      signal,
      onClick() {
        if (fullToolSteps.has(stepIndex)) fullToolSteps.delete(stepIndex);
        else fullToolSteps.add(stepIndex);
        syncTools();
        moreButton.focus();
      },
    });
    moreRow.append(collapseButton, moreButton);

    let details: TurnMetrics['tools'];
    let tools: AggregatedTool[] = [];
    let total: number | null = null;
    let renderedTools: AggregatedTool[] | undefined;
    let renderedCount = 0;
    const toolLimit = 10;

    function syncTools() {
      const open = expandedSteps.has(stepIndex) && tools.length > 0;
      if (button.getAttribute('aria-expanded') !== String(open))
        button.setAttribute('aria-expanded', String(open));
      if (list.hidden === open) list.hidden = !open;
      if (!open) return;
      const full = fullToolSteps.has(stepIndex);
      const shown = full ? tools.length : Math.min(toolLimit, tools.length);
      if (renderedTools === tools && renderedCount === shown) return;
      renderedTools = tools;
      renderedCount = shown;
      list.replaceChildren(
        ...tools.slice(0, shown).map((tool) => {
          const item = styled('li', 'tool');
          const name = tool.count > 1 ? `${tool.name} *${tool.count}` : tool.name;
          item.append(styled('span', 'tool-name', name));
          if (tool.durationMs !== null)
            item.append(element('span', formatToolDuration(tool.durationMs)));
          return item;
        }),
      );
      if (tools.length > toolLimit) {
        moreLabel.textContent = full ? '仅显示前 10 条' : `展开其余 ${tools.length - toolLimit} 条`;
        moreButton.setAttribute('aria-expanded', String(full));
        list.append(moreRow);
      }
    }

    return {
      node,
      stepIndex,
      isDisconnected() {
        return !node.isConnected || (tools.length > 0 && !list.isConnected);
      },
      update(anchor: Element, turn: TurnMetrics, toolCount: number) {
        if (details !== turn.tools) {
          details = turn.tools;
          tools = aggregateTurnTools(details ?? []);
          total = null;
          for (const { durationMs } of tools) {
            if (durationMs !== null) total = (total ?? 0) + durationMs;
          }
        }
        const label =
          total === null
            ? `${toolCount} 工具`
            : `${toolCount} 工具 总用时 ${formatTotalToolDuration(total)}`;
        const trigger = tools.length ? button : staticLabel;
        if (node.firstChild !== trigger) node.replaceChildren(trigger);
        const text = tools.length ? count : staticLabel;
        if (text.textContent !== label) text.textContent = label;
        if (tools.length && button.getAttribute('aria-label') !== label)
          button.setAttribute('aria-label', label);
        if (anchor.firstChild !== node) anchor.insertBefore(node, anchor.firstChild);
        if (tools.length) {
          if (list.parentNode !== anchor || list.previousSibling !== node)
            anchor.insertBefore(list, node.nextSibling);
        } else {
          list.remove();
          expandedSteps.delete(stepIndex);
          fullToolSteps.delete(stepIndex);
        }
        syncTools();
      },
      remove() {
        lifecycle.abort();
        node.remove();
        list.remove();
      },
    };
  }

  function mountFooter(anchor: Element, stepIndex: number | null) {
    let footer = footers.get(anchor);
    if (footer && footer.stepIndex !== stepIndex) {
      footer.remove();
      footer = undefined;
    }
    const current = footer ?? createFooter(stepIndex);
    footers.set(anchor, current);
    const toolbar = findResponseToolbar(anchor);
    const row = toolbar ? findResponseToolbarRow(anchor, toolbar.parent) : null;
    const tail = row ? lastNativeChild(row) : undefined;
    const metaContainer = tail && isHorizontalFlex(tail) && !hasNativeResponseControl(tail);
    const parent = metaContainer ? tail : (row ?? toolbar?.parent ?? anchor);
    const previous = metaContainer ? lastNativeChild(parent) : tail;
    const hasMeta = !!previous && !hasNativeResponseControl(previous);
    if (current.node.hasAttribute('data-after-meta') !== hasMeta) {
      if (hasMeta) current.node.setAttribute('data-after-meta', '');
      else current.node.removeAttribute('data-after-meta');
    }
    if (current.node.parentNode !== parent || parent.lastChild !== current.node)
      parent.append(current.node);
    return current;
  }

  function renderTurns() {
    const flags = state.config.telemetry;
    const enabled = flags.showTurnFooter || flags.showTurnTiming;
    const anchors = activeId && enabled ? findAssistantResponseAnchors(doc) : [];
    const turns = snapshot?.turns ?? [];
    const matches = matchedTurns(anchors, turns);
    const latest = anchors.at(-1);
    const latestTurn = matches.find(([anchor]) => anchor === latest)?.[1];
    const live =
      latest &&
      flags.showTurnFooter &&
      flags.turnFooterFields.duration &&
      isCurrentAssistantReply(doc, latest) &&
      (isConversationStreaming(doc) ||
        (latestTurn &&
          latestTurn === turns.at(-1) &&
          (latestTurn.durationMs === null ||
            latestTurn.tools?.some(({ status }) => status === 'running'))));
    if (live && latest) {
      const stepIndex = latestTurn?.stepIndex ?? null;
      if (
        !clock ||
        (clock.anchor !== latest && (stepIndex === null || clock.stepIndex !== stepIndex)) ||
        (clock.stepIndex !== null && clock.stepIndex !== stepIndex)
      ) {
        clock = {
          anchor: latest,
          stepIndex,
          startedAt: Date.now(),
          initialDuration: latestTurn?.durationMs ?? 0,
        };
      } else {
        clock.anchor = latest;
        clock.stepIndex = stepIndex;
      }
    } else clock = undefined;
    const currentClock = clock;
    const elapsed =
      currentClock && (() => currentClock.initialDuration + Date.now() - currentClock.startedAt);
    let tick: (() => void) | undefined;
    const activeFooters = new Set<Element>();
    const activeTimings = new Set<Element>();
    if (!flags.showTurnTiming) clearTimings();
    for (const [anchor, turn] of matches) {
      const unit = flags.tokenUnit;
      const toolCount = flags.showTurnTiming
        ? Math.max(turn.toolCalls, turn.tools?.length ?? 0)
        : 0;
      if (toolCount > 0) {
        activeTimings.add(anchor);
        let timing = timings.get(anchor);
        if (timing && timing.stepIndex !== turn.stepIndex) {
          timing.remove();
          timing = undefined;
        }
        timing ??= createTiming(turn.stepIndex);
        timings.set(anchor, timing);
        timing.update(anchor, turn, toolCount);
      }
      if (!flags.showTurnFooter) continue;
      const liveElapsed = anchor === latest ? elapsed : undefined;
      function getLabel() {
        const durationMs = liveElapsed
          ? Math.max(turn.durationMs ?? 0, liveElapsed())
          : turn.durationMs;
        return summary({ ...turn, durationMs }, flags);
      }
      const label = getLabel();
      if (!label) continue;
      activeFooters.add(anchor);
      const current = mountFooter(anchor, turn.stepIndex);
      current.setLabel(label);
      current.update(
        [
          `新输入 ${formatTokens(turn.inputTokens, unit)}`,
          `缓存读取 ${formatTokens(turn.cacheReadTokens, unit)}`,
          `输出 ${formatTokens(turn.outputTokens, unit)}`,
          `合计 ${formatTokens(turn.totalTokens, unit)}`,
          `TTFT ${formatDuration(turn.ttftMs ?? null)}`,
          `模型 ${formatModelShortName(turn.model) ?? '—'}`,
        ].join(' · '),
      );

      if (liveElapsed) tick = () => current.setLabel(getLabel());
    }
    if (latest && elapsed && !latestTurn) {
      activeFooters.add(latest);
      const footer = mountFooter(latest, null);
      footer.update('');
      tick = () => footer.setLabel(footerDuration(elapsed()));
      tick();
    }
    for (const [anchor, footer] of footers) {
      if (activeFooters.has(anchor)) continue;
      footer.remove();
      footers.delete(anchor);
    }
    for (const [anchor, timing] of timings) {
      if (activeTimings.has(anchor)) continue;
      timing.remove();
      timings.delete(anchor);
    }
    if (tick && !doc.hidden && !blurred && (doc.hasFocus?.() ?? true)) {
      tickTurn = tick;
      turnTimer ??= setInterval(() => {
        if (findActiveConversationId(doc) !== activeId) sync();
        else tickTurn?.();
      }, 1000);
    } else stopTurnTimer();
  }

  function sync(dataChanged = false, conversationId = findActiveConversationId(doc)) {
    try {
      lastHref = doc.defaultView?.location?.href;
      const switched = activeId !== conversationId;
      if (switched) setActive(conversationId);
      const placement = findComposerTelemetryPlacement(doc);
      if (placement) {
        const created = !view;
        view ??= createComposerView();
        const { parent, before } = placement;
        if (
          view.root.parentNode !== parent ||
          (before !== view.root && view.root.nextSibling !== before)
        )
          parent.insertBefore(view.root, before);
        if (created || dataChanged || switched) view.render();
        view.syncWorkers();
      } else if (view) {
        view.close();
        view = undefined;
      }
      renderTurns();
    } finally {
      observer?.takeRecords();
    }
  }

  function observe() {
    events = new AbortController();
    const { signal } = events;
    style = element('style', css);
    style.setAttribute('data-aether-ui', 'telemetry-styles');
    const head = doc.head ?? doc.documentElement;
    ensureUiKitStyle(doc);
    head.append(style);
    const win = doc.defaultView;
    const onRoute = () => sync();
    if (win) {
      win.addEventListener('popstate', onRoute, { signal });
      win.addEventListener('hashchange', onRoute, { signal });
      win.addEventListener(
        'blur',
        () => {
          blurred = true;
          stopTurnTimer();
          view?.clearWorkers();
        },
        { signal },
      );
      win.addEventListener(
        'focus',
        () => {
          blurred = false;
          onRoute();
        },
        { signal },
      );
      doc.addEventListener(
        'visibilitychange',
        () => {
          if (doc.hidden) {
            stopTurnTimer();
            view?.clearWorkers();
            return;
          }
          onRoute();
          retryActivation();
        },
        { signal },
      );
      // pushState and replaceState do not dispatch navigation events.
      routeTimer = setInterval(() => {
        if (!doc.hidden && (activeId === undefined || win.location?.href !== lastHref)) onRoute();
      }, 1000);
    }
    const Observer = doc.defaultView?.MutationObserver;
    if (!Observer) return;
    const anchorChanges = [
      telemetryAnchorSelector,
      sessionAnchorSelector,
      responseToolbarSelector,
      responseControlSelector,
    ].join(', ');
    observer = new Observer((changes) => {
      const disconnected =
        (view && !view.root.isConnected) ||
        [...footers.values()].some(({ node }) => !node.isConnected) ||
        [...timings.values()].some((timing) => timing.isDisconnected());
      const hostChanges = changes.filter(({ target, type, addedNodes, removedNodes }) => {
        const node = target.nodeType === 1 ? (target as Element) : target.parentElement;
        if (node?.closest(own)) return false;
        return (
          type === 'attributes' ||
          [...addedNodes, ...removedNodes].some(
            (node) => node.nodeType !== 1 || !(node as Element).matches(own),
          )
        );
      });
      if (!disconnected && !hostChanges.length) return;
      const conversationId = findActiveConversationId(doc);
      if (
        disconnected ||
        activeId !== conversationId ||
        hostChanges.some(({ target, type, attributeName, addedNodes, removedNodes }) => {
          if (type === 'attributes' && sessionAnchorAttributes.includes(attributeName ?? ''))
            return true;
          const host = target.nodeType === 1 ? (target as Element) : target.parentElement;
          if (host && isResponseArea(host)) return true;
          return [...addedNodes, ...removedNodes].some((node) => {
            if (node.nodeType !== 1) return false;
            const element = node as Element;
            return (
              !element.matches(own) &&
              (element.matches(anchorChanges) || element.querySelector(anchorChanges))
            );
          });
        })
      )
        sync(false, conversationId);
    });
    observer.observe(doc.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [...new Set([...sessionAnchorAttributes, ...responseLabelAttributes])],
    });
  }

  function stop() {
    if (!managedActivation && events && activeId !== undefined && activeId !== null) {
      void context.bridge.call('telemetry:setActive', { conversationId: null }).catch(() => {});
    }
    activeRequest++;
    activationPending = false;
    events?.abort();
    events = undefined;
    clearInterval(routeTimer);
    routeTimer = undefined;
    lastHref = undefined;
    observer?.disconnect();
    observer = undefined;
    style?.remove();
    style = undefined;
    if (
      !doc.querySelector(
        'style[data-aether-ui="session-actions-style"], style[data-aether-ui="settings-trigger-style"]',
      )
    )
      doc.querySelector(uiStyleSelector)?.remove();
    view?.close();
    view = undefined;
    for (const footer of footers.values()) footer.remove();
    footers.clear();
    stopTurnTimer();
    clock = undefined;
    blurred = false;
    clearTimings();
    activeId = undefined;
    stateTelemetry = undefined;
    snapshot = null;
  }

  function update(next: RendererState) {
    const previous = state;
    state = next;
    const flags = next.config.telemetry;
    if (!next.config.enabled || !flags.enabled) {
      if (events) stop();
      return;
    }
    if (!events) observe();
    const dataChanged =
      next.telemetry !== stateTelemetry || previous?.telemetryRevision !== next.telemetryRevision;
    if (dataChanged) {
      stateTelemetry = next.telemetry;
      if (
        activeId === null ||
        stateTelemetry === null ||
        stateTelemetry?.conversationId === activeId
      ) {
        snapshot = stateTelemetry ?? null;
      }
    }
    if (
      previous !== next &&
      (!previous ||
        previous.config.telemetry !== flags ||
        dataChanged ||
        previous.quota !== next.quota ||
        activeId === undefined)
    )
      sync(true);
    else if (previous?.workers !== next.workers) view?.syncWorkers();
  }

  return {
    mount(next, rendererContext) {
      context = rendererContext;
      update(next);
    },
    update,
    unmount: stop,
  };
}
