import type { AetherConfig } from '../shared/config.ts';
import type { RendererModule, RendererState } from './index.ts';
import {
  chat,
  findActiveConversationId,
  getResponseStepIndex,
  getUserMessageContent,
  getUserStepIndex,
  readingCodeContainer,
  readingDiffAdded,
  readingDiffContainer,
  readingDiffContext,
  readingDiffHeader,
  readingDiffLineNumber,
  readingDiffRemoved,
  readingDiffRow,
  readingEditingBubble,
  readingInlineEditor,
  readingProtected,
  readingResponse,
} from './selectors.ts';
import { AETHER_UI_CSS, createButton } from './ui-kit.ts';

export const USER_MSG_FLOATING_BOTTOM_OFFSET_PX = 40;
const floatingBottomOffsetVar = '--aether-user-msg-floating-bottom-offset';

const owned = '[data-aether-ui]';
const diffEnabled = 'data-aether-diff-denoise';
const messageEnabled = 'data-aether-user-msg-expand';
const previewLines = '--aether-user-msg-preview-lines';
const codeProtection = `${readingProtected}, ${chat.userBubble}, ${chat.userStep}, ${chat.composer}, ${readingDiffContainer}`;
const codeCandidates = `${readingCodeContainer}, [data-language], [data-lang]`;
const messageActions = `${chat.userMessageActions}, [data-testid='user-message-timestamp'], time, button, [role='toolbar']`;
const messageClamp = "[class*='line-clamp-'], [style*='line-clamp'], [style*='mask-image']";
const bubble = `[data-aether-reading-bubble]:not(:is(${readingEditingBubble}, ${readingEditingBubble} *, :has(${readingInlineEditor})))`;
const userScope = `html[${messageEnabled}] :is(${bubble}, ${bubble} *)`;
const diffScope = `html[${diffEnabled}]`;
const safeDiff = `:not(:is(${readingProtected}, :is(${readingProtected}) *))`;
const diffRow = `${diffScope} [data-aether-diff-row]${safeDiff}`;
const changedRow = `${diffRow}:is([data-aether-diff-row="added"], [data-aether-diff-row="removed"])`;
const css = `
[data-aether-code-collapsed] {
  max-block-size: calc(12 * 1.45em + 16px) !important;
  overflow: hidden !important;
  position: relative;
  mask-image: linear-gradient(to bottom, black calc(100% - 3em), rgba(0, 0, 0, 0.45) calc(100% - 1.4em), transparent 100%) !important;
  -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 3em), rgba(0, 0, 0, 0.45) calc(100% - 1.4em), transparent 100%) !important;
}
pre[data-aether-code-expanded] > code { display: block; overflow-x: auto; }
[data-aether-ui="code-sticky-bar"], [data-aether-ui="code-collapse-footer"],
[data-aether-ui="user-msg-reading-actions"] {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
[data-aether-ui="code-sticky-bar"] {
  justify-content: flex-start;
  padding: 2px 8px;
  background: color-mix(in srgb, var(--aether-ui-card) 86%, transparent);
  backdrop-filter: blur(8px);
  border-block-end: 1px solid var(--aether-ui-border);
  color: var(--aether-ui-muted);
  font-size: 11.5px;
  line-height: 1.3;
  white-space: nowrap;
}
[data-aether-ui="code-sticky-bar"] > :first-child { margin-inline-end: auto; }
button.aether-button:is([data-aether-ui="user-msg-expand-btn"], [data-aether-ui="user-msg-floating-collapse"],
  [data-aether-ui="code-expand-btn"], [data-aether-ui="code-collapse-btn"], [data-aether-ui="code-copy-btn"]) {
  font-size: 11.5px;
  line-height: 1.3;
  min-block-size: 22px;
  padding-block: 2px;
  color: var(--aether-ui-muted);
}
button.aether-button:is([data-aether-ui="user-msg-expand-btn"], [data-aether-ui="user-msg-floating-collapse"],
  [data-aether-ui="code-expand-btn"], [data-aether-ui="code-collapse-btn"], [data-aether-ui="code-copy-btn"]):enabled:hover {
  color: var(--aether-ui-fg);
}
button.aether-button[data-aether-ui="user-msg-floating-collapse"] {
  position: fixed;
  z-index: 100;
  background: color-mix(in srgb, var(--aether-ui-card) 88%, transparent);
  backdrop-filter: blur(8px);
  border-color: var(--aether-ui-border);
}
[data-aether-ui="code-collapse-footer"] {
  background: transparent;
}
${diffRow} {
  line-height: 1.4;
  border-block-color: transparent !important;
}
${diffRow} > :is(td, th) {
  border-color: transparent !important;
  padding-block: 1px;
}
${diffRow}[data-aether-diff-row="added"] {
  --aether-diff-background: light-dark(#e9f2eb, #26352e);
  --aether-diff-edge: light-dark(#629676, #79af92);
}
${diffRow}[data-aether-diff-row="removed"] {
  --aether-diff-background: light-dark(#f5e9e9, #392d31);
  --aether-diff-edge: light-dark(#b57477, #c18b90);
}
${changedRow},
${changedRow} > :is(td, th) {
  background-color: var(--aether-diff-background) !important;
}
${diffRow}:not(tr),
${diffRow} > :is(td, th):first-child {
  border-inline-start: 2px solid var(--aether-diff-edge, transparent) !important;
}
${diffRow}[data-aether-diff-row="context"] { opacity: .82; }
${diffScope} [data-aether-diff-number]${safeDiff} { opacity: .45; }
${diffScope} [data-aether-diff-folded="true"]${safeDiff} { display: none !important; }
[data-aether-ui="diff-context-fold"], [data-aether-ui="diff-context-fold-cell"] { text-align: center; }
[data-aether-ui="diff-context-fold"] button { color: var(--aether-ui-muted); }
html[${messageEnabled}] [data-aether-msg-content],
html[${messageEnabled}] [data-aether-msg-wrapper] {
  max-height: none !important;
  max-block-size: none !important;
  -webkit-line-clamp: unset !important;
  mask-image: none !important;
  -webkit-mask-image: none !important;
  overflow: visible !important;
}
${userScope}[data-aether-msg-content][data-aether-msg-preview] {
  max-block-size: calc(var(${previewLines}, 12) * 1.5em) !important;
  overflow: hidden !important;
  mask-image: linear-gradient(to bottom, black calc(100% - 3.2em), rgba(0, 0, 0, 0.45) calc(100% - 1.4em), transparent 100%) !important;
  -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 3.2em), rgba(0, 0, 0, 0.45) calc(100% - 1.4em), transparent 100%) !important;
}
html[${messageEnabled}] :is(${readingEditingBubble}, [data-aether-reading-bubble]:has(${readingInlineEditor})) [data-aether-ui="user-msg-reading-actions"],
html[${messageEnabled}] [data-aether-reading-bubble]:is(${readingEditingBubble}, ${readingEditingBubble} *, :has(${readingInlineEditor})) + [data-aether-ui="user-msg-reading-actions"] {
  display: none;
}
[data-aether-ui="reading-clipboard"] { position: fixed; inset-inline-start: -10000px; }
`;

type Reading = AetherConfig['reading'];
type Choice = 'expanded' | 'collapsed';
type DiffKind = 'added' | 'removed' | 'context';
type Control = { node: HTMLElement; kind: string; dispose?: () => void };
type Viewport = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;

function lines(text: string) {
  return text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/);
}

function hostText(node: HTMLElement): string {
  if (!node.querySelector(owned)) return node.textContent ?? '';
  return Array.from(node.childNodes, (child) => {
    if (child.nodeType === 1) {
      const element = child as HTMLElement;
      return element.matches(owned) ? '' : hostText(element);
    }
    return child.nodeType === 3 ? child.textContent || (child as Text).data : '';
  }).join('');
}

function lineHeight(node: HTMLElement) {
  const style = node.ownerDocument.defaultView?.getComputedStyle?.(node);
  return parseFloat(style?.lineHeight ?? '') || (parseFloat(style?.fontSize ?? '') || 16) * 1.5;
}

function codeText(source: HTMLElement) {
  const byLine = '.line, [data-line], .code-line, .token-line';
  let rows = Array.from(source.querySelectorAll<HTMLElement>(byLine)).filter((row) => {
    const parentLine = row.parentElement?.closest(byLine);
    return !row.closest(readingProtected) && !(parentLine && source.contains(parentLine));
  });
  if (rows.length < 2) {
    rows = (Array.from(source.children) as HTMLElement[]).filter(
      (row) => row.matches('div, p, .block') && !row.matches(readingProtected),
    );
  }
  const text = hostText(source);
  const rendered = source.querySelector(owned) ? '' : (source.innerText ?? '');
  const textCount = lines(text).length;
  const renderedCount = lines(rendered).length;
  const count = Math.max(textCount, renderedCount, rows.length);
  return {
    text:
      rows.length > textCount && rows.length >= renderedCount
        ? rows.map(hostText).join('\n')
        : renderedCount > textCount
          ? rendered
          : text,
    count:
      count <= 1 && source.scrollHeight > 0
        ? Math.max(count, Math.round(source.scrollHeight / lineHeight(source)))
        : count,
  };
}

function language(block: HTMLElement, source: HTMLElement) {
  for (const element of [source, source.parentElement, block]) {
    const value =
      element?.getAttribute('data-language') ||
      element?.getAttribute('data-lang') ||
      /(?:^|\s)language-([^\s]+)/.exec(element?.getAttribute('class') ?? '')?.[1];
    if (value?.trim()) return value.trim();
  }
  return '代码';
}

function diffKind(row: HTMLElement, explicit: boolean): DiffKind | undefined {
  if (
    row.closest(`${readingProtected}, ${readingDiffHeader}`) ||
    row.querySelector(readingProtected) ||
    row.querySelector("th[scope='col'], [role='columnheader']") ||
    (row.localName === 'tr' && !row.querySelector('td'))
  )
    return;
  const parts = [row, ...Array.from(row.children).filter((cell) => cell.matches('td, th'))];
  if (parts.some((part) => part.matches(readingDiffAdded))) return 'added';
  if (parts.some((part) => part.matches(readingDiffRemoved))) return 'removed';
  if (parts.some((part) => part.matches(readingDiffContext))) return 'context';
  const text = (row.textContent || row.innerText).trimStart();
  if (/^(?:@@|diff --git|Index:|\+\+\+ |--- )/.test(text)) return;
  if (parts.some((part) => part.hasAttribute('data-line-type'))) return;
  if (text.startsWith('+')) return 'added';
  if (text.startsWith('-')) return 'removed';
  if (explicit || (text.trim() && row.matches('div, li') && !row.querySelector('button, table'))) {
    return 'context';
  }
}

function scrollContainer(doc: Document, block: HTMLElement) {
  for (let parent = block.parentElement; parent; parent = parent.parentElement) {
    if (parent === doc.scrollingElement) break;
    const overflow =
      doc.defaultView?.getComputedStyle?.(parent).overflowY ?? parent.style.overflowY;
    if (
      /^(auto|scroll|overlay)$/.test(overflow) &&
      parent.clientHeight > 0 &&
      parent.scrollHeight > parent.clientHeight
    )
      return parent;
  }
  return null;
}

function intersects(rect: Viewport, view: Viewport) {
  return (
    Math.max(rect.top, view.top) < Math.min(rect.bottom, view.bottom) &&
    Math.max(rect.left, view.left) < Math.min(rect.right, view.right)
  );
}

function messageLength(doc: Document, content: HTMLElement, preview: number) {
  const style = doc.defaultView?.getComputedStyle?.(content);
  const font = parseFloat(style?.fontSize ?? '') || 16;
  const lineHeight = parseFloat(style?.lineHeight ?? '') || font * 1.5;
  const padding =
    (parseFloat(style?.paddingTop ?? '') || 0) + (parseFloat(style?.paddingBottom ?? '') || 0);
  const height = content.scrollHeight - padding;
  if (height > 0) {
    return {
      over: content.scrollHeight > preview * font * 1.5 + 4,
      count: Math.round(height / lineHeight),
    };
  }
  const columns =
    content.clientWidth > 0
      ? Math.max(1, Math.floor(content.clientWidth / (font * 0.55)))
      : Infinity;
  const count = lines(content.innerText || hostText(content)).reduce(
    (total, line) => total + Math.max(1, Math.ceil(line.length / columns)),
    0,
  );
  return { over: count > preview, count };
}

export function createChatReadingUx(doc: Document): RendererModule {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  const root = doc.documentElement;
  const marks = new Map<Element, Map<string, string | null>>();
  const wantedMarks = new Map<Element, Set<string>>();
  const controls = new Map<Element, Control>();
  const wantedControls = new Set<Element>();
  const actions = new WeakMap<HTMLButtonElement, () => void>();
  const copyTimers = new Map<Element, ReturnType<typeof setTimeout>>();
  const codeSlots = new WeakMap<HTMLElement, HTMLElement>();
  const floating = new Map<HTMLElement, HTMLButtonElement>();
  const expanded = new Map<
    HTMLElement,
    { scroller: HTMLElement | null; position: (bounds: Viewport) => void }
  >();
  const scrollTargets = new Set<EventTarget>();
  let manual = new WeakMap<Element, Choice>();
  const remembered = new Map<string, Choice>();
  let scope: string | Element | null = null;
  let view: HTMLElement | null = null;
  let reading: Reading | undefined;
  let observer: MutationObserver | undefined;
  let resize: ResizeObserver | undefined;
  let resizeTarget: Element | null = null;
  let style: HTMLStyleElement | undefined;
  let queued = false;

  function mark(element: Element, name: string, value = '') {
    let names = marks.get(element);
    if (!names) marks.set(element, (names = new Map()));
    if (!names.has(name)) names.set(name, element.getAttribute(name));
    let wanted = wantedMarks.get(element);
    if (!wanted) wantedMarks.set(element, (wanted = new Set()));
    wanted.add(name);
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }

  function sweep() {
    for (const [element, names] of marks) {
      for (const [name, original] of names) {
        if (wantedMarks.get(element)?.has(name)) continue;
        if (original === null) element.removeAttribute(name);
        else element.setAttribute(name, original);
        names.delete(name);
      }
      if (!names.size) marks.delete(element);
    }
    for (const [key, control] of controls) {
      if (!wantedControls.has(key)) {
        control.dispose?.();
        control.node.remove();
        controls.delete(key);
      }
    }
    wantedMarks.clear();
    wantedControls.clear();
  }

  function ui<K extends keyof HTMLElementTagNameMap>(tag: K, name: string) {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', name);
    return node;
  }

  function button(name: string) {
    const { element } = createButton(doc, {
      variant: 'ghost',
      size: 'sm',
      onClick(event) {
        event.stopPropagation();
        if (element.isConnected) actions.get(element)?.();
      },
    });
    element.setAttribute('data-aether-ui', name);
    return element;
  }

  function label(node: Element, text: string) {
    if (node.textContent !== text) node.textContent = text;
  }

  function bind(node: HTMLButtonElement, text: string, action: () => void, expanded?: boolean) {
    const content = node.querySelector('.aether-button-label');
    if (content) label(content, text);
    if (expanded !== undefined && node.getAttribute('aria-expanded') !== String(expanded))
      node.setAttribute('aria-expanded', String(expanded));
    actions.set(node, action);
  }

  function useControl(key: Element, kind: string, create: () => Omit<Control, 'kind'>) {
    wantedControls.add(key);
    let control = controls.get(key);
    if (control?.kind === kind) return control.node;
    control?.dispose?.();
    control?.node.remove();
    control = { kind, ...create() };
    controls.set(key, control);
    return control.node;
  }

  function after(anchor: Element, node: HTMLElement) {
    if (anchor.nextSibling !== node) anchor.parentElement?.insertBefore(node, anchor.nextSibling);
  }

  function choice(node: Element, key: string) {
    return manual.get(node) ?? remembered.get(key);
  }

  function choose(node: Element, key: string, value: Choice) {
    manual.set(node, value);
    remembered.set(key, value);
    scan();
  }

  function viewport(scroller: HTMLElement | null): Viewport {
    const width = win?.innerWidth ?? root.clientWidth;
    const height = win?.innerHeight ?? root.clientHeight;
    if (!scroller) return { top: 0, left: 0, bottom: height, right: width };
    const rect = scroller.getBoundingClientRect();
    const top = rect.top + (scroller.clientTop || 0);
    const left = rect.left + (scroller.clientLeft || 0);
    return {
      top: Math.max(0, top),
      left: Math.max(0, left),
      bottom: Math.min(height, scroller.clientHeight ? top + scroller.clientHeight : rect.bottom),
      right: Math.min(width, scroller.clientWidth ? left + scroller.clientWidth : rect.right),
    };
  }

  function restoreFirstLine(block: HTMLElement, content: HTMLElement) {
    if (!content.isConnected) return;
    const scroller = scrollContainer(doc, block);
    const bounds = viewport(scroller);
    const firstLineTop = content.getBoundingClientRect().top;
    if (firstLineTop < bounds.bottom && firstLineTop + lineHeight(content) > bounds.top) return;
    if (scroller) {
      const top = Math.max(0, scroller.scrollTop + firstLineTop - bounds.top - 12);
      if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top, behavior: 'smooth' });
      else scroller.scrollTop = top;
    } else content.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }

  function positionOverlays() {
    const bounds = new Map<HTMLElement | null, Viewport>();
    for (const { scroller, position } of expanded.values()) {
      let visible = bounds.get(scroller);
      if (!visible) bounds.set(scroller, (visible = viewport(scroller)));
      position(visible);
    }
    for (const [node, toggle] of floating) {
      if (expanded.has(node)) continue;
      toggle.remove();
      floating.delete(node);
    }
  }

  function syncOverlays() {
    const targets = new Set<EventTarget>();
    if (expanded.size) {
      if (win) targets.add(win);
      for (const [block, item] of expanded) {
        item.scroller = scrollContainer(doc, block);
        if (item.scroller) targets.add(item.scroller);
      }
    }
    for (const target of scrollTargets) {
      if (targets.has(target)) continue;
      target.removeEventListener('scroll', positionOverlays);
      if (target === win) win.removeEventListener('resize', syncOverlays);
      scrollTargets.delete(target);
    }
    for (const target of targets) {
      if (scrollTargets.has(target)) continue;
      target.addEventListener('scroll', positionOverlays, { passive: true });
      if (target === win) win.addEventListener('resize', syncOverlays, { passive: true });
      scrollTargets.add(target);
    }
    positionOverlays();
  }

  function positionCodeBar(
    block: HTMLElement,
    bar: HTMLElement,
    slot: HTMLElement,
    bounds: Viewport,
  ) {
    const rect = block.getBoundingClientRect();
    const height = bar.getBoundingClientRect().height;
    const fixed =
      intersects(rect, bounds) && rect.top < bounds.top && rect.bottom > bounds.top + height + 24;
    const parent = fixed ? doc.body : slot;
    if (fixed) {
      slot.style.height = `${height}px`;
      bar.style.position = 'fixed';
      bar.style.top = `${bounds.top}px`;
      bar.style.left = `${rect.left}px`;
      bar.style.width = `${rect.width}px`;
      bar.style.zIndex = '100';
    } else if (bar.parentElement !== slot) {
      slot.style.height = '';
      bar.removeAttribute('style');
    }
    if (bar.parentElement !== parent) {
      const focus = bar.contains(doc.activeElement) ? (doc.activeElement as HTMLElement) : null;
      parent.append(bar);
      focus?.focus({ preventScroll: true });
    }
  }

  function positionMessage(
    node: HTMLElement,
    toggle: HTMLButtonElement,
    bounds: Viewport,
    collapse: () => void,
  ) {
    const rect = node.getBoundingClientRect();
    const toggleRect = toggle.getBoundingClientRect();
    let buttonNode = floating.get(node);
    const inlineVisible = intersects(toggleRect, bounds);
    if (
      !node.isConnected ||
      node.closest(readingEditingBubble) ||
      node.querySelector(readingInlineEditor) ||
      !intersects(rect, bounds) ||
      inlineVisible
    ) {
      if (inlineVisible && buttonNode && doc.activeElement === buttonNode)
        toggle.focus({ preventScroll: true });
      buttonNode?.remove();
      floating.delete(node);
      return;
    }
    if (!buttonNode) {
      buttonNode = button('user-msg-floating-collapse');
      floating.set(node, buttonNode);
      doc.body.append(buttonNode);
    }
    bind(buttonNode, '收起', collapse, true);
    const offsetValue = doc.defaultView
      ?.getComputedStyle?.(root)
      .getPropertyValue(floatingBottomOffsetVar);
    const offset = Number(
      offsetValue?.trim().match(/^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)(?:px)?$/i)?.[1],
    );
    const bottomOffset =
      Number.isFinite(offset) && offset >= 0 ? offset : USER_MSG_FLOATING_BOTTOM_OFFSET_PX;
    const buttonHeight = buttonNode.getBoundingClientRect().height || 24;
    const top = Math.max(
      bounds.top + 8,
      Math.min(bounds.bottom, rect.bottom) - buttonHeight - bottomOffset,
    );
    const right = Math.min(bounds.right, toggleRect.width > 0 ? toggleRect.right : rect.right);
    buttonNode.style.top = `${top}px`;
    buttonNode.style.right = `${viewport(null).right - right}px`;
  }

  function clearCopy(block: Element) {
    clearTimeout(copyTimers.get(block));
    copyTimers.delete(block);
  }

  async function copy(text: string) {
    try {
      if (win?.navigator.clipboard?.writeText) {
        await win.navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // The host may deny the asynchronous clipboard API.
    }
    if (typeof doc.execCommand !== 'function') return false;
    const field = ui('textarea', 'reading-clipboard');
    const focus = doc.activeElement as HTMLElement | null;
    field.value = text;
    field.readOnly = true;
    field.tabIndex = -1;
    doc.body.append(field);
    try {
      field.select();
      return doc.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      focus?.focus({ preventScroll: true });
    }
  }

  function renderCode(area: ParentNode, threshold: number) {
    const responses = Array.from(area.querySelectorAll<HTMLElement>(readingResponse));
    for (const [responseIndex, response] of responses.entries()) {
      if (response.closest(codeProtection) || response.parentElement?.closest(readingResponse))
        continue;
      const candidates = Array.from(response.querySelectorAll<HTMLElement>(codeCandidates));
      if (response.matches(codeCandidates)) candidates.unshift(response);
      const blocks: HTMLElement[] = [];
      for (const block of candidates) {
        if (
          block.closest(codeProtection) ||
          block.parentElement?.closest('code') ||
          blocks.at(-1)?.contains(block) ||
          block.querySelector(`.xterm, .monaco-editor, ${readingDiffContainer}`)
        )
          continue;
        if (!block.matches(readingCodeContainer)) {
          const isBlock =
            block.matches('div, section, figure, article, .block') ||
            win?.getComputedStyle?.(block).display === 'block';
          if (!isBlock || block.querySelectorAll('pre').length > 1) continue;
        }
        blocks.push(block);
      }
      for (const [index, block] of blocks.entries()) {
        const content = block.matches('pre, .shiki')
          ? block
          : (block.querySelector<HTMLElement>('pre, .shiki') ?? block);
        const directCode = Array.from(content.children).filter((child) => child.matches('code'));
        const source =
          (content.matches('pre')
            ? content.querySelector<HTMLElement>('code')
            : directCode.length === 1
              ? (directCode[0] as HTMLElement)
              : null) ?? content;
        const { text, count } = codeText(source);
        if (count <= threshold) continue;
        const step = getResponseStepIndex(response);
        const key = `code:${step ?? `slot${responseIndex}`}:${index}:${step === null ? text.slice(0, 48) : ''}`;
        const toggle = (expanded: boolean) => {
          choose(block, key, expanded ? 'expanded' : 'collapsed');
          if (!expanded) restoreFirstLine(block, source);
          controls.get(block)?.node.querySelector('button')?.focus({ preventScroll: true });
        };
        if (choice(block, key) !== 'expanded') {
          mark(content, 'data-aether-code-collapsed', 'true');
          const footer = useControl(block, 'code-footer', () => {
            const node = ui('div', 'code-collapse-footer');
            node.className = 'aether-ui';
            node.append(button('code-expand-btn'));
            return { node };
          });
          const expand = footer.querySelector<HTMLButtonElement>('button');
          if (expand) bind(expand, `展开全部（共 ${count} 行）`, () => toggle(true), false);
          after(content, footer);
          continue;
        }
        mark(block, 'data-aether-code-expanded');
        mark(content, 'data-aether-code-expanded');
        const bar = useControl(block, 'code-bar', () => {
          const slot = ui('div', 'code-sticky-slot');
          const node = ui('div', 'code-sticky-bar');
          node.className = 'aether-ui';
          node.append(
            ui('span', 'code-language'),
            ui('span', 'code-line-count'),
            button('code-collapse-btn'),
            button('code-copy-btn'),
          );
          slot.append(node);
          codeSlots.set(node, slot);
          return {
            node,
            dispose() {
              slot.remove();
              clearCopy(block);
            },
          };
        });
        const [lang, total, collapse, copyButton] = Array.from(bar.children) as [
          HTMLElement,
          HTMLElement,
          HTMLButtonElement,
          HTMLButtonElement,
        ];
        label(lang, language(block, source));
        label(total, `${count} 行`);
        bind(collapse, '收起', () => toggle(false), true);
        const copyLabel = copyButton.querySelector('.aether-button-label');
        if (copyLabel && !copyTimers.has(block)) label(copyLabel, '复制');
        actions.set(copyButton, () => {
          void copy(codeText(source).text).then((copied) => {
            if (!copied || !copyLabel || !bar.isConnected) return;
            clearCopy(block);
            label(copyLabel, '已复制');
            copyTimers.set(
              block,
              setTimeout(() => {
                copyTimers.delete(block);
                label(copyLabel, '复制');
              }, 1500),
            );
          });
        });
        const slot = codeSlots.get(bar);
        if (!slot) continue;
        if (block.matches('pre') || block === source) {
          if (slot.nextSibling !== block) block.parentElement?.insertBefore(slot, block);
        } else if (block.firstChild !== slot) block.insertBefore(slot, block.firstChild);
        expanded.set(block, {
          scroller: null,
          position: (bounds) => positionCodeBar(block, bar, slot, bounds),
        });
      }
    }
  }

  function renderDiff(area: ParentNode) {
    const candidates = Array.from(area.querySelectorAll<HTMLElement>(readingDiffContainer));
    const diffs = candidates.filter(
      (node) =>
        (view || node.closest(chat.response)) &&
        !node.closest(
          `${readingProtected}, ${chat.composer}, ${chat.userBubble}, ${chat.userStep}`,
        ) &&
        !node.matches(readingDiffRow) &&
        !node.parentElement?.closest(readingDiffContainer),
    );
    for (const [index, diff] of diffs.entries()) {
      const parents = new Set<Element>([diff]);
      const rows = Array.from(diff.querySelectorAll(readingDiffRow));
      for (const row of rows) {
        const parent = row.parentElement;
        const outerRow = parent?.closest(readingDiffRow);
        if (parent && (!outerRow || !diff.contains(outerRow))) parents.add(parent);
      }
      for (const [parentIndex, parent] of Array.from(parents).entries()) {
        const children = Array.from(parent.children).filter(
          (child) => !child.matches(owned),
        ) as HTMLElement[];
        let run: HTMLElement[] = [];
        let start = 0;
        function fold() {
          const first = run[2];
          if (run.length <= 8 || !first) return;
          const key = `diff:${index}:${parentIndex}:${start}:${(run[0]?.textContent || run[0]?.innerText || '').slice(0, 48)}`;
          if (choice(first, key) === 'expanded') return;
          const hidden = run.slice(2, -2);
          for (const row of hidden) mark(row, 'data-aether-diff-folded', 'true');
          const table = parent.matches('table, tbody, tfoot');
          const placeholder = useControl(first, table ? 'diff-tr' : 'diff-div', () => {
            const node = ui(table ? 'tr' : 'div', 'diff-context-fold');
            const toggle = button('diff-context-expand-btn');
            if (table) {
              const cell = ui('td', 'diff-context-fold-cell');
              cell.append(toggle);
              node.append(cell);
            } else node.append(toggle);
            return { node };
          });
          const cell = placeholder.querySelector('td');
          if (cell) {
            const span = Array.from(first.children).reduce(
              (total, column) =>
                total +
                ((column as HTMLTableCellElement).colSpan ||
                  Number(column.getAttribute('colspan')) ||
                  1),
              0,
            );
            const value = String(Math.max(1, span));
            if (cell.getAttribute('colspan') !== value) cell.setAttribute('colspan', value);
          }
          const toggle = placeholder.querySelector<HTMLButtonElement>('button');
          if (toggle)
            bind(
              toggle,
              `··· 展开 ${hidden.length} 行未改动上下文 ···`,
              () => choose(first, key, 'expanded'),
              false,
            );
          if (placeholder.nextSibling !== first) parent.insertBefore(placeholder, first);
        }
        for (const [rowIndex, row] of children.entries()) {
          const explicit = row.matches(readingDiffRow);
          const kind =
            explicit || !row.querySelector(`${readingDiffRow}, ${readingDiffContainer}`)
              ? diffKind(row, explicit)
              : undefined;
          if (kind) {
            mark(row, 'data-aether-diff-row', kind);
            for (const number of row.querySelectorAll(readingDiffLineNumber)) {
              if (!number.closest(readingProtected)) mark(number, 'data-aether-diff-number');
            }
          }
          if (kind === 'context') {
            if (!run.length) start = rowIndex;
            run.push(row);
          } else {
            fold();
            run = [];
          }
        }
        fold();
      }
    }
  }

  function renderMessages(area: ParentNode, preview: number) {
    for (const [index, node] of Array.from(
      area.querySelectorAll<HTMLElement>(chat.userBubble),
    ).entries()) {
      if (node.closest(`${readingProtected}, ${chat.composer}`)) continue;
      const candidate = getUserMessageContent(node);
      const content =
        candidate && !candidate.querySelector(messageActions)
          ? candidate
          : (node.querySelector<HTMLElement>(`${chat.markdown}, ${messageClamp}`) ??
            (!node.querySelector(messageActions) ? node : null));
      if (!content || content.closest(readingProtected) || content.querySelector(messageActions))
        continue;
      mark(node, 'data-aether-reading-bubble');
      // Host truncation can live on the content or on an outer bubble wrapper.
      for (
        let wrapper = content.parentElement;
        wrapper && node.contains(wrapper);
        wrapper = wrapper.parentElement
      )
        mark(wrapper, 'data-aether-msg-wrapper');
      mark(content, 'data-aether-msg-content');
      for (const clamp of content.querySelectorAll(messageClamp)) {
        if (
          !clamp.closest(`${readingProtected}, pre, code`) &&
          !clamp.querySelector(messageActions)
        )
          mark(clamp, 'data-aether-msg-wrapper');
      }
      if (node.closest(readingEditingBubble) || node.querySelector(readingInlineEditor)) continue;
      const { over, count } = messageLength(doc, content, preview);
      if (!over) continue;
      const step = getUserStepIndex(node.closest(chat.userStep) ?? node);
      const key = `message:${step ?? `slot${index}:${hostText(content).slice(0, 48)}`}`;
      const isExpanded = choice(node, key) === 'expanded';
      if (!isExpanded) mark(content, 'data-aether-msg-preview');
      const group = useControl(node, 'message', () => {
        const element = ui('div', 'user-msg-reading-actions');
        element.append(button('user-msg-expand-btn'));
        return { node: element };
      });
      const toggle = group.querySelector<HTMLButtonElement>('button');
      if (!toggle) continue;
      after(content, group);
      const collapse = () => {
        const floatHadFocus = doc.activeElement === floating.get(node);
        choose(node, key, 'collapsed');
        restoreFirstLine(node, content);
        if (floatHadFocus) toggle.focus({ preventScroll: true });
      };
      bind(
        toggle,
        isExpanded ? '收起' : `展开全部（共 ${Math.max(preview + 1, count)} 行）`,
        isExpanded ? collapse : () => choose(node, key, 'expanded'),
        isExpanded,
      );
      if (isExpanded) {
        expanded.set(node, {
          scroller: null,
          position: (bounds) => positionMessage(node, toggle, bounds, collapse),
        });
      }
    }
  }

  let previousPreview: { value: string; priority: string; hadStyle: boolean } | undefined;
  function syncPreview(value?: number) {
    if (value !== undefined) {
      previousPreview ??= {
        value: root.style.getPropertyValue(previewLines),
        priority: root.style.getPropertyPriority(previewLines),
        hadStyle: root.hasAttribute('style'),
      };
      if (root.style.getPropertyValue(previewLines) !== String(value))
        root.style.setProperty(previewLines, String(value));
    } else if (previousPreview) {
      if (previousPreview.value)
        root.style.setProperty(previewLines, previousPreview.value, previousPreview.priority);
      else root.style.removeProperty(previewLines);
      if (!previousPreview.hadStyle && root.getAttribute('style') === '')
        root.removeAttribute('style');
      previousPreview = undefined;
    }
  }

  function scan() {
    if (!reading) return;
    view = doc.querySelector<HTMLElement>(chat.conversation);
    const activeScope = findActiveConversationId(doc) ?? view;
    if (scope !== activeScope) {
      scope = activeScope;
      manual = new WeakMap();
      remembered.clear();
    }
    const area = view ?? doc;
    expanded.clear();
    if (reading.codeBlockCollapse) renderCode(area, reading.codeBlockCollapseLines);
    if (reading.inlineDiffDenoise) {
      mark(root, diffEnabled);
      renderDiff(area);
    }
    if (reading.userMessageExpand) {
      mark(root, messageEnabled);
      syncPreview(reading.userMessagePreviewLines);
      renderMessages(area, reading.userMessagePreviewLines);
    } else syncPreview();
    sweep();
    syncOverlays();
    const target = reading.userMessageExpand ? (view ?? doc.body) : null;
    if (resize && target !== resizeTarget) {
      resize.disconnect();
      if (target) resize.observe(target);
      resizeTarget = target;
    }
  }

  function schedule() {
    if (queued || !reading) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      scan();
    });
  }

  const areas = `${chat.conversation}, ${readingResponse}, ${chat.userBubble}`;
  function relevant(record: MutationRecord) {
    const target = (
      record.target.nodeType === 1 ? record.target : record.target.parentElement
    ) as Element | null;
    if (target?.closest(`${readingProtected}, ${chat.composer}`)) return false;
    const inChat = target && (target.closest(areas) || view?.contains(target));
    if (record.type !== 'childList') return !!inChat;
    return [...record.addedNodes, ...record.removedNodes].some((node) => {
      if (node.nodeType !== 1) return !!inChat && node.nodeType === 3;
      const element = node as Element;
      // The session editor is an external lifecycle signal for the reading controls.
      if (element.matches(readingInlineEditor)) return !!inChat;
      if (element.matches(readingProtected)) return false;
      return !!inChat || element.matches(areas) || !!element.querySelector(areas);
    });
  }

  function stop() {
    reading = undefined;
    observer?.disconnect();
    observer = undefined;
    resize?.disconnect();
    resize = undefined;
    resizeTarget = null;
    style?.remove();
    style = undefined;
    view = null;
    wantedMarks.clear();
    wantedControls.clear();
    sweep();
    expanded.clear();
    syncOverlays();
    syncPreview();
  }

  function update({ config }: RendererState) {
    const next = config.reading;
    if (
      !config.enabled ||
      !(next.codeBlockCollapse || next.inlineDiffDenoise || next.userMessageExpand)
    ) {
      stop();
      return;
    }
    if (
      reading &&
      Object.keys(next).every((key) => {
        const field = key as keyof Reading;
        return next[field] === reading?.[field];
      })
    )
      return;
    reading = { ...next };
    if (!style) {
      style = ui('style', 'chat-reading-ux-style');
      const kit = doc.querySelector('style[data-aether-ui="ui-kit-style"]') ? '' : AETHER_UI_CSS;
      style.textContent = kit + css;
      (doc.head ?? root).append(style);
      if (win?.MutationObserver) {
        observer = new win.MutationObserver((records) => {
          if (records.some(relevant)) schedule();
        });
        observer.observe(root, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: [
            'class',
            'data-testid',
            'data-markdown-root',
            'data-aether-editing-bubble',
            'data-line-type',
            'data-diff-line',
            'data-diff-view',
            'data-hunk-header',
            'data-line-number',
            'role',
            'colspan',
            'data-language',
            'data-lang',
            'data-line',
            'data-streaming',
            'data-status',
            'aria-busy',
            'hidden',
            'aria-hidden',
            'data-conversation-id',
            'data-cascade-id',
            'data-trajectory-id',
          ],
        });
      }
      if (win?.ResizeObserver) resize = new win.ResizeObserver(schedule);
    }
    scan();
  }

  return {
    mount: update,
    update,
    unmount() {
      stop();
      scope = null;
      manual = new WeakMap();
      remembered.clear();
    },
  };
}
