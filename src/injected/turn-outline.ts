import { summarizeConversationTurn } from '../shared/conversation-search.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  chat,
  conversationComposerSelector,
  conversationScopeAttributes,
  findActiveConversationId,
  findAssistantResponseAnchors,
  findConversationComposer,
  findNativeTurnOutline,
  findUserStepAnchors,
  getUserMessageContent,
  readConversationMessageText,
} from './selectors.ts';
import { createTurnOutlineSearch } from './turn-outline-search.ts';
import { attachTooltip, createButton, ensureUiKitStyle, type Tooltip } from './ui-kit.ts';

const own = '[data-aether-ui]';
const userTurn = [chat.userStep, chat.userMessage, chat.userBubble].join(', ');
const hiddenView = "[hidden], [aria-hidden='true']";
const minWidth = 760;
const railWidth = 22;
const tooltipMaxWidth = '--_aether-turn-tooltip-max-width';
const scopeAttributes = [...conversationScopeAttributes, 'aria-current', 'aria-selected'];
const nativeHidden = 'data-aether-native-outline-hidden';
const nativeNodes = `button, [${nativeHidden}]`;
const turnIndexAttributes = ['data-turn-index', 'data-turn_index'] as const;
const turnPlaceholder =
  /^(?:(?:跳转(?:到|至)\s*)?第\s*\d+\s*轮(?:\s*[（(]?共\s*\d+\s*轮[）)]?)?|(?:jump to\s+)?turn\s*#?\d+(?:\s*(?:of|\/)\s*\d+)?|#?\d+)$/i;

const css = `
  :host {
    position: fixed;
    z-index: 2;
    inline-size: ${railWidth}px;
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    align-items: center;
    pointer-events: none;
  }
  :host([hidden]) { display: none; }
  [data-aether-ui="turn-outline-tooltips"] {
    position: fixed; inset: 0; pointer-events: none;
  }
  [data-aether-ui="turn-outline-tooltips"] .aether-tooltip {
    max-inline-size: var(
      --aether-turn-tooltip-max-width,
      var(--_aether-turn-tooltip-max-width, min(180px, calc(100vw - 48px)))
    );
    box-sizing: border-box;
  }
  [data-aether-ui="turn-outline-tooltips"] .aether-tooltip > span:first-child {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 1.4;
  }
  nav {
    display: grid;
    justify-items: center;
    grid-template-rows: minmax(0, 1fr);
    box-sizing: border-box;
    max-block-size: 100%;
    padding: 4px 2px;
  }
  [data-aether-ui="turn-outline-dots"] {
    display: grid;
    padding-inline: 2px;
    overflow: auto;
    scrollbar-width: none;
  }
  nav .aether-button[data-size="icon"] {
    pointer-events: auto;
    inline-size: 14px;
    block-size: 18px;
    min-block-size: 0;
    color: var(--aether-ui-muted);
  }
  nav .aether-button:focus-visible { outline-offset: 0; }
  [data-aether-ui="turn-outline-dot"]::after {
    content: '';
    position: absolute;
    inline-size: 4px;
    block-size: 4px;
    border: 1px solid currentColor;
    border-radius: 50%;
  }
  nav .aether-button[aria-current="true"] { color: var(--aether-ui-accent); }
  nav .aether-button[aria-current="true"]::after {
    inline-size: 6px;
    block-size: 6px;
    background: currentColor;
  }
  @media (forced-colors: active) {
    nav .aether-button[aria-current="true"] { color: Highlight; forced-color-adjust: none; }
  }
  @media (max-width: 759px) { :host { display: none; } }
`;

function elementOf(node: Node) {
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

function hostChange(record: MutationRecord) {
  if (elementOf(record.target)?.closest(own)) return false;
  return (
    record.type !== 'childList' ||
    [...record.addedNodes, ...record.removedNodes].some((node) => !elementOf(node)?.closest(own))
  );
}

function changesTurns(record: MutationRecord) {
  if (!hostChange(record)) return false;
  if (elementOf(record.target)?.closest(userTurn)) return true;
  return (
    record.type === 'attributes' ||
    [...record.addedNodes, ...record.removedNodes].some((node) => {
      const element = elementOf(node);
      return (
        !!element &&
        !element.closest(own) &&
        (element.matches(userTurn) || !!element.querySelector(userTurn))
      );
    })
  );
}

function changesNativeOutline(record: MutationRecord) {
  if (!hostChange(record) || elementOf(record.target)?.closest(`${userTurn}, ${chat.response}`))
    return false;
  return (
    record.type === 'attributes' ||
    [...record.addedNodes, ...record.removedNodes].some((node) => {
      const element = elementOf(node);
      return element?.matches(nativeNodes) || !!element?.querySelector(nativeNodes);
    })
  );
}

function summarize(anchor: Element) {
  return summarizeConversationTurn(
    readConversationMessageText(getUserMessageContent(anchor) ?? anchor, '用户'),
  );
}

function nativeSummary(button: Element) {
  for (const value of [
    button.getAttribute('title'),
    button.getAttribute('aria-label'),
    button.textContent,
  ]) {
    if (!value || /^(?:智能体说|Agent says)\s*[:：]/i.test(value.trimStart())) continue;
    const text = summarizeConversationTurn(value);
    if (text && !turnPlaceholder.test(text)) return text;
  }
  return '';
}

interface Turn {
  button: HTMLButtonElement;
  tooltip: Tooltip;
  events: AbortController;
  summary: string;
}

export function createTurnOutline(
  doc: Document,
  bridge?: RendererContext['bridge'],
): RendererModule {
  const win = doc.defaultView;
  const navigation = (win as (Window & { navigation?: EventTarget }) | null)?.navigation;
  const Observer = win?.MutationObserver;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const turns = new Map<Element, Turn>();
  let anchors: Element[] = [];
  let native: ReturnType<typeof findNativeTurnOutline> = null;
  let nativeStyle: HTMLStyleElement | undefined;
  let nativeOnly = false;
  let history: { count: number; summaries?: string[] } | undefined;
  let current: Turn | undefined;
  let view: Element | null = null;
  let conversationId: string | null = null;
  let scrollport: Element | null = null;
  let composer: Element | null = null;
  let host: HTMLElement | undefined;
  let track: HTMLElement | undefined;
  let overlays: HTMLElement | undefined;
  let search: ReturnType<typeof createTurnOutlineSearch> | undefined;
  let events: AbortController | undefined;
  let viewObserver: MutationObserver | undefined;
  let discovery: MutationObserver | undefined;
  let resizeObserver: ResizeObserver | undefined;

  function setNative(next: typeof native) {
    if (native?.container !== next?.container) {
      native?.container.removeAttribute(nativeHidden);
      next?.container.setAttribute(nativeHidden, '');
    }
    native = next;
    if (native && !nativeStyle) {
      nativeStyle = doc.createElement('style');
      nativeStyle.setAttribute('data-aether-ui', 'native-turn-outline-style');
      nativeStyle.textContent = `
        [${nativeHidden}], [${nativeHidden}] * {
          visibility: hidden !important; opacity: 0 !important; pointer-events: none !important;
        }
      `;
      (doc.head ?? doc.documentElement).append(nativeStyle);
    } else if (!native) {
      nativeStyle?.remove();
      nativeStyle = undefined;
    }
  }

  function dropTurn(anchor: Element, turn: Turn) {
    turn.tooltip.destroy();
    turn.events.abort();
    turn.button.remove();
    turns.delete(anchor);
    if (current === turn) current = undefined;
  }

  function removeRail() {
    history = undefined;
    setNative(null);
    search?.destroy();
    search = undefined;
    syncComposer(null);
    for (const [anchor, turn] of turns) dropTurn(anchor, turn);
    host?.remove();
    host = undefined;
    track = undefined;
    overlays = undefined;
  }

  function createRail() {
    host = doc.createElement('div');
    host.setAttribute('data-aether-ui', 'turn-outline');
    const root = host.attachShadow({ mode: 'open' });
    ensureUiKitStyle(doc, root);
    const style = doc.createElement('style');
    style.setAttribute('data-aether-ui', 'turn-outline-style');
    style.textContent = css;
    const nav = doc.createElement('nav');
    nav.setAttribute('data-aether-ui', 'turn-outline-track');
    nav.setAttribute('aria-label', '对话轮次');
    track = doc.createElement('div');
    track.setAttribute('data-aether-ui', 'turn-outline-dots');
    overlays = doc.createElement('div');
    overlays.setAttribute('data-aether-ui', 'turn-outline-tooltips');
    search = createTurnOutlineSearch(
      doc,
      root,
      overlays,
      () => ({ view, anchors, conversationId, scrollport }),
      bridge,
    );
    nav.append(track);
    root.append(style, nav, overlays);
    (doc.body ?? doc.documentElement).append(host);
    return { track, overlays, search };
  }

  function addTurn(anchor: Element, summary: string, container: HTMLElement) {
    const events = new AbortController();
    const { signal } = events;
    const { element: button } = createButton(doc, {
      variant: 'ghost',
      size: 'icon',
      signal,
      onClick() {
        const nativeButton = nativeOnly && native?.buttons.find((button) => button === anchor);
        if (nativeButton) nativeButton.click();
        else if (!nativeOnly)
          anchor.scrollIntoView({ behavior: motion?.matches ? 'auto' : 'smooth', block: 'start' });
      },
    });
    button.setAttribute('data-aether-ui', 'turn-outline-dot');
    for (const child of button.children)
      child.setAttribute('data-aether-ui', 'turn-outline-control');
    button.addEventListener('mouseenter', syncViewport, { signal });
    button.addEventListener('focus', syncViewport, { signal });
    const tooltip = attachTooltip(doc, button, {
      text: summary,
      placement: 'right',
      container,
      delayMs: 0,
    });
    function markTooltip() {
      for (const element of container.querySelectorAll('*')) {
        if (!element.hasAttribute('data-aether-ui'))
          element.setAttribute('data-aether-ui', 'turn-outline-tooltip');
      }
    }
    button.addEventListener('mouseenter', markTooltip, { signal });
    button.addEventListener('focus', markTooltip, { signal });
    const turn = { button, tooltip, events, summary };
    turns.set(anchor, turn);
    return turn;
  }

  function hideTooltips() {
    for (const turn of turns.values()) turn.tooltip.hide();
    search?.hideTooltip();
    search?.clearPulse();
  }

  function pauseEffects() {
    hideTooltips();
    search?.cancelLocation();
  }

  function syncViewport() {
    if (!host || !overlays || !view || !win) return;
    const viewport = view.getBoundingClientRect();
    const top = Math.max(0, viewport.top);
    let bottom = Math.min(win.innerHeight, viewport.bottom);
    if (!composer?.isConnected) syncComposer();
    const input = composer?.getBoundingClientRect();
    if (
      input &&
      input.height > 0 &&
      input.top > top + 80 &&
      input.height < viewport.height * 0.7 &&
      input.right > viewport.left &&
      input.left < viewport.right
    )
      bottom = Math.min(bottom, input.top);
    const hidden = win.innerWidth < minWidth || viewport.width < 240 || bottom <= top;
    if (host.hidden !== hidden) host.hidden = hidden;
    if (hidden) {
      hideTooltips();
      search?.reset();
      return;
    }
    const railLeft = Math.max(0, viewport.left + 3);
    const railRight = railLeft + railWidth;
    const scrollBounds = scrollport === view ? viewport : scrollport?.getBoundingClientRect();
    const visibleStart = Math.max(top, scrollBounds?.top ?? top);
    const visibleEnd = Math.min(bottom, scrollBounds?.bottom ?? bottom);
    let contentLeft = viewport.right;
    function consider(
      node: Element,
      rect = node.getBoundingClientRect(),
      start = visibleStart,
      end = visibleEnd,
    ) {
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left > railRight + 24 &&
        rect.left < contentLeft &&
        rect.bottom > start &&
        rect.top < end &&
        !node.closest(hiddenView) &&
        node.checkVisibility?.({ visibilityProperty: true }) !== false
      )
        contentLeft = rect.left;
    }
    for (const anchor of anchors) consider(getUserMessageContent(anchor) ?? anchor);
    for (const anchor of findAssistantResponseAnchors(doc))
      if (view.contains(anchor)) consider(anchor);
    if (composer && input) consider(composer, input, 0, win.innerHeight);

    const available = Math.floor(contentLeft - (railRight + 8) - 6);
    const width =
      contentLeft < viewport.right && available >= 48 ? `${Math.min(available, 220)}px` : '';
    if (overlays.style.getPropertyValue(tooltipMaxWidth) !== width) {
      if (width) overlays.style.setProperty(tooltipMaxWidth, width);
      else overlays.style.removeProperty(tooltipMaxWidth);
    }
    const left = `${railLeft}px`;
    const offset = `${top}px`;
    const height = `${bottom - top}px`;
    if (host.style.left !== left) host.style.left = left;
    if (host.style.top !== offset) host.style.top = offset;
    if (host.style.height !== height) host.style.height = height;

    // User steps are in document order. The last step past the top of the viewport owns the current turn.
    let low = 0;
    let high = anchors.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const anchor = anchors[middle];
      if (anchor && anchor.getBoundingClientRect().top <= visibleStart + 48) low = middle + 1;
      else high = middle;
    }
    const anchor = nativeOnly
      ? native?.buttons.find((button) =>
          button.matches('[aria-current="true"], [aria-current="step"], [aria-selected="true"]'),
        )
      : anchors[Math.max(0, low - 1)];
    const next = anchor && turns.get(anchor);
    if (current === next) return;
    current?.button.removeAttribute('aria-current');
    next?.button.setAttribute('aria-current', 'true');
    current = next;
  }

  function syncComposer(next = view && findConversationComposer(view)) {
    if (composer === next) return;
    composer = next;
    resizeObserver?.disconnect();
    if (view) resizeObserver?.observe(view);
    if (composer && composer !== view) resizeObserver?.observe(composer);
  }

  function syncTurns() {
    if (
      !view?.isConnected ||
      view.closest(hiddenView) ||
      view.checkVisibility?.({ visibilityProperty: true }) === false
    ) {
      anchors = [];
      removeRail();
      return;
    }
    anchors = findUserStepAnchors(doc).filter((anchor) => !anchor.closest(hiddenView));
    setNative(findNativeTurnOutline(doc, view));
    nativeOnly = !!native && native.buttons.length > anchors.length;
    if (
      !native &&
      !anchors.length &&
      !search?.isLocating() &&
      !findAssistantResponseAnchors(doc).some((anchor) => !anchor.closest(hiddenView))
    ) {
      removeRail();
      return;
    }

    scrollport = view;
    for (
      let parent = (anchors[0] ?? view.querySelector(chat.response))?.parentElement;
      parent && parent !== view;
      parent = parent.parentElement
    ) {
      const overflow = win?.getComputedStyle?.(parent).overflowY;
      if (overflow && /^(?:auto|scroll|overlay)$/.test(overflow)) {
        scrollport = parent;
        break;
      }
    }
    syncComposer();
    const rail = track && overlays && search ? { track, overlays, search } : createRail();
    const dotAnchors = nativeOnly && native ? native.buttons : anchors;
    const mounted = new Map<number, string>();
    if (nativeOnly) {
      for (const anchor of anchors) {
        const index = turnIndexAttributes
          .map((attribute) => anchor.getAttribute(attribute))
          .find((value) => value !== null);
        if (index && /^\d+$/.test(index)) mounted.set(Number(index), summarize(anchor));
      }
    }
    const visibleSummaries = dotAnchors.map((anchor, index) =>
      nativeOnly ? mounted.get(index) || nativeSummary(anchor) : summarize(anchor),
    );
    const count = dotAnchors.length;
    if (!nativeOnly || history?.count !== count) history = undefined;
    if (
      nativeOnly &&
      conversationId &&
      bridge &&
      !history &&
      visibleSummaries.some((summary) => !summary)
    ) {
      const request: { count: number; summaries?: string[] } = { count };
      history = request;
      void bridge.call('conversation:turnSummaries', { conversationId }).then(
        ({ summaries }) => {
          if (history !== request) return;
          request.summaries = summaries;
          syncTurns();
        },
        () => {},
      );
    }
    const live = new Set(dotAnchors);
    for (const [anchor, turn] of turns) {
      if (!live.has(anchor)) dropTurn(anchor, turn);
    }
    const { trigger } = rail.search;
    let sibling: ChildNode | null = rail.track.firstElementChild;
    let middleDot: HTMLButtonElement | null = null;
    const middle = Math.floor(count / 2);
    dotAnchors.forEach((anchor, index) => {
      const turnLabel = `第 ${index + 1} 轮`;
      const summary = visibleSummaries[index] || history?.summaries?.[index] || '用户输入';
      const turn = turns.get(anchor) ?? addTurn(anchor, summary, rail.overlays);
      if (turn.summary !== summary) {
        turn.tooltip.update({ text: summary });
        turn.summary = summary;
      }
      const label = `${turnLabel}：${summary}`;
      if (turn.button.getAttribute('aria-label') !== label)
        turn.button.setAttribute('aria-label', label);
      if (index === middle) middleDot = turn.button;
      if (sibling === trigger) sibling = trigger.nextSibling;
      if (turn.button !== sibling) rail.track.insertBefore(turn.button, sibling);
      sibling = turn.button.nextSibling;
    });
    if (trigger.parentNode !== rail.track || trigger.nextSibling !== middleDot)
      rail.track.insertBefore(trigger, middleDot);
    syncViewport();
  }

  function syncView() {
    const next = doc.querySelector(chat.conversation);
    const id = next ? findActiveConversationId(doc) : null;
    if (next !== view || id !== conversationId) {
      history = undefined;
      search?.reset();
    }
    conversationId = id;
    if (next !== view) {
      viewObserver?.disconnect();
      resizeObserver?.disconnect();
      view = next;
      scrollport = null;
      composer = null;
      if (view) {
        viewObserver?.observe(view.parentElement ?? view, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: [
            'data-testid',
            'hidden',
            'aria-hidden',
            'aria-label',
            'aria-current',
            'aria-selected',
            'title',
            ...turnIndexAttributes,
            'data-pending',
            'data-status',
          ],
        });
        resizeObserver?.observe(view);
      }
    }
    syncTurns();
  }

  function onScroll(event: Event) {
    const target = event.target as Node | null;
    if (target && view && (view.contains(target) || target.contains(view))) syncViewport();
  }

  function stop() {
    events?.abort();
    events = undefined;
    viewObserver?.disconnect();
    viewObserver = undefined;
    discovery?.disconnect();
    discovery = undefined;
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    view = null;
    conversationId = null;
    scrollport = null;
    composer = null;
    anchors = [];
    removeRail();
  }

  function update({ config }: RendererState) {
    if (!config.enabled || !config.workflow.turnOutline || !win) {
      stop();
      return;
    }
    if (events) return;
    events = new AbortController();
    const { signal } = events;
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true, signal });
    win.addEventListener('resize', syncTurns, { passive: true, signal });
    win.addEventListener('blur', pauseEffects, { signal });
    win.addEventListener('popstate', syncView, { signal });
    win.addEventListener('hashchange', syncView, { signal });
    navigation?.addEventListener('currententrychange', syncView, { signal });
    doc.addEventListener('visibilitychange', pauseEffects, { signal });
    if (win.ResizeObserver) resizeObserver = new win.ResizeObserver(syncViewport);
    if (Observer) {
      viewObserver = new Observer((records) => {
        if (
          records.some(
            (record) =>
              changesNativeOutline(record) ||
              (hostChange(record) && native?.container.contains(record.target)) ||
              (!!view && view.contains(record.target) && changesTurns(record)),
          )
        )
          syncView();
        if (records.some(hostChange)) search?.refresh();
      });
      discovery = new Observer((records) => {
        if (
          records.some(
            (record) =>
              hostChange(record) &&
              (!view?.isConnected ||
                (record.type === 'attributes'
                  ? (record.attributeName !== null &&
                      scopeAttributes.includes(record.attributeName)) ||
                    !!elementOf(record.target)?.contains(view) ||
                    elementOf(record.target)?.matches(chat.conversation)
                  : [...record.addedNodes, ...record.removedNodes].some(
                      (node) =>
                        node.nodeType === 1 &&
                        (node.contains(view) ||
                          (node as Element).matches(chat.conversation) ||
                          !!(node as Element).querySelector(chat.conversation)),
                    ))),
          )
        ) {
          syncView();
          return;
        }
        if (
          records.some((record) => {
            if (!hostChange(record)) return false;
            const target = elementOf(record.target);
            return (
              (record.type === 'attributes' &&
                (target?.matches(conversationComposerSelector) ||
                  (composer && target?.contains(composer)))) ||
              [...record.addedNodes, ...record.removedNodes].some((node) => {
                const element = elementOf(node);
                return (
                  element?.matches(conversationComposerSelector) ||
                  element?.querySelector(conversationComposerSelector)
                );
              })
            );
          })
        ) {
          syncComposer();
          syncViewport();
        }
      });
      discovery.observe(doc.body ?? doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-testid', 'class', 'hidden', 'aria-hidden', ...scopeAttributes],
      });
    }
    syncView();
  }

  return { mount: update, update, unmount: stop };
}
