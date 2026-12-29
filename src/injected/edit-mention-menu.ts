import type { MentionSuggestion } from '../shared/protocol.ts';
import type { RendererContext } from './index.ts';
import {
  composerMentionAtCaret,
  findActiveWorkspacePath,
  findHostSlashCommandSuggestions,
  type ComposerMention,
} from './selectors.ts';

let nextMenuId = 0;

export function attachEditMentionMenu(
  doc: Document,
  field: HTMLTextAreaElement,
  {
    bridge,
    conversationId,
    signal,
    chosen = new Set<string>(),
  }: {
    bridge: RendererContext['bridge'];
    conversationId: string;
    signal: AbortSignal;
    chosen?: Set<string>;
  },
) {
  const view = doc.defaultView;
  const id = 'aether-edit-mentions-' + ++nextMenuId;
  function element(tag: 'div' | 'span') {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', '');
    return node;
  }
  const menu = element('div');
  menu.setAttribute('data-aether-ui', 'edit-mention-menu');
  menu.className = 'aether-ui aether-listbox';
  menu.style.cssText = 'position:fixed;inset:auto;z-index:10001;min-width:0';
  const heading = element('div');
  const status = element('div');
  for (const node of [heading, status]) {
    node.style.cssText = 'padding:6px 8px;color:var(--aether-ui-muted);font-size:11.5px';
  }
  status.setAttribute('role', 'status');
  const list = element('div');
  list.id = id;
  list.setAttribute('role', 'listbox');
  menu.append(heading, status, list);

  let token: ComposerMention | undefined;
  let dismissed: ComposerMention | undefined;
  let queryTimer: ReturnType<typeof setTimeout> | undefined;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  let active = 0;
  let composing = false;
  let rows = new AbortController();
  let items: MentionSuggestion[] = [];
  const sameToken = (a: ComposerMention | undefined, b: ComposerMention | undefined) =>
    a?.start === b?.start && a?.end === b?.end && a?.raw === b?.raw;

  function position() {
    if (!view || !menu.isConnected) return;
    const rect = field.getBoundingClientRect();
    const width = Math.max(0, Math.min(360, Math.max(220, rect.width), view.innerWidth - 16));
    const below = Math.max(0, view.innerHeight - rect.bottom - 14);
    const above = Math.max(0, rect.top - 14);
    const placeAbove = below < Math.min(220, view.innerHeight * 0.4) && above > below;
    menu.style.width = width + 'px';
    menu.style.left = Math.max(8, Math.min(rect.left, view.innerWidth - width - 8)) + 'px';
    menu.style.top = placeAbove ? 'auto' : Math.max(8, rect.bottom + 6) + 'px';
    menu.style.bottom = placeAbove ? Math.max(8, view.innerHeight - rect.top + 6) + 'px' : 'auto';
    menu.style.maxBlockSize =
      Math.min(220, placeAbove ? above : below, view.innerHeight * 0.4) + 'px';
    menu.hidden = rect.bottom < 0 || rect.top > view.innerHeight || Math.max(below, above) === 0;
  }

  function close() {
    ++sequence;
    clearTimeout(queryTimer);
    clearTimeout(blurTimer);
    token = undefined;
    items = [];
    rows.abort();
    list.replaceChildren();
    menu.remove();
    view?.removeEventListener('resize', position);
    view?.removeEventListener('scroll', position, true);
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
    field.removeAttribute('aria-controls');
  }

  function select(index: number) {
    const item = items[index];
    const caret = composerMentionAtCaret(field.value, field.selectionStart);
    if (!item || !token || field.readOnly || !sameToken(caret, token)) return;
    const raw = (item.kind === 'slash' ? '/' : '@') + item.value;
    const replacement = raw + ' ';
    const end = token.start + replacement.length;
    field.value =
      field.value.slice(0, token.start) + replacement + field.value.slice(field.selectionEnd);
    field.setSelectionRange(end, end);
    chosen.add(raw);
    close();
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function highlight(index: number, scroll = false) {
    if (!items.length) return;
    active = (index + items.length) % items.length;
    const options = Array.from(list.children);
    for (const [index, option] of options.entries())
      option.setAttribute('aria-selected', String(index === active));
    const option = options[active] as HTMLElement | undefined;
    if (option) {
      field.setAttribute('aria-activedescendant', option.id);
      if (scroll) option.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }

  function render(next: MentionSuggestion[], message: string) {
    rows.abort();
    rows = new AbortController();
    items = next;
    status.hidden = !message;
    status.textContent = message;
    field.removeAttribute('aria-activedescendant');
    list.replaceChildren(
      ...next.map((item, index) => {
        const option = element('div');
        option.id = id + '-' + index;
        option.className = 'aether-listbox-option';
        option.setAttribute('role', 'option');
        for (const text of [item.label, item.detail]) {
          if (!text) continue;
          const line = element('span');
          line.textContent = text;
          line.style.cssText =
            'display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
          if (text === item.detail) line.style.color = 'var(--aether-ui-muted)';
          option.append(line);
        }
        option.addEventListener('mousedown', (event) => event.preventDefault(), {
          signal: rows.signal,
        });
        option.addEventListener('click', () => select(index), { signal: rows.signal });
        return option;
      }),
    );
    highlight(0);
  }

  async function suggest(current: ComposerMention, request: number) {
    const { kind, query } = current;
    const workspacePath = findActiveWorkspacePath(doc);
    const result = await bridge
      .call('mentions:suggest', { kind, query, workspacePath, conversationId })
      .catch(() => undefined);
    if (request !== sequence) return;
    const found = (result?.items ?? []).filter((item) => item.kind === kind);
    if (kind === 'slash') {
      const seen = new Set(found.map(({ value }) => value.toLowerCase()));
      for (const item of findHostSlashCommandSuggestions(doc, query)) {
        if (!seen.has(item.value.toLowerCase())) found.push(item);
      }
    }
    render(
      found.slice(0, 30),
      found.length
        ? ''
        : result
          ? kind === 'slash'
            ? '未找到技能或工作流'
            : '未找到工作区文件'
          : '暂时无法加载建议',
    );
  }

  function refresh(event: Event) {
    if (
      doc.activeElement !== field ||
      composing ||
      field.readOnly ||
      (event as InputEvent).isComposing
    )
      return close();
    const next = composerMentionAtCaret(field.value, field.selectionStart);
    if (!sameToken(next, dismissed)) dismissed = undefined;
    if (!next) {
      if (token) close();
      return;
    }
    if (sameToken(next, dismissed) || sameToken(next, token)) return;
    token = next;
    clearTimeout(queryTimer);
    const request = ++sequence;
    if (!menu.isConnected) {
      doc.body.append(menu);
      view?.addEventListener('resize', position);
      view?.addEventListener('scroll', position, { capture: true, passive: true });
    }
    const title = next.kind === 'slash' ? '/ 技能与工作流' : '@ 工作区文件';
    heading.textContent = title;
    list.setAttribute('aria-label', title);
    field.setAttribute('aria-controls', id);
    field.setAttribute('aria-expanded', 'true');
    render([], '正在加载…');
    position();
    if (next.query) queryTimer = setTimeout(() => void suggest(next, request), 60);
    else void suggest(next, request);
  }

  field.setAttribute('aria-autocomplete', 'list');
  for (const type of ['input', 'keyup', 'click']) field.addEventListener(type, refresh, { signal });
  field.addEventListener(
    'compositionstart',
    () => {
      composing = true;
      close();
    },
    { signal },
  );
  field.addEventListener(
    'compositionend',
    (event) => {
      composing = false;
      refresh(event);
    },
    { signal },
  );
  field.addEventListener('focus', () => clearTimeout(blurTimer), { signal });
  field.addEventListener(
    'blur',
    () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(close, 100);
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      close();
      field.removeAttribute('aria-autocomplete');
      field.removeAttribute('aria-expanded');
    },
    { once: true },
  );

  return {
    chosen,
    close,
    handleKeydown(event: KeyboardEvent) {
      if (!token || menu.hidden || composing) return false;
      switch (event.key) {
        case 'ArrowDown':
        case 'ArrowUp':
          highlight(active + (event.key === 'ArrowDown' ? 1 : -1), true);
          break;
        case 'Enter':
        case 'Tab':
          select(active);
          break;
        case 'Escape':
          dismissed = token;
          close();
          break;
        default:
          return false;
      }
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
  };
}
