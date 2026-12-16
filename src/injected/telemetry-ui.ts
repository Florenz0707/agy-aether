import {
  formatDuration,
  formatPercent,
  formatResetCountdown,
  formatTokens,
  type ContextCategory,
  type QuotaSnapshot,
  type TelemetrySnapshot,
  type TurnMetrics,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findActiveConversationId,
  findAssistantResponseAnchors,
  findComposerTelemetryPlacement,
  getResponseStepIndex,
  getResponseTurnIndex,
  telemetryAnchorAttributes,
  telemetryAnchorSelector,
} from './selectors.ts';

import {
  attachTooltip,
  createButton,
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
.aether-telemetry [data-tone="healthy"] { --telemetry-tone: var(--aether-telemetry-green); }
.aether-telemetry [data-tone="normal"] { --telemetry-tone: var(--aether-ui-accent); }
.aether-telemetry [data-tone="warning"] { --telemetry-tone: var(--aether-telemetry-amber); }
.aether-telemetry [data-tone="critical"] { --telemetry-tone: var(--aether-ui-danger); }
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
[data-aether-ui='turn-metrics'] {
  display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  margin-block: 4px 2px; color: var(--muted-foreground, GrayText);
  font: 11px/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
`;

function recentSpeed(value: number | null) {
  return value === null ? '— tok/s' : `${Math.round(value)} tok/s`;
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

function quotaTone(value: number) {
  if (value <= 0.15) return 'critical';
  if (value < 0.35) return 'warning';
  return value >= 0.75 ? 'healthy' : 'normal';
}

function summary(turn: TurnMetrics) {
  return [
    `${formatTokens(turn.totalTokens)} Token`,
    formatDuration(turn.durationMs),
    `缓存 ${formatPercent(turn.cacheHitRate)}`,
    ...(turn.subagentTokens ? [`子智能体 ${formatTokens(turn.subagentTokens)} Token`] : []),
  ].join(' · ');
}

export function createTelemetryUi(doc: Document): RendererModule {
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
  const footers = new Map<Element, HTMLElement>();

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, value = '') {
    const node = doc.createElement(tag);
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
    const bar = createStackedBar(doc, { ariaLabel: label, segments: barSegments }).element;
    const legend = styled('div', 'grid');
    if (compact) legend.className += ' aether-telemetry-usage';
    for (const segment of segments) {
      const key = styled('span', 'legend-label');
      const dot = styled('span', 'dot');
      dot.style.background = segment.color;
      key.append(dot, element('span', segment.label));
      legend.append(row(key, element('strong', formatTokens(segment.value))));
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
            item.setAttribute('data-tone', quotaTone(bucket.remainingFraction));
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
          ? `${formatTokens(usage.contextUsedTokens)} / ${formatTokens(usage.contextMaxTokens)} Token · 压缩 ${usage.compactions} 次`
          : undefined,
      );
      const performance = card(
        '速率与会话用量',
        usage ? `合计 ${formatTokens(usage.totalTokens)} Token` : undefined,
      );
      const speed = styled('div', 'meter');
      speed.append(
        styled('span', 'note', 'Token 生成速率'),
        row(
          styled('strong', 'rate', recentSpeed(usage?.speedTokensPerSec ?? null)),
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
      } else {
        contextCard.append(styled('p', 'note', '暂无会话数据'));
      }

      details.replaceChildren(
        row(element('h2', dashboardTitle), badge),
        quotas,
        contextCard,
        performance,
      );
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

    function setOpen(open: boolean) {
      if (open === !details.hidden) return;
      tooltip.hide();
      details.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) {
        (doc.body ?? doc.documentElement).append(details);
        doc.documentElement.setAttribute('data-aether-telemetry-open', '');
        retryActivation();
        renderDetails();
        fitPopover();
        timer = setInterval(tick, 1_000);
        const { showQuota5h, showQuotaWeekly } = state.config.telemetry;
        if (!showQuota5h && !showQuotaWeekly) void context.refreshQuota().catch(() => {});
      } else {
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
        button.focus();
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
      const items: HTMLElement[] = [];
      function metric(label: string, value: string, tone?: string, showDot = false) {
        const item = styled('span', 'metric');
        const number = element('strong', value);
        if (tone) number.setAttribute('data-tone', tone);
        if (tone && showDot) {
          const dot = styled('span', 'dot');
          dot.setAttribute('data-tone', tone);
          item.append(dot);
        }
        item.append(element('span', `${label} `), number);
        items.push(item);
        return item;
      }
      if (flags.showSpeed) metric('速度', recentSpeed(snapshot?.speedTokensPerSec ?? null));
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
          value === undefined ? 'muted' : quotaTone(value),
        );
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
      close() {
        lifecycle.abort();
        setOpen(false);
        root.remove();
      },
    };
  }

  function setActive(conversationId: string | null) {
    activeId = conversationId;
    snapshot = stateTelemetry?.conversationId === conversationId ? stateTelemetry : null;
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
        renderFooters();
      })
      .catch(() => {
        if (request !== activeRequest) return;
        activationPending = false;
        activeId = undefined;
      });
  }

  function retryActivation() {
    if (snapshot !== null || activationPending) return;
    const conversationId = activeId ?? findActiveConversationId(doc);
    if (conversationId) setActive(conversationId);
  }

  function renderFooters() {
    const anchors =
      snapshot && activeId && state.config.telemetry.showTurnFooter
        ? findAssistantResponseAnchors(doc)
        : [];
    const turns = snapshot?.turns ?? [];
    const steps = new Map(turns.map((turn) => [turn.stepIndex, turn]));
    const identified = anchors.map((anchor) => {
      const step = getResponseStepIndex(anchor);
      const turn = getResponseTurnIndex(anchor);
      if (step === null && turn === null) return undefined;
      return (
        (step === null ? undefined : steps.get(step)) ??
        (turn === null ? null : (turns[turn] ?? null))
      );
    });
    const reserved = new Set(identified);
    const used = new Set<TurnMetrics>();
    const live = new Set<Element>();
    for (const [index, anchor] of anchors.entries()) {
      const known = identified[index];
      const candidate = turns.length === anchors.length ? turns[index] : undefined;
      const turn = known === undefined ? (reserved.has(candidate) ? null : candidate) : known;
      if (!turn || used.has(turn)) continue;
      used.add(turn);
      live.add(anchor);
      let footer = footers.get(anchor);
      if (!footer) {
        footer = element('div');
        footer.setAttribute('data-aether-ui', 'turn-metrics');
        footers.set(anchor, footer);
      }
      const label = summary(turn);
      if (footer.textContent !== label) footer.textContent = label;
      const title = `输入 ${formatTokens(turn.inputTokens)} · 缓存读取 ${formatTokens(turn.cacheReadTokens)} · 输出 ${formatTokens(turn.outputTokens)} · 工具调用 ${turn.toolCalls} · ${label}`;
      if (footer.title !== title) footer.title = title;
      if (footer.parentNode !== anchor) anchor.append(footer);
    }
    for (const [anchor, footer] of footers) {
      if (live.has(anchor)) continue;
      footer.remove();
      footers.delete(anchor);
    }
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
      } else if (view) {
        view.close();
        view = undefined;
      }
      renderFooters();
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
      doc.addEventListener(
        'visibilitychange',
        () => {
          if (doc.hidden) return;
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
    observer = new Observer((changes) => {
      const disconnected =
        (view && !view.root.isConnected) ||
        Array.from(footers.values()).some((footer) => !footer.isConnected);
      const hostChanges = changes.filter(({ target, type, addedNodes, removedNodes }) => {
        if (target.nodeType === 1 && (target as Element).closest(own)) return false;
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
        hostChanges.some(({ type, addedNodes, removedNodes }) => {
          if (type === 'attributes') return true;
          return [...addedNodes, ...removedNodes].some((node) => {
            if (node.nodeType !== 1) return false;
            const element = node as Element;
            return (
              !element.matches(own) &&
              (element.matches(telemetryAnchorSelector) ||
                element.querySelector(telemetryAnchorSelector))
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
      attributeFilter: telemetryAnchorAttributes,
    });
  }

  function stop() {
    if (events && activeId !== undefined && activeId !== null) {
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
