import {
  formatDuration,
  formatPercent,
  formatResetCountdown,
  formatTokens,
  type ContextCategory,
  type QuotaBucket,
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

const own = '[data-aether-ui]';
const svg = 'http://www.w3.org/2000/svg';
const categoryNames: Record<ContextCategory['kind'], string> = {
  system: '系统',
  tools: '工具',
  history: '对话历史',
  current: '本轮输入',
};

const css = `
.aether-telemetry {
  position: relative; display: inline-flex; flex: none; margin: 2px 4px;
  color: var(--foreground, CanvasText); font: 11px/1.45 system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
}
.aether-telemetry .aether-telemetry-capsule {
  display: inline-flex; align-items: center; gap: 6px; min-height: 24px;
  padding: 2px 7px; border-radius: 999px; cursor: pointer;
  background: var(--background, Canvas); color: inherit; font: inherit;
  border: 1px solid color-mix(in srgb, currentColor 23%, transparent);
}
.aether-telemetry svg { display: block; flex: none; width: 18px; height: 18px; }
.aether-telemetry .aether-telemetry-track { opacity: .2; }
.aether-telemetry .aether-telemetry-5h { stroke: var(--primary, #4488df); }
.aether-telemetry .aether-telemetry-weekly { stroke: var(--chart-2, #299482); }
.aether-telemetry .aether-telemetry-context { stroke: var(--chart-4, #9172d2); }
.aether-telemetry :is([data-offline], [data-stale]) { color: var(--muted-foreground, GrayText); }
.aether-telemetry [data-offline] circle { stroke: currentColor; }
.aether-telemetry .aether-telemetry-popover {
  position: absolute; z-index: 25; inset-inline-end: 0; inset-block-end: 100%;
  box-sizing: border-box; width: min(300px, 80vw); max-height: min(480px, 50vh);
  overflow: auto; padding: 10px; border-radius: 8px;
  border: 1px solid color-mix(in srgb, currentColor 23%, transparent);
  background: var(--popover, Canvas); color: var(--popover-foreground, CanvasText);
  box-shadow: 0 8px 24px #0003;
}
.aether-telemetry .aether-telemetry-popover[hidden] { display:none; }
.aether-telemetry .aether-telemetry-popover p { margin: 3px 0; }
.aether-telemetry .aether-telemetry-popover section + section { margin-top: 8px; }
.aether-telemetry .aether-telemetry-popover strong { display: block; }
.aether-telemetry .aether-telemetry-bar {
  display: block; width: 100%; height: 4px; margin-block: 2px 4px;
  border-radius: 99px; accent-color: var(--primary, #4488df);
}
[data-aether-ui='turn-metrics'] {
  display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  margin-block: 4px 2px; color: var(--muted-foreground, GrayText);
  font: 11px/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
`;

function recentSpeed(value: number | null) {
  return value === null ? '— tok/s' : `${Math.round(value)} tok/s`;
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
  let view: ReturnType<typeof createCapsule> | undefined;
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

  function ring(values: (number | undefined)[], names: string[], title: string) {
    const icon = doc.createElementNS(svg, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const label = doc.createElementNS(svg, 'title');
    label.textContent = title;
    icon.append(label);
    values.forEach((value, index) => {
      const track = doc.createElementNS(svg, 'circle');
      track.setAttribute('cx', '12');
      track.setAttribute('cy', '12');
      track.setAttribute('r', index === 0 ? '9.5' : '5.6');
      track.setAttribute('fill', 'none');
      track.setAttribute('stroke', 'currentColor');
      track.setAttribute('stroke-width', '2.3');
      track.setAttribute('class', 'aether-telemetry-track');
      icon.append(track);
      if (value === undefined || value <= 0) return;
      const arc = track.cloneNode() as SVGCircleElement;
      arc.setAttribute('class', `aether-telemetry-${names[index]}`);
      arc.setAttribute('pathLength', '100');
      arc.setAttribute('stroke-dasharray', `${value * 100} 100`);
      arc.setAttribute('stroke-linecap', 'round');
      arc.setAttribute('transform', 'rotate(-90 12 12)');
      icon.append(arc);
    });
    return icon;
  }

  function createCapsule() {
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const root = element('div');
    root.className = 'aether-telemetry';
    root.setAttribute('data-aether-ui', 'telemetry');
    const button = element('button');
    button.className = 'aether-telemetry-capsule';
    button.type = 'button';
    button.setAttribute('aria-controls', 'aether-telemetry-popover');
    const details = element('div');
    details.className = 'aether-telemetry-popover';
    details.id = 'aether-telemetry-popover';
    details.setAttribute('role', 'region');
    details.setAttribute('aria-label', '遥测详情');
    details.hidden = true;
    root.append(button, details);

    let hover = false;
    let pinned = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let countdowns: { node: HTMLElement; bucket: QuotaBucket }[] = [];

    function tick() {
      if (doc.hidden) return;
      const now = Date.now();
      for (const { node, bucket } of countdowns) {
        node.textContent = formatResetCountdown(bucket.resetAt, now);
      }
    }

    function renderDetails() {
      details.replaceChildren();
      countdowns = [];
      const quota = state.quota;
      const flags = state.config.telemetry;
      if (flags.showQuotaRing) {
        const section = element('section');
        section.append(element('strong', '模型配额'));
        if (quota?.offline || quota?.stale) {
          const status = element(
            'p',
            quota.offline ? (quota.groups.length ? '配额离线缓存' : '配额离线') : '宿主配额缓存',
          );
          status.setAttribute(quota.offline ? 'data-offline' : 'data-stale', '');
          section.append(status);
        }
        if (!quota?.groups.length) section.append(element('p', '暂无配额数据'));
        for (const group of quota?.groups ?? []) {
          const heading = element('p', group.label);
          section.append(heading);
          for (const bucket of group.buckets) {
            const remaining = element(
              'p',
              `${bucket.window === '5h' ? '5 小时' : '每周'}剩余 ${formatPercent(bucket.remainingFraction)} · `,
            );
            const countdown = element('span');
            remaining.append(countdown);
            section.append(remaining);
            countdowns.push({ node: countdown, bucket });
          }
        }
        details.append(section);
      }
      if (flags.showContextRing) {
        const section = element('section');
        section.append(element('strong', '上下文'));
        if (snapshot) {
          section.append(
            element(
              'p',
              `${formatTokens(snapshot.contextUsedTokens)} / ${formatTokens(snapshot.contextMaxTokens)} Token · ${formatPercent(snapshot.contextPercent / 100)}`,
            ),
            element('p', `压缩 ${snapshot.compactions} 次`),
          );
          if (snapshot.contextCategories.length) section.append(element('p', '分类估算'));
          for (const category of snapshot.contextCategories) {
            const label = `${categoryNames[category.kind]} · ${formatTokens(category.tokens)} Token`;
            const bar = element('progress');
            bar.className = 'aether-telemetry-bar';
            bar.max = snapshot.contextUsedTokens || 1;
            bar.value = category.tokens;
            bar.setAttribute('aria-label', label);
            section.append(element('p', label), bar);
          }
        } else {
          section.append(element('p', '暂无会话数据'));
        }
        details.append(section);
      }
      if (snapshot) {
        const totals = element('section');
        totals.append(
          element('strong', '会话用量'),
          element('p', `合计 ${formatTokens(snapshot.totalTokens)} Token`),
          element(
            'p',
            `输入 ${formatTokens(snapshot.inputTokens)} · 缓存读取 ${formatTokens(snapshot.cacheReadTokens)} · 输出 ${formatTokens(snapshot.outputTokens)}`,
          ),
        );
        if (flags.showSpeedAndCache) {
          totals.append(
            element(
              'p',
              `缓存命中 ${formatPercent(snapshot.cacheHitRate)} · ${recentSpeed(snapshot.speedTokensPerSec)}`,
            ),
            element('p', `首字耗时 ${formatDuration(snapshot.latestTtftMs)}`),
          );
        }
        details.append(totals);
      } else if (flags.showSpeedAndCache && !flags.showContextRing) {
        details.append(element('p', '暂无会话数据'));
      }
      tick();
    }

    function updateVisibility() {
      const visible = hover || pinned;
      const changed = details.hidden === visible;
      details.hidden = !visible;
      button.setAttribute('aria-expanded', String(visible));
      if (visible && changed) {
        retryActivation();
        renderDetails();
        timer = setInterval(tick, 15_000);
      } else if (!visible && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
        countdowns = [];
      }
    }

    function dismiss() {
      hover = pinned = false;
      updateVisibility();
    }

    root.addEventListener(
      'pointerenter',
      () => {
        hover = true;
        updateVisibility();
      },
      { signal },
    );
    root.addEventListener(
      'pointerleave',
      () => {
        hover = false;
        updateVisibility();
      },
      { signal },
    );
    button.addEventListener(
      'click',
      () => {
        if (pinned) dismiss();
        else {
          pinned = true;
          updateVisibility();
        }
      },
      { signal },
    );
    doc.addEventListener(
      'pointerdown',
      ({ target }) => {
        if (!root.contains(target as Node | null)) dismiss();
      },
      { signal },
    );
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.defaultPrevented || event.key !== 'Escape' || details.hidden) return;
        event.preventDefault();
        dismiss();
      },
      { signal },
    );

    function render() {
      const flags = state.config.telemetry;
      const quota = state.quota;
      const controls: (HTMLElement | SVGElement)[] = [];
      const accessible: string[] = [];
      if (flags.showQuotaRing) {
        const buckets = quota?.groups.flatMap((group) => group.buckets) ?? [];
        function remaining(window: QuotaBucket['window']) {
          const values = buckets.filter((bucket) => bucket.window === window);
          return values.length
            ? Math.min(...values.map((bucket) => bucket.remainingFraction))
            : undefined;
        }
        const fiveHours = remaining('5h');
        const weekly = remaining('weekly');
        const quotaStatus = (value: number | undefined) =>
          value === undefined ? '—' : formatPercent(value);
        const label = `5 小时最低剩余 ${quotaStatus(fiveHours)} · 每周最低剩余 ${quotaStatus(weekly)}`;
        const icon = ring([fiveHours, weekly], ['5h', 'weekly'], label);
        accessible.push(label);
        if (quota?.offline || quota?.stale) {
          const status = quota.offline ? 'data-offline' : 'data-stale';
          icon.setAttribute(status, '');
          const text = quota.offline ? (quota.groups.length ? '离线缓存' : '离线') : '缓存';
          const badge = element('span', text);
          badge.setAttribute(status, '');
          controls.push(icon, badge);
          accessible.push(text);
        } else {
          controls.push(icon);
        }
      }
      if (flags.showContextRing) {
        const fraction = snapshot ? snapshot.contextPercent / 100 : undefined;
        const label = `上下文 ${fraction === undefined ? '—' : formatPercent(fraction)}`;
        accessible.push(label);
        controls.push(ring([fraction], ['context'], label));
      }
      if (flags.showSpeedAndCache) {
        const label = `${recentSpeed(snapshot?.speedTokensPerSec ?? null)} · 缓存 ${snapshot ? formatPercent(snapshot.cacheHitRate) : '—'}`;
        accessible.push(label);
        controls.push(element('span', label));
      }
      button.replaceChildren(...controls);
      button.setAttribute('aria-label', ['遥测详情', ...accessible].join(' · '));
      if (!details.hidden) renderDetails();
    }

    return {
      root,
      render,
      close() {
        lifecycle.abort();
        clearInterval(timer);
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
      const flags = state.config.telemetry;
      const placement =
        flags.showQuotaRing || flags.showContextRing || flags.showSpeedAndCache
          ? findComposerTelemetryPlacement(doc)
          : null;
      if (placement) {
        const created = !view;
        view ??= createCapsule();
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
    doc.documentElement.append(style);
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
      const conversationId = findActiveConversationId(doc);
      if (
        activeId !== conversationId ||
        changes.some(({ target, type, addedNodes, removedNodes }) => {
          if (view && !view.root.isConnected) return true;
          if (Array.from(footers.values()).some((footer) => !footer.isConnected)) return true;
          if (target.nodeType === 1 && (target as Element).closest(own)) return false;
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
    if (
      !next.config.enabled ||
      !flags.enabled ||
      !(
        flags.showQuotaRing ||
        flags.showContextRing ||
        flags.showSpeedAndCache ||
        flags.showTurnFooter
      )
    ) {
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
