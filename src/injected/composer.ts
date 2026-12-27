import { chat } from './selectors.ts';

const composerInput = "textarea, [contenteditable='true'], [data-lexical-editor]";
export const composerRootSelector = `${chat.composer}, textarea[aria-label="Message input"], [contenteditable="true"][aria-label="Message input"], [data-lexical-editor][aria-label="Message input"]`;
export const composerSendSelector = [
  "[data-testid='send-button']",
  "[data-testid='send-message-button']",
  "[data-testid='composer-send-button']",
  "[data-testid='send-message']",
  "[data-testid='input-send-button']",
  "button[data-testid='agent-input-send-button']",
  "form button[type='submit']",
  "button[aria-label='Send']",
  "button[aria-label='Send message' i]",
  "button[aria-label='发送']",
  "button[aria-label='发送消息']",
  "button[title='Send']",
  "button[title='Send message' i]",
  "button[title='发送']",
  "button[title='发送消息']",
  "button[data-tooltip-content='Send message' i]",
  "button[data-tooltip-content='发送消息']",
].join(', ');
export const unavailableComposer = "[data-aether-ui], [hidden], [inert], [aria-hidden='true']";

export const readOnlyComposer = ":disabled, [readonly], [aria-disabled='true']";
export const composerPillSelector =
  "[contenteditable='false'], [data-lexical-decorator], [data-testid*='pill']";

export function readComposer(doc: Document) {
  for (const root of doc.querySelectorAll(composerRootSelector)) {
    if (root.closest(unavailableComposer)) continue;
    const input = root.matches(composerInput)
      ? (root as HTMLElement)
      : Array.from(root.querySelectorAll<HTMLElement>(composerInput)).find(
          (candidate) => !candidate.closest(unavailableComposer),
        );
    if (!input) continue;
    const shell = root.closest(
      "form, .surface-composer, .surface-composer-card, [data-testid='composer-container'], [data-testid='composer-card']",
    );
    const send = (root.querySelector(composerSendSelector) ??
      shell?.querySelector(composerSendSelector) ??
      root.parentElement?.querySelector(composerSendSelector)) as HTMLElement | null | undefined;
    return { root, input, send, shell };
  }
}

function textareaInput(input: HTMLElement): input is HTMLTextAreaElement {
  return input.tagName === 'TEXTAREA';
}

function isBreak(node: ChildNode | undefined | null) {
  return node?.nodeType === 1 && (node as Element).tagName === 'BR';
}

function serializeComposerChildren(nodes: ArrayLike<ChildNode>, depth = 0, blockBody = false) {
  let text = '';
  let previousBlock = false;
  let started = false;
  const children = Array.from(nodes);
  const last = children.at(-1);
  if (isBreak(last) && (managedBreak(last) || (blockBody && !isBreak(children.at(-2)))))
    children.pop();
  for (const node of children) {
    const element = node.nodeType === 1 ? (node as HTMLElement) : undefined;
    if (element?.hidden || element?.getAttribute('aria-hidden') === 'true') continue;
    const block =
      !!element &&
      element.getAttribute('contenteditable') !== 'false' &&
      /^(P|DIV|OL|UL|BLOCKQUOTE)$/.test(element.tagName);
    const value = serializeComposerNode(node, depth);
    if (!block && !value) continue;
    if (started && (previousBlock || block)) text += '\n';
    text += value;
    previousBlock = block;
    started = true;
  }
  return text;
}

function managedBreak(node: ChildNode | undefined | null) {
  return (
    !!node &&
    (Reflect.get(node.parentNode ?? node, '__lexicalLineBreak') === node ||
      (node as Element).hasAttribute('data-lexical-managed-linebreak'))
  );
}

function serializeComposerNode(node: Node, depth: number): string {
  if (node.nodeType === 3) return (node as Text).data;
  if (node.nodeType !== 1) return '';
  const element = node as HTMLElement;
  if (element.hidden || element.getAttribute('aria-hidden') === 'true') return '';
  const { tagName, childNodes } = element;
  if (tagName === 'BR') return '\n';
  if (tagName === 'OL' || tagName === 'UL') {
    const start = Number.parseInt(element.getAttribute('start') ?? '', 10);
    let number = Number.isFinite(start) ? start : 1;
    return Array.from(element.children)
      .filter((item) => item.tagName === 'LI')
      .map((item) => {
        const checkbox = Array.from(
          item.querySelectorAll<HTMLInputElement>("input[type='checkbox']"),
        ).find((candidate) => candidate.closest('li') === item);
        const checked = item.getAttribute('aria-checked') ?? checkbox?.getAttribute('aria-checked');
        const task = checked === 'true' || checked === 'false' || checkbox;
        const explicit = Number.parseInt(item.getAttribute('value') ?? '', 10);
        if (Number.isFinite(explicit)) number = explicit;
        const prefix =
          tagName === 'OL'
            ? `${number++}. `
            : task
              ? `- [${checked === 'true' || checkbox?.checked ? 'x' : ' '}] `
              : '- ';
        const children = Array.from(item.childNodes);
        const nested = (child: ChildNode) =>
          child.nodeType === 1 && /^(OL|UL)$/.test((child as Element).tagName);
        const indent = '  '.repeat(depth);
        const body = children.length
          ? serializeComposerChildren(
              children.filter((child) => !nested(child)),
              depth,
              true,
            )
          : (item.textContent ?? '');
        return [
          ...body.split('\n').map((line, index) => indent + (index ? '  ' : prefix) + line),
          ...children.filter(nested).map((list) => serializeComposerNode(list, depth + 1)),
        ].join('\n');
      })
      .join('\n');
  }
  const text = childNodes.length
    ? serializeComposerChildren(childNodes, depth, /^(P|DIV|BLOCKQUOTE)$/.test(tagName))
    : (element.innerText ?? element.textContent ?? '');
  return tagName === 'BLOCKQUOTE'
    ? text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    : text;
}

export function composerValue(input: HTMLElement) {
  if (textareaInput(input)) return input.value;
  return input.childNodes.length
    ? serializeComposerChildren(input.childNodes)
    : (input.innerText ?? input.textContent ?? '');
}

export function normalizeComposerText(text: string) {
  return text.replace(/\r\n?/g, '\n');
}

export function appendComposerText(input: HTMLElement, text: string) {
  if (text) editComposer(input, text, true, true);
}

export function writeComposer(input: HTMLElement, text: string, focus = true) {
  editComposer(input, text, focus, false);
}

function collapseAtComposerEnd(selection: Selection, input: HTMLElement) {
  let end: Node = input;
  while (end.lastChild) {
    const child = end.lastChild;
    if (child.nodeType === 1 && (child as Element).matches(`br, ${composerPillSelector}`)) {
      const placeholder = isBreak(child) && (child === end.firstChild || managedBreak(child));
      selection.collapse(end, end.childNodes.length - Number(placeholder));
      return;
    }
    if (child.nodeType !== 1 && child.nodeType !== 3) break;
    end = child;
  }
  selection.collapse(end, end.nodeType === 3 ? (end as Text).data.length : end.childNodes.length);
}

function composerBeforeInput(input: HTMLElement, inputType: string, data: string | null = null) {
  const Input = input.ownerDocument.defaultView?.InputEvent;
  return Input
    ? !input.dispatchEvent(
        new Input('beforeinput', { bubbles: true, cancelable: true, inputType, data }),
      )
    : false;
}

function createComposerPaste(win: Window & typeof globalThis, text: string) {
  if (!win.DataTransfer || !win.ClipboardEvent) return;
  try {
    const clipboardData = new win.DataTransfer();
    clipboardData.setData('text/plain', text);
    return new win.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
  } catch {
    // Some hosts expose clipboard constructors without supporting synthetic paste.
  }
}

export function deleteComposerSuffix(input: HTMLElement, suffix: string, before?: Element) {
  const doc = input.ownerDocument;
  const selection = doc.getSelection?.();
  if (!selection?.modify) return false;
  input.focus({ preventScroll: true });
  if (before?.parentNode) {
    const index = Array.from(before.parentNode.childNodes).indexOf(before);
    selection.collapse(before.parentNode, index);
  } else {
    if (!composerValue(input).replaceAll('\u00a0', ' ').endsWith(suffix)) return false;
    collapseAtComposerEnd(selection, input);
  }
  for (const _ of suffix) selection.modify('extend', 'backward', 'character');
  const deleted =
    selection.toString().replaceAll('\u00a0', ' ') === suffix &&
    (doc.execCommand?.('delete', false) || composerBeforeInput(input, 'deleteContentBackward'));
  collapseAtComposerEnd(selection, input);
  return deleted;
}

function editComposer(input: HTMLElement, text: string, focus: boolean, append: boolean) {
  text = normalizeComposerText(text);
  const doc = input.ownerDocument;
  const win = doc.defaultView;
  if (textareaInput(input)) {
    if (focus) input.focus({ preventScroll: true });
    const value = append ? input.value + text : text;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    if (append) input.setSelectionRange?.(value.length, value.length);
  } else {
    const lexical = input.hasAttribute('data-lexical-editor');
    const selection = doc.getSelection?.();
    const active = doc.activeElement;
    const anchor = selection?.anchorNode;
    const focusNode = selection?.focusNode;
    const anchorOffset = selection?.anchorOffset ?? 0;
    const focusOffset = selection?.focusOffset ?? 0;
    try {
      if (focus || selection || lexical) input.focus({ preventScroll: true });
      const command = (name: string, value?: string) =>
        value === undefined
          ? !!doc.execCommand?.(name, false)
          : !!doc.execCommand?.(name, false, value);
      const clear = () => {
        if (lexical && command('selectAll') && command('delete')) return;
        selection?.selectAllChildren(input);
        if (!command('delete') && !composerBeforeInput(input, 'deleteContentBackward') && !lexical)
          input.textContent = '';
      };
      if (!append && (selection || lexical)) {
        if (composerValue(input) || input.querySelector(composerPillSelector)) clear();
        if (!text) return;
      }
      if (selection) {
        collapseAtComposerEnd(selection, input);
      }
      const paste = lexical && text.includes('\n') && win && createComposerPaste(win, text);
      if (paste) {
        const before = composerValue(input);
        const unhandled = input.dispatchEvent(paste);
        if (!unhandled || composerValue(input) !== before) return;
      }
      if (selection || lexical) {
        let needsInput = false;
        const lines = text.split('\n');
        for (const [index, line] of lines.entries()) {
          if (
            index &&
            !command('insertLineBreak') &&
            !composerBeforeInput(input, 'insertLineBreak')
          ) {
            if (lexical) composerBeforeInput(input, 'insertParagraph');
            else {
              input.appendChild(doc.createTextNode('\n'));
              if (selection) collapseAtComposerEnd(selection, input);
              needsInput = true;
            }
          }
          if (
            line &&
            !command('insertText', line) &&
            !composerBeforeInput(input, 'insertText', line) &&
            !lexical
          ) {
            input.appendChild(doc.createTextNode(line));
            if (selection) collapseAtComposerEnd(selection, input);
            needsInput = true;
          }
        }
        if (!needsInput) return;
      } else {
        if (append) input.appendChild(doc.createTextNode(text));
        else input.textContent = text;
      }
    } finally {
      if (!focus && doc.activeElement !== active) {
        (active as HTMLElement | null)?.focus({ preventScroll: true });
        if (doc.activeElement === input) input.blur();
      }
      if (!focus && selection) {
        if (anchor?.isConnected && focusNode?.isConnected)
          selection.setBaseAndExtent(anchor, anchorOffset, focusNode, focusOffset);
        else if (!anchor && !focusNode) selection.removeAllRanges?.();
      }
    }
  }
  const Input = win?.InputEvent;
  input.dispatchEvent(
    Input
      ? new Input('input', { bubbles: true, inputType: 'insertText', data: text })
      : new Event('input', { bubbles: true }),
  );
}
