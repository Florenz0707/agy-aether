import { isDraftKey, isDraftText, type ForkSessionResult } from '../shared/protocol.ts';
import { isConversationId } from '../shared/telemetry.ts';
import {
  appendComposerText,
  composerPillSelector,
  composerValue,
  deleteComposerSuffix,
  normalizeComposerText,
  readComposer,
  readOnlyComposer,
  unavailableComposer,
  writeComposer,
} from './composer.ts';
import { createDraftWriter, DRAFTS_CLEAR_EVENT } from './draft-writer.ts';
import { attachEditMentionMenu } from './edit-mention-menu.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  chat,
  editedMessageText,
  extractComposerMentions,
  field,
  findActiveConversationId,
  findAssistantResponseAnchors,
  findComposerTelemetryAnchor,
  findConversationScrollContainer,
  findHostSessionServices,
  findUserStepAnchors,
  findResponseToolbar,
  hasNativeBranchAction,
  isResponseArea,
  responseLabelAttributes,
  responseControlSelector,
  responseToolbarSelector,
  forkConversationUrl,
  getAssistantStepIndex,
  getResponseTurnIndex,
  getUserMessageContent,
  getUserStepIndex,
  hasUserMessageAttachments,
  hasUnrebuildableUserMessageAttachments,
  isConversationStreaming,
  isCurrentAssistantReply,
  reactFiber,
  readUserMessagePayload,
  replaceUserMessageText,
  sessionAnchorAttributes,
  sessionAnchorSelector,
  userMessageItemPlaceholder,
  type ComposerMention,
  type UserMessagePayload,
} from './selectors.ts';
import {
  attachTooltip,
  createButton,
  createFieldError,
  createToastManager,
  ensureUiKitStyle,
  type NoticeTone,
  type ToastManager,
  type Tooltip,
} from './ui-kit.ts';

const OWN_UI = '[data-aether-ui]';
const uiStyleSelector = 'style[data-aether-ui="ui-kit-style"]';
const EDIT_HIDDEN = 'data-aether-edit-hidden';
const EDITING_BUBBLE = 'data-aether-editing-bubble';
const SYNC_DELAY = 25;
const responseToolbarContent = `${responseControlSelector}, ${responseToolbarSelector}`;
const editOverrides = `
[${EDITING_BUBBLE}] {
  inline-size: 100% !important; width: 100% !important;
  min-inline-size: 0 !important; box-sizing: border-box !important;
}
[data-aether-ui="edit-inline"],
[data-aether-ui="edit-inline"]:focus-within {
  border: 0 !important; outline: 0 none !important; box-shadow: none !important;
  background: transparent !important; padding: 0 !important; margin: 0 !important;
}
[data-aether-ui="edit-inline"] > textarea,
[data-aether-ui="edit-inline"] > textarea:is(:hover, :focus, :focus-visible, :active) {
  border: 0 !important; border-width: 0 !important; border-style: none !important;
  border-color: transparent !important;
  outline: 0 none !important; outline-width: 0 !important; outline-style: none !important;
  outline-color: transparent !important; outline-offset: 0 !important;
  box-shadow: none !important; --tw-ring-shadow: 0 0 #0000 !important;
  --tw-ring-offset-shadow: 0 0 #0000 !important; --tw-shadow: 0 0 #0000 !important;
  background: transparent !important; background-color: transparent !important;
  background-image: none !important; border-radius: 0 !important;
  appearance: none !important; -webkit-appearance: none !important;
  margin: 0 !important; padding: 0 !important; font: inherit !important;
  line-height: inherit !important; color: inherit !important; caret-color: currentColor !important;
}
`;
const styles = `
@layer theme {${editOverrides}}
${editOverrides}
[${EDIT_HIDDEN}] { display: none !important; }
.aether-button:is([data-aether-ui="branch-action"], [data-aether-ui="edit-action"]) {
  flex: none; inline-size: 28px; block-size: 28px; min-block-size: 28px; vertical-align: middle;
}
.aether-button[data-aether-ui="branch-action"] {
  display: inline-flex; align-items: center; justify-content: center; align-self: center;
  flex-wrap: nowrap; white-space: nowrap;
}
[data-aether-ui="edit-inline"] {
  display: flex; flex-direction: column; gap: 6px; inline-size: 100%; min-inline-size: 0;
  border-radius: 0; color: inherit; font: inherit;
}
[data-aether-ui="edit-draft-banner"] {
  border: 1px solid var(--aether-ui-border); border-radius: 8px;
  background: var(--aether-ui-card); padding: 8px;
}
[data-aether-ui="edit-inline"] > textarea {
  display: block; inline-size: 100%; min-block-size: 1lh; max-block-size: 16rem;
  resize: none; overflow-y: auto;
}
.aether-edit-controls { display: flex; justify-content: flex-end; align-items: center; gap: 6px; }
[data-aether-ui="edit-draft-banner"] { margin-block-end: 8px; }
.aether-edit-draft-label { margin: 0; }
`;

type ActionButton = ReturnType<typeof createButton>;
interface AnchorButton {
  control: ActionButton;
  events: AbortController;
  tooltip: Tooltip;
}

interface Draft {
  conversationId: string;
  stepIndex: number;
  text: string;
  payload?: UserMessagePayload;
  reverted?: boolean;
  failure?: string;
  chosenMentions?: Set<string>;
}

interface Placement {
  parent: Element;
  before: Node | null;
}

interface Edit {
  conversationId: string;
  stepIndex: number;
  box: HTMLDivElement;
  field: HTMLTextAreaElement;
  error: ReturnType<typeof createFieldError>;
  submit: ActionButton;
  cancel: ActionButton;
  wrappers: { element: Element; attribute: string | null }[];
  source?: {
    anchor: Element;
    content: HTMLElement;
    stepIndex: number;
    wasHidden: boolean;
    hiddenAttribute: string | null;
    editHiddenAttribute: string | null;
  };
  payload: UserMessagePayload;
  recovery: boolean;
  events: AbortController;
  mentions: ReturnType<typeof attachEditMentionMenu> | undefined;
}

class EditError extends Error {}

function editDraftKey({ conversationId, stepIndex }: Pick<Draft, 'conversationId' | 'stepIndex'>) {
  return `edit:${conversationId}:${stepIndex}`;
}

function errorMessage(error: unknown) {
  const message = typeof error === 'string' ? error : field(error, 'message');
  return typeof message === 'string' && message ? message : '宿主操作失败';
}

async function waitForComposer<T>(check: () => T | undefined, timeout = 1000) {
  const deadline = Date.now() + timeout;
  do {
    const result = check();
    if (result !== undefined) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
}

const typeaheadMenu = [
  "[role='listbox']",
  "[role='menu']",
  '#typeahead-menu',
  "[id*='typeahead' i]",
  "[class*='typeahead' i]",
  '[data-lexical-typeahead]',
  ...['typeahead', 'mention', 'slash', 'skill', 'file'].map((name) => `[data-testid*='${name}' i]`),
].join(', ');
const floatingMenu = [
  '[data-floating-ui-portal]',
  '[data-floating-ui-placement]',
  '[data-radix-popper-content-wrapper]',
  '[popover]',
].join(', ');
const typeaheadOption = [
  'li',
  'button',
  "[role='option']",
  "[role='menuitem']",
  '[aria-selected]',
  '[data-selected]',
  '[tabindex]',
  '.cursor-pointer',
].join(', ');

function composerOptions(input: HTMLElement) {
  const doc = input.ownerDocument;
  const root = input.closest(chat.composer) ?? input;
  const menuSelector = `${typeaheadMenu}, ${floatingMenu}`;
  const options = new Map<HTMLElement, string>();
  const available = (option: HTMLElement) =>
    !option.contains(input) &&
    !input.contains(option) &&
    !option.closest(unavailableComposer) &&
    !option.matches(":disabled, [aria-disabled='true'], [role='listbox'], [role='menu']") &&
    option.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;
  for (const option of doc.body.querySelectorAll<HTMLElement>(typeaheadOption)) {
    if (!available(option)) continue;
    if (!option.closest(menuSelector) && !option.matches("[role='option'], [role='menuitem']")) {
      let layer = option.parentElement;
      while (layer && layer !== doc.body && !layer.contains(root)) {
        const position =
          doc.defaultView?.getComputedStyle?.(layer).position ?? layer.style.position;
        if (/^(absolute|fixed)$/.test(position) || layer.parentElement === doc.body) break;
        layer = layer.parentElement;
      }
      if (!layer || layer === doc.body || layer.contains(root)) continue;
    }
    options.set(option, optionLabels(option).join('\n'));
  }
  for (const menu of doc.body.querySelectorAll<HTMLElement>(menuSelector)) {
    if (
      menu.closest(unavailableComposer) ||
      Array.from(options.keys()).some((option) => menu.contains(option))
    )
      continue;
    for (const option of menu.querySelectorAll<HTMLElement>('div')) {
      if (!available(option)) continue;
      const props = reactFiber(option, '__reactProps$');
      if (
        option.onclick ||
        ['onClick', 'onPointerDown', 'onMouseDown'].some(
          (name) => typeof field(props, name) === 'function',
        ) ||
        doc.defaultView?.getComputedStyle?.(option).cursor === 'pointer'
      )
        options.set(option, optionLabels(option).join('\n'));
    }
  }
  for (const option of options.keys()) {
    for (let parent = option.parentElement; parent; parent = parent.parentElement) {
      if (!options.has(parent)) continue;
      options.delete(option);
      break;
    }
  }
  return options;
}

function optionLabels(option: HTMLElement) {
  const lines = (option.innerText ?? option.textContent ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const leaves = Array.from(option.querySelectorAll<HTMLElement>('*'))
    .filter((element) => !element.childElementCount)
    .map((element) => element.textContent?.trim())
    .filter((label): label is string => !!label);
  return [
    option.getAttribute('data-value'),
    option.getAttribute('data-path'),
    option.getAttribute('aria-label'),
    option.getAttribute('title'),
    ...[lines, leaves].flatMap((labels) =>
      labels.flatMap((label, index) => {
        const next = labels[index + 1];
        return next ? [label, next + '/' + label, label + '/' + next, label + ' ' + next] : [label];
      }),
    ),
  ];
}

function matchingComposerOption(options: HTMLElement[], token: ComposerMention) {
  const normalize = (value: string) =>
    value
      .trim()
      .replace(/^[/@](?!\/)/, '')
      .replaceAll('\\', '/')
      .replace(/\/{2,}/g, '/')
      .replace(/^\.\//, '')
      .toLowerCase();
  const query = normalize(token.query);
  const matches = options
    .map((option) => {
      const score = Math.max(
        0,
        ...optionLabels(option).map((label) => {
          if (!label) return 0;
          const value = normalize(label);
          if (value === query) return 3;
          if (value.endsWith('/' + query) || value.startsWith(query + ' ')) return 2;
          return 0;
        }),
      );
      return { option, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  const best = matches[0];
  if (best && best.score !== matches[1]?.score) return best.option;
}

function composerKey(input: HTMLElement, type: 'keyup' | 'keydown', key: string) {
  const Keyboard = input.ownerDocument.defaultView?.KeyboardEvent;
  if (Keyboard) input.dispatchEvent(new Keyboard(type, { key, bubbles: true, cancelable: true }));
}

function clickComposerOption(option: HTMLElement) {
  const view = option.ownerDocument.defaultView;
  const Mouse = view?.MouseEvent;
  if (!Mouse) return option.click();
  const down = { bubbles: true, cancelable: true, button: 0, buttons: 1 };
  const Pointer = view.PointerEvent ?? Mouse;
  option.dispatchEvent(
    new Pointer('pointerdown', { ...down, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
  );
  option.dispatchEvent(new Mouse('mousedown', down));
  option.dispatchEvent(new Mouse('mouseup', { ...down, buttons: 0 }));
  option.dispatchEvent(new Mouse('click', { ...down, buttons: 0 }));
}

async function submitThroughComposer(
  doc: Document,
  text: string,
  tokens: ComposerMention[],
  active: () => boolean,
  chosenMentions: ReadonlySet<string> | undefined,
  submit?: () => unknown,
) {
  const composer = await waitForComposer(() => {
    if (!active()) throw new EditError('会话已切换，已保留修改。');
    const found = readComposer(doc);
    if (!found || found.input.matches(readOnlyComposer)) return;
    return found;
  });
  if (!composer) throw new EditError('宿主输入框不可用，已保留修改。');
  const { input } = composer;
  if (
    composerValue(input).trim() ||
    (composer.shell ?? composer.root).querySelector(
      "[data-attachment-id], [data-testid='attachment-chip'], [data-testid='composer-attachment']",
    )
  )
    throw new EditError('宿主输入框已有草稿，请先处理后重试。');
  function checkInput() {
    if (!active()) throw new EditError('会话已切换，已保留修改。');
    const current = readComposer(doc);
    if (current?.input !== input || input.matches(readOnlyComposer))
      throw new EditError('宿主输入框已切换，已保留修改。');
    return current;
  }
  const lexical = input.hasAttribute('data-lexical-editor');
  if (!lexical && tokens.some(({ raw }) => chosenMentions?.has(raw)))
    throw new EditError('当前宿主输入框无法添加所选技能或文件，已保留修改。');
  const normalize = (value: string) => normalizeComposerText(value).replaceAll(' ', ' ');
  let typeaheadOpen = () => false;
  if (lexical) {
    async function append(segment: string) {
      if (!segment) return;
      checkInput();
      const before = normalize(composerValue(input));
      const suffix = normalize(segment);
      appendComposerText(input, segment);
      await Promise.resolve();
      if (!suffix.trim()) return;
      if (
        !(await waitForComposer(() => {
          checkInput();
          const value = normalize(composerValue(input));
          return value !== before && value.endsWith(suffix) ? true : undefined;
        }))
      )
        throw new EditError('宿主未接受编辑内容，已保留修改。');
    }

    let offset = 0;
    let baseline = composerOptions(input);
    function candidates() {
      checkInput();
      return Array.from(composerOptions(input))
        .filter(([node, label]) => baseline.get(node) !== label)
        .map(([node]) => node);
    }
    typeaheadOpen = () => input.getAttribute('aria-expanded') === 'true' || candidates().length > 0;
    async function query(trigger: string, value: string, spacer = '') {
      input.focus({ preventScroll: true });
      await append(spacer);
      composerKey(input, 'keydown', trigger);
      await append(trigger);
      composerKey(input, 'keyup', trigger);
      await new Promise((resolve) => setTimeout(resolve, 40));
      await append(value);
      composerKey(input, 'keyup', Array.from(value).at(-1) ?? trigger);
    }

    for (const token of tokens) {
      await append(text.slice(offset, token.start));
      offset = token.end;
      baseline = composerOptions(input);
      const trigger = token.raw.charAt(0);
      const prefix = composerValue(input);
      const spacer = prefix && !/[\s(]$/.test(prefix) ? ' ' : '';
      await query(trigger, token.query, spacer);
      const basename = token.kind === 'mention' ? token.query.split('/').at(-1) : undefined;
      const match = () => matchingComposerOption(candidates(), token);
      let found = await waitForComposer(match, basename && basename !== token.query ? 900 : 2000);
      let typed = token.raw;
      if (!found && basename && basename !== token.query && deleteComposerSuffix(input, typed)) {
        typed = trigger + basename;
        await query(trigger, basename);
        found = await waitForComposer(match, 1100);
      }
      if (!found) {
        if (typeaheadOpen()) {
          composerKey(input, 'keydown', 'Escape');
          if (!(await waitForComposer(() => (!typeaheadOpen() ? true : undefined), 250)))
            throw new EditError('宿主未关闭提及菜单，已保留修改。');
        }
        if (chosenMentions?.has(token.raw))
          throw new EditError('宿主找不到所选技能或文件，已保留修改。');
        if (typed !== token.raw || spacer) {
          if (!deleteComposerSuffix(input, spacer + typed))
            throw new EditError('宿主未接受编辑内容，已保留修改。');
          await append(token.raw);
          if (typeaheadOpen()) {
            composerKey(input, 'keydown', 'Escape');
            if (!(await waitForComposer(() => (!typeaheadOpen() ? true : undefined), 250)))
              throw new EditError('宿主未关闭提及菜单，已保留修改。');
          }
        }
        continue;
      }

      const option = found;
      const pills = new Set(input.querySelectorAll(composerPillSelector));
      const before = composerValue(input);
      const newPill = () =>
        Array.from(input.querySelectorAll(composerPillSelector)).find((pill) => !pills.has(pill));
      const selected = () => {
        const open = typeaheadOpen();
        return !open &&
          (newPill() || (!chosenMentions?.has(token.raw) && composerValue(input) !== before))
          ? true
          : undefined;
      };
      clickComposerOption(option);
      let confirmed = await waitForComposer(selected, 150);
      for (const key of ['Enter', 'Tab']) {
        if (confirmed || newPill()) break;
        const live = candidates();
        const activeId = input.getAttribute('aria-activedescendant');
        const activeOption = live.find(
          (candidate) =>
            (activeId && candidate.id === activeId) ||
            candidate.matches("[aria-selected='true'], [data-selected='true'], [data-highlighted]"),
        );
        if (!typeaheadOpen() || (activeOption ?? live[0]) !== option) break;
        input.focus({ preventScroll: true });
        // Lexical's editor listener handles selection before the host's outer send shortcuts.
        input.addEventListener('keydown', (event) => event.stopPropagation(), { once: true });
        composerKey(input, 'keydown', key);
        confirmed = await waitForComposer(selected, 150);
      }
      if (!confirmed) throw new EditError('宿主未确认提及选项，已保留修改。');
      const pill = newPill();
      if (spacer && pill) deleteComposerSuffix(input, ' ', pill);
      if (/[ \u00a0]$/.test(composerValue(input))) {
        if (text[offset] === ' ') offset++;
        else if (pill) deleteComposerSuffix(input, ' ');
      }
    }
    await append(text.slice(offset));
  } else {
    writeComposer(input, text);
  }
  const ready = await waitForComposer(() => {
    const current = checkInput();
    const value = normalize(composerValue(input)).trim();
    if (!value || (!lexical && value !== normalize(text).trim()) || typeaheadOpen()) return;
    return current;
  });
  if (!ready) throw new EditError('宿主未接受编辑内容，已保留修改。');
  if (submit) await submit();
  else if (
    ready.send &&
    !ready.send.closest(unavailableComposer) &&
    !ready.send.matches(":disabled, [aria-disabled='true']")
  )
    ready.send.click();
  else {
    input.focus({ preventScroll: true });
    composerKey(input, 'keydown', 'Enter');
  }
  const sent = await waitForComposer(() => {
    if (!active()) throw new EditError('会话已切换，已保留修改。');
    if (isConversationStreaming(doc)) return true;
    const current = readComposer(doc);
    if (current && !composerValue(current.input).trim()) return true;
  });
  if (!sent) throw new EditError('无法确认宿主已发送，请检查输入框与会话。');
}

async function parseNewCommandItems(
  services: ReturnType<typeof findHostSessionServices>,
  text: string,
  commands: string[],
) {
  if (services.parseCommandItems) {
    const parsed = await Promise.resolve()
      .then(() => services.parseCommandItems?.(text))
      .catch(() => undefined);
    const items = field(parsed, 'items') ?? field(parsed, 'userInputItems') ?? parsed;
    if (Array.isArray(items)) {
      const pending = [...commands];
      const matches = items.filter((item) => {
        const placeholder = userMessageItemPlaceholder(item);
        const index = placeholder === undefined ? -1 : pending.indexOf(placeholder);
        if (index === -1) return false;
        pending.splice(index, 1);
        return true;
      });
      if (!pending.length) return matches;
    }
  }
  return services.commandItems?.(commands);
}

function injected(node: Node) {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return !!element?.closest(OWN_UI);
}

function touchesAnchors(node: Node) {
  if (node.nodeType !== 1 || injected(node)) return false;
  const element = node as Element;
  return element.matches(sessionAnchorSelector) || !!element.querySelector(sessionAnchorSelector);
}

function relevantMutation(mutation: MutationRecord) {
  if (injected(mutation.target)) return false;
  const node = mutation.target;
  const target = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (!target) return false;
  if (mutation.type === 'attributes') {
    const attribute = mutation.attributeName ?? '';
    if (sessionAnchorAttributes.includes(attribute) && attribute !== 'data-testid') return true;
    if (
      attribute === 'data-testid' &&
      (touchesAnchors(target) ||
        (!!mutation.oldValue &&
          sessionAnchorSelector.includes(`[data-testid='${mutation.oldValue}']`)))
    )
      return true;
    return (
      !!isResponseArea(target) &&
      ((attribute !== 'class' && attribute !== 'style') ||
        target.matches('svg') ||
        target.matches(responseToolbarSelector) ||
        !!target.querySelector(responseControlSelector))
    );
  }
  if (mutation.type === 'characterData') {
    return !!target.closest(responseControlSelector) && !!isResponseArea(target);
  }
  const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
  if (nodes.some(touchesAnchors)) return true;
  if (!isResponseArea(target) && !target.querySelector(chat.response)) return false;
  return nodes.some((node) => {
    if (injected(node)) return false;
    if (target.closest(responseControlSelector)) return true;
    if (node.nodeType !== 1) return false;
    const element = node as Element;
    return (
      element.matches(responseToolbarContent) || !!element.querySelector(responseToolbarContent)
    );
  });
}

function actionIcon(doc: Document, kind: 'branch' | 'edit') {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(namespace, 'path');
  path.setAttribute(
    'd',
    kind === 'branch'
      ? 'M6 8.5v7m12-7c0 4-3 5.5-12 5.5'
      : 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  );
  svg.append(path);
  if (kind === 'branch') {
    for (const [x, y] of [
      ['6', '6'],
      ['18', '6'],
      ['6', '18'],
    ] as const) {
      const circle = doc.createElementNS(namespace, 'circle');
      circle.setAttribute('cx', x);
      circle.setAttribute('cy', y);
      circle.setAttribute('r', '2.5');
      svg.append(circle);
    }
  }
  return svg;
}

function restoreAttribute(node: Element, name: string, value: string | null) {
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
}

function forkIdentifiers(raw: unknown) {
  const response = field(raw, 'response') ?? raw;
  const conversation = field(response, 'conversation') ?? field(response, 'cascade');
  const conversationId = [
    response,
    field(response, 'conversationId'),
    field(response, 'cascadeId'),
    field(response, 'forkedCascadeId'),
    field(response, 'newCascadeId'),
    field(conversation, 'id'),
    field(conversation, 'cascadeId'),
  ].find(isConversationId);
  const project =
    field(response, 'projectId') ??
    field(response, 'forkedProjectId') ??
    field(response, 'newProjectId') ??
    field(response, 'workspaceId') ??
    field(conversation, 'projectId');
  const nativeStep = field(response, 'forkedAtStepIndex');
  if (!conversationId) throw new Error('宿主未返回有效的新会话 ID。');
  return {
    conversationId,
    projectId: typeof project === 'string' && project ? project : null,
    nativeStep:
      typeof nativeStep === 'number' && nativeStep >= 0 && Number.isSafeInteger(nativeStep)
        ? nativeStep
        : undefined,
  };
}

export function createSessionActions(doc: Document): RendererModule & {
  forkSession(conversationId: string, stepIndex: number): Promise<ForkSessionResult>;
} {
  const branchButtons = new Map<Element, AnchorButton>();
  const editButtons = new Map<Element, AnchorButton>();
  const drafts = new Map<string, Draft>();
  const attemptedDrafts = new WeakSet<Draft>();
  const latestEdits = new Map<string, Draft>();
  let state: RendererState | undefined;
  let context: RendererContext | undefined;
  let observer: MutationObserver | undefined;
  let style: HTMLStyleElement | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let toasts: ToastManager | undefined;
  let toastKind: 'edit' | 'branch' | undefined;
  let banner: HTMLElement | undefined;
  let bannerDraft: Draft | undefined;
  let bannerEvents: AbortController | undefined;
  let editor: Edit | undefined;
  let syncing = false;
  let branching = false;
  let busyBranch: ActionButton | undefined;
  let editing = false;
  let branchVersion = 0;
  let editVersion = 0;
  let draftWriter: ReturnType<typeof createDraftWriter> | undefined;
  let draftEvents: AbortController | undefined;
  let lookupConversation: string | null | undefined;
  let lookupVersion = 0;
  let locating: { draft: Draft; events: AbortController } | undefined;

  const branchEnabled = () => !!state?.config.enabled && state.config.workflow.branchSession;
  const editEnabled = () => !!state?.config.enabled && state.config.workflow.messageEdit;

  function destroyToasts() {
    toasts?.destroy();
    toasts = undefined;
    toastKind = undefined;
  }

  function toast(message: string, kind: 'edit' | 'branch', tone: NoticeTone) {
    toasts ??= createToastManager(doc);
    toasts.show({ message, tone, key: 'session-action' });
    toastKind = kind;
  }

  function button(
    label: string,
    onClick: () => void,
    signal: AbortSignal,
    variant: 'primary' | 'ghost' = 'ghost',
  ) {
    return createButton(doc, { label, onClick, signal, variant, size: 'sm' });
  }

  function removeButton({ control, events, tooltip }: AnchorButton) {
    events.abort();
    tooltip.destroy();
    control.element.remove();
  }

  function updateActionAvailability() {
    for (const { control } of branchButtons.values()) {
      control.setDisabled(editing || (branching && control !== busyBranch));
    }
    for (const { control } of editButtons.values()) control.setDisabled(editing || branching);
    editor?.submit.setDisabled(branching);
    editor?.cancel.setDisabled(editing);
  }

  function syncButtons(
    buttons: Map<Element, AnchorButton>,
    anchors: Element[],
    kind: 'branch' | 'edit',
    place: (anchor: Element) => Placement | null,
    action: (anchor: Element, control: ActionButton) => void,
  ) {
    const live = new Set(anchors);
    for (const [anchor, node] of buttons) {
      if (live.has(anchor)) continue;
      removeButton(node);
      buttons.delete(anchor);
    }
    for (const anchor of anchors) {
      const placement = place(anchor);
      const existing = buttons.get(anchor);
      if (!placement) {
        if (existing) removeButton(existing);
        buttons.delete(anchor);
        continue;
      }
      const { parent, before } = placement;
      if (existing) {
        const { element } = existing.control;
        if (
          element.parentNode !== parent ||
          (kind === 'branch' && before !== element && element.nextSibling !== before)
        )
          parent.insertBefore(element, before);
        continue;
      }
      const events = new AbortController();
      const control = createButton(doc, {
        ariaLabel: kind === 'branch' ? '分支会话' : '编辑并重发消息',
        icon: actionIcon(doc, kind),
        variant: 'ghost',
        size: 'icon',
        signal: events.signal,
        onClick: () => action(anchor, control),
      });
      control.element.setAttribute('data-aether-ui', `${kind}-action`);
      const tooltip = attachTooltip(doc, control.element, {
        text: kind === 'branch' ? '从此轮创建分支会话' : '编辑并重发消息',
        placement: 'top',
      });
      buttons.set(anchor, { control, events, tooltip });
      parent.insertBefore(control.element, before);
    }
  }

  async function navigate(
    conversationId: string,
    projectId: string | null,
    host: ReturnType<typeof findHostSessionServices>,
  ) {
    if (host.navigate) {
      try {
        await host.navigate(conversationId, projectId);
        return;
      } catch {
        // The history route is also available when native navigation fails.
      }
    }
    const win = doc.defaultView;
    if (!win?.location) return;
    const url = forkConversationUrl(win.location.href, conversationId, projectId);
    win.history.pushState(null, '', url);
    const PopState = (win as Window & typeof globalThis).PopStateEvent;
    win.dispatchEvent(PopState ? new PopState('popstate') : new Event('popstate'));
  }

  async function fork(conversationId: string, stepIndex: number): Promise<ForkSessionResult> {
    const host = findHostSessionServices(doc);
    if (!host.forkConversation) throw new Error('当前窗口未提供分支会话服务。');
    const attempt = (sourceCascadeId: string) =>
      host.forkConversation?.({
        sourceCascadeId,
        forkAtStepIndex: stepIndex,
        targetForkWorkspace: 1,
      });
    let originalTitle = findActiveConversationId(doc) === conversationId ? host.title : undefined;
    if (host.getConversationTitle) {
      try {
        const value = await host.getConversationTitle(conversationId);
        if (typeof value === 'string' && value.trim()) originalTitle = value.trim();
      } catch {
        // Forking can proceed when the title cannot be read.
      }
    }

    let raw: unknown;
    let promotedViaSideQuestion = false;
    try {
      raw = await attempt(conversationId);
    } catch (error) {
      if (!/invoked subagents/i.test(errorMessage(error))) throw error;
      const { startCascade, deleteCascadeTrajectory } = host;
      if (!startCascade || !deleteCascadeTrajectory) throw error;
      const sqId = (doc.defaultView?.crypto ?? globalThis.crypto).randomUUID();
      try {
        await startCascade({
          cascadeId: sqId,
          trajectoryType: 22,
          source: 1,
          baseTrajectoryIdentifier: { identifier: { case: 'cascadeId', value: conversationId } },
        });
        raw = await attempt(sqId);
        promotedViaSideQuestion = true;
      } finally {
        try {
          await deleteCascadeTrajectory(sqId);
        } catch {
          // Temporary-session cleanup must not mask the fork result.
        }
      }
    }

    const { conversationId: newId, projectId, nativeStep } = forkIdentifiers(raw);
    if (newId === conversationId) throw new Error('宿主未创建新的分支会话。');
    const returnedTitle = field(field(raw, 'response') ?? raw, 'title');
    let title =
      typeof returnedTitle === 'string' && returnedTitle.trim() ? returnedTitle.trim() : null;
    const base = originalTitle ?? title;
    if (base) {
      const branchTitle = base.endsWith(' (分支)') ? base : `${base} (分支)`;
      if (title !== branchTitle && host.renameConversation) {
        try {
          await host.renameConversation(newId, branchTitle);
          title = branchTitle;
        } catch {
          // Renaming is optional once the branch exists.
        }
      }
    }
    await navigate(newId, projectId, host);
    return {
      conversationId: newId,
      projectId,
      title,
      forkedAtStepIndex: nativeStep ?? stepIndex,
      promotedViaSideQuestion,
    };
  }

  async function branchOperation(
    conversationId: string,
    getStep: () => Promise<number>,
    control?: ActionButton,
  ) {
    if (!branchEnabled()) throw new Error('分支会话功能已关闭。');
    if (!isConversationId(conversationId)) throw new Error('会话 ID 无效。');
    if (branching || editing) throw new Error('正在处理会话操作，请稍候。');
    const version = branchVersion;
    branching = true;
    busyBranch = control;
    control?.setLoading(true);
    updateActionAvailability();
    try {
      const stepIndex = await getStep();
      if (!Number.isSafeInteger(stepIndex) || stepIndex < 0) throw new Error('分支步骤索引无效。');
      if (version !== branchVersion || !branchEnabled()) throw new Error('分支会话功能已关闭。');
      return await fork(conversationId, stepIndex);
    } finally {
      branching = false;
      busyBranch = undefined;
      control?.setLoading(false);
      updateActionAvailability();
    }
  }

  function branchAnchors() {
    const anchors = findAssistantResponseAnchors(doc).filter(
      (node) => !node.closest(OWN_UI) && !node.parentElement?.closest(chat.response),
    );
    const last = anchors.at(-1);
    if (last && isConversationStreaming(doc) && isCurrentAssistantReply(doc, last)) anchors.pop();
    return anchors;
  }

  async function resolveAnchor(anchor: Element, conversationId: string) {
    const anchors = branchAnchors();
    const offset = anchors.indexOf(anchor);
    if (offset < 0 || findActiveConversationId(doc) !== conversationId)
      throw new Error('该回复已不在当前会话中。');
    const stepIndex = getAssistantStepIndex(anchor);
    if (stepIndex !== null) return stepIndex;
    const turnIndex = getResponseTurnIndex(anchor);
    const snapshot = state?.telemetry;
    const turns = snapshot?.conversationId === conversationId ? snapshot.turns : [];
    const telemetry =
      turnIndex !== null
        ? turns[turnIndex]
        : turns.length === anchors.length &&
            anchors.every((node, index) => {
              const known = getAssistantStepIndex(node);
              return known === null || known === turns[index]?.stepIndex;
            })
          ? turns[offset]
          : undefined;
    if (telemetry) return telemetry.stepIndex;
    if (!context) throw new Error('无法读取会话轮次。');
    const turnNumber = (turnIndex ?? offset) + 1;
    const resolution = await context.bridge.call('branch:resolveStep', {
      conversationId,
      turnNumber,
    });
    if (findActiveConversationId(doc) !== conversationId || branchAnchors()[offset] !== anchor)
      throw new Error('该回复已不在当前会话中。');
    if (
      !resolution ||
      resolution.conversationId !== conversationId ||
      resolution.turnNumber !== turnNumber ||
      (turnIndex === null && resolution.totalTurns !== anchors.length)
    )
      throw new Error('无法确认该回复对应的分支步骤。');
    return resolution.stepIndex;
  }

  function showBranch(anchor: Element, control: ActionButton) {
    const version = branchVersion;
    const id = findActiveConversationId(doc);
    if (!id) {
      toast('无法识别当前会话。', 'branch', 'error');
      return;
    }
    void branchOperation(id, () => resolveAnchor(anchor, id), control).then(
      () => {
        if (branchEnabled() && version === branchVersion)
          toast('已创建分支会话。', 'branch', 'success');
      },
      (error: unknown) => {
        if (branchEnabled() && version === branchVersion)
          toast(errorMessage(error), 'branch', 'error');
      },
    );
  }

  function removeDraft(draft: Pick<Draft, 'conversationId' | 'stepIndex'>) {
    const saved = drafts.get(draft.conversationId);
    if (saved?.stepIndex === draft.stepIndex) drafts.delete(draft.conversationId);
    draftWriter?.remove(editDraftKey(draft));
    ++lookupVersion;
  }

  function deleteOlderEditDrafts(draft: Draft, writer: NonNullable<typeof draftWriter>) {
    const { conversationId, stepIndex } = draft;
    latestEdits.set(conversationId, draft);
    if (drafts.get(conversationId)?.stepIndex !== stepIndex) drafts.delete(conversationId);
    const prefix = `edit:${conversationId}:`;
    const currentKey = editDraftKey(draft);
    void context?.bridge
      .call('drafts:list', { prefix })
      .then((entries) => {
        if (latestEdits.get(conversationId) !== draft || draftWriter !== writer) return;
        latestEdits.delete(conversationId);
        for (const { key } of entries)
          if (key.startsWith(prefix) && key !== currentKey) writer.remove(key);
      })
      .catch(() => {});
  }

  function loadDraft(conversationId: string | null) {
    if (!draftWriter || lookupConversation === conversationId) return;
    lookupConversation = conversationId;
    const version = ++lookupVersion;
    if (!conversationId || drafts.has(conversationId)) return;
    const prefix = `edit:${conversationId}:`;
    void context?.bridge
      .call('drafts:list', { prefix })
      .then((entries) => {
        if (
          !draftWriter ||
          lookupVersion !== version ||
          findActiveConversationId(doc) !== conversationId ||
          drafts.has(conversationId)
        )
          return;
        const draft = entries
          .filter(({ key }) => key.startsWith(prefix) && isDraftKey(key))
          .sort((a, b) => b.updatedAt - a.updatedAt)[0];
        if (!draft) return;
        drafts.set(conversationId, {
          conversationId,
          stepIndex: Number(draft.key.slice(prefix.length)),
          text: draft.text,
          ...(draft.reverted !== undefined ? { reverted: draft.reverted } : {}),
        });
        syncDraft(conversationId);
      })
      .catch(() => {});
  }

  function closeEditor() {
    if (!editor) return;
    const { source, box, events, wrappers } = editor;
    editor = undefined;
    events.abort();
    if (source) {
      source.content.hidden = source.wasHidden;
      restoreAttribute(source.content, 'hidden', source.hiddenAttribute);
      restoreAttribute(source.content, EDIT_HIDDEN, source.editHiddenAttribute);
    }
    for (const { element, attribute } of wrappers)
      restoreAttribute(element, EDITING_BUBBLE, attribute);
    box.remove();
  }

  function clearBanner() {
    bannerEvents?.abort();
    bannerEvents = undefined;
    bannerDraft = undefined;
    banner?.remove();
    banner = undefined;
  }

  function composerPlacement() {
    const composer = doc.querySelector(chat.composer);
    return composer?.parentElement
      ? { parent: composer.parentElement, before: composer }
      : { parent: findComposerTelemetryAnchor(doc), before: null };
  }

  function showEditor(
    draft: Draft,
    placement: { parent: Element; before: Node | null },
    source?: Edit['source'],
  ) {
    draftWriter?.flush();
    closeEditor();
    clearBanner();
    ++lookupVersion;
    const events = new AbortController();
    const { signal } = events;
    const box = doc.createElement('div');
    box.setAttribute('data-aether-ui', 'edit-inline');
    box.className = 'aether-ui';
    if (!source) box.setAttribute('data-recovery', '');
    const field = doc.createElement('textarea');
    field.setAttribute('aria-label', '编辑消息');
    field.setAttribute('data-aether-ui', '');
    field.value = draft.text;
    const mentions =
      context &&
      attachEditMentionMenu(doc, field, {
        bridge: context.bridge,
        conversationId: draft.conversationId,
        signal,
        chosen: (draft.chosenMentions ??= new Set()),
      });
    const error = createFieldError(doc);
    function autoResize() {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
    }
    let composing = false;
    let captured = false;
    function captureDraft(immediate = false) {
      if (!draftWriter) return;
      const saved = drafts.get(draft.conversationId);
      if (!field.value.trim()) {
        removeDraft(draft);
        return;
      }
      if (saved?.stepIndex === draft.stepIndex) {
        saved.text = field.value;
        if (mentions) saved.chosenMentions = mentions.chosen;
      }
      if (source && !captured && isDraftText(field.value)) {
        captured = true;
        deleteOlderEditDrafts(draft, draftWriter);
      }
      draftWriter.capture(editDraftKey(draft), field.value, immediate, draft.reverted);
    }
    field.addEventListener(
      'compositionstart',
      () => {
        composing = true;
        draftWriter?.cancel();
      },
      { signal },
    );
    field.addEventListener(
      'compositionend',
      () => {
        composing = false;
        captureDraft(true);
      },
      { signal },
    );
    field.addEventListener(
      'input',
      (event) => {
        autoResize();
        error.setMessage();
        field.removeAttribute('aria-invalid');
        if (!composing && !(event as InputEvent).isComposing) captureDraft();
      },
      { signal },
    );

    const controls = doc.createElement('div');
    controls.setAttribute('data-aether-ui', '');
    controls.className = 'aether-edit-controls';
    const submit = button('发送', () => void submitEdit(), signal, 'ghost');
    function cancelEditor() {
      if (editing) return;
      if (draftWriter) removeDraft(draft);
      closeEditor();
      scheduleSync();
    }
    const cancel = button('取消', cancelEditor, signal);
    controls.append(cancel.element, submit.element);
    field.addEventListener(
      'keydown',
      (event) => {
        if (event.isComposing || composing || event.keyCode === 229) return;
        if (mentions?.handleKeydown(event)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancelEditor();
        } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          event.stopPropagation();
          void submitEdit();
        }
      },
      { signal },
    );
    box.append(field, error.element, controls);
    const wrappers: Edit['wrappers'] = [];
    if (source) {
      for (
        let element: Element | null = placement.parent;
        element;
        element = element.parentElement
      ) {
        const isAnchor = element === source.anchor;
        if (!isAnchor || element.matches(chat.userBubble)) {
          wrappers.push({ element, attribute: element.getAttribute(EDITING_BUBBLE) });
          element.setAttribute(EDITING_BUBBLE, '');
        }
        if (isAnchor) break;
      }
    }
    editor = {
      conversationId: draft.conversationId,
      stepIndex: draft.stepIndex,
      box,
      field,
      error,
      submit,
      cancel,
      wrappers,
      payload: draft.payload ?? { text: '', items: [], media: [], commentOverrides: undefined },
      recovery: !source,
      events,
      mentions,
      ...(source ? { source } : {}),
    };
    if (source) {
      source.content.hidden = true;
      source.content.setAttribute(EDIT_HIDDEN, '');
    }
    placement.parent.insertBefore(box, placement.before);
    updateActionAvailability();
    field.focus({ preventScroll: !!source });
    autoResize();
    const win = doc.defaultView;
    const resizeFrame = win?.requestAnimationFrame?.(() => {
      if (!signal.aborted) autoResize();
    });
    if (resizeFrame !== undefined)
      signal.addEventListener('abort', () => win?.cancelAnimationFrame?.(resizeFrame), {
        once: true,
      });
  }

  function openEdit(anchor: Element) {
    if (!editEnabled() || editing || !anchor.isConnected) return;
    if (isConversationStreaming(doc)) {
      toast('会话正在生成回复或运行工具，请稍后编辑。', 'edit', 'warning');
      return;
    }
    const conversationId = findActiveConversationId(doc);
    const stepIndex = getUserStepIndex(anchor);
    const content = getUserMessageContent(anchor);
    if (!conversationId || stepIndex === null || !content?.parentElement) {
      toast('无法识别该消息的可编辑内容或步骤。', 'edit', 'error');
      return;
    }
    if (editor?.source?.anchor === anchor) {
      editor.field.focus();
      return;
    }
    locating?.events.abort();
    const failure = showSourceEditor(anchor, content, { conversationId, stepIndex });
    if (failure) toast(failure, 'edit', 'error');
  }

  function showSourceEditor(
    anchor: Element,
    content: HTMLElement,
    scope: Pick<Draft, 'conversationId' | 'stepIndex'>,
    recoveredText?: string,
  ) {
    if (!content.parentElement) return '该消息已不在当前会话中。';
    const payload = readUserMessagePayload(anchor, content);
    // A host version with unfamiliar attachment props must not discard visible attachments.
    if (
      !hasUserMessageAttachments(payload) &&
      anchor.querySelector(
        "[data-testid='user-message-attachment'], [data-testid='attachment-chip'], [data-testid='user-message-media']",
      )
    ) {
      return '无法读取该消息的附件，已保留原消息。';
    }
    showEditor(
      { ...scope, text: recoveredText ?? payload.text, payload },
      { parent: content.parentElement, before: content.nextSibling },
      {
        anchor,
        content,
        stepIndex: scope.stepIndex,
        wasHidden: content.hidden,
        hiddenAttribute: content.getAttribute('hidden'),
        editHiddenAttribute: content.getAttribute(EDIT_HIDDEN),
      },
    );
  }

  async function submitEdit() {
    const current = editor;
    if (!current || !editEnabled() || editing || branching) return;
    const { conversationId, payload, source, stepIndex } = current;
    const text = normalizeComposerText(current.field.value);
    const items = replaceUserMessageText(payload.items, text);
    if (!text.trim() && !hasUserMessageAttachments({ ...payload, items })) {
      current.error.setMessage('请输入消息内容或保留附件。');
      current.field.setAttribute('aria-invalid', 'true');
      current.field.focus();
      return;
    }
    if (isConversationStreaming(doc)) {
      current.error.setMessage('会话正在生成回复或运行工具，请稍后发送。');
      return;
    }
    if (
      findActiveConversationId(doc) !== conversationId ||
      (source &&
        (!source.content.isConnected || getUserStepIndex(source.anchor) !== source.stepIndex))
    ) {
      closeEditor();
      toast('该消息已不在当前会话中。', 'edit', 'error');
      return;
    }
    const services = findHostSessionServices(doc);
    const { revertToIndex, sendMessage } = services;
    const plainText = editedMessageText(payload.items, text);
    const chosenMentions = current.mentions?.chosen;
    const newTokens = extractComposerMentions(plainText, chosenMentions);
    const tokens = extractComposerMentions(text, chosenMentions);
    if ((source && !revertToIndex) || (!sendMessage && !tokens.length)) {
      current.error.setMessage('当前窗口未提供消息撤回或发送服务。');
      return;
    }
    const version = editVersion;
    editing = true;
    current.error.setMessage();
    current.field.removeAttribute('aria-invalid');
    current.submit.setLoading(true);
    current.field.readOnly = true;
    current.mentions?.close();
    updateActionAvailability();
    let reverted = current.recovery;
    const draft = {
      conversationId,
      stepIndex,
      payload,
      text,
      ...(chosenMentions ? { chosenMentions } : {}),
    };
    try {
      const parsed =
        newTokens.length && sendMessage
          ? await parseNewCommandItems(
              services,
              plainText,
              newTokens.map(({ raw }) => raw),
            ).catch(() => undefined)
          : undefined;
      const useComposer = tokens.length > 0 && (!sendMessage || (newTokens.length > 0 && !parsed));
      if (useComposer && hasUnrebuildableUserMessageAttachments(payload))
        throw new EditError('当前宿主无法在保留原有附件或结构化条目的同时解析新命令。');
      const active = () =>
        editEnabled() &&
        version === editVersion &&
        findActiveConversationId(doc) === conversationId;
      if (!active() || (source && !source.anchor.isConnected))
        throw new EditError('会话或消息已切换，已保留修改。');
      if (source) {
        await revertToIndex?.(conversationId, source.stepIndex - 1, { conversationOnly: true });
        reverted = true;
      }
      if (!active()) throw new EditError('会话已切换，已保留修改。');
      if (useComposer) {
        await submitThroughComposer(
          doc,
          text,
          tokens,
          active,
          chosenMentions,
          findHostSessionServices(doc).submitComposer,
        );
      } else {
        await sendMessage?.({
          type: 1,
          cascadeId: conversationId,
          items: parsed ? replaceUserMessageText([...payload.items, ...parsed], text) : items,
          media: payload.media,
          resend: 'edit',
          commentOverrides: payload.commentOverrides,
        });
      }
      removeDraft(draft);
      if (editor === current) closeEditor();
      if (editEnabled() && version === editVersion) toast('已重发消息。', 'edit', 'success');
    } catch (error) {
      if (editEnabled() && version === editVersion) {
        const failure =
          error instanceof EditError
            ? error.message
            : reverted
              ? '消息重发失败，已保留修改。'
              : '无法撤回原消息，已保留修改。';
        if (reverted) {
          drafts.set(conversationId, { ...draft, failure, reverted: true });
          draftWriter?.capture(editDraftKey(draft), draft.text, true, true);
        }
        if (editor === current) {
          if (reverted && !current.recovery) closeEditor();
          else current.error.setMessage(failure);
        }
      }
    } finally {
      editing = false;
      current.submit.setLoading(false);
      current.field.readOnly = false;
      sync();
    }
  }

  function findDraftSource(draft: Draft, anchors: Element[]) {
    const anchor = anchors.find((node) => getUserStepIndex(node) === draft.stepIndex);
    const content = anchor && getUserMessageContent(anchor);
    if (anchor && content?.parentElement) return { anchor, content };
  }

  async function locateAndRestoreDraft(draft: Draft, manual = false) {
    const events = new AbortController();
    const { signal } = events;
    const lookup = { draft, events };
    locating = lookup;
    clearBanner();
    const version = lookupVersion;
    const inScope = () =>
      editEnabled() &&
      drafts.get(draft.conversationId) === draft &&
      findActiveConversationId(doc) === draft.conversationId;
    const canLocate = () =>
      !signal.aborted &&
      inScope() &&
      lookupVersion === version &&
      !editor &&
      !editing &&
      !isConversationStreaming(doc);
    for (const type of ['wheel', 'touchstart', 'pointerdown'])
      doc.addEventListener(type, () => events.abort(), { capture: true, passive: true, signal });
    let failure: string | undefined;
    function pause(ms: number) {
      return new Promise<void>((resolve) => {
        const timer = setTimeout(finish, ms);
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        }
        if (signal.aborted) finish();
        else signal.addEventListener('abort', finish, { once: true });
      });
    }
    try {
      let anchors = findUserStepAnchors(doc);
      for (let attempt = 0; canLocate() && !anchors.length && attempt < 12; attempt++) {
        await pause(50);
        anchors = findUserStepAnchors(doc);
      }
      if (!canLocate()) return;
      let source = findDraftSource(draft, anchors);
      let container = findConversationScrollContainer(doc);
      if (!source && !container) {
        await pause(50);
        if (!canLocate()) return;
        anchors = findUserStepAnchors(doc);
        source = findDraftSource(draft, anchors);
        container = findConversationScrollContainer(doc);
      }
      let direction = -1;
      for (let step = 0; canLocate() && !source && container?.isConnected && step < 30; step++) {
        const bounds = container.getBoundingClientRect();
        const visible = anchors.filter((anchor) => {
          const rect = anchor.getBoundingClientRect();
          return rect.bottom > bounds.top && rect.top < bounds.bottom;
        });
        const indices = (visible.length ? visible : anchors)
          .map(getUserStepIndex)
          .filter((index) => index !== null);
        const nextDirection = !indices.length
          ? direction
          : draft.stepIndex < Math.min(...indices)
            ? -1
            : draft.stepIndex > Math.max(...indices)
              ? 1
              : direction;
        const top = container.scrollTop;
        const height = container.clientHeight;
        const distance = nextDirection > 0 ? height * 0.5 : Math.max(height * 0.85, 420);
        direction = nextDirection;
        container.scrollTop = Math.max(
          0,
          Math.min(top + direction * distance, container.scrollHeight - height),
        );
        await pause(48);
        if (!canLocate()) return;
        anchors = findUserStepAnchors(doc);
        source = findDraftSource(draft, anchors);
        if (container.scrollTop === top) break;
      }
      if (!canLocate()) return;
      if (source) {
        failure = showSourceEditor(source.anchor, source.content, draft, draft.text);
        if (!failure) {
          attemptedDrafts.delete(draft);
          const restored = editor as Edit | undefined;
          if (!restored) return;
          function center(checkVisibility = false) {
            if (signal.aborted || !inScope() || editor !== restored || !restored?.box.isConnected)
              return;
            const box = restored.box.getBoundingClientRect();
            const target = box.height ? restored.box : source?.anchor;
            if (!container?.isConnected) {
              if (!checkVisibility)
                target?.scrollIntoView?.({ behavior: 'instant', block: 'center' });
              return;
            }
            const rect = target?.getBoundingClientRect();
            if (!rect) return;
            const top = container.getBoundingClientRect().top + container.clientTop;
            const middle = (rect.top + rect.bottom) / 2;
            const bottom = top + container.clientHeight;
            const visible =
              rect.height > container.clientHeight
                ? middle >= top && middle <= bottom
                : rect.top >= top && rect.bottom <= bottom;
            if (!checkVisibility || !visible)
              container.scrollTop += middle - (top + container.clientHeight / 2);
          }
          center();
          toast('已定位并恢复上次原位编辑草稿', 'edit', 'info');
          restored.events.signal.addEventListener('abort', () => events.abort(), {
            once: true,
            signal,
          });
          await pause(48);
          center(true);
          await pause(72);
          center(true);
          return;
        }
      }
      if (manual) {
        const placement = composerPlacement();
        if (placement.parent) {
          showEditor(draft, { parent: placement.parent, before: placement.before });
          editor?.error.setMessage(failure);
        }
      }
    } catch {
      failure = '无法定位原消息，已保留修改。';
    } finally {
      if (locating === lookup) locating = undefined;
      events.abort();
      if (
        inScope() &&
        lookupVersion === version &&
        !editor &&
        !editing &&
        !isConversationStreaming(doc)
      ) {
        if (failure) draft.failure = failure;
        attemptedDrafts.add(draft);
        syncDraft(draft.conversationId);
      }
    }
  }

  function syncDraft(conversationId: string | null) {
    const draft = conversationId && drafts.get(conversationId);
    if (!draft || editor) {
      clearBanner();
      return;
    }
    if (locating?.draft === draft) return;
    if (!draft.reverted && !editing && !attemptedDrafts.has(draft)) {
      if (isConversationStreaming(doc)) {
        clearBanner();
        return;
      }
      void locateAndRestoreDraft(draft);
      return;
    }
    const { parent, before } = composerPlacement();
    if (!parent) {
      clearBanner();
      return;
    }
    if (bannerDraft !== draft || !banner) {
      clearBanner();
      bannerEvents = new AbortController();
      const { signal } = bannerEvents;
      bannerDraft = draft;
      const error = createFieldError(doc);
      error.setMessage(draft.failure);
      const restore = button(
        '恢复编辑',
        () => {
          if (editing || !editEnabled() || findActiveConversationId(doc) !== draft.conversationId)
            return;
          if (isConversationStreaming(doc)) {
            error.setMessage('会话正在生成回复或运行工具，请稍后恢复。');
            return;
          }
          if (!draft.reverted) {
            void locateAndRestoreDraft(draft, true);
            return;
          }
          const placement = composerPlacement();
          if (!placement.parent) return;
          clearBanner();
          showEditor(draft, { parent: placement.parent, before: placement.before });
        },
        signal,
        'primary',
      );
      const discard = button(
        '丢弃',
        () => {
          removeDraft(draft);
          clearBanner();
        },
        signal,
      );
      banner = doc.createElement('div');
      banner.className = 'aether-ui';
      const label = doc.createElement('p');
      label.className = 'aether-edit-draft-label';
      label.textContent = '已保留未发送的编辑草稿';
      const controls = doc.createElement('div');
      controls.setAttribute('data-aether-ui', '');
      controls.className = 'aether-edit-controls';
      label.setAttribute('data-aether-ui', '');
      controls.append(restore.element, discard.element);
      banner.append(label, error.element, controls);
      banner.setAttribute('data-aether-ui', 'edit-draft-banner');
    }
    if (banner.parentNode !== parent || banner.nextSibling !== before)
      parent.insertBefore(banner, before);
  }

  function scheduleSync() {
    if (!syncTimer)
      syncTimer = setTimeout(() => {
        syncTimer = undefined;
        sync();
      }, SYNC_DELAY);
  }

  function sync() {
    if (syncing) return;
    syncing = true;
    try {
      const branch = branchEnabled();
      const edit = editEnabled();
      const conversationId = branch || edit ? findActiveConversationId(doc) : null;
      if (locating && (!edit || locating.draft.conversationId !== conversationId))
        locating.events.abort();
      if (
        editor &&
        (editor.conversationId !== conversationId ||
          !editor.box.isConnected ||
          (editor.source &&
            (!editor.source.content.isConnected ||
              !editor.source.anchor.contains(editor.source.content))))
      ) {
        draftWriter?.flush();
        closeEditor();
      }
      syncButtons(
        branchButtons,
        branch && conversationId ? branchAnchors() : [],
        'branch',
        (anchor) => {
          const toolbar = findResponseToolbar(anchor);
          if (toolbar && hasNativeBranchAction(toolbar.parent)) return null;
          return (
            toolbar ?? {
              parent: anchor,
              before:
                Array.from(anchor.children).find((child) =>
                  child.matches('[data-aether-ui="turn-metrics"]'),
                ) ?? null,
            }
          );
        },
        showBranch,
      );
      syncButtons(
        editButtons,
        edit && conversationId ? findUserStepAnchors(doc) : [],
        'edit',
        (anchor) => ({
          parent:
            anchor.querySelector(chat.userMessageActions) ??
            anchor.querySelector(chat.revertButton)?.parentElement ??
            anchor,
          before: null,
        }),
        openEdit,
      );
      if (edit) {
        loadDraft(conversationId);
        syncDraft(conversationId);
      }
      updateActionAvailability();
    } finally {
      observer?.takeRecords();
      syncing = false;
    }
  }

  function configure(next?: RendererState) {
    const hadBranch = branchEnabled();
    const hadEdit = editEnabled();
    state = next;
    if (editEnabled() && state?.config.workflow.draftPersistence && context) {
      if (!draftWriter) {
        draftWriter = createDraftWriter(context.bridge);
        draftEvents = new AbortController();
        const { signal } = draftEvents;
        for (const type of ['pagehide', 'beforeunload'])
          doc.defaultView?.addEventListener(type, draftWriter.flush, { signal });
        doc.defaultView?.addEventListener(
          DRAFTS_CLEAR_EVENT,
          () => {
            draftWriter?.cancel();
            latestEdits.clear();
            locating?.events.abort();
            ++lookupVersion;
            for (const [id, draft] of drafts) if (!draft.payload) drafts.delete(id);
            sync();
          },
          { signal },
        );
      }
    } else if (draftWriter) {
      draftWriter.cancel();
      latestEdits.clear();
      locating?.events.abort();
      draftWriter = undefined;
      draftEvents?.abort();
      draftEvents = undefined;
      lookupConversation = undefined;
      ++lookupVersion;
      for (const [id, draft] of drafts) if (!draft.payload) drafts.delete(id);
    }
    if (hadBranch && !branchEnabled()) ++branchVersion;
    if (hadEdit && !editEnabled()) {
      ++editVersion;
      closeEditor();
      drafts.clear();
      clearBanner();
    }
    if ((toastKind === 'branch' && !branchEnabled()) || (toastKind === 'edit' && !editEnabled()))
      destroyToasts();

    if ((branchEnabled() || editEnabled()) && doc.documentElement) {
      if (!style) {
        style = doc.createElement('style');
        style.setAttribute('data-aether-ui', 'session-actions-style');
        style.textContent = styles;
        const head = doc.head ?? doc.documentElement;
        ensureUiKitStyle(doc);
        head.append(style);
        const Observer = (doc.defaultView as (Window & typeof globalThis) | null)?.MutationObserver;
        if (Observer) {
          observer = new Observer((mutations) => {
            if (mutations.some(relevantMutation)) scheduleSync();
          });
          observer.observe(doc.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeOldValue: true,
            characterData: true,
            attributeFilter: [...new Set([...sessionAnchorAttributes, ...responseLabelAttributes])],
          });
        }
        doc.defaultView?.addEventListener('popstate', scheduleSync);
        doc.defaultView?.addEventListener('hashchange', scheduleSync);
      }
    } else {
      destroyToasts();
      observer?.disconnect();
      observer = undefined;
      if (style) {
        style.remove();
        style = undefined;
        if (
          !doc.querySelector(
            'style[data-aether-ui="telemetry-styles"], style[data-aether-ui="settings-trigger-style"], style[data-aether-ui="partition-styles"], .aether-toast-stack',
          )
        )
          doc.querySelector(uiStyleSelector)?.remove();
      }
      clearTimeout(syncTimer);
      syncTimer = undefined;
      doc.defaultView?.removeEventListener('popstate', scheduleSync);
      doc.defaultView?.removeEventListener('hashchange', scheduleSync);
    }
    sync();
  }

  return {
    mount(next, ctx) {
      context = ctx;
      configure(next);
    },
    update: configure,
    unmount() {
      configure();
      context = undefined;
    },
    forkSession(conversationId, stepIndex) {
      return branchOperation(conversationId, () => Promise.resolve(stepIndex));
    },
  };
}
