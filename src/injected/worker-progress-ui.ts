import {
  displayWorkerProgressSummary,
  WORKER_HEARTBEAT_INTERVAL_MS,
  type WorkerProgressKind,
  type WorkerSummary,
} from '../shared/subagents.ts';
import { formatTokens } from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findActiveConversationId,
  findComposerWorkerPlacement,
  sessionAnchorAttributes,
} from './selectors.ts';
import { createButton, createPopConfirm, ensureUiKitStyle, type PopConfirm } from './ui-kit.ts';

const backend = { codex: 'Codex', claude: 'Claude', 'direct-api': 'Direct API' };
const status = {
  queued: '排队中',
  completed: '已完成',
  failed: '执行失败',
  aborted: '已中止',
  timeout: '已超时',
};
const kinds: Record<WorkerProgressKind, string> = {
  read: '读取',
  edit: '编辑',
  command: '命令',
  thinking: '思考',
  tool: '工具',
  output: '输出',
  error: '错误',
  phase: '阶段',
};
const owned = '[data-aether-ui]';
const telemetrySelector = '[data-aether-ui="telemetry"]';
const styleSelector = 'style[data-aether-ui="ui-kit-style"]';
const css = `
[data-aether-ui="worker-progress-trigger"].aether-button {
  min-width: 0; padding-inline: 7px; border-radius: 999px; font-size: 12px;
  margin-inline-start: auto;
}
[data-aether-ui="worker-progress-label"] {
  display: block; max-width: min(32vw, 260px); overflow: hidden;
  white-space: nowrap; text-overflow: ellipsis;
}
[data-aether-ui="worker-progress-popover"] {
  position: fixed; z-index: 9999; box-sizing: border-box;
  width: min(420px, calc(100vw - 16px)); overflow: auto;
  padding: 10px 12px 8px; border: 1px solid var(--aether-ui-border); border-radius: 12px;
  color: var(--aether-ui-fg); background: var(--aether-ui-card);
  box-shadow: 0 10px 28px rgb(0 0 0 / .18); font-size: 12px;
}
[data-aether-ui="worker-progress-popover"] h2,
[data-aether-ui="worker-progress-popover"] p { margin: 0 0 6px; overflow-wrap: anywhere; }
[data-aether-ui="worker-progress-popover"] h2 {
  font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
[data-aether-ui="worker-progress-task-role"] { color: var(--aether-ui-muted); }
[data-aether-ui="worker-progress-meta"],
[data-aether-ui="worker-progress-usage"] { color: var(--aether-ui-muted); }
[data-aether-ui="worker-progress-popover"] [data-aether-ui="worker-progress-usage"] { margin-bottom: 0; }
[data-aether-ui="worker-progress-tabs"] { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 6px; }
[data-aether-ui="worker-progress-tabs"]:empty { display: none; }
[data-aether-ui="worker-progress-tab"][aria-pressed="true"] {
  background: color-mix(in srgb, var(--aether-ui-fg) 8%, var(--aether-ui-card));
}
[data-aether-ui="worker-progress-timeline"] {
  list-style: none; padding: 0; padding-inline-end: 8px; margin: 6px 0 0;
  max-height: 184px; overflow-y: auto; scrollbar-gutter: stable;
}
[data-aether-ui="worker-progress-timeline"]:empty { display: none; }
[data-aether-ui="worker-progress-cancel"] { margin-top: 8px; }
[data-aether-ui="worker-progress-event"] {
  display: grid; grid-template-columns: auto auto minmax(0, 1fr);
  align-items: baseline; gap: 6px; padding: 3px 0; overflow-wrap: anywhere;
}
[data-aether-ui="worker-progress-kind"] { color: light-dark(#555f74, #afbcd6); white-space: nowrap; }
[data-kind="read"] [data-aether-ui="worker-progress-kind"],
[data-kind="output"] [data-aether-ui="worker-progress-kind"] { color: light-dark(#366653, #9acbb3); }
[data-kind="edit"] [data-aether-ui="worker-progress-kind"],
[data-kind="tool"] [data-aether-ui="worker-progress-kind"] { color: light-dark(#5d4d86, #c4b4e5); }
[data-kind="command"] [data-aether-ui="worker-progress-kind"] { color: light-dark(#795921, #dac08b); }
[data-kind="error"] [data-aether-ui="worker-progress-kind"] { color: light-dark(#934747, #e3a4a4); }
[data-aether-ui="worker-progress-time"] { color: var(--aether-ui-muted); font-variant-numeric: tabular-nums; }
[data-aether-ui="worker-progress-popover"][data-paused] .aether-spinner,
[data-aether-ui="worker-progress-confirm"][data-paused],
[data-aether-ui="worker-progress-confirm"][data-paused] .aether-spinner {
  animation-play-state: paused;
}
@media (forced-colors: active) {
  [data-aether-ui="worker-progress-popover"] { border-color: CanvasText; }
}
`;

function formatWorkerElapsed(ms: number, separator = '') {
  const seconds = Math.floor(Math.max(0, ms) / 1_000);
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours ? `${hours}h` : '', hours || minutes ? `${minutes}m` : '', `${seconds % 60}s`]
    .filter(Boolean)
    .join(separator);
}

function taskKey(worker: WorkerSummary) {
  return JSON.stringify([worker.id, worker.runId, worker.createdAt]);
}

export function createWorkerProgressUi(doc: Document): RendererModule {
  const win = doc.defaultView;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const navigation = (win as (Window & { navigation?: EventTarget }) | null)?.navigation;
  let context: RendererContext;
  let listeners: AbortController | undefined;
  let observer: MutationObserver | undefined;
  let style: HTMLStyleElement | undefined;
  let kitStyle: HTMLStyleElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scrollFrame: number | undefined;
  let anchorCreatedAt: number | undefined;
  let blurred = false;
  let activeId: string | null = null;
  let records: WorkerSummary[] = [];
  let defaultEffort: RendererState['config']['subagents']['defaultEffort'] = '';
  let workers: WorkerSummary[] = [];
  let selectedKey: string | undefined;
  let confirmation: PopConfirm | undefined;
  let busy = new Set<string>();
  let tabsKey = '';
  let timelineKey = '';

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, name: string) {
    const element = doc.createElement(tag);
    element.setAttribute('data-aether-ui', `worker-progress-${name}`);
    return element;
  }

  function markControl(element: HTMLElement, name: string) {
    element.setAttribute('data-aether-ui', `worker-progress-${name}`);
    for (const child of element.querySelectorAll(`*:not(${owned})`))
      child.setAttribute('data-aether-ui', 'worker-progress-control-part');
  }

  function setText(element: HTMLElement, value: string) {
    if (element.textContent !== value) element.textContent = value;
  }

  const label = node('span', 'label');
  const trigger = createButton(doc, { icon: label, variant: 'ghost', size: 'sm', onClick: toggle });
  markControl(trigger.element, 'trigger');
  trigger.element.setAttribute('aria-haspopup', 'dialog');
  trigger.element.setAttribute('aria-expanded', 'false');
  const popover = node('section', 'popover');
  popover.className = 'aether-ui';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', '执行进度');
  popover.tabIndex = -1;
  const title = node('h2', 'title');
  const tabs = node('div', 'tabs');
  tabs.setAttribute('role', 'group');
  const taskRole = node('p', 'task-role');
  const meta = node('p', 'meta');
  const usage = node('p', 'usage');
  const timeline = node('ol', 'timeline');
  timeline.setAttribute('aria-label', '最近动态');
  const cancel = createButton(doc, {
    label: '中止任务',
    variant: 'danger',
    size: 'sm',
    onClick: confirmCancellation,
  });
  markControl(cancel.element, 'cancel');
  popover.append(title, taskRole, tabs, meta, usage, timeline);

  function findSelected() {
    return workers.find((worker) => taskKey(worker) === selectedKey) ?? workers[0];
  }

  function close(restoreFocus = false) {
    confirmation?.close();
    confirmation = undefined;
    if (scrollFrame !== undefined) win?.cancelAnimationFrame(scrollFrame);
    scrollFrame = undefined;
    popover.remove();
    trigger.element.setAttribute('aria-expanded', 'false');
    if (restoreFocus && trigger.element.isConnected) trigger.element.focus({ preventScroll: true });
  }

  function toggle() {
    sync();
    if (popover.isConnected) {
      close(true);
      return;
    }
    if (!trigger.element.isConnected || !doc.body) return;
    doc.body.append(popover);
    trigger.element.setAttribute('aria-expanded', 'true');
    renderPopover(true);
    syncTimer();
    popover.focus({ preventScroll: true });
  }

  function position() {
    if (!win || !popover.isConnected) return;
    const gap = 8;
    const anchor = trigger.element.getBoundingClientRect();
    const width = popover.getBoundingClientRect().width;
    const above = anchor.top - 2 * gap;
    const below = win.innerHeight - anchor.bottom - 2 * gap;
    const openAbove = popover.scrollHeight <= above || above >= below;
    popover.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
    popover.style.left = `${Math.max(gap, Math.min(anchor.right - width, win.innerWidth - width - gap))}px`;
    popover.style.top = openAbove ? 'auto' : `${Math.max(gap, anchor.bottom + gap)}px`;
    popover.style.bottom = openAbove
      ? `${Math.max(gap, win.innerHeight - anchor.top + gap)}px`
      : 'auto';
  }

  function modelWithEffort(worker: WorkerSummary) {
    const model = worker.target.split('::').at(-1);
    const effort = worker.reasoningEffort || defaultEffort;
    return model && effort ? `${model}-${effort}` : model;
  }

  function taskLabel(worker: WorkerSummary) {
    return [backend[worker.kind], worker.role, modelWithEffort(worker)].filter(Boolean).join(' · ');
  }

  function renderPopover(opening = false) {
    const worker = findSelected();
    if (!worker || !popover.isConnected) return;
    const running = worker.status === 'running';
    const key = taskKey(worker);
    if (key !== selectedKey || !running) {
      confirmation?.close();
      confirmation = undefined;
      selectedKey = key;
    }
    tabs.setAttribute('aria-label', running ? '运行中任务' : '最近一轮任务');
    const tabList = workers.map((item) => [taskKey(item), taskLabel(item)] as const);
    const nextTabsKey = JSON.stringify(tabList);
    if (tabsKey !== nextTabsKey) {
      tabsKey = nextTabsKey;
      tabs.replaceChildren();
      if (workers.length > 1) {
        for (const [itemKey, text] of tabList) {
          const tab = createButton(doc, {
            label: text,
            variant: 'ghost',
            size: 'sm',
            onClick: () => {
              sync();
              if (!workers.some((item) => taskKey(item) === itemKey)) return;
              confirmation?.close();
              confirmation = undefined;
              selectedKey = itemKey;
              renderPopover();
            },
          });
          markControl(tab.element, 'tab');
          tab.element.setAttribute('data-task-key', itemKey);
          tabs.append(tab.element);
        }
      }
    }
    for (const tab of tabs.children)
      tab.setAttribute('aria-pressed', String(tab.getAttribute('data-task-key') === key));

    setText(
      title,
      ['执行进度', backend[worker.kind], modelWithEffort(worker)].filter(Boolean).join(' '),
    );
    setText(taskRole, worker.role ?? '');
    taskRole.hidden = !worker.role;
    const tokens = worker.usage;
    const format = (count: number) => formatTokens(count, 'compact').replace(/K$/, 'k');
    const hitRate =
      tokens && tokens.inputTokens > 0
        ? Math.min(100, (tokens.cachedInputTokens / tokens.inputTokens) * 100)
        : 0;
    setText(
      usage,
      tokens && tokens.totalTokens > 0
        ? `输入 ${format(tokens.inputTokens)} · 输出 ${format(tokens.outputTokens)} · 命中 ${hitRate.toFixed(1)}%`
        : running
          ? '等待用量统计'
          : '暂无用量统计',
    );
    const events = worker.progressEvents?.slice(-20) ?? [];
    const summary = worker.lastActivity || (running ? '等待子智能体回报进展…' : '');
    const nextTimelineKey = JSON.stringify([key, events.length ? events : summary]);
    const timelineChanged = nextTimelineKey !== timelineKey;
    if (timelineChanged) {
      timelineKey = nextTimelineKey;
      timeline.replaceChildren();
      if (!events.length && summary) {
        const item = node('li', 'fallback');
        item.textContent = displayWorkerProgressSummary(summary);
        timeline.append(item);
      }
      for (const event of events) {
        const row = node('li', 'event');
        row.setAttribute('data-kind', event.kind);
        const kind = node('span', 'kind');
        kind.textContent = kinds[event.kind];
        const time = node('time', 'time');
        time.textContent = new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false });
        const text = node('span', 'summary');
        text.textContent = displayWorkerProgressSummary(event.summary);
        row.append(kind, time, text);
        timeline.append(row);
      }
    }
    if (running) {
      if (!cancel.element.isConnected) popover.append(cancel.element);
      cancel.setLoading(busy.has(key));
    } else cancel.element.remove();
    refreshClock(Date.now());
    position();
    if (opening || timelineChanged) {
      timeline.scrollTop = timeline.scrollHeight;
      scrollFrame ??= win?.requestAnimationFrame?.(() => {
        scrollFrame = undefined;
        timeline.scrollTop = timeline.scrollHeight;
      });
    }
  }

  function confirmCancellation() {
    sync();
    const worker = findSelected();
    if (worker?.status !== 'running' || !popover.isConnected || confirmation?.element.isConnected)
      return;
    const key = taskKey(worker);
    const pending = busy;
    confirmation = createPopConfirm(doc, {
      anchor: cancel.element,
      title: '中止任务？',
      description: taskLabel(worker),
      tone: 'danger',
      placement: 'top',
      confirmLabel: '确认中止',
      async onConfirm() {
        sync();
        if (
          !popover.isConnected ||
          findSelected()?.status !== 'running' ||
          selectedKey !== key ||
          pending.has(key)
        )
          return;
        pending.add(key);
        cancel.setLoading(true);
        try {
          const result = await context.bridge.call('subagents:cancelWorker', {
            sessionId: worker.id,
          });
          if (!result || result.status === 'running') throw new Error('任务尚未中止');
        } finally {
          pending.delete(key);
          if (busy === pending && selectedKey === key) cancel.setLoading(false);
        }
      },
    });
    markControl(confirmation.element, 'confirm');
    syncTimer();
  }

  function refreshClock(now: number) {
    const first = workers[0];
    if (!first) return;
    const elapsed = (worker: WorkerSummary) => formatWorkerElapsed(now - worker.createdAt);
    const phase = first.currentPhase?.trim();
    setText(
      label,
      first.status !== 'running'
        ? `${backend[first.kind]} · 空闲中`
        : workers.length === 1
          ? [
              backend[first.kind],
              `运行中 ${elapsed(first)}`,
              phase && !/^(?:运行中|running)$/i.test(phase) ? phase : '',
            ]
              .filter(Boolean)
              .join(' · ')
          : `${workers.length} 个子任务运行中 · ${formatWorkerElapsed(now - (anchorCreatedAt ?? first.createdAt))}`,
    );
    const worker = findSelected();
    if (!worker || !popover.isConnected) return;
    if (worker.status !== 'running') {
      const duration =
        worker.elapsedMs ?? (worker.finishedAt ?? worker.createdAt) - worker.createdAt;
      setText(meta, `${status[worker.status]} · 耗时 ${formatWorkerElapsed(duration, ' ')}`);
      return;
    }
    const age =
      worker.heartbeatAt === undefined ? undefined : Math.max(0, now - worker.heartbeatAt);
    const heartbeat =
      age === undefined
        ? '等待心跳'
        : worker.alive !== false && age <= WORKER_HEARTBEAT_INTERVAL_MS
          ? '活跃中'
          : `${formatWorkerElapsed(age)} 前活跃`;
    setText(meta, `已运行 ${elapsed(worker)} · ${heartbeat}`);
  }

  function stopTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function tick() {
    timer = undefined;
    syncTimer();
  }

  function syncTimer() {
    const paused = blurred || doc.hidden || motion?.matches === true || !doc.hasFocus();
    for (const element of [popover, confirmation?.element]) {
      if (!element || element.hasAttribute('data-paused') === paused) continue;
      if (paused) element.setAttribute('data-paused', '');
      else element.removeAttribute('data-paused');
    }
    if (paused || !trigger.element.isConnected || anchorCreatedAt === undefined) {
      stopTimer();
      return;
    }
    if (timer === undefined) {
      const now = Date.now();
      refreshClock(now);
      const delay = 1_000 - (Math.max(0, now - anchorCreatedAt) % 1_000) + 16;
      timer = setTimeout(tick, Math.max(50, Math.min(1_020, delay)));
    }
  }

  function sync() {
    if (!listeners) return;
    // A missing host ID can mean navigation is in progress. An old telemetry snapshot
    // cannot establish ownership of the current composer.
    const id = records.length ? findActiveConversationId(doc) : null;
    if (activeId !== id) {
      close();
      activeId = id;
      selectedKey = undefined;
    }
    const matching = id === null ? [] : records.filter((worker) => worker.conversationId === id);
    workers = matching.filter((worker) => worker.status === 'running');
    const earliest = workers.length
      ? Math.min(...workers.map((worker) => worker.createdAt))
      : undefined;
    if (anchorCreatedAt !== earliest) {
      stopTimer();
      anchorCreatedAt = earliest;
    }
    if (!workers.length) {
      matching.sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt));
      const latest = matching[0];
      if (latest)
        workers = latest.batchId
          ? matching.filter((worker) => worker.batchId === latest.batchId)
          : [latest];
    }
    const placement = workers.length ? findComposerWorkerPlacement(doc) : null;
    if (!placement) {
      close();
      trigger.element.remove();
    } else {
      if (!style) {
        if (!doc.querySelector(styleSelector)) kitStyle = ensureUiKitStyle(doc);
        style = node('style', 'style');
        style.textContent = css;
        (doc.head ?? doc.documentElement).append(style);
      }
      const telemetry = placement.parent.querySelector(telemetrySelector);
      const before =
        placement.before === telemetry && telemetry ? telemetry.nextSibling : placement.before;
      if (
        trigger.element.parentNode !== placement.parent ||
        (trigger.element !== before && trigger.element.nextSibling !== before)
      )
        placement.parent.insertBefore(trigger.element, before);
      if (popover.isConnected) renderPopover();
      else refreshClock(Date.now());
    }
    syncTimer();
  }

  function update(next: RendererState) {
    records = (next.workers ?? []).filter((worker) => worker.conversationId);
    defaultEffort = next.config.subagents.defaultEffort;
    sync();
  }

  return {
    mount(initial, rendererContext) {
      context = rendererContext;
      const { signal } = (listeners = new AbortController());
      observer =
        win?.MutationObserver &&
        new win.MutationObserver((records) => {
          if (!records.length) return;
          if (
            records.some(({ target, type, addedNodes, removedNodes }) => {
              const element = target.nodeType === 1 ? (target as Element) : target.parentElement;
              if (element?.closest(owned)) return false;
              return (
                type === 'attributes' ||
                [...addedNodes, ...removedNodes].some(
                  (item) =>
                    item.nodeType !== 1 ||
                    (item as Element).matches(`${telemetrySelector}, :not(${owned})`),
                )
              );
            })
          )
            sync();
        });
      observer?.observe(doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [...sessionAnchorAttributes],
      });
      doc.addEventListener('visibilitychange', sync, { signal });
      doc.addEventListener(
        'pointerdown',
        (event) => {
          const target = event.target as Node | null;
          if (
            popover.isConnected &&
            !popover.contains(target) &&
            !trigger.element.contains(target) &&
            !confirmation?.element.contains(target)
          )
            close(true);
        },
        { signal },
      );
      doc.addEventListener(
        'keydown',
        (event) => {
          if (event.key !== 'Escape' || event.defaultPrevented || !popover.isConnected) return;
          event.preventDefault();
          close(true);
        },
        { signal },
      );
      win?.addEventListener(
        'focus',
        () => {
          blurred = false;
          sync();
        },
        { signal },
      );
      win?.addEventListener(
        'blur',
        () => {
          blurred = true;
          syncTimer();
        },
        { signal },
      );
      win?.addEventListener('popstate', sync, { signal });
      win?.addEventListener('hashchange', sync, { signal });
      win?.addEventListener('resize', position, { signal });
      win?.addEventListener('scroll', position, { capture: true, passive: true, signal });
      navigation?.addEventListener('currententrychange', sync, { signal });
      motion?.addEventListener('change', sync, { signal });
      update(initial);
    },
    update,
    unmount() {
      listeners?.abort();
      listeners = undefined;
      observer?.disconnect();
      observer = undefined;
      stopTimer();
      close();
      trigger.element.remove();
      style?.remove();
      style = undefined;
      if (
        kitStyle &&
        !doc.querySelector(
          '[data-aether-ui="settings-trigger-style"], [data-aether-ui="telemetry-styles"], [data-aether-ui="session-actions-style"]',
        )
      )
        kitStyle.remove();
      kitStyle = undefined;
      activeId = null;
      records = [];
      workers = [];
      anchorCreatedAt = undefined;
      tabs.replaceChildren();
      timeline.replaceChildren();
      tabsKey = timelineKey = '';
      selectedKey = undefined;
      busy = new Set();
      blurred = false;
    },
  };
}
