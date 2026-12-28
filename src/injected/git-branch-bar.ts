import {
  isSafeGitBranchName,
  type GitBranchInfo,
  type GitStatusSnapshot,
} from '../shared/protocol.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  chat,
  composerGitAnchorAttribute,
  composerGitInsetAttribute,
  composerTopInsetEvent,
  composerTopOverlayAttributes,
  composerTopOverlayContainers,
  composerTopOverlaySelector,
  composerTopOverlayStateAttributes,
  conversationScopeAttributes,
  conversationScopeSelector,
  conversationStreamingSelector,
  effectComposerAnchorSelector,
  findActiveConversationId,
  findActiveWorkspacePath,
  findEffectComposer,
  hasComposerTopOverlay,
  isConversationStreaming,
} from './selectors.ts';
import {
  attachTooltip,
  createButton,
  createFieldError,
  createInput,
  createToastManager,
  ensureUiKitStyle,
  type Tooltip,
} from './ui-kit.ts';

const ownUi = '[data-aether-ui]';
const kitSelector = 'style[data-aether-ui="ui-kit-style"]';
const edgeGap = 10;
const triggerLeft = 12;
const maxWidth = 260;
const maxWidthPercent = 48;
const anchorSelector = [
  conversationScopeSelector,
  effectComposerAnchorSelector,
  conversationStreamingSelector,
].join(', ');
const syncAttributes = new Set([
  ...conversationScopeAttributes,
  'data-streaming',
  'data-tool-running',
]);
const anchorAttributes = ['data-testid', 'class', 'hidden', 'aria-hidden', 'inert'];
const observedAttributes = [
  ...new Set([
    ...syncAttributes,
    ...anchorAttributes,
    ...composerTopOverlayAttributes,
    'aria-busy',
    'aria-current',
    'aria-selected',
  ]),
];

function matchesSubtree(element: Element, selector: string) {
  return element.matches(selector) || !!element.querySelector(selector);
}
const css = `
[${composerGitAnchorAttribute}] { position: relative; }
[data-aether-ui="git-branch-trigger"].aether-button {
  position: absolute; bottom: calc(100% + 6px); left: ${triggerLeft}px; z-index: 4;
  grid-template-columns: minmax(0, 1fr);
  min-inline-size: 0; max-inline-size: min(${maxWidthPercent}%, ${maxWidth}px);
  border-radius: 999px; min-block-size: 26px; padding-inline: 10px; font-size: 12px;
  border: 1px solid var(--aether-ui-border);
  background: color-mix(in srgb, var(--aether-ui-popover) 86%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: light-dark(0 2px 8px rgba(24, 28, 36, 0.06), 0 4px 14px rgba(0, 0, 0, 0.32));
  color: var(--aether-ui-fg);
}
[data-aether-ui="git-branch-trigger"].aether-button:enabled:not([data-loading]):hover,
[data-aether-ui="git-branch-trigger"].aether-button[aria-expanded="true"] {
  background: color-mix(in srgb, var(--aether-ui-popover) 98%, transparent);
  border-color: color-mix(in srgb, var(--aether-ui-accent) 55%, var(--aether-ui-border));
}
[data-aether-ui="git-branch-trigger"] .aether-button-label {
  gap: 4px; max-inline-size: 100%; min-inline-size: 0; overflow: hidden;
}
[data-aether-ui="git-branch-capsule"], [data-aether-ui="git-branch-row-content"] {
  display: inline-flex; align-items: center; gap: 4px; min-inline-size: 0; max-inline-size: 100%;
}
[data-aether-ui="git-branch-trigger"] svg { flex: none; }
[data-aether-ui="git-branch-capsule"] [data-aether-ui="git-branch-icon"] { color: var(--aether-ui-accent); }
[data-aether-ui="git-branch-label"] { font-weight: 500; }
[data-aether-ui="git-branch-label"], [data-aether-ui="git-branch-repo"],
[data-aether-ui="git-branch-name"] {
  min-inline-size: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
[data-aether-ui="git-branch-chevron"] { opacity: 0.58; }
[data-aether-ui="git-branch-trigger"][aria-expanded="true"] [data-aether-ui="git-branch-chevron"] {
  transform: rotate(180deg);
}
@media (prefers-reduced-motion: no-preference) {
  [data-aether-ui="git-branch-chevron"] { transition: transform 150ms var(--aether-ui-ease); }
}
[data-aether-ui="git-branch-divider"] {
  width: 1px; height: 11px; flex: none;
  background: color-mix(in srgb, var(--aether-ui-fg) 14%, transparent);
}
[data-aether-ui="git-branch-status"] { display: inline-flex; flex: none; }
[data-aether-ui="git-branch-blocks"] { display: inline-flex; align-items: center; gap: 2px; }
[data-aether-ui="git-branch-block"] { width: 4px; height: 10px; border-radius: 1.5px; flex: none; }
[data-aether-ui="git-branch-block"][data-kind="added"] { background: light-dark(#22863a, #57d18c); }
[data-aether-ui="git-branch-block"][data-kind="modified"] { background: light-dark(#c67f17, #ebb865); }
[data-aether-ui="git-branch-block"][data-kind="deleted"] { background: light-dark(#cb3c3c, #f07b7b); }
[data-aether-ui="git-branch-block"][data-kind="clean"] { background: light-dark(#c5cbd6, #4b5263); }
[data-aether-ui="git-branch-popover"] {
  position: fixed; z-index: 10000; inline-size: min(320px, calc(100vw - 16px));
  display: grid; gap: 6px; overflow: auto; padding: 10px;
  border: 1px solid var(--aether-ui-border); border-radius: 10px;
  background: var(--aether-ui-popover); box-shadow: var(--aether-ui-shadow);
}
html:has([data-aether-ui="git-branch-popover"]) [data-aether-ui="mascot-rig"] {
  z-index: 0 !important;
}
[data-aether-ui="git-branch-header"] { display: flex; align-items: center; justify-content: space-between; }
[data-aether-ui="git-branch-meta"], [data-aether-ui="git-branch-occupied-label"],
[data-aether-ui="git-branch-empty"] { color: var(--aether-ui-muted); font-size: 11px; }
[data-aether-ui="git-branch-meta"] { margin: 0; font-variant-numeric: tabular-nums; }
[data-aether-ui="git-branch-list"] { min-block-size: 0; max-block-size: 208px; overflow: auto; }
[data-aether-ui="git-branch-row"].aether-button { inline-size: 100%; justify-items: start; }
[data-aether-ui="git-branch-row"] .aether-button-label { max-inline-size: 100%; min-inline-size: 0; }
[data-aether-ui="git-branch-row"][aria-current="true"] {
  background: color-mix(in srgb, var(--aether-ui-fg) 8%, var(--aether-ui-card));
}
[data-aether-ui="git-branch-occupied-label"] { white-space: nowrap; }
[data-aether-ui="git-branch-occupied"] button { pointer-events: none; }
@media (forced-colors: active) {
  [data-aether-ui="git-branch-trigger"].aether-button:enabled:not([data-loading]):hover,
  [data-aether-ui="git-branch-trigger"].aether-button:focus-visible,
  [data-aether-ui="git-branch-trigger"].aether-button[aria-expanded="true"] { border-color: Highlight; }
  [data-aether-ui="git-branch-block"], [data-aether-ui="git-branch-divider"] {
    outline: 1px solid ButtonText; outline-offset: -1px;
  }
  [data-aether-ui="git-branch-row"][aria-current="true"] { border-color: Highlight; }
}
`;

const changeKinds = ['added', 'modified', 'deleted'] as const;

export function allocateChangeBlocks(
  changes: Pick<GitStatusSnapshot, (typeof changeKinds)[number]>,
) {
  const groups = changeKinds.map((kind) => ({
    kind,
    count: changes[kind],
    blocks: Math.ceil(changes[kind] / 10),
    remainder: 0n,
  }));
  if (groups.reduce((sum, group) => sum + group.blocks, 0) > 5) {
    const active = groups.filter(({ count }) => count > 0);
    const remaining = 5 - active.length;
    const total = active.reduce((sum, { count }) => sum + BigInt(count), 0n);
    let extra = remaining;
    for (const group of active) {
      const share = BigInt(group.count) * BigInt(remaining);
      const whole = Number(share / total);
      group.blocks = 1 + whole;
      group.remainder = share % total;
      extra -= whole;
    }
    active.sort((a, b) => Number(b.remainder - a.remainder));
    for (const group of active.slice(0, extra)) group.blocks++;
  }
  return groups.flatMap(({ kind, blocks }) => Array.from({ length: blocks }, () => kind));
}

function changeSummary({ added, modified, deleted }: GitStatusSnapshot) {
  return `新增 ${added} · 更改 ${modified} · 删除 ${deleted}`;
}

interface Scope {
  workspacePath: string;
  conversationId: string | null;
  snapshot?: GitStatusSnapshot | null;
  reading?: Promise<void>;
  switching?: string;
}

export function createGitBranchBar(doc: Document): RendererModule {
  const win = doc.defaultView;
  const navigation = (win as (Window & { navigation?: EventTarget }) | null)?.navigation;
  let context: RendererContext | undefined;
  let events: AbortController | undefined;
  let observer: MutationObserver | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let composer: Element | undefined;
  let activeComposer: Element | null = null;
  let overlayVisible = false;
  let previousAnchor: string | null | undefined;
  let scope: Scope | undefined;
  let trigger: ReturnType<typeof createButton> | undefined;
  let triggerTip: Tooltip | undefined;
  let style: HTMLStyleElement | undefined;
  let kitStyle: HTMLStyleElement | undefined;
  let panel: ReturnType<typeof createPanel> | undefined;
  let toasts: ReturnType<typeof createToastManager> | undefined;
  let lastFocusRefresh = -Infinity;
  let streaming = false;
  let href: string | undefined;

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text = '') {
    const element = doc.createElement(tag);
    element.setAttribute('data-aether-ui', 'git-branch-' + name);
    if (text) element.textContent = text;
    return element;
  }

  function setText(element: HTMLElement, text: string) {
    if (element.textContent !== text) element.textContent = text;
  }

  function icon(pathData: string, name = 'icon', size = '14') {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(namespace, 'svg');
    svg.setAttribute('data-aether-ui', 'git-branch-' + name);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(namespace, 'path');
    path.setAttribute('data-aether-ui', '');
    path.setAttribute('d', pathData);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  const label = node('span', 'label');
  const statusView = node('span', 'status');
  const blocks = node('span', 'blocks');
  statusView.setAttribute('aria-hidden', 'true');
  statusView.append(blocks);
  let renderedKinds = '';

  function close(restoreFocus = false) {
    if (!panel) return;
    panel.destroy();
    panel = undefined;
    trigger?.element.setAttribute('aria-expanded', 'false');
    if (restoreFocus && trigger?.element.isConnected)
      trigger.element.focus({ preventScroll: true });
  }

  function hideTrigger() {
    close();
    triggerTip?.destroy();
    triggerTip = undefined;
    resizeObserver?.disconnect();
    trigger?.element.remove();
    if (!composer) return;
    const previous = composer;
    composer = undefined;
    if (previousAnchor === null) previous.removeAttribute(composerGitAnchorAttribute);
    else if (previousAnchor !== undefined)
      previous.setAttribute(composerGitAnchorAttribute, previousAnchor);
    previousAnchor = undefined;
    setInset(previous, null);
  }

  function setInset(anchor: Element, inset: string | null) {
    if (anchor.getAttribute(composerGitInsetAttribute) === inset) return;
    if (inset === null) anchor.removeAttribute(composerGitInsetAttribute);
    else anchor.setAttribute(composerGitInsetAttribute, inset);
    doc.dispatchEvent(new (win?.CustomEvent ?? CustomEvent)(composerTopInsetEvent));
  }

  function syncInset() {
    const element = trigger?.element;
    if (!composer || !element?.isConnected) return;
    if (element.checkVisibility?.({ visibilityProperty: true }) === false) {
      setInset(composer, null);
      return;
    }
    const anchor = composer.getBoundingClientRect();
    const button = element.getBoundingClientRect();
    // shortcut: layoutless DOMs estimate text width, use the rendered edge when available.
    const right =
      button.width > 0
        ? button.right - anchor.left
        : triggerLeft +
          (element.offsetWidth ||
            Math.min(
              maxWidth,
              (anchor.width * maxWidthPercent) / 100 || maxWidth,
              63 + label.textContent.length * 7 + (blocks.childElementCount * 6 - 2),
            ));
    setInset(composer, String(Math.ceil(Math.max(0, right) + edgeGap)));
  }

  function syncTrigger(anchor = findEffectComposer(doc)) {
    const status = scope?.snapshot;
    activeComposer = anchor;
    overlayVisible = !!(status && anchor && hasComposerTopOverlay(doc, anchor));
    if (!status || !anchor || !trigger || overlayVisible) {
      hideTrigger();
      return;
    }
    if (!style) {
      if (!doc.querySelector(kitSelector)) kitStyle = ensureUiKitStyle(doc);
      style = node('style', 'style', css);
      (doc.head ?? doc.documentElement).append(style);
    }
    const element = trigger.element;
    if (composer !== anchor) {
      hideTrigger();
      composer = anchor;
      const position = win?.getComputedStyle?.(anchor).position;
      if (
        !position ||
        position === 'static' ||
        anchor.matches('[data-aether-glow-anchor], [data-aether-mascot-anchor]')
      ) {
        previousAnchor = anchor.getAttribute(composerGitAnchorAttribute);
        anchor.setAttribute(composerGitAnchorAttribute, '');
      }
      resizeObserver ??= win?.ResizeObserver ? new win.ResizeObserver(syncInset) : undefined;
      resizeObserver?.observe(element);
    }
    setText(label, status.branch);
    const kinds = status.dirtyCount ? allocateChangeBlocks(status) : ['clean', 'clean', 'clean'];
    const nextKinds = kinds.join();
    if (nextKinds !== renderedKinds) {
      renderedKinds = nextKinds;
      blocks.replaceChildren(
        ...kinds.map((kind) => {
          const block = node('span', 'block');
          block.setAttribute('data-kind', kind);
          return block;
        }),
      );
    }
    if (element.parentNode !== anchor) anchor.append(element);
    syncInset();
    const text = `${status.repoName} · ${status.branch} · ${status.dirtyCount ? changeSummary(status) : '工作区干净'}`;
    if (element.getAttribute('aria-label') !== text) {
      element.setAttribute('aria-label', text);
      triggerTip?.update({ text });
    }
    triggerTip ??= attachTooltip(doc, element, { text });
    panel?.updateStatus(status);
  }

  function refresh(current: Scope, force = false) {
    if (!context || current.switching) return Promise.resolve();
    if (current.reading) return current.reading;
    const reading = context.bridge
      .call('git:status', { workspacePath: current.workspacePath, ...(force && { force }) })
      .then((snapshot) => {
        if (scope !== current || current.reading !== reading) return;
        const branchChanged = current.snapshot?.branch !== snapshot?.branch;
        current.snapshot = snapshot;
        syncTrigger();
        if (branchChanged) panel?.reloadBranches();
      })
      .finally(() => {
        if (current.reading === reading) delete current.reading;
      });
    current.reading = reading;
    return reading;
  }

  function createPanel(current: Scope, ctx: RendererContext) {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const root = node('section', 'popover');
    root.className = 'aether-ui';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', '切换 Git 分支');

    const title = node('strong', 'repo');
    const meta = node('p', 'meta');
    const header = node('header', 'header');
    const error = createFieldError(doc);
    const refreshButton = createButton(doc, {
      variant: 'ghost',
      size: 'sm',
      ariaLabel: '刷新 Git 状态',
      signal,
      icon: icon('M20 8a8 8 0 1 0 0 8 M20 4v4h-4'),
      onClick: () => void reload(),
    });
    refreshButton.element.setAttribute('data-aether-ui', 'git-branch-refresh');
    const refreshTip = attachTooltip(doc, refreshButton.element, { text: '刷新 Git 状态' });
    const input = createInput(doc, {
      type: 'search',
      ariaLabel: '搜索本地分支',
      placeholder: '搜索本地分支',
      signal,
      onChange: render,
    });
    input.element.setAttribute('data-aether-ui', 'git-branch-search');
    const list = node('div', 'list');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', '本地分支');
    header.append(title, refreshButton.element);
    root.append(header, meta, input.element, error.element, list);

    let branches: GitBranchInfo[] = [];
    let reading: Promise<void> | undefined;
    let loading = false;
    const rowTips: Tooltip[] = [];
    const buttons: {
      name: string;
      disabled: boolean;
      check: HTMLElement;
      button: ReturnType<typeof createButton>;
    }[] = [];

    function updateLocks() {
      input.setDisabled(!!current.switching);
      refreshButton.setDisabled(!!current.switching);
      refreshButton.setLoading(loading);
      for (const { button, name, disabled, check } of buttons) {
        const active = name === current.snapshot?.branch;
        if (active) button.element.setAttribute('aria-current', 'true');
        else button.element.removeAttribute('aria-current');
        setText(check, active ? '✓' : '');
        button.setLoading(name === current.switching);
        button.setDisabled(disabled || !!current.switching || loading);
      }
    }

    async function switchBranch(branch: string) {
      if (current.switching || current.snapshot?.branch === branch || scope !== current) return;
      current.switching = branch;
      delete current.reading;
      error.setMessage();
      updateLocks();
      try {
        const result = await ctx.bridge.call('git:checkout', {
          workspacePath: current.workspacePath,
          branch,
        });
        if (scope !== current) return;
        current.snapshot = result.status;
        syncTrigger();
        close(true);
        toasts ??= createToastManager(doc);
        toasts.show({ tone: 'success', message: '已切换至分支 ' + result.branch });
      } catch (cause) {
        if (!signal.aborted)
          error.setMessage(cause instanceof Error ? cause.message : '无法切换 Git 分支');
      } finally {
        delete current.switching;
        if (scope === current) panel?.updateLocks();
      }
    }

    function render() {
      for (const tip of rowTips.splice(0)) tip.destroy();
      buttons.length = 0;
      list.replaceChildren();
      const query = input.getValue().trim().toLowerCase();
      for (const branch of branches) {
        if (!branch.name.toLowerCase().includes(query)) continue;
        const content = node('span', 'row-content');
        const check = node('span', 'check');
        check.setAttribute('aria-hidden', 'true');
        content.append(check, node('span', 'name', branch.name));
        if (branch.isOtherWorktree) content.append(node('span', 'occupied-label', 'Worktree 占用'));
        const button = createButton(doc, {
          variant: 'ghost',
          size: 'sm',
          icon: content,
          ariaLabel: branch.name,
          signal,
          onClick: () => void switchBranch(branch.name),
        });
        button.element.setAttribute('data-aether-ui', 'git-branch-row');
        buttons.push({
          name: branch.name,
          disabled: branch.isOtherWorktree || !isSafeGitBranchName(branch.name),
          check,
          button,
        });
        if (branch.isOtherWorktree) {
          const wrapper = node('div', 'occupied');
          wrapper.tabIndex = 0;
          wrapper.setAttribute('aria-label', branch.name + ' · Worktree 占用');
          wrapper.append(button.element);
          list.append(wrapper);
          if (branch.worktreePath)
            rowTips.push(attachTooltip(doc, wrapper, { text: branch.worktreePath }));
        } else list.append(button.element);
      }
      if (!buttons.length)
        list.append(
          node(
            'div',
            'empty',
            reading ? '正在读取分支…' : query ? '未找到匹配分支' : '暂无本地分支',
          ),
        );
      updateLocks();
      position();
    }

    function loadBranches() {
      reading ??= ctx.bridge
        .call('git:listBranches', { workspacePath: current.workspacePath })
        .then(({ branches: next }) => {
          branches = next;
        })
        .finally(() => {
          reading = undefined;
          if (!signal.aborted) render();
        });
      return reading;
    }

    function report(cause: unknown) {
      if (!signal.aborted)
        error.setMessage(cause instanceof Error ? cause.message : '无法读取 Git 状态');
    }

    async function reload() {
      loading = true;
      error.setMessage();
      updateLocks();
      const reads = await Promise.allSettled([refresh(current, true), loadBranches()]);
      for (const read of reads) if (read.status === 'rejected') report(read.reason);
      loading = false;
      if (!signal.aborted) updateLocks();
    }

    function position() {
      if (!win || !root.isConnected || !trigger) return;
      const gap = 8;
      const anchor = trigger.element.getBoundingClientRect();
      const width = root.getBoundingClientRect().width;
      const above = anchor.top - 2 * gap;
      const below = win.innerHeight - anchor.bottom - 2 * gap;
      const openAbove = root.scrollHeight <= above || above >= below;
      root.style.maxHeight = Math.max(0, openAbove ? above : below) + 'px';
      root.style.left = Math.max(gap, Math.min(anchor.left, win.innerWidth - width - gap)) + 'px';
      root.style.top = openAbove ? 'auto' : Math.max(gap, anchor.bottom + gap) + 'px';
      root.style.bottom = openAbove
        ? Math.max(gap, win.innerHeight - anchor.top + gap) + 'px'
        : 'auto';
    }

    win?.addEventListener('resize', position, { signal });
    win?.addEventListener('scroll', position, { capture: true, passive: true, signal });
    doc.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target as Node | null;
        if (!root.contains(target) && !trigger?.element.contains(target)) close();
      },
      { capture: true, signal },
    );
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        event.preventDefault();
        close(true);
      },
      { capture: true, signal },
    );

    return {
      updateLocks,
      updateStatus(status: GitStatusSnapshot) {
        setText(title, status.repoName);
        const comparison = '↑' + status.ahead + ' ↓' + status.behind;
        setText(meta, `${changeSummary(status)} · 已暂存 ${status.staged} · ${comparison}`);
        updateLocks();
        position();
      },
      reloadBranches() {
        void loadBranches().catch(report);
      },
      open() {
        doc.body.append(root);
        void reload();
        render();
        input.element.focus({ preventScroll: true });
      },
      destroy() {
        lifetime.abort();
        refreshTip.destroy();
        for (const tip of rowTips.splice(0)) tip.destroy();
        root.remove();
      },
    };
  }

  function toggle() {
    if (panel) {
      close(true);
      return;
    }
    if (!scope?.snapshot || !context || !doc.body || !trigger) return;
    triggerTip?.hide();
    panel = createPanel(scope, context);
    panel.updateStatus(scope.snapshot);
    panel.open();
    trigger.element.setAttribute('aria-expanded', 'true');
  }

  function sync(focused = false) {
    if (!events) return;
    const nextHref = win?.location?.href;
    const sameRoute = nextHref === href;
    href = nextHref;
    const detectedWorkspace = findActiveWorkspacePath(doc);
    const conversationId = findActiveConversationId(doc);
    const sameConversation = sameRoute && scope?.conversationId === conversationId;
    const anchor = findEffectComposer(doc);
    const workspacePath =
      detectedWorkspace ?? (sameConversation && anchor ? scope?.workspacePath : null);
    const wasStreaming = streaming;
    streaming = isConversationStreaming(doc);
    if (!workspacePath || !sameConversation || scope?.workspacePath !== workspacePath) {
      hideTrigger();
      activeComposer = anchor;
      overlayVisible = false;
      scope = workspacePath ? { workspacePath, conversationId } : undefined;
      if (scope) void refresh(scope).catch(() => {});
      return;
    }
    syncTrigger(anchor);
    const now = Date.now();
    const focusRefresh = focused && now - lastFocusRefresh >= 5000;
    if (focusRefresh) lastFocusRefresh = now;
    if (focusRefresh || (wasStreaming && !streaming)) void refresh(scope, true).catch(() => {});
  }

  function onMutations(records: MutationRecord[]) {
    if (href !== win?.location?.href) {
      sync();
      return;
    }
    const containers = activeComposer ? composerTopOverlayContainers(activeComposer) : [];
    const parent = containers[0];
    let refreshOverlay = false;
    for (const { target, type, attributeName, addedNodes, removedNodes } of records) {
      const host = target.nodeType === 1 ? (target as Element) : target.parentElement;
      if (!host || host.closest(ownUi)) continue;
      if (type === 'attributes' && attributeName) {
        if (
          syncAttributes.has(attributeName) ||
          ((attributeName === 'aria-current' || attributeName === 'aria-selected') &&
            matchesSubtree(host, conversationScopeSelector)) ||
          (attributeName === 'aria-busy' &&
            host.matches(`${chat.conversation}, ${chat.response}`)) ||
          (anchorAttributes.includes(attributeName) &&
            (host.matches(anchorSelector) ||
              (activeComposer && host.contains(activeComposer)) ||
              (streaming && matchesSubtree(host, conversationStreamingSelector))))
        ) {
          sync();
          return;
        }
        refreshOverlay ||=
          (overlayVisible && composerTopOverlayStateAttributes.includes(attributeName)) ||
          !!host.closest(composerTopOverlaySelector) ||
          !!host.querySelector(composerTopOverlaySelector);
      } else {
        let hostChanged = false;
        for (const child of [...addedNodes, ...removedNodes]) {
          if (child === trigger?.element && !trigger.element.isConnected) refreshOverlay = true;
          if (child.nodeType !== 1) {
            hostChanged = true;
            continue;
          }
          const element = child as Element;
          if (element.matches(ownUi)) continue;
          hostChanged = true;
          if (matchesSubtree(element, anchorSelector)) {
            sync();
            return;
          }
          refreshOverlay ||= matchesSubtree(element, composerTopOverlaySelector);
        }
        if (!hostChanged) continue;
        refreshOverlay ||= !!host.closest(composerTopOverlaySelector);
      }
      refreshOverlay ||=
        (parent && !parent.matches('body, html, #root') && parent.contains(host)) ||
        containers.some((container) => host === container || host.parentElement === container);
    }
    if (refreshOverlay) syncTrigger();
  }

  function stop() {
    scope = undefined;
    events?.abort();
    events = undefined;
    observer?.disconnect();
    observer = undefined;
    hideTrigger();
    activeComposer = null;
    overlayVisible = false;
    href = undefined;
    resizeObserver = undefined;
    trigger = undefined;
    toasts?.destroy();
    toasts = undefined;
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
    lastFocusRefresh = -Infinity;
    streaming = false;
  }

  function update({ config }: RendererState) {
    if (!config.enabled || !config.workflow.composerGitBar) {
      stop();
      return;
    }
    if (events || !context) {
      sync();
      return;
    }
    events = new AbortController();
    const { signal } = events;
    const content = node('span', 'capsule');
    const branchIcon = icon(
      'M6 3a2 2 0 1 0 0 4 2 2 0 1 0 0-4 M6 17a2 2 0 1 0 0 4 2 2 0 1 0 0-4 M18 3a2 2 0 1 0 0 4 2 2 0 1 0 0-4 M6 7v10 M18 7c0 7-12 4-12 10',
      'icon',
      '13',
    );
    const chevron = icon('M5 9l7 7 7-7', 'chevron', '11');
    const divider = node('span', 'divider');
    divider.setAttribute('aria-hidden', 'true');
    content.append(branchIcon, label, chevron, divider, statusView);
    trigger = createButton(doc, {
      size: 'sm',
      icon: content,
      signal,
      onClick: toggle,
    });
    trigger.element.setAttribute('data-aether-ui', 'git-branch-trigger');
    trigger.element.setAttribute('aria-haspopup', 'dialog');
    trigger.element.setAttribute('aria-expanded', 'false');
    const route = () => sync();
    const focus = () => {
      if (!doc.hidden) sync(true);
    };
    win?.addEventListener('popstate', route, { signal });
    win?.addEventListener('hashchange', route, { signal });
    navigation?.addEventListener('currententrychange', route, { signal });
    win?.addEventListener('focus', focus, { signal });
    if (!win?.ResizeObserver) win?.addEventListener('resize', syncInset, { signal });
    doc.addEventListener('visibilitychange', focus, { signal });
    if (win?.MutationObserver) {
      observer = new win.MutationObserver(onMutations);
      observer.observe(doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: observedAttributes,
      });
    }
    sync();
  }

  return {
    mount(initial, ctx) {
      context = ctx;
      update(initial);
    },
    update,
    unmount() {
      stop();
      context = undefined;
    },
  };
}
