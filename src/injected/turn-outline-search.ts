import {
  CONVERSATION_QUERY_LIMIT,
  CONVERSATION_SEARCH_ANCHOR,
  CONVERSATION_SEARCH_LIMIT,
  conversationSearchHit,
  conversationSearchPattern,
  type ConversationSearchHit,
} from '../shared/conversation-search.ts';
import type { RendererContext } from './index.ts';
import {
  findConversationScrollContainer,
  findConversationSearchMessages,
  findNativeTurnOutline,
  getUserMessageContent,
  ignoredSearchContent,
  readConversationMessageText,
  searchTextBlocks,
} from './selectors.ts';
import { attachTooltip, createButton, createInput, createSegmented } from './ui-kit.ts';

const searchLabel = '搜索对话内容';
const pulseAttribute = 'data-aether-turn-search-hit';
const highlightName = 'aether-search-hit';
const highlightMs = 2_400;
const lineBlock = 'p, li, pre, h1, h2, h3, h4, h5, h6, tr, blockquote';

const css = `
  :host([data-search-open]) { z-index: 10000; }
  [data-aether-ui="turn-outline-search"].aether-button[aria-expanded="true"] {
    background: color-mix(in srgb, currentColor 8%, transparent);
  }
  [data-aether-ui="turn-outline-search"] svg {
    display: block; inline-size: 13px; block-size: 13px;
  }
  [data-aether-ui="turn-outline-search-panel"] {
    position: fixed; z-index: 10000; pointer-events: auto;
    display: grid; gap: 8px; inline-size: min(336px, calc(100vw - 16px));
    max-block-size: calc(100vh - 16px); overflow: auto;
    box-sizing: border-box; scrollbar-gutter: stable;
    padding: 10px; border: 1px solid var(--aether-ui-border); border-radius: 12px;
    background: color-mix(in srgb, var(--aether-ui-popover) 91%, transparent);
    backdrop-filter: blur(14px); box-shadow: var(--aether-ui-shadow);
  }
  [data-aether-ui="turn-outline-search-panel"] .aether-segmented {
    background: transparent; border-color: transparent; padding: 0;
  }
  [data-aether-ui="turn-outline-search-panel"] .aether-segmented-option[aria-checked="true"] {
    background: color-mix(in srgb, var(--aether-ui-fg) 8%, transparent);
    color: var(--aether-ui-fg); box-shadow: none;
  }
  [data-aether-ui="turn-outline-search-panel"] .aether-segmented-option[aria-checked="false"]:enabled:hover {
    background: color-mix(in srgb, var(--aether-ui-fg) 4%, transparent);
  }
  [data-aether-ui="turn-outline-search-panel"] .aether-input {
    border: 1px solid var(--aether-ui-border);
  }
  [data-aether-ui="turn-outline-search-panel"] .aether-input:is(:focus, :focus-visible) {
    outline: none; box-shadow: none;
    --tw-ring-shadow: 0 0 #0000; --tw-ring-offset-shadow: 0 0 #0000;
    border-color: var(--aether-ui-accent);
  }
  [data-aether-ui="turn-outline-search-input-row"] {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px;
  }
  [data-aether-ui="turn-outline-search-clear"][hidden] { display: none; }
  [data-aether-ui="turn-outline-search-count"] { color: var(--aether-ui-muted); }
  [data-aether-ui="turn-outline-search-results"] {
    display: grid; grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content;
    align-content: start;
    gap: 4px; max-block-size: min(280px, 42vh); overflow-y: auto;
    scrollbar-gutter: stable;
  }
  [data-aether-ui="turn-outline-search-results"][hidden] { display: none; }
  [data-aether-ui="turn-outline-search-result"].aether-button {
    height: auto; block-size: auto; min-block-size: 0; align-items: start;
    justify-items: stretch; line-height: 1.45; padding: 6px 8px; text-align: start;
    white-space: normal;
  }
  [data-aether-ui="turn-outline-search-result"] .aether-button-label { display: grid; gap: 2px; }
  [data-aether-ui="turn-outline-search-result"][aria-selected="true"] {
    background: color-mix(in srgb, var(--aether-ui-fg) 8%, var(--aether-ui-card));
    border-color: var(--aether-ui-accent);
  }
  [data-aether-ui="turn-outline-search-role"] { color: var(--aether-ui-muted); font-size: 11px; }
  [data-aether-ui="turn-outline-search-snippet"] {
    line-height: 1.45; overflow: hidden; overflow-wrap: anywhere;
  }
  [data-aether-ui="turn-outline-search-match"] {
    color: inherit; border-radius: 2px;
    background: color-mix(in srgb, var(--aether-ui-accent) 25%, var(--aether-ui-card));
  }
  @media (forced-colors: active) {
    [data-aether-ui="turn-outline-search-panel"] .aether-segmented-option[aria-checked="true"] {
      forced-color-adjust: none; background: Highlight; color: HighlightText;
    }
    [data-aether-ui="turn-outline-search-panel"] .aether-input:is(:focus, :focus-visible) {
      outline: 2px solid Highlight; outline-offset: 2px;
    }
    [data-aether-ui="turn-outline-search-result"][aria-selected="true"] { border-color: Highlight; }
    [data-aether-ui="turn-outline-search-match"] { color: HighlightText; background: Highlight; }
  }
`;

function textKey(text: string) {
  const lower = text.toLowerCase();
  return (
    lower
      .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
      .replace(/(^|\s)(?:[-+*>]|\d+[.)])(?=\s)/g, '$1')
      .replace(/[\s*_`~#]/g, '') || lower
  );
}

function readMessages(doc: Document, view: Element, anchors: readonly Element[]) {
  return findConversationSearchMessages(doc, view, anchors).map(({ content, ...message }) => {
    const text = readConversationMessageText(content, message.role);
    return { ...message, text, key: textKey(text) };
  });
}

type Message = ReturnType<typeof readMessages>[number];

function contextScore(actual: string, expected: string, fromEnd = false) {
  for (let i = 0; i < expected.length; i++) {
    if ((fromEnd ? actual.at(-i - 1) : actual[i]) !== (fromEnd ? expected.at(-i - 1) : expected[i]))
      return i;
  }
  return expected.length;
}

function findHitRange(doc: Document, content: Element, hit: ConversationSearchHit) {
  const win = doc.defaultView;
  if (!win?.NodeFilter) return;
  const walker = doc.createTreeWalker(content, win.NodeFilter.SHOW_TEXT);
  const parts: { node: Text; start: number; end: number }[] = [];
  const styles = new Map<Element, CSSStyleDeclaration>();
  function style(element: Element) {
    let value = styles.get(element);
    if (!value && win?.getComputedStyle) {
      value = win.getComputedStyle(element);
      styles.set(element, value);
    }
    return value;
  }
  let text = '';
  let previousBlock: Element | null = null;
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    const node = next as Text;
    const parent = node.parentElement;
    if (!node.data || !parent || parent.closest(ignoredSearchContent)) continue;
    if (/^(?:hidden|collapse)$/.test(style(parent)?.visibility ?? '')) continue;
    const block = parent.closest(searchTextBlocks);
    const previous = parts.at(-1)?.node ?? null;
    let hidden = false;
    let afterBreak = false;
    for (let element: Node | null = node; element; element = element.parentElement) {
      if (element.previousSibling?.nodeName === 'BR' && !element.contains(previous))
        afterBreak = true;
      if (element.nodeType === 1 && style(element as Element)?.display === 'none') {
        hidden = true;
        break;
      }
      if (element === content) break;
    }
    if (hidden) continue;
    if (text && (block !== previousBlock || afterBreak)) text += ' ';
    previousBlock = block;
    const start = text.length;
    text += node.data;
    parts.push({ node, start, end: text.length });
  }

  // Keep a mapping to DOM offsets while comparing the same collapsed whitespace as the search.
  let removed = 0;
  const gaps: { index: number; removed: number }[] = [];
  const normalized = text.replace(/\s+/g, (space: string, offset: number) => {
    if (space.length > 1) {
      const index = offset - removed;
      removed += space.length - 1;
      gaps.push({ index, removed });
    }
    return ' ';
  });
  const rawOffset = (index: number) =>
    index + (gaps.findLast((gap) => gap.index < index)?.removed ?? 0);
  const pattern = conversationSearchPattern(hit.match);
  const before = hit.before.replace(/^…/, '').toLowerCase();
  const after = hit.after.replace(/…$/, '').toLowerCase();
  let best: { start: number; end: number; score: number } | undefined;
  for (const match of normalized.matchAll(new RegExp(`(?=(${pattern.source}))`, 'giu'))) {
    const value = match[1];
    if (!value) continue;
    const start = match.index;
    const end = start + value.length;
    const prefix = normalized.slice(Math.max(0, start - before.length), start).toLowerCase();
    const suffix = normalized.slice(end, end + after.length).toLowerCase();
    const score = contextScore(prefix, before, true) + contextScore(suffix, after);
    if (!best || score > best.score) best = { start, end, score };
    if (score === before.length + after.length) break;
  }
  if (!best) return;
  const start = rawOffset(best.start);
  const end = rawOffset(best.end);
  const first = parts.find((part) => part.start <= start && start < part.end);
  const last = parts.find((part) => part.start < end && end <= part.end);
  if (!first || !last) return;
  const range = doc.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}

function matchHistory(
  hits: readonly ConversationSearchHit[],
  messages: readonly Message[],
  turnOffset?: number,
) {
  const candidates = hits.map((hit) => {
    const key = textKey(hit.anchorText);
    const excerpt = textKey(hit.before.replace(/^…/, '') + hit.match + hit.after.replace(/…$/, ''));
    const sameRole = messages.filter(({ role }) => hit.role === role);
    const exact = sameRole.filter((message) => message.key === key);
    if (exact.length) return exact;
    const prefix = sameRole.filter((message) => message.key.startsWith(key));
    const context =
      excerpt.length >= textKey(hit.match).length + 4
        ? sameRole.filter((message) => message.key.includes(excerpt))
        : [];
    const both = prefix.filter((message) => context.includes(message));
    if (both.length) return both;
    if (context.length) return context;
    if (
      prefix.length &&
      (hit.role === 'AI' || hit.anchorText.length === CONVERSATION_SEARCH_ANCHOR)
    )
      return prefix;
    return sameRole.filter(({ key: displayed }) => {
      const preview = displayed.replace(/(?:…|\.{3})$/, '');
      return preview.length >= 8 && preview !== displayed && key.startsWith(preview);
    });
  });
  const occurrences = new Map<Message, number>();
  for (const matches of candidates)
    for (const message of matches) occurrences.set(message, (occurrences.get(message) ?? 0) + 1);
  const offsets = new Set<number>();
  candidates.forEach((options, index) => {
    const [message] = options;
    const hit = hits[index];
    if (hit && message && options.length === 1 && occurrences.get(message) === 1)
      offsets.add(hit.turn - message.turn);
  });
  const offset = offsets.size === 1 ? offsets.values().next().value : turnOffset;
  const matches = new Map<ConversationSearchHit, Message>();
  const used = new Set<Message>();
  candidates.forEach((options, index) => {
    const hit = hits[index];
    if (!hit) return;
    const [first] = options;
    const unique =
      first && options.length === 1 && occurrences.get(first) === 1 ? first : undefined;
    const message =
      offset === undefined
        ? unique
        : options.find((option) => !used.has(option) && option.turn + offset === hit.turn);
    if (message) {
      matches.set(hit, message);
      used.add(message);
    }
  });
  if (offset !== undefined) {
    for (const hit of hits) {
      if (matches.has(hit)) continue;
      const keyword = textKey(hit.match);
      const message = messages.find(
        (option) =>
          !used.has(option) &&
          option.role === hit.role &&
          option.turn + offset === hit.turn &&
          option.key.includes(keyword),
      );
      if (message) {
        matches.set(hit, message);
        used.add(message);
      }
    }
  }
  return { matches, offset };
}

const pulseCss = `
  ::highlight(${highlightName}) {
    background-color: light-dark(#dce5ff, #3d507e); color: light-dark(#172236, #f3f6ff);
  }
  [${pulseAttribute}] {
    outline: 1px solid light-dark(#6482f6, #9ab7ff); outline-offset: 2px;
    animation: aether-turn-search-pulse 1400ms ease-out both;
  }
  @keyframes aether-turn-search-pulse {
    from { box-shadow: 0 0 0 3px light-dark(#6482f64d, #9ab7ff4d); }
    to { box-shadow: 0 0 0 7px transparent; outline-color: transparent; }
  }
  @media (prefers-reduced-motion: reduce) {
    [${pulseAttribute}] { animation: none; }
  }
  @media (forced-colors: active) {
    ::highlight(${highlightName}) { color: HighlightText; background-color: Highlight; }
    [${pulseAttribute}] { outline-color: Highlight; animation: none; }
  }
`;

export function createTurnOutlineSearch(
  doc: Document,
  root: ShadowRoot,
  overlays: HTMLElement,
  getConversation: () => {
    view: Element | null;
    anchors: readonly Element[];
    conversationId: string | null;
    scrollport: Element | null;
  },
  bridge?: RendererContext['bridge'],
) {
  const win = doc.defaultView;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const events = new AbortController();
  const { signal } = events;
  let openEvents: AbortController | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;
  let pulsing: Element | undefined;
  let results: HTMLButtonElement[] = [];
  let active = -1;
  let sequence = 0;
  let requested = -1;
  let history: ConversationSearchHit[] = [];
  let pending = false;
  let location: AbortController | undefined;
  let locationMessage = '';

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, name: string) {
    const element = doc.createElement(tag);
    element.setAttribute('data-aether-ui', `turn-outline-search-${name}`);
    return element;
  }

  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = doc.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('data-aether-ui', 'turn-outline-search-icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('stroke-width', '1.6');
  path.setAttribute('data-aether-ui', '');
  path.setAttribute('d', 'M11 6.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm-.8 3.7L14 14');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-linecap', 'round');
  svg.append(path);
  const { element: trigger } = createButton(doc, {
    variant: 'ghost',
    size: 'icon',
    ariaLabel: searchLabel,
    icon: svg,
    signal,
    onClick: toggle,
  });
  trigger.setAttribute('data-aether-ui', 'turn-outline-search');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  const tooltip = attachTooltip(doc, trigger, {
    text: searchLabel,
    placement: 'right',
    container: overlays,
  });
  const style = node('style', 'style');
  style.textContent = css;
  root.append(style);
  const pulseStyle = node('style', 'pulse-style');
  pulseStyle.textContent = pulseCss;

  const panel = node('section', 'panel');
  panel.className = 'aether-ui';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', searchLabel);

  const scope = createSegmented(doc, {
    options: [
      { value: 'all', label: '全部' },
      { value: 'user', label: '用户' },
      { value: 'assistant', label: 'AI' },
    ],
    value: 'all',
    ariaLabel: '搜索范围',
    signal,
    onChange() {
      resetQuery();
      render();
    },
  });

  const fields = node('div', 'input-row');
  const input = createInput(doc, {
    ariaLabel: searchLabel,
    placeholder: '输入关键词',
    signal,
    onChange() {
      clear.hidden = !input.getValue();
      resetQuery();
      if (input.getValue().trim()) refresh();
      else render();
    },
  });
  input.element.setAttribute('role', 'combobox');
  input.element.setAttribute('aria-autocomplete', 'list');
  input.element.setAttribute('aria-controls', 'aether-turn-search-results');
  input.element.setAttribute('aria-expanded', 'false');
  input.element.maxLength = CONVERSATION_QUERY_LIMIT;
  const { element: clear } = createButton(doc, {
    label: '×',
    ariaLabel: '清除关键词',
    size: 'icon',
    variant: 'ghost',
    signal,
    onClick() {
      input.setValue('');
      clear.hidden = true;
      resetQuery();
      render();
      input.element.focus();
    },
  });
  clear.setAttribute('data-aether-ui', 'turn-outline-search-clear');
  clear.hidden = true;
  fields.append(input.element, clear);
  const count = node('div', 'count');
  count.setAttribute('role', 'status');
  const list = node('div', 'results');
  list.id = 'aether-turn-search-results';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', '搜索结果');
  panel.append(scope.element, fields, count, list);

  function position() {
    if (!openEvents || !win) return;
    const gap = 8;
    const button = trigger.getBoundingClientRect();
    panel.style.maxHeight = '';
    const { width, height } = panel.getBoundingClientRect();
    const right = button.right + gap;
    const left = right + width <= win.innerWidth - gap ? right : button.left - width - gap;
    const reserved = Math.min(360, win.innerHeight - 2 * gap);
    const lockedTop = Math.max(
      gap,
      Math.min(button.top, win.innerHeight - gap - Math.max(height, reserved)),
    );
    panel.style.left = `${Math.max(gap, Math.min(left, win.innerWidth - gap - width))}px`;
    panel.style.top = `${lockedTop}px`;
    panel.style.maxHeight = `${Math.max(0, win.innerHeight - gap - lockedTop)}px`;
  }

  function clearPulse() {
    clearTimeout(pulseTimer);
    pulseTimer = undefined;
    pulsing?.removeAttribute(pulseAttribute);
    pulsing = undefined;
    win?.CSS?.highlights?.delete(highlightName);
    pulseStyle.remove();
  }

  function reveal(anchor: Element, hit: ConversationSearchHit) {
    const { view, scrollport } = getConversation();
    if (!anchor.isConnected || !view?.contains(anchor)) return;
    const content = hit.role === '用户' ? (getUserMessageContent(anchor) ?? anchor) : anchor;
    const range = findHitRange(doc, content, hit);
    const block = range?.startContainer.parentElement?.closest(lineBlock);
    const line = block && anchor.contains(block) ? block : anchor;
    const valid = ({ width, height, top }: DOMRect) =>
      width > 0 && height > 0 && Number.isFinite(top);
    const rect =
      range && (Array.from(range.getClientRects()).find(valid) ?? range.getBoundingClientRect());
    const behavior = motion?.matches ? 'instant' : 'smooth';
    const viewport =
      scrollport?.contains(anchor) && scrollport.scrollHeight > scrollport.clientHeight
        ? scrollport
        : rect && findConversationScrollContainer(doc);
    if (rect && valid(rect) && viewport?.contains(anchor) && viewport.clientHeight > 0) {
      const center =
        viewport.getBoundingClientRect().top + viewport.clientTop + viewport.clientHeight / 2;
      viewport.scrollTo({
        top: viewport.scrollTop + rect.top + rect.height / 2 - center,
        behavior,
      });
    } else line.scrollIntoView({ behavior, block: 'center' });
    if (doc.hidden || !doc.hasFocus()) return;
    (doc.head ?? doc.documentElement).append(pulseStyle);
    if (range && rect && valid(rect) && win?.CSS?.highlights && typeof win.Highlight === 'function')
      win.CSS.highlights.set(highlightName, new win.Highlight(range));
    pulsing = line;
    line.setAttribute(pulseAttribute, '');
    pulseTimer = setTimeout(clearPulse, highlightMs);
  }

  function select(index: number) {
    results[active]?.setAttribute('aria-selected', 'false');
    const current = results[index];
    active = current ? index : -1;
    if (current) {
      current.setAttribute('aria-selected', 'true');
      input.element.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView?.({ block: 'nearest' });
    } else input.element.removeAttribute('aria-activedescendant');
  }

  function cancelDebounce() {
    clearTimeout(debounce);
    debounce = undefined;
  }

  function cancelLocation() {
    location?.abort();
    location = undefined;
    locationMessage = '';
  }

  function resetQuery() {
    cancelDebounce();
    cancelLocation();
    sequence++;
    history = [];
    pending = false;
  }

  async function locate(hit: ConversationSearchHit, localAnchor?: Element) {
    cancelLocation();
    clearPulse();
    const { view, conversationId, scrollport } = getConversation();
    if (!view) return;
    input.element.focus({ preventScroll: true });
    if (localAnchor?.isConnected && view.contains(localAnchor)) {
      reveal(localAnchor, hit);
      showCount();
      return;
    }
    const snapshot = history.includes(hit) ? history : [hit];
    const container = findConversationScrollContainer(doc);
    const viewport = container ?? scrollport ?? view;
    const knownTurns = new WeakMap<Element, { key: string; turn: number }>();
    const keyword = textKey(hit.match);
    const preview = textKey(hit.anchorText);
    function visible(message: Message) {
      const bounds = message.anchor.getBoundingClientRect();
      const frame = viewport.getBoundingClientRect();
      return (
        bounds.bottom > bounds.top &&
        bounds.bottom > Math.max(0, frame.top) &&
        bounds.top < Math.min(win?.innerHeight ?? frame.bottom, frame.bottom)
      );
    }
    function find(afterJump?: (message: Message) => boolean) {
      const current = getConversation();
      if (!current.view) return {};
      const messages = readMessages(doc, current.view, current.anchors);
      let hint: number | undefined;
      for (const { anchor, turn, key } of messages) {
        const known = knownTurns.get(anchor);
        if (known?.key === key) {
          hint = known.turn - turn;
          break;
        }
      }
      const { matches, offset } = matchHistory(
        snapshot,
        messages,
        hint ?? (!afterJump && (container?.scrollTop ?? 0) === 0 ? 0 : undefined),
      );
      if (offset !== undefined)
        for (const { anchor, turn, key } of messages)
          knownTurns.set(anchor, { key, turn: turn + offset });
      const last = messages.at(-1)?.turn;
      const visibleMessages = messages.filter(visible);
      const nearby = visibleMessages.filter(({ role }) => role === hit.role);
      const distance = (message: Message) =>
        offset === undefined ? Infinity : Math.abs(message.turn + offset - hit.turn);
      const keywordMatches = nearby
        .filter(
          (message) =>
            message.key.includes(keyword) &&
            (distance(message) === 0 ||
              (distance(message) === 1 &&
                !snapshot.some(
                  (other) => other.role === hit.role && other.turn === message.turn + (offset ?? 0),
                )) ||
              afterJump?.(message)),
        )
        .sort((a, b) => distance(a) - distance(b));
      const [first, second] = keywordMatches;
      const keywordMatch =
        first && (!second || distance(first) < distance(second)) ? first : undefined;
      const folded = nearby.find(
        (message) =>
          distance(message) === 0 &&
          message.key.length >= 8 &&
          preview.startsWith(message.key.replace(/[.…]+$/, '')),
      );
      return {
        anchor: (matches.get(hit) ?? keywordMatch ?? folded)?.anchor,
        lastTurn: last === undefined || offset === undefined ? undefined : last + offset,
        nearby: visibleMessages,
      };
    }
    let { anchor, lastTurn } = find();
    if (anchor) {
      reveal(anchor, hit);
      showCount();
      return;
    }
    if (doc.hidden || !doc.hasFocus()) {
      locationMessage = '未能定位此消息';
      showCount();
      return;
    }
    const controller = new AbortController();
    location = controller;
    const { signal } = controller;
    const canLocate = () =>
      !signal.aborted &&
      view.isConnected &&
      viewport.isConnected &&
      getConversation().view === view &&
      getConversation().conversationId === conversationId;
    for (const type of ['wheel', 'touchstart', 'pointerdown'])
      doc.addEventListener(type, () => controller.abort(), {
        capture: true,
        passive: true,
        signal,
      });
    locationMessage = '正在定位历史消息…';
    showCount();
    let direction = lastTurn !== undefined && hit.turn > lastTurn ? 1 : -1;
    let stalled = 0;
    let reversed = false;
    function wait(ms: number) {
      return new Promise<void>((resolve) => {
        const timer = setTimeout(finish, ms);
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
      });
    }
    try {
      const button = findNativeTurnOutline(doc, view)?.buttons[hit.turn - 1];
      if (button) {
        const before = readMessages(doc, view, getConversation().anchors).filter(visible);
        const afterJump = (message: Message) =>
          !before.some(({ anchor, key }) => anchor === message.anchor && key === message.key);
        button.click();
        if (!canLocate()) return;
        let candidates: Message[] = [];
        for (let attempt = 0; attempt < 3; attempt++) {
          await wait(115);
          if (!canLocate()) return;
          const found = find(afterJump);
          anchor = found.anchor;
          lastTurn = found.lastTurn ?? lastTurn;
          candidates = (found.nearby ?? []).filter(afterJump);
          if (anchor) break;
        }
        // The host jumps to the user step. Use its reply when the preview hides the keyword.
        const jumpedTurn = candidates.find((message) => message.role === '用户')?.turn;
        const sameRole = candidates.filter(
          (message) =>
            message.role === hit.role && (jumpedTurn === undefined || message.turn === jumpedTurn),
        );
        if (!anchor && sameRole.length === 1) anchor = sameRole[0]?.anchor;
        if (anchor) {
          reveal(anchor, hit);
          return;
        }
        if (lastTurn !== undefined) direction = hit.turn > lastTurn ? 1 : -1;
      }
      if (!container) return;
      // Keep adjacent viewports overlapping so a virtualized message cannot fall between steps.
      for (let step = 0; canLocate() && step < 100; step++) {
        const top = container.scrollTop;
        const distance = Math.max(1, Math.floor(container.clientHeight * 0.85));
        const next = Math.max(
          0,
          Math.min(top + direction * distance, container.scrollHeight - container.clientHeight),
        );
        if (container.scrollTo) container.scrollTo({ top: next, behavior: 'instant' });
        else container.scrollTop = next;
        await wait(64);
        if (!canLocate()) break;
        ({ anchor, lastTurn } = find());
        if (anchor) {
          reveal(anchor, hit);
          break;
        }
        stalled = container.scrollTop === top ? stalled + 1 : 0;
        if (stalled < 3) continue;
        if (reversed || (direction < 0 && lastTurn !== undefined && hit.turn <= lastTurn)) break;
        direction *= -1;
        reversed = true;
        stalled = 0;
      }
    } finally {
      const failed = canLocate() && !anchor;
      controller.abort();
      if (location === controller) {
        location = undefined;
        locationMessage = failed ? '未能定位此消息' : '';
        render();
      }
    }
  }

  function searchQuery() {
    return input.getValue().trim().replace(/\s+/g, ' ').slice(0, CONVERSATION_QUERY_LIMIT);
  }

  function showCount() {
    count.textContent =
      locationMessage ||
      (!searchQuery()
        ? ''
        : pending
          ? '正在搜索历史消息…'
          : results.length
            ? `${results.length} 条匹配`
            : '未找到匹配内容');
  }

  function render() {
    cancelDebounce();
    if (!openEvents) return;
    select(-1);
    const query = searchQuery();
    const { view, anchors, conversationId, scrollport } = getConversation();
    const range = scope.getValue();
    const current = sequence;
    if (query && conversationId && bridge && requested !== current) {
      requested = current;
      pending = true;
      void bridge.call('conversation:search', { conversationId, query, scope: range }).then(
        ({ hits }) => finish(hits),
        () => finish([]),
      );
    }

    function finish(hits: ConversationSearchHit[]) {
      if (sequence !== current) return;
      history = hits;
      pending = false;
      if (!location) render();
    }

    results = [];
    if (query && view) {
      const pattern = conversationSearchPattern(query);
      const messages = readMessages(doc, view, anchors);
      const { matches, offset } = matchHistory(
        history,
        messages,
        history.length && scrollport?.scrollTop === 0 ? 0 : undefined,
      );
      const matched = new Set(matches.values());
      const entries: { hit: ConversationSearchHit; anchor?: Element }[] = history.map((hit) => ({
        hit,
      }));
      let localCount = 0;
      for (const message of messages) {
        const { role, text, turn, anchor } = message;
        if (matched.has(message) || (range !== 'all' && (range === 'user') !== (role === '用户')))
          continue;
        const hit = conversationSearchHit(text, pattern, turn + (offset ?? 0), role);
        if (hit) {
          entries.push({ hit, anchor });
          if (++localCount === CONVERSATION_SEARCH_LIMIT) break;
        }
      }
      if (offset !== undefined) entries.sort((a, b) => a.hit.turn - b.hit.turn);
      for (const { hit, anchor } of entries) {
        const label = node('span', 'role');
        label.textContent = hit.turn > 0 ? `#${hit.turn} · ${hit.role}` : hit.role;
        const snippet = node('span', 'snippet');
        const mark = node('mark', 'match');
        mark.textContent = hit.match;
        snippet.append(doc.createTextNode(hit.before), mark, doc.createTextNode(hit.after));
        const { element: row } = createButton(doc, {
          variant: 'ghost',
          size: 'sm',
          onClick() {
            if (row.isConnected && current === sequence) void locate(hit, anchor);
          },
        });
        row.firstElementChild?.append(label, snippet);
        row.setAttribute('data-aether-ui', 'turn-outline-search-result');
        row.id = `aether-turn-search-result-${results.length}`;
        row.tabIndex = -1;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        results.push(row);
      }
    }
    list.replaceChildren(...results);
    list.hidden = !results.length;
    input.element.setAttribute('aria-expanded', String(results.length > 0));
    showCount();
  }

  function refresh() {
    if (debounce === undefined && !location && openEvents && searchQuery())
      debounce = setTimeout(render, 120);
  }

  input.element.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
      if (debounce !== undefined) render();
      if (!results.length) return;
      event.preventDefault();
      if (event.key === 'Enter') results[active]?.click();
      else if (event.key === 'ArrowDown') select((active + 1) % results.length);
      else select(active <= 0 ? results.length - 1 : active - 1);
    },
    { signal },
  );

  function close(restoreFocus = false) {
    if (!openEvents) return;
    openEvents.abort();
    openEvents = undefined;
    resetQuery();
    clearPulse();
    panel.remove();
    root.host.removeAttribute('data-search-open');
    trigger.setAttribute('aria-expanded', 'false');
    input.element.setAttribute('aria-expanded', 'false');
    input.setValue('');
    clear.hidden = true;
    scope.setValue('all');
    select(-1);
    results = [];
    list.replaceChildren();
    count.textContent = '';
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function toggle() {
    if (openEvents) {
      close(true);
      return;
    }
    tooltip.hide();
    openEvents = new AbortController();
    const { signal } = openEvents;
    root.host.setAttribute('data-search-open', '');
    root.append(panel);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.parentElement?.addEventListener('scroll', position, { passive: true, signal });
    win?.addEventListener('resize', position, { passive: true, signal });
    doc.addEventListener(
      'pointerdown',
      (event) => {
        const path = event.composedPath();
        const target = event.target as Node | null;
        if (
          !path.includes(panel) &&
          !path.includes(trigger) &&
          !panel.contains(target) &&
          !trigger.contains(target)
        )
          close();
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
    render();
    position();
    input.element.focus({ preventScroll: true });
  }

  function reset() {
    close();
    clearPulse();
    tooltip.hide();
  }

  return {
    trigger,
    refresh,
    reset,
    clearPulse,
    isLocating: () => !!location,
    cancelLocation() {
      if (!location) return;
      cancelLocation();
      render();
    },
    hideTooltip() {
      tooltip.hide();
    },
    destroy() {
      reset();
      tooltip.destroy();
      events.abort();
      style.remove();
      trigger.remove();
    },
  };
}
