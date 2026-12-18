import type { RendererModule, RendererState } from './index.ts';
import { chat, findUserStepAnchors, getUserMessageContent } from './selectors.ts';
import { attachTooltip, createButton, ensureUiKitStyle, type Tooltip } from './ui-kit.ts';

const own = '[data-aether-ui]';
const userTurn = [chat.userStep, chat.userMessage, chat.userBubble].join(', ');
const hiddenView = "[hidden], [aria-hidden='true']";
const minWidth = 760;

const css = `
  :host {
    position: fixed;
    z-index: 2;
    inline-size: 22px;
    display: grid;
    align-items: center;
    pointer-events: none;
  }
  :host([hidden]) { display: none; }
  nav {
    display: grid;
    justify-items: center;
    max-block-size: 100%;
    overflow: auto;
    scrollbar-width: none;
    padding: 4px;
  }
  nav .aether-button[data-size="icon"] {
    pointer-events: auto;
    inline-size: 14px;
    block-size: 18px;
    min-block-size: 0;
    color: var(--aether-ui-muted);
  }
  nav .aether-button:focus-visible { outline-offset: 0; }
  nav .aether-button::after {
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

function summarize(anchor: Element) {
  const content = getUserMessageContent(anchor) ?? anchor;
  const visibleText =
    'innerText' in content && typeof content.innerText === 'string'
      ? content.innerText
      : content.textContent;
  const text = (visibleText ?? '').replace(/\s+/g, ' ').trim();
  const characters = Array.from(text);
  return characters.length > 60 ? `${characters.slice(0, 59).join('')}…` : text || '用户消息';
}

interface Turn {
  button: HTMLButtonElement;
  tooltip: Tooltip;
  events: AbortController;
  summary: string;
}

export function createTurnOutline(doc: Document): RendererModule {
  const win = doc.defaultView;
  const Observer = win?.MutationObserver;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const turns = new Map<Element, Turn>();
  let anchors: Element[] = [];
  let current: Turn | undefined;
  let view: Element | null = null;
  let scrollport: Element | null = null;
  let host: HTMLElement | undefined;
  let track: HTMLElement | undefined;
  let overlays: HTMLElement | undefined;
  let events: AbortController | undefined;
  let viewObserver: MutationObserver | undefined;
  let discovery: MutationObserver | undefined;
  let resizeObserver: ResizeObserver | undefined;

  function dropTurn(anchor: Element, turn: Turn) {
    turn.tooltip.destroy();
    turn.events.abort();
    turn.button.remove();
    turns.delete(anchor);
    if (current === turn) current = undefined;
  }

  function removeRail() {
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
    track = doc.createElement('nav');
    track.setAttribute('data-aether-ui', 'turn-outline-track');
    track.setAttribute('aria-label', '对话轮次');
    overlays = doc.createElement('div');
    overlays.setAttribute('data-aether-ui', 'turn-outline-tooltips');
    root.append(style, track, overlays);
    (doc.body ?? doc.documentElement).append(host);
    return { track, overlays };
  }

  function addTurn(anchor: Element, container: HTMLElement) {
    const summary = summarize(anchor);
    const events = new AbortController();
    const { signal } = events;
    const { element: button } = createButton(doc, {
      variant: 'ghost',
      size: 'icon',
      signal,
      onClick: () =>
        anchor.scrollIntoView({ behavior: motion?.matches ? 'auto' : 'smooth', block: 'start' }),
    });
    button.setAttribute('data-aether-ui', 'turn-outline-dot');
    for (const child of button.children)
      child.setAttribute('data-aether-ui', 'turn-outline-control');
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
  }

  function syncViewport() {
    if (!host || !view || !win) return;
    const viewport = view.getBoundingClientRect();
    const top = Math.max(0, viewport.top);
    const bottom = Math.min(win.innerHeight, viewport.bottom);
    const hidden = win.innerWidth < minWidth || viewport.width < 240 || bottom <= top;
    if (host.hidden !== hidden) host.hidden = hidden;
    if (hidden) {
      hideTooltips();
      return;
    }
    const left = `${Math.max(0, viewport.left + 3)}px`;
    const offset = `${top}px`;
    const height = `${bottom - top}px`;
    if (host.style.left !== left) host.style.left = left;
    if (host.style.top !== offset) host.style.top = offset;
    if (host.style.height !== height) host.style.height = height;

    const visibleStart = Math.max(top, scrollport?.getBoundingClientRect().top ?? top);
    // User steps are in document order. The last step past the top of the viewport owns the current turn.
    let low = 0;
    let high = anchors.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const anchor = anchors[middle];
      if (anchor && anchor.getBoundingClientRect().top <= visibleStart + 48) low = middle + 1;
      else high = middle;
    }
    const anchor = anchors[Math.max(0, low - 1)];
    const next = anchor && turns.get(anchor);
    if (current === next) return;
    current?.button.removeAttribute('aria-current');
    next?.button.setAttribute('aria-current', 'true');
    current = next;
  }

  function syncTurns() {
    anchors =
      view?.isConnected && !view.closest(hiddenView)
        ? findUserStepAnchors(doc).filter((anchor) => !anchor.closest(hiddenView))
        : [];
    if (!view || anchors.length < 2) {
      removeRail();
      return;
    }

    scrollport = view;
    for (
      let parent = anchors[0]?.parentElement;
      parent && parent !== view;
      parent = parent.parentElement
    ) {
      const overflow = win?.getComputedStyle?.(parent).overflowY;
      if (overflow && /^(?:auto|scroll|overlay)$/.test(overflow)) {
        scrollport = parent;
        break;
      }
    }
    const rail = track && overlays ? { track, overlays } : createRail();
    const live = new Set(anchors);
    for (const [anchor, turn] of turns) {
      if (!live.has(anchor)) dropTurn(anchor, turn);
    }
    let sibling: ChildNode | null = rail.track.firstElementChild;
    anchors.forEach((anchor, index) => {
      const turn = turns.get(anchor) ?? addTurn(anchor, rail.overlays);
      const summary = summarize(anchor);
      if (turn.summary !== summary) {
        turn.tooltip.update({ text: summary });
        turn.summary = summary;
      }
      const label = `第 ${index + 1} 轮：${summary}`;
      if (turn.button.getAttribute('aria-label') !== label)
        turn.button.setAttribute('aria-label', label);
      if (turn.button !== sibling) rail.track.insertBefore(turn.button, sibling);
      sibling = turn.button.nextSibling;
    });
    syncViewport();
  }

  function syncView() {
    const next = doc.querySelector(chat.conversation);
    if (next !== view) {
      viewObserver?.disconnect();
      resizeObserver?.disconnect();
      view = next;
      scrollport = null;
      if (view) {
        viewObserver?.observe(view, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['data-testid', 'hidden', 'aria-hidden', 'data-pending', 'data-status'],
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
    scrollport = null;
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
    win.addEventListener('resize', syncViewport, { passive: true, signal });
    win.addEventListener('blur', hideTooltips, { signal });
    doc.addEventListener('visibilitychange', hideTooltips, { signal });
    if (win.ResizeObserver) resizeObserver = new win.ResizeObserver(syncViewport);
    if (Observer) {
      viewObserver = new Observer((records) => {
        if (records.some(changesTurns)) syncTurns();
      });
      discovery = new Observer((records) => {
        if (
          records.some(
            (record) =>
              hostChange(record) &&
              (!view?.isConnected ||
                (record.type === 'attributes'
                  ? !!elementOf(record.target)?.contains(view) ||
                    elementOf(record.target)?.matches(chat.conversation)
                  : [...record.addedNodes, ...record.removedNodes].some(
                      (node) =>
                        node.nodeType === 1 &&
                        (node.contains(view) ||
                          (node as Element).matches(chat.conversation) ||
                          !!(node as Element).querySelector(chat.conversation)),
                    ))),
          )
        )
          syncView();
      });
      discovery.observe(doc.body ?? doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-testid', 'hidden', 'aria-hidden'],
      });
    }
    syncView();
  }

  return { mount: update, update, unmount: stop };
}
