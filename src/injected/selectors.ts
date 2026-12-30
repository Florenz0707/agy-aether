import { isModelStatusBadge, normalizeEffort, type NativeOption } from '../shared/model-picker.ts';

import type { ActivityPhase } from '../shared/effects.ts';
import {
  normalizeConversationMessageText,
  type ConversationSearchHit,
} from '../shared/conversation-search.ts';
import { isRecord, type MentionSuggestion } from '../shared/protocol.ts';
import { isConversationId, isSafePartitionKey } from '../shared/telemetry.ts';

export const chat = {
  response: "[data-testid='agent-response']",
  markdown: '[data-markdown-root]',
  userStep: "[data-testid='user-input-step']",
  userBubble: "[data-testid='user-message-bubble']",
  userMessage: "[data-testid='user-message']",
  userMessageContent: "[data-testid='user-message-content']",
  userMessageActions: "[data-testid='user-message-actions']",
  revertButton: "[data-testid='revert-button']",
  inputCancelButton: "[data-testid='input-cancel-button']",
  statusLoadingSpinner: "[data-testid='status-loading-spinner']",
  conversation: "[data-testid='conversation-view']",
  composer: "[data-testid='agent-input-box']",
  workedFor: "[data-testid='worked-for-collapsible']",
  toolGroup: "[data-testid='tool-group-collapsible']",
  systemToolbar: "[data-testid='cascade-system-message-toolbar']",
};

export const readingProtected = '.xterm, .monaco-editor, [data-aether-ui]';
export const readingResponse = `${chat.response}, ${chat.markdown}, [data-testid='planner-response-text'], .post-body, .post-md`;
export const readingCodeContainer = "pre, [data-testid*='code-block' i], .code-block, .shiki";
export const readingDiffContainer =
  "[data-testid*='diff' i], .diff-view, .diff-table, [data-diff-view]";
export const readingDiffAdded =
  ".diff-added, .diff-line-add, .addition, [data-line-type='add' i], [data-line-type='added' i], [data-line-type='addition' i], [data-diff-line='add' i], [data-diff-line='added' i], [data-diff-line='addition' i]";
export const readingDiffRemoved =
  ".diff-removed, .diff-line-del, .deletion, [data-line-type='del' i], [data-line-type='delete' i], [data-line-type='removed' i], [data-line-type='deletion' i], [data-diff-line='del' i], [data-diff-line='removed' i], [data-diff-line='deletion' i]";
export const readingDiffContext =
  ".diff-context, .diff-line-context, .context-line, [data-line-type='context' i], [data-line-type='unchanged' i], [data-line-type='normal' i], [data-diff-line='context' i], [data-diff-line='unchanged' i]";
export const readingDiffRow = `tr, [role='row'], [data-diff-line], [data-line-type], [data-testid*='diff-line' i], .diff-line, .diff-row, ${readingDiffAdded}, ${readingDiffRemoved}, ${readingDiffContext}`;
export const readingDiffHeader =
  "thead, [role='columnheader'], [data-hunk-header], .diff-header, .diff-hunk-header, .hunk-header, [data-testid*='header' i], [data-line-type='hunk' i], [data-line-type='header' i], [data-diff-line='hunk' i], [data-diff-line='header' i]";
export const readingDiffLineNumber =
  ".line-number, .line-num, .diff-line-num, .diff-line-number, [data-line-number], [data-testid*='line-number' i]";
export const readingEditingBubble = '[data-aether-editing-bubble]';
export const readingInlineEditor = "[data-aether-ui='edit-inline']";

export const responseControlSelector = 'button, [role="button"]';
export const responseToolbarSelector = [
  '[role="toolbar"]',
  '[data-testid="response-actions"]',
  '[data-testid="message-actions"]',
  '.response-actions',
  '.message-actions',
].join(', ');
export const responseLabelAttributes = [
  'aria-label',
  'aria-describedby',
  'title',
  'data-tooltip',
  'data-tooltip-content',
  'data-testid',
  'role',
  'class',
  'style',
  'data-lucide',
  'data-icon',
];
const responseBoundary = [chat.response, chat.userStep, chat.composer].join(', ');
const responseCodeBlock = 'pre, code, [data-testid="code-block"], .code-block, .monaco-editor';

function responseLabels(button: Element) {
  if (button.closest(`[data-aether-ui], ${responseCodeBlock}`)) return;
  const descriptions = button.getAttribute('aria-describedby')?.trim().split(/\s+/) ?? [];
  const values = [
    button.getAttribute('aria-label'),
    button.getAttribute('title'),
    button.getAttribute('data-tooltip'),
    button.getAttribute('data-tooltip-content'),
    button.getAttribute('data-testid'),
    button.getAttribute('data-lucide'),
    button.getAttribute('data-icon'),
    button.textContent,
    ...descriptions.map((id) => button.ownerDocument.getElementById(id)?.textContent),
  ];
  for (const icon of button.querySelectorAll('svg, [data-lucide], [data-icon]')) {
    values.push(
      icon.getAttribute('class'),
      icon.getAttribute('data-lucide'),
      icon.getAttribute('data-icon'),
      icon.getAttribute('aria-label'),
      icon.querySelector('title')?.textContent,
    );
  }
  return values.map(
    (value) =>
      value
        ?.trim()
        .toLowerCase()
        .replace(/[\s_]+/g, '-') ?? '',
  );
}

function isBranchLabel(label: string) {
  return /分支|\b(?:branch(?:ing)?|fork(?:ing)?)\b/.test(label);
}

export function hasNativeBranchAction(toolbar: Element) {
  return Array.from(toolbar.querySelectorAll(responseControlSelector)).some((button) =>
    responseLabels(button)?.some(isBranchLabel),
  );
}

type ResponseAction = 'copy' | 'like' | 'dislike' | 'branch';

function responseAction(button: Element): ResponseAction | undefined {
  for (const label of responseLabels(button) ?? []) {
    if (
      /不喜欢|不佳的回复|差评|踩|差回复|无帮助|不满意|\b(?:thumbs?-down|dislike|downvote|not-helpful|negative-feedback|bad)\b/.test(
        label,
      )
    )
      return 'dislike';
    if (
      /喜欢|优质回复|好评|赞|好回复|有帮助|满意|\b(?:thumbs?-up|like|upvote|helpful|positive-feedback|good)\b/.test(
        label,
      )
    )
      return 'like';
    if (/复制|\b(?:copy|lucide-check)\b/.test(label)) return 'copy';
    if (isBranchLabel(label)) return 'branch';
  }
}

function scopeBoundary(element: Element) {
  return element.matches(responseBoundary) || !!element.querySelector(responseBoundary);
}

function responseScopes(anchor: Element) {
  const scopes = [anchor];
  for (let node = anchor.nextSibling; node; node = node.nextSibling) {
    if (node.nodeType !== 1) continue;
    const sibling = node as Element;
    if (scopeBoundary(sibling)) break;
    if (!sibling.closest('[data-aether-ui]')) scopes.push(sibling);
  }
  return scopes;
}

function isVerticalToolbar(element: Element, style?: CSSStyleDeclaration) {
  return (
    style?.flexDirection?.startsWith('column') || element.matches('.flex-col, .flex-col-reverse')
  );
}

export function findResponseToolbar(anchor: Element) {
  let placement: { parent: Element; before: Node | null } = { parent: anchor, before: null };
  let bestScore = 0;
  for (const scope of responseScopes(anchor)) {
    const candidates = new Map<Element, { actions: Set<ResponseAction>; last: Element }>();
    for (const button of scope.querySelectorAll(responseControlSelector)) {
      const boundary = button.closest(responseBoundary);
      if (boundary && boundary !== anchor) continue;
      const action = responseAction(button);
      if (!action) continue;
      for (let child: Element = button; child !== scope;) {
        const parent = child.parentElement;
        if (!parent) break;
        const entry = candidates.get(parent) ?? { actions: new Set(), last: child };
        entry.actions.add(action);
        entry.last = child;
        candidates.set(parent, entry);
        if (
          parent.matches(responseToolbarSelector) &&
          !isVerticalToolbar(parent, parent.ownerDocument.defaultView?.getComputedStyle?.(parent))
        )
          break;
        child = parent;
      }
    }
    for (const [parent, { actions, last }] of candidates) {
      const style = parent.ownerDocument.defaultView?.getComputedStyle?.(parent);
      if (isVerticalToolbar(parent, style)) continue;
      const toolbar = parent.matches(responseToolbarSelector);
      const horizontal = style?.display?.includes('flex') || parent.matches('.flex, .inline-flex');
      if (!toolbar && actions.size === 1 && actions.has('branch')) continue;
      if (!toolbar && !horizontal && (actions.size < 2 || parent === anchor)) continue;
      const score = 4 * actions.size + (horizontal ? 2 : 0) + (toolbar ? 1 : 0);
      if (score > bestScore || (score === bestScore && placement.parent.contains(parent))) {
        let tail = last;
        for (let next = tail.nextSibling; next; next = next.nextSibling) {
          if (next.nodeType !== 1) continue;
          const sibling = next as Element;
          if (sibling.closest('[data-aether-ui]')) continue;
          if (
            sibling.matches(responseControlSelector) ||
            sibling.querySelector(responseControlSelector)
          ) {
            tail = sibling;
            continue;
          }
          break;
        }
        bestScore = score;
        placement = { parent, before: tail.nextSibling };
      }
    }
  }
  return bestScore > 0 ? placement : null;
}

export function isHorizontalFlex(element: Element) {
  const style = element.ownerDocument.defaultView?.getComputedStyle?.(element);
  return (
    !isVerticalToolbar(element, style) &&
    (style?.display === 'flex' ||
      style?.display === 'inline-flex' ||
      element.matches('.flex, .inline-flex'))
  );
}

export function findResponseToolbarRow(anchor: Element, toolbarParent: Element) {
  const { body, documentElement } = anchor.ownerDocument;
  let row: Element | null = null;
  for (let element: Element | null = toolbarParent; element; element = element.parentElement) {
    if (
      element === anchor ||
      element === body ||
      element === documentElement ||
      scopeBoundary(element) ||
      element.matches(chat.markdown) ||
      element.querySelector(chat.markdown)
    )
      break;
    if (isHorizontalFlex(element)) row = element;
  }
  return row;
}

export function isResponseArea(target: Element) {
  const boundary = target.closest(responseBoundary);
  if (boundary) return boundary.matches(chat.response);
  for (let element: Element | null = target; element; element = element.parentElement) {
    for (let node = element.previousSibling; node; node = node.previousSibling) {
      if (node.nodeType !== 1) continue;
      const sibling = node as Element;
      if (scopeBoundary(sibling)) return sibling.matches(chat.response);
    }
  }
  return false;
}

export const codeSelector = ':is(pre, code, kbd, samp, .font-mono, .code-block, .monaco-editor)';
export const codeTextSelector = `${codeSelector}, ${codeSelector} *`;
const protectedClasses = ['xterm', 'google-symbols', 'codicon'];
const i18nContentClasses = ['monaco-editor', 'code-block', 'swarm-title'];
const i18nReplyClasses = ['post-body', 'post-md'];
const symbolClass = 'material-symbols';
export const protectedRoots = [
  ...protectedClasses.map((name) => `.${name}`),
  `[class*='${symbolClass}']`,
];

export const i18nReplyRoots = [
  chat.markdown,
  "[data-testid='planner-response-text']",
  ...i18nReplyClasses.map((name) => `.${name}`),
].join(', ');
export const i18nReplyMenuRoots = [
  "[data-testid='context-menu-popup']",
  "[data-testid='context-menu-submenu-popup']",
].join(', ');
export const i18nProtectedRoots = [
  chat.userBubble,
  chat.userMessageContent,
  '[data-aether-ui]',
  'pre',
  'code',
  'kbd',
  'samp',
  'script',
  'style',
  'noscript',
  'svg',
  'textarea',
  "[contenteditable]:not([contenteditable='false' i])",
  ...i18nContentClasses.map((name) => `.${name}`),
  ...protectedRoots,
].join(', ');

const menuRoles = [
  "[role='menu']",
  "[role='menuitem']",
  "[role='menuitemradio']",
  "[role='menuitemcheckbox']",
];
const radixMenuRoots = [
  '[data-radix-menu-content]',
  '[data-radix-dropdown-menu-content]',
  '[data-radix-context-menu-content]',
  '[data-radix-dropdown-menu-sub-content]',
  '[data-radix-context-menu-sub-content]',
  '[data-radix-menu-sub-content]',
  '[data-radix-popover-content]',
];
export const sidebarActionMenus = [menuRoles[0], "[role='menubar']", ...radixMenuRoots].join(', ');
const menuItems = [
  ...menuRoles.slice(1),
  '[data-radix-collection-item]',
  "[data-slot*='menu-item']:not([data-slot*='shortcut'])",
  "[data-slot*='sub-trigger']:not([data-slot*='shortcut'])",
  "[data-slot='menubar-item']",
  "[data-slot='menubar-sub-trigger']",
];
export const sidebarActionItems = menuItems.join(', ');
const floatingMenus = [
  '[data-radix-popper-content-wrapper]',
  '[data-floating-ui-portal]',
  "[role='dialog']",
  '[popover]',
  '[data-menu-content]',
  '[data-popover-content]',
];
const slottedMenus = [
  "[data-slot='dropdown-menu-content']",
  "[data-slot='context-menu-content']",
  "[data-slot='dropdown-menu-sub-content']",
  "[data-slot='context-menu-sub-content']",
  "[data-slot='popover-content']",
  "[data-slot='menubar-content']",
  "[data-slot='menubar-sub-content']",
];
const actionButton = "button, [role='button']";
const clickableMenuItem = 'li, a[href], div[tabindex], div[onclick], div.cursor-pointer';
export const sidebarActionPopovers = [i18nReplyMenuRoots, ...slottedMenus, ...floatingMenus].join(
  ', ',
);
const menuRootSelector = `${sidebarActionMenus}, ${sidebarActionPopovers}`;
export const sidebarActionTriggers =
  "[aria-haspopup='menu'], [data-testid='project-header-actions'], [data-testid*='conversation-actions'], [data-testid*='conversation-row-actions'], [data-testid*='more-actions'], [data-testid*='more-options']";
const menuContext = [
  menuRootSelector,
  sidebarActionItems,
  "[role='listbox']",
  "[role='tooltip']",
  'label',
];
const controlContext = [
  ...menuContext,
  "[role='combobox']",
  "[role='tab']",
  "[role='radio']",
  actionButton,
];
const menuSelector = menuContext.join(', ');
const controlSelector = controlContext.join(', ');
const menuLabels = new Set(
  [
    'Project',
    'File',
    'Repo',
    'Hide',
    'Move Up',
    'Move Down',
    'Resolve',
    'Keep Open',
    'Subtitle',
    'Subtitles',
  ].map((label) => label.toLowerCase()),
);
const controlLabels = new Set(
  [
    'Narrow',
    'Wide',
    'Fill',
    'Find',
    'Skip',
    'Create',
    'Ready',
    'Unknown',
    'Preview',
    'Send',
    'Fork',
    'Folders',
    'Download',
    'Dismiss',
    'Decline',
    'Comment',
    'Comments',
    'Connectors',
    'Voices',
    'Show Less',
    'Uncommitted',
    'Branch',
    'Inbox',
    'Resolved',
    'Standalone',
    'Themes',
  ].map((label) => label.toLowerCase()),
);
export function isI18nLabelInScope(element: Element, label: string) {
  const text = label
    .trim()
    .replace(/(?:\.{3}|…)$/, '')
    .trimEnd()
    .toLowerCase();
  if (isSidebarProjectTitle(element)) return false;
  if (menuLabels.has(text)) return element.closest(menuSelector) !== null;
  if (controlLabels.has(text)) return element.closest(controlSelector) !== null;
  return true;
}

const sidebarStatusRows = "[data-testid='conversation-row-sidebar']";
const conversationRows = `${sidebarStatusRows}, [data-testid='conversation-row-history']`;
const conversationActions = [
  menuRootSelector,
  sidebarActionItems,
  "[role='tooltip']",
  "[aria-haspopup='menu']",
  "[data-testid*='actions']",
  actionButton,
].join(', ');
const conversationTitle = "[data-testid*='conversation-title']";
const projectTitle =
  "[data-project-label], [data-testid='project-name'], [data-testid='workspace-name']";

export function isI18nConversationTitle(element: Element) {
  const action = element.closest(conversationActions);
  const title = element.closest(conversationTitle);
  if (title) return !action || action === title || !title.contains(action);
  const link = element.closest('a[href]');
  const row = link?.getAttribute('href')?.startsWith('/c/')
    ? link
    : element.closest(conversationRows);
  if (!row) return false;
  return !action || action === row || !row.contains(action);
}

export function i18nSidebarAction(element: Element): Element | null {
  const explicit = element.closest(`${sidebarActionItems}, ${actionButton}, [role='tooltip']`);
  const menu = element.closest(menuRootSelector);
  let action = explicit && (!menu || menu.contains(explicit)) ? explicit : null;
  if (menu && !action) {
    for (let item: Element | null = element; item && item !== menu; item = item.parentElement) {
      if (
        item.matches(clickableMenuItem) ||
        (item.matches('div') && typeof (item as HTMLElement).onclick === 'function')
      ) {
        action = item;
        break;
      }
    }
  }
  if (!action || isI18nConversationTitle(element) || isSidebarProjectTitle(element)) return null;
  const context = action.closest(
    `${menuSelector}, ${conversationRows}, ${projectItemSelector}, ${projectTitle}`,
  );
  const conversation = action.closest('a[href]')?.getAttribute('href')?.startsWith('/c/');
  return context || conversation ? action : null;
}

const automationEmptyState = "[data-testid='sidecar-list-empty']";
const deleteProjectButton = "[data-testid='delete-project-button']";

export function i18nSplitLabel(element: Element): string | undefined {
  if (element.matches(deleteProjectButton)) return 'Delete Project';
  if (!element.matches('p') || !element.parentElement?.matches(automationEmptyState))
    return undefined;
  for (let sibling = element.previousSibling; sibling; sibling = sibling.previousSibling) {
    if (sibling.nodeType === 1) return undefined;
  }
  return 'No automations yet';
}

export function isI18nSplitLabelBranch(element: Element) {
  return element.matches(automationEmptyState) || i18nSplitLabel(element) !== undefined;
}

const i18nCodeClass = new RegExp(
  `(?:^|[ \\t\\n\\f\\r])(?:${[...i18nContentClasses, ...protectedClasses].join('|')})(?=$|[ \\t\\n\\f\\r])|${symbolClass}`,
);
const i18nReplyClass = new RegExp(
  `(?:^|[ \\t\\n\\f\\r])(?:${i18nReplyClasses.join('|')})(?=$|[ \\t\\n\\f\\r])`,
);

export function changesI18nClassProtection(before: string | null, after: string | null) {
  const shortcutClass = /(?:font-mono|shortcut|keybinding)/;
  return (
    i18nCodeClass.test(before ?? '') !== i18nCodeClass.test(after ?? '') ||
    i18nReplyClass.test(before ?? '') !== i18nReplyClass.test(after ?? '') ||
    shortcutClass.test(before ?? '') !== shortcutClass.test(after ?? '')
  );
}
export const protectedSelectors = protectedRoots.flatMap((root) => [root, `${root} *`]);

// Exclude protected roots and their descendants directly without expensive universal :has() scans.
export const protectInheritedStyles = protectedSelectors
  .map((selector) => `:not(${selector})`)
  .join('');

const titlebars = [
  "[data-testid='titlebar']",
  '[role="banner"][aria-label="Title bar" i]',
  '.titlebar',
];
const titlebarActions = [
  "[data-testid='titlebar-actions']",
  '[role="toolbar"][aria-label="Window actions" i]',
];

function findAnchor(root: Pick<ParentNode, 'querySelector'>, candidates: readonly string[]) {
  for (const selector of candidates) {
    const element = root.querySelector(selector);
    if (element) return element;
  }
  return null;
}

export function findTitlebar(root: Pick<ParentNode, 'querySelector'> = document) {
  return findAnchor(root, titlebars);
}

type TitlebarViewport = Partial<Pick<Document, 'defaultView' | 'querySelectorAll'>>;

export function* visibleTitlebarButtons(
  root: TitlebarViewport,
  inRegion: (rect: DOMRect, viewportWidth: number) => boolean,
) {
  const win = root.defaultView;
  if (!win || !(win.innerWidth > 0) || !root.querySelectorAll) return;
  for (const button of root.querySelectorAll(
    "button, [role='button'], input[type='button'], input[type='submit']",
  )) {
    const rect = button.getBoundingClientRect?.();
    if (!rect || !inRegion(rect, win.innerWidth)) continue;
    if (button.closest("[data-aether-ui], [hidden], [aria-hidden='true']")) continue;
    const style = win.getComputedStyle?.(button);
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.opacity === '0')
      continue;
    if (button.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false)
      continue;
    yield { button, rect };
  }
}

export function findTitlebarActions(
  root: Pick<ParentNode, 'querySelector'> & TitlebarViewport = document,
) {
  const explicit =
    findAnchor(root, titlebarActions) ?? findTitlebar(root)?.querySelector('.titlebar-right');
  if (explicit) return explicit;
  const win = root.defaultView;
  if (!win?.getComputedStyle) return null;
  const controls = visibleTitlebarButtons(
    root,
    (rect, width) =>
      rect.top >= 0 &&
      rect.bottom <= 60 &&
      rect.height >= 16 &&
      rect.height <= 48 &&
      rect.width >= 16 &&
      rect.right >= width - 260,
  );
  for (const { button } of [...controls].sort((a, b) => b.rect.right - a.rect.right)) {
    for (let parent = button.parentElement; parent; parent = parent.parentElement) {
      const rect = parent.getBoundingClientRect();
      if (rect.height > 60 || rect.width >= win.innerWidth * 0.75) continue;
      const { display, flexDirection } = win.getComputedStyle(parent);
      if ((display === 'flex' || display === 'inline-flex') && !flexDirection?.startsWith('column'))
        return parent;
    }
  }
  return null;
}

const composerToolbars = [
  "[data-testid='agent-input-toolbar']",
  "[data-testid='composer-toolbar']",
];
const composerTelemetry = ["[data-testid='composer-telemetry-anchor']", ...composerToolbars];
const composerCard = '.surface-composer-card';
const modelSelectorTrigger = "[data-testid='model-selector-trigger']";
const conversationAttributes = ['data-conversation-id', 'data-cascade-id', 'data-trajectory-id'];
const conversationIdSelector = conversationAttributes.map((name) => `[${name}]`).join(', ');
const workspaceAttributes = ['data-workspace-path', 'data-workspace-uri'];
const activeConversation = "[data-testid='active-conversation']";
export const conversationScopeAttributes = [...conversationAttributes, ...workspaceAttributes];
export const conversationScopeSelector = [
  chat.conversation,
  activeConversation,
  conversationIdSelector,
  ...workspaceAttributes.map((name) => `[${name}]`),
].join(', ');
const responseStepAttributes = ['data-step-index', 'data-step_index', 'data-response-step-index'];
const responseTurnAttributes = ['data-turn-index', 'data-turn_index'];
const conversationQueryKeys = [
  'conversationId',
  'conversation_id',
  'cascadeId',
  'cascade_id',
  'trajectoryId',
];
const conversationPath =
  /((?:^|\/)(?:c|conversation|conversations|cascade)\/)([^/?#]+)(?=$|[/?#])/i;
export const telemetryAnchorSelector = [
  ...composerTelemetry,
  modelSelectorTrigger,
  composerCard,
  chat.composer,
  chat.response,
  chat.conversation,
  conversationIdSelector,
].join(', ');
export const telemetryAnchorAttributes = [
  'data-testid',
  'aria-current',
  'aria-selected',
  'contenteditable',
  ...conversationAttributes,
  ...responseStepAttributes,
  ...responseTurnAttributes,
  'data-streaming',
  'data-status',
  'aria-busy',
  'hidden',
  'aria-hidden',
];

export function findComposerTelemetryPlacement(
  root: Document,
): { parent: Element; before: Node | null } | null {
  const toolbar = findAnchor(root, composerTelemetry);
  if (toolbar) return { parent: toolbar, before: null };

  const triggers = Array.from(root.querySelectorAll(modelSelectorTrigger));
  let model = triggers.find((trigger) => trigger.closest(composerCard)) ?? triggers[0];
  if (model) {
    const win = root.defaultView;
    if (typeof win?.getComputedStyle === 'function') {
      while (
        model.parentElement &&
        !win.getComputedStyle(model.parentElement).display.includes('flex')
      )
        model = model.parentElement;
    }
    if (model.parentElement) return { parent: model.parentElement, before: model.nextSibling };
  }

  const composer = root.querySelector(chat.composer);
  const parent = composer?.matches(
    "input, textarea, [contenteditable]:not([contenteditable='false' i])",
  )
    ? composer.parentElement
    : composer;
  return parent ? { parent, before: null } : null;
}

export function findComposerTelemetryAnchor(root: Document): Element | null {
  return findComposerTelemetryPlacement(root)?.parent ?? null;
}

const composerPermission =
  /本地权限|始终询问|每次询问|安全模式|\b(?:permissions?|always ask|ask every time|safe mode)\b/i;
const composerExecutionMode =
  /自动|规划|快速|问答|审查|\b(?:planning|fast|auto(?:matic)?|ask|review)\b/i;
const composerVoiceOrSend = /语音|听写|发送|\b(?:send|voice|dictat(?:e|ion)|microphone)\b/i;

export function findComposerWorkerPlacement(
  root: Document,
): { parent: Element; before: Node | null } | null {
  const telemetry = findComposerTelemetryPlacement(root);
  const explicit = findAnchor(root, composerToolbars);
  const toolbar =
    explicit?.closest(composerCard) ??
    explicit ??
    root.querySelector(composerCard) ??
    telemetry?.parent;
  if (!toolbar) return telemetry;

  const controls = Array.from(toolbar.querySelectorAll(responseControlSelector)).filter(
    (button) =>
      !button.closest("[data-aether-ui], [hidden], [aria-hidden='true']") &&
      button.checkVisibility?.({ visibilityProperty: true }) !== false,
  );
  const model = controls.findLastIndex((button) => button.matches(modelSelectorTrigger));
  const rightControls = controls.slice(model + 1);
  const labels = (button: Element) => [
    button.textContent ?? '',
    button.getAttribute('aria-label') ?? '',
  ];
  const permission =
    rightControls.findLast((button) =>
      labels(button).some((label) => composerPermission.test(label)),
    ) ??
    rightControls.findLast((button) =>
      labels(button).some((label) => composerExecutionMode.test(label)),
    );
  if (permission?.parentElement) return { parent: permission.parentElement, before: permission };

  const action = rightControls.findLast((button) =>
    [
      ...labels(button),
      button.getAttribute('data-testid') ?? '',
      button.getAttribute('title') ?? '',
    ].some((label) => composerVoiceOrSend.test(label)),
  );
  if (!action?.parentElement) return telemetry;
  let group = action;
  while (
    group.parentElement &&
    group.parentElement !== toolbar &&
    !group.parentElement.contains(controls[model] ?? telemetry?.parent ?? null)
  )
    group = group.parentElement;
  let first = rightControls.find((button) => group.contains(button)) ?? action;
  while (first !== group && first.parentElement && first.parentElement !== group)
    first = first.parentElement;
  return first.parentElement ? { parent: first.parentElement, before: first } : telemetry;
}

const thinkingContent = [
  "[data-testid='thinking-block']",
  "[data-testid='thinking-placeholder']",
  "[data-testid='thinking-indicator']",
  "[data-testid='reasoning-block']",
  "[data-status='thinking']",
  "[data-testid='status-loading-spinner']",
  "[data-testid='streaming-indicator']",
].join(', ');
const streamingResponse = "[data-streaming='true'], [data-status='streaming'], [aria-busy='true']";

function hasResponseContent(node: Element): boolean {
  if (node.matches(`[data-aether-ui], [hidden], [aria-hidden='true'], ${thinkingContent}`))
    return false;
  if (node.childNodes.length === 0) {
    return !!node.textContent?.trim() || node.matches('img, video, audio, canvas');
  }
  return Array.from(node.childNodes).some((child) =>
    child.nodeType === 1
      ? hasResponseContent(child as Element)
      : child.nodeType === 3 && !!child.textContent?.trim(),
  );
}

export function isStreamingOrThinkingPlaceholder(node: Element): boolean {
  if (node.matches(thinkingContent)) return true;
  return (
    !hasResponseContent(node) &&
    (node.matches(streamingResponse) ||
      Array.from(node.querySelectorAll(`${streamingResponse}, ${thinkingContent}`)).some(
        (marker) => !marker.closest('[data-aether-ui]'),
      ))
  );
}

export function findAssistantResponseAnchors(root: Document): Element[] {
  const conversation = root.querySelector(chat.conversation);
  return Array.from((conversation ?? root).querySelectorAll(chat.response)).filter(
    (node) =>
      !node.closest("[data-aether-ui], [hidden], [aria-hidden='true']") &&
      !node.parentElement?.closest(chat.response) &&
      !isStreamingOrThinkingPlaceholder(node),
  );
}

function indexAttribute(node: Element, names: string[]) {
  for (const name of names) {
    const raw = node.getAttribute(name);
    if (raw && /^\d+$/.test(raw)) {
      const value = Number(raw);
      if (Number.isSafeInteger(value)) return value;
    }
  }
  return null;
}

export function getResponseStepIndex(node: Element): number | null {
  return indexAttribute(node, responseStepAttributes);
}

export function getResponseTurnIndex(node: Element): number | null {
  return indexAttribute(node, responseTurnAttributes);
}

function conversationId(node: Element | null) {
  for (const name of conversationAttributes) {
    const value = node?.getAttribute(name);
    if (isConversationId(value)) return value;
  }
  return null;
}

export function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

export function reactFiber(element: Element | null, prefix: string) {
  if (!element) return;
  const key = Object.getOwnPropertyNames(element).find((name) => name.startsWith(prefix));
  return key ? (element as unknown as Record<string, unknown>)[key] : undefined;
}

const MAX_FIBERS = 6000;

function searchConversationFibers<T>(
  root: Document,
  inspect: (fiber: Record<string, unknown>) => T | undefined,
): T | null {
  const view = root.querySelector(chat.conversation);
  const container = root.querySelector('#root');
  const composer = root.querySelector(`${chat.composer}, [aria-label="Message input"]`);
  const visited = new Set<unknown>();
  const trees: unknown[] = [];
  for (const node of [
    composer,
    view,
    view?.firstElementChild ?? null,
    container,
    container?.firstElementChild ?? null,
    root.body,
  ]) {
    const tree = reactFiber(node, '__reactContainer$');
    if (tree) trees.push(field(field(tree, 'stateNode'), 'current') ?? tree);
    for (
      let fiber = reactFiber(node, '__reactFiber$');
      isRecord(fiber) && !visited.has(fiber) && visited.size < MAX_FIBERS;
      fiber = fiber.return
    ) {
      visited.add(fiber);
      const id = inspect(fiber);
      if (id !== undefined) return id;
      if (!fiber.return) trees.push(field(fiber.stateNode, 'current') ?? fiber);
    }
  }

  const walked = new Set<unknown>();
  let head = 0;
  while (head < trees.length && walked.size + visited.size < MAX_FIBERS) {
    const fiber = trees[head++];
    if (!isRecord(fiber) || walked.has(fiber)) continue;
    walked.add(fiber);
    const id = visited.has(fiber) ? undefined : inspect(fiber);
    if (id !== undefined) return id;
    if (fiber.sibling) trees.push(fiber.sibling);
    if (fiber.child) trees.push(fiber.child);
  }
  return null;
}

function fiberSources(fiber: Record<string, unknown>) {
  const props = fiber.memoizedProps;
  const state = fiber.memoizedState;
  return [props, field(props, 'value'), state, field(state, 'memoizedState')];
}

function fiberConversationId(root: Document) {
  return searchConversationFibers(root, (fiber) => {
    for (const source of fiberSources(fiber)) {
      const cascadeContext = field(source, 'cascadeContext');
      const id = [
        field(field(source, 'overview'), 'cascadeId'),
        field(cascadeContext, 'cascadeId'),
        field(field(cascadeContext, 'state'), 'conversationId'),
        field(source, 'effectiveCascadeId'),
      ].find(isConversationId);
      if (id) return id;
    }
  });
}

export function findActiveConversationId(root: Document): string | null {
  const href = root.defaultView?.location?.href;
  const url = href ? URL.parse(href) : null;
  if (url) {
    const hashQuery = new URLSearchParams(url.hash.split('?')[1]);
    const fromUrl = [
      conversationPath.exec(url.pathname)?.[2],
      conversationPath.exec(url.hash.slice(1))?.[2],
      ...conversationQueryKeys.flatMap((name) => [url.searchParams.get(name), hashQuery.get(name)]),
    ].find(isConversationId);
    if (fromUrl) return fromUrl;
  }
  const view = root.querySelector(chat.conversation);
  const current = ["[aria-current='page']", "[aria-current='true']", "[aria-selected='true']"];
  const selected = conversationId(
    root.querySelector(
      current
        .flatMap((flag) => conversationAttributes.map((name) => `${flag}[${name}]`))
        .join(', '),
    ),
  );
  return (
    conversationId(view?.closest(conversationIdSelector) ?? null) ??
    conversationId(root.documentElement) ??
    conversationId(root.body) ??
    conversationId(view?.querySelector(conversationIdSelector) ?? null) ??
    conversationId(root.querySelector(activeConversation)) ??
    selected ??
    fiberConversationId(root)
  );
}

function absoluteWorkspacePath(value: unknown): string | undefined {
  if (isRecord(value)) value = value.fsPath ?? (value.scheme === 'file' ? value.path : null);
  if (typeof value !== 'string' || value.length > 4096) return;
  if (/^file:\/\//i.test(value)) {
    const url = URL.parse(value);
    if (!url || url.hostname || url.search || url.hash) return;
    try {
      value = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, '');
    } catch {
      return;
    }
  }
  if (
    typeof value === 'string' &&
    !/[\0\r\n]/.test(value) &&
    /^(?:\/(?!\/)|[a-z]:[/\\])/i.test(value)
  )
    return value;
}

export function findActiveWorkspacePath(root: Document): string | null {
  const href = root.defaultView?.location?.href;
  const url = href ? URL.parse(href) : null;
  const project = absoluteWorkspacePath(url?.searchParams.get('project'));
  if (project) return project;

  const selector = workspaceAttributes.map((name) => `[${name}]`).join(', ');
  const active = [
    root.querySelector(chat.conversation),
    ...root.querySelectorAll(
      `${activeConversation}, [aria-current='page'], [aria-current='true'], [aria-selected='true']`,
    ),
  ];
  for (const node of active) {
    if (!node || node.closest("[data-aether-ui], [hidden], [aria-hidden='true']")) continue;
    for (const element of [node, node.closest(selector), node.querySelector(selector)]) {
      for (const name of workspaceAttributes) {
        const path = absoluteWorkspacePath(element?.getAttribute(name));
        if (path) return path;
      }
    }
  }

  return searchConversationFibers(root, (fiber) => {
    for (const source of fiberSources(fiber)) {
      const context = field(source, 'cascadeContext');
      const state = field(context, 'state');
      for (const owner of [source, context, state]) {
        for (const entry of [
          owner,
          field(owner, 'overview'),
          field(owner, 'workspace'),
          field(owner, 'project'),
        ]) {
          for (const value of [
            ...['workspacePath', 'workspaceUri', 'projectPath', 'rootPath', 'cwd'].map((key) =>
              field(entry, key),
            ),
            field(field(entry, 'repository'), 'rootUri'),
          ]) {
            const path = absoluteWorkspacePath(value);
            if (path) return path;
          }
        }
      }
    }
  });
}

const userMessages = [chat.userStep, chat.userMessage, chat.userBubble].join(', ');
const streamingSelectors = [
  chat.inputCancelButton,
  chat.statusLoadingSpinner,
  "[data-testid='tool-running-indicator']",
  "[data-testid='tool-status-running']",
  "[data-streaming='true']",
  "[data-tool-running='true']",
].join(', ');
export const conversationStreamingSelector = `${streamingSelectors}, ${chat.conversation}[aria-busy='true'], ${chat.response}[aria-busy='true']`;
export const sessionAnchorSelector = [
  chat.response,
  userMessages,
  chat.userMessageContent,
  chat.userMessageActions,
  chat.revertButton,
  chat.composer,
  chat.conversation,
  streamingSelectors,
  conversationIdSelector,
].join(', ');
export const sessionAnchorAttributes = [
  ...telemetryAnchorAttributes,
  'data-user-step-index',
  'data-streaming',
  'data-tool-running',
  'aria-busy',
  'aria-hidden',
  'hidden',
  'data-pending',
  'data-status',
];

export function isCurrentAssistantReply(root: Document, anchor: Element) {
  const view = root.querySelector(chat.conversation) ?? root;
  const messages = Array.from(view.querySelectorAll(`${chat.response}, ${userMessages}`));
  return messages.indexOf(anchor) > messages.findLastIndex((node) => node.matches(userMessages));
}

export function findUserStepAnchors(root: Document): Element[] {
  const view = root.querySelector(chat.conversation) ?? root;
  return Array.from(view.querySelectorAll(userMessages)).filter(
    (node) =>
      !node.closest("[data-aether-ui], [data-pending='true'], [data-status='sending']") &&
      (node.matches(chat.userStep) ||
        (!node.querySelector(chat.userStep) && !node.parentElement?.closest(userMessages))),
  );
}

const nativeOutlineSelector = [
  '[data-testid*="outline" i]',
  '[data-testid*="minimap" i]',
  '[data-testid*="turn-nav" i]',
  '[data-testid*="jump-to-turn" i]',
  'nav[aria-label*="turn" i]',
  'nav[aria-label*="轮次" i]',
].join(', ');
const outlineExcluded = [
  readingProtected,
  readingResponse,
  userMessages,
  chat.userMessageContent,
  chat.composer,
  ...composerTelemetry,
  '.surface-composer',
  composerCard,
  chat.userMessageActions,
  chat.systemToolbar,
  responseToolbarSelector,
  '[hidden], [aria-hidden="true"], [contenteditable="true"], form, header, [role="menubar"], [role="tablist"]',
].join(', ');
const outlineAction =
  /\b(?:copy|thumbs?|like|dislike|branch|fork|send|stop|cancel|edit|revert|retry|regenerate|approve|reject|settings|menu|attach|close|more|expand|collapse)\b|复制|喜欢|分支|发送|停止|取消|编辑|重试|设置/;

export function findNativeTurnOutline(
  doc: Document,
  view: Element,
): { container: Element; buttons: HTMLButtonElement[] } | null {
  if (view.ownerDocument !== doc || view.closest(outlineExcluded)) return null;
  const scope = view.parentElement ?? view;
  const belongsToView = (element: Element) => {
    const conversation = element.closest(chat.conversation);
    return !element.closest(outlineExcluded) && (!conversation || conversation === view);
  };
  const buttonsIn = (container: Element) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(belongsToView);
  const topFirst = (a: HTMLButtonElement, b: HTMLButtonElement) =>
    a.getBoundingClientRect().top - b.getBoundingClientRect().top;
  const explicit = [
    ...view.querySelectorAll(nativeOutlineSelector),
    ...Array.from(scope.querySelectorAll(nativeOutlineSelector)).filter(
      (element) => !view.contains(element) && !element.contains(view),
    ),
  ];
  for (const container of explicit) {
    if (
      !belongsToView(container) ||
      container.querySelector(
        `${chat.conversation}, ${userMessages}, ${chat.response}, ${chat.composer}`,
      )
    )
      continue;
    const buttons = buttonsIn(container);
    if (buttons.length) return { container, buttons: buttons.sort(topFirst) };
  }

  const viewport = view.getBoundingClientRect();
  const visited = new Set<Element>();
  for (const button of buttonsIn(scope)) {
    for (
      let container = button.parentElement;
      container && container !== scope && !visited.has(container) && !container.contains(view);
      container = container.parentElement
    ) {
      visited.add(container);
      const rect = container.getBoundingClientRect();
      const edge = Math.min(
        Math.abs(rect.left - viewport.left),
        Math.abs(rect.right - viewport.right),
      );
      if (
        rect.width <= 0 ||
        rect.width > 48 ||
        edge > 40 ||
        rect.bottom <= viewport.top ||
        rect.top >= viewport.bottom
      )
        continue;
      if (container.querySelector(outlineExcluded)) continue;
      const buttons = buttonsIn(container).sort(topFirst);
      if (buttons.length < 2) continue;
      let previous: DOMRect | undefined;
      if (
        buttons.every((item) => {
          const bounds = item.getBoundingClientRect();
          const aligned =
            !previous ||
            (bounds.top >= previous.bottom - 1 &&
              bounds.top > previous.top &&
              Math.abs(bounds.left + bounds.right - previous.left - previous.right) <= 16);
          previous = bounds;
          return (
            aligned &&
            bounds.width > 0 &&
            bounds.width <= 36 &&
            bounds.height > 0 &&
            bounds.height <= 32 &&
            (item.innerText || '').trim().length <= 8 &&
            !responseLabels(item)?.some((label) => outlineAction.test(label))
          );
        })
      )
        return { container, buttons };
    }
  }
  return null;
}

export function findConversationScrollContainer(root: Document): HTMLElement | null {
  const conversation = root.querySelector(chat.conversation);
  if (!conversation) return null;
  const view = conversation;
  const messages = `${userMessages}, ${chat.response}`;
  function scrollable(value: unknown): value is HTMLElement {
    const node = value as HTMLElement | null;
    return (
      !!node &&
      node.nodeType === 1 &&
      node.isConnected &&
      node.clientHeight > 0 &&
      node.scrollHeight > node.clientHeight + 4 &&
      (node.contains(view) || (view.contains(node) && !!node.querySelector(messages)))
    );
  }
  const visited = new Set<Element>();
  for (const message of Array.from(view.querySelectorAll(messages)).reverse()) {
    for (let node = message.parentElement; node && !visited.has(node); node = node.parentElement) {
      visited.add(node);
      if (
        scrollable(node) &&
        /^(auto|scroll|overlay)$/.test(
          root.defaultView?.getComputedStyle?.(node).overflowY ?? node.style.overflowY,
        )
      )
        return node;
    }
  }
  return searchConversationFibers(root, (fiber) => {
    const states = fiberSources(fiber);
    for (
      let hook = fiber.memoizedState, index = 0;
      isRecord(hook) && index < 80;
      hook = hook.next, index++
    )
      states.push(hook.memoizedState);
    for (const state of states) {
      const candidates = isRecord(state) ? [state, ...Object.values(state)] : [state];
      for (const value of candidates) {
        const instance = field(value, 'current') ?? value;
        const options = field(instance, 'options');
        const owner = typeof field(options, 'getScrollElement') === 'function' ? options : instance;
        const get = field(owner, 'getScrollElement');
        if (typeof get !== 'function') continue;
        try {
          const node: unknown = get.call(owner);
          if (scrollable(node)) return node;
        } catch {
          // The virtualizer's ref can be unavailable during mount.
        }
      }
    }
  });
}

export function getUserMessageContent(node: Element) {
  const content = node.querySelector<HTMLElement>(chat.userMessageContent);
  if (content) return content;
  const bubble = node.matches(chat.userBubble)
    ? (node as HTMLElement)
    : node.querySelector<HTMLElement>(chat.userBubble);
  return bubble?.querySelector<HTMLElement>(chat.markdown) ?? null;
}

const hiddenSearchContent = '[data-aether-ui], [hidden], [aria-hidden="true"], .sr-only';
export const ignoredSearchContent = [
  hiddenSearchContent,
  'script, style, svg',
  thinkingContent,
  responseControlSelector,
  responseToolbarSelector,
  chat.userMessageActions,
  chat.toolGroup,
].join(', ');
export const searchTextBlocks = 'div, p, br, li, blockquote, pre, tr, td, h1, h2, h3, h4, h5, h6';

export function readConversationMessageText(
  node: Element,
  role?: ConversationSearchHit['role'],
): string {
  if (node.closest(hiddenSearchContent)) return '';
  function read(element: Element): string {
    if (element.matches(ignoredSearchContent)) return '';
    if (!element.childNodes.length) return element.textContent ?? '';
    return Array.from(element.childNodes, (child) => {
      if (child.nodeType === 3) return (child as Text).data;
      if (child.nodeType !== 1) return '';
      const element = child as Element;
      const text = read(element);
      return (text || element.localName === 'br') && element.matches(searchTextBlocks)
        ? ` ${text} `
        : text;
    }).join('');
  }
  return normalizeConversationMessageText(read(node), role);
}

export function findConversationSearchMessages(
  root: Document,
  view: Element,
  userAnchors: readonly Element[],
) {
  const users = new Set(userAnchors);
  const assistants = new Set(findAssistantResponseAnchors(root));
  let turn = 0;
  return Array.from(view.querySelectorAll(`${userMessages}, ${chat.response}`)).flatMap<{
    anchor: Element;
    turn: number;
    role: ConversationSearchHit['role'];
    content: Element;
  }>((anchor) => {
    if (users.has(anchor)) {
      turn++;
      return [{ anchor, turn, role: '用户', content: getUserMessageContent(anchor) ?? anchor }];
    }
    return assistants.has(anchor) ? [{ anchor, turn, role: 'AI', content: anchor }] : [];
  });
}

export function isConversationStreaming(root: Document) {
  const nodes = root.querySelectorAll(conversationStreamingSelector);
  return Array.from(nodes).some(
    (node) => !node.closest("[hidden], [aria-hidden='true'], [data-aether-ui]"),
  );
}

function messageSources(node: Element) {
  const sources: unknown[] = [];
  const innerStep = node.matches(chat.userMessage) ? node.querySelector(chat.userStep) : null;
  const visited = new Set<unknown>();
  for (const start of innerStep ? [innerStep, node] : [node]) {
    sources.push(reactFiber(start, '__reactProps$'));
    for (
      let fiber = reactFiber(start, '__reactFiber$'), depth = 0;
      isRecord(fiber) && !visited.has(fiber) && depth < 32;
      fiber = fiber.return, depth++
    ) {
      const owner = fiber.stateNode as Element | undefined;
      if (owner?.nodeType === 1 && owner !== start) {
        if (owner.matches(chat.response)) break;
        if (owner.matches(userMessages) && !owner.contains(start)) break;
      }
      visited.add(fiber);
      sources.push(fiber.memoizedProps);
    }
  }
  return sources.flatMap((source) => {
    const step = field(source, 'step') ?? field(source, 'trajectoryStep');
    return [source, step, field(field(step, 'step'), 'value'), field(source, 'userStep')];
  });
}

function safeStepIndex(value: unknown): number | null {
  const index = typeof value === 'bigint' ? Number(value) : value;
  return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ? index : null;
}

function sourceTrajectoryStepIndex(step: unknown) {
  const info = field(field(step, 'metadata'), 'sourceTrajectoryStepInfo');
  return safeStepIndex(field(info, 'stepIndex'));
}

function stepIndexProp(source: unknown) {
  return safeStepIndex(field(source, 'stepIndex')) ?? safeStepIndex(field(source, 'step_index'));
}

function trajectoryLength(source: unknown) {
  return (
    safeStepIndex(field(source, 'trajectoryLength')) ??
    safeStepIndex(field(field(source, 'trajectorySlice'), 'totalStepsLength'))
  );
}

export function getAssistantStepIndex(node: Element) {
  const attribute = getResponseStepIndex(node);
  if (attribute !== null) return attribute;

  const sources = messageSources(node);
  const steps = sources
    .map((source) => field(field(source, 'container'), 'steps'))
    .find((value): value is unknown[] => Array.isArray(value) && value.length > 0);
  if (steps) {
    for (let index = steps.length - 1; index >= 0; index--) {
      const stepIndex = sourceTrajectoryStepIndex(steps[index]);
      if (stepIndex !== null) return stepIndex;
    }

    const lastStep = steps.at(-1);
    for (const source of sources) {
      const trajectory: unknown = field(source, 'trajectorySteps');
      if (!Array.isArray(trajectory) || lastStep === undefined) continue;
      const offset = trajectory.indexOf(lastStep);
      if (offset < 0) continue;
      const length =
        trajectoryLength(source) ?? sources.map(trajectoryLength).find((n) => n !== null);
      if (length != null && length >= trajectory.length) return length - trajectory.length + offset;
    }
  }
  return sources.map(stepIndexProp).find((index) => index !== null) ?? null;
}

export function resolveAssistantResponseStepIndex(node: Element): number | null {
  return getResponseStepIndex(node) ?? getAssistantStepIndex(node);
}

function userStepIndexFromFiber(node: Element) {
  const sources = messageSources(node);
  for (const source of sources) {
    const index = safeStepIndex(field(source, 'userStepIndex'));
    if (index !== null) return index;
  }
  for (const source of sources) {
    const index = sourceTrajectoryStepIndex(source) ?? stepIndexProp(source);
    if (index !== null) return index;
  }
  return null;
}

export function getUserStepIndex(node: Element) {
  const names = ['data-user-step-index', ...responseStepAttributes];
  const revert = node.querySelector(chat.revertButton);
  const enclosingMessage = node.parentElement?.closest(chat.userMessage);
  const message = node.querySelector(userMessages);
  for (const candidate of [node, enclosingMessage, message, revert]) {
    if (!candidate) continue;
    const index = indexAttribute(candidate, names) ?? userStepIndexFromFiber(candidate);
    if (index !== null) return index;
  }
  return null;
}

export interface UserMessagePayload {
  text: string;
  items: readonly unknown[];
  media: readonly unknown[];
  commentOverrides: unknown;
}

const messageItemKeys = [
  'skill',
  'workflow',
  'slashCommand',
  'command',
  'mention',
  'file',
  'codeContextItem',
  'directory',
  'item',
  'contextItem',
];

function itemPlaceholder(value: unknown, kind = '', depth = 0): string | undefined {
  if (depth > 6) return;
  const type = field(value, 'case') ?? field(value, 'type');
  const normalized = (typeof type === 'string' ? type : kind).replaceAll(/[-_]/g, '');
  for (const key of messageItemKeys) {
    const child = field(value, key);
    if (child === undefined) continue;
    const placeholder = itemPlaceholder(child, key, depth + 1);
    if (placeholder) return placeholder;
  }
  const inner = field(value, 'value');
  if (inner !== undefined) {
    const placeholder = itemPlaceholder(inner, normalized, depth + 1);
    if (placeholder) return placeholder;
  }
  const command =
    /^(?:userInput)?(?:skill|workflow|slashCommand|command)(?:Item|Reference|Invocation)?$/i.test(
      normalized,
    );
  const mention = /^(?:userInput)?mention(?:Item|Reference)?$/i.test(normalized);
  const file =
    /^(?:userInput)?(?:file|directory|codeContextItem|contextItem|item)(?:Item|Reference)?$/i.test(
      normalized,
    );
  if (!command && !mention && !file) return;
  if (!command) {
    for (const key of [
      'relativePath',
      'workspacePath',
      'filePath',
      'path',
      'absolutePath',
      'uri',
      'absoluteUri',
    ]) {
      const entry = field(value, key);
      const path = isRecord(entry) ? (field(entry, 'fsPath') ?? field(entry, 'path')) : entry;
      if (typeof path !== 'string') continue;
      const uriPath = /Uri$|^uri$/.test(key) ? (URL.parse(path)?.pathname ?? path) : path;
      const normalizedPath = uriPath.replaceAll('\\', '/').replace(/\/$/, '');
      const pathLabel = /^(?:\/|[\w]:\/)/.test(normalizedPath)
        ? normalizedPath.split('/').at(-1)
        : normalizedPath.replace(/^\.\//, '');
      if (pathLabel && /^[\p{L}\p{N}_./-]*[\p{L}\p{N}_-]$/u.test(pathLabel)) return '@' + pathLabel;
    }
  }
  if (/^(?:item|contextItem)$/i.test(normalized)) return;
  const commandUri = command && (field(value, 'workflowUri') ?? field(value, 'skillUri'));
  const commandFile =
    typeof commandUri === 'string'
      ? (URL.parse(commandUri)?.pathname ?? commandUri)
          .replaceAll('\\', '/')
          .split('/')
          .filter(Boolean)
          .at(-1)
      : undefined;
  const name = [
    value,
    ...['name', 'commandName', 'skillName', 'workflowName', 'displayName', 'label', 'id'].map(
      (key) => field(value, key),
    ),
    commandFile?.replace(/\.[^.]+$/, ''),
  ].find(
    (entry): entry is string =>
      typeof entry === 'string' &&
      (command
        ? /^[/@]?[\p{L}\p{N}][\p{L}\p{N}_-]*$/u
        : /^@?[\p{L}\p{N}_./-]*[\p{L}\p{N}_-]$/u
      ).test(entry),
  );
  if (name) return (command ? '/' : '@') + name.replace(/^[/@]/, '');
}

export function userMessageItemPlaceholder(item: unknown): string | undefined {
  return itemPlaceholder(field(item, 'chunk') ?? field(item, 'content')) ?? itemPlaceholder(item);
}

export interface ComposerMention {
  kind: 'slash' | 'mention';
  raw: string;
  query: string;
  start: number;
  end: number;
}

const mentionBoundary = /(?:^|(?<=[\s\p{Script=Han}([{“‘"'〈《「『【（，。！？；：、,!?;:]))/u
  .source;
const mentionEnd =
  /(?=$|[\s,!?;:()[\]{}"'“”‘’，。！？；：（）、【】《》〈〉「」『』]|\.(?=$|[^\p{L}\p{N}_./-]))/u
    .source;
const mentionAtCaret = new RegExp(
  mentionBoundary + /(?:\/[\p{L}\p{N}_-]*|@[\p{L}\p{N}_./-]*)$/u.source,
  'u',
);
const mentionBody = /\/[\p{L}\p{N}][\p{L}\p{N}_-]*|@[\p{L}\p{N}_./-]*[\p{L}\p{N}_-]/u.source;

function composerMentionPrefix(text: string, start: number) {
  const prefix = text
    .slice(0, start)
    .match(/[^\s,;!?()[\]{}"'“”‘’，。！？；：（）、【】《》〈〉「」『』]+$/u)?.[0];
  return !prefix || (!/[\\/@]/.test(prefix) && !/^(?:[a-z]|https?|file):$/i.test(prefix));
}

export function composerMentionAtCaret(text: string, end: number): ComposerMention | undefined {
  const match = mentionAtCaret.exec(text.slice(0, end));
  if (!match || !composerMentionPrefix(text, match.index)) return;
  const raw = match[0];
  const query = raw.slice(1);
  if (query.length > 256 || (raw.startsWith('@') && query.startsWith('/'))) return;
  return { kind: raw.startsWith('/') ? 'slash' : 'mention', raw, query, start: match.index, end };
}

export function extractComposerMentions(
  text: string,
  chosen?: ReadonlySet<string>,
): ComposerMention[] {
  // Keep a chosen path containing spaces or punctuation together when resending it.
  const literals = chosen?.size
    ? [...chosen]
        .sort((a, b) => b.length - a.length)
        .map((raw) => raw.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
    : [];
  const pattern = new RegExp(
    mentionBoundary + '(?:' + [...literals, mentionBody].join('|') + ')' + mentionEnd,
    'gu',
  );
  return Array.from(text.matchAll(pattern), (match): ComposerMention => ({
    kind: match[0].startsWith('/') ? 'slash' : 'mention',
    raw: match[0],
    query: match[0].slice(1),
    start: match.index,
    end: match.index + match[0].length,
  })).filter(({ start }) => composerMentionPrefix(text, start));
}

function messageTokens(text: string) {
  return extractComposerMentions(text).map(({ raw, start }) => ({ value: raw, index: start }));
}

export function extractSlashCommands(text: string): string[] {
  return [
    ...new Set(
      extractComposerMentions(text)
        .filter(({ kind }) => kind === 'slash')
        .map(({ raw }) => raw),
    ),
  ];
}

function removeMessageTokens(text: string, indices: ReadonlySet<number>) {
  for (const { value, index } of messageTokens(text).reverse()) {
    if (!indices.has(index)) continue;
    const end = index + value.length;
    const after = /[^\S\r\n]/.test(text.charAt(end)) ? end + 1 : end;
    const before = after === end && /[^\S\r\n]/.test(text.charAt(index - 1)) ? index - 1 : index;
    text = text.slice(0, before) + text.slice(after);
  }
  return text;
}

export function editedMessageText(items: readonly unknown[], text: string): string {
  const indices = new Set<number>();
  const tokens = messageTokens(text);
  for (const item of items) {
    const placeholder = userMessageItemPlaceholder(item);
    if (!placeholder) continue;
    const token = tokens.find(({ value, index }) => value === placeholder && !indices.has(index));
    if (token) indices.add(token.index);
  }
  return removeMessageTokens(text, indices);
}

function textItem(item: unknown): string | undefined {
  if (userMessageItemPlaceholder(item)) return;
  if (typeof item === 'string') return item;
  const text = field(item, 'text') ?? field(item, 'value');
  const type = field(item, 'type');
  if (typeof text === 'string' && (type === undefined || type === 1 || type === 'text'))
    return text;
  const content = field(item, 'chunk') ?? field(item, 'content');
  const value = field(content, 'value');
  if (field(content, 'case') === 'text' && typeof value === 'string') return value;
}

export function hasUserMessageAttachments({ items, media }: UserMessagePayload) {
  return media.length > 0 || items.some((item) => textItem(item) === undefined);
}

export function hasUnrebuildableUserMessageAttachments({
  items,
  media,
  commentOverrides,
}: UserMessagePayload) {
  return (
    media.length > 0 ||
    (Array.isArray(commentOverrides) ? commentOverrides.length > 0 : !!commentOverrides) ||
    items.some((item) => textItem(item) === undefined && !userMessageItemPlaceholder(item))
  );
}

export function replaceUserMessageText(items: readonly unknown[], text: string): unknown[] {
  const tokens = messageTokens(text).map(({ value }) => value);
  const retained = items.filter((item) => {
    const placeholder = userMessageItemPlaceholder(item);
    if (!placeholder) return true;
    const index = tokens.indexOf(placeholder);
    if (index === -1) return false;
    tokens.splice(index, 1);
    return true;
  });
  text = editedMessageText(retained, text);
  let replaced = false;
  const next = retained.flatMap((item) => {
    if (textItem(item) === undefined) return [item];
    if (replaced || !text.trim()) return [];
    replaced = true;
    if (typeof item === 'string') return [text];
    if (isRecord(item)) {
      if (typeof item.text === 'string') return [{ ...item, text }];
      if (typeof item.value === 'string') return [{ ...item, value: text }];
      if (isRecord(item.chunk)) return [{ ...item, chunk: { ...item.chunk, value: text } }];
      if (isRecord(item.content)) return [{ ...item, content: { ...item.content, value: text } }];
    }
    return [{ chunk: { case: 'text', value: text } }];
  });
  if (!replaced && text.trim()) next.unshift({ chunk: { case: 'text', value: text } });
  return next;
}

export function readUserMessagePayload(node: Element, content: Element): UserMessagePayload {
  let items: readonly unknown[] | undefined;
  let media: readonly unknown[] | undefined;
  let text: string | undefined;
  let commentOverrides: unknown;
  let stepComments: unknown;
  for (const source of [...messageSources(content), ...messageSources(node)]) {
    for (const candidate of [
      field(source, 'userInput'),
      field(source, 'userMessage'),
      field(source, 'message'),
      source,
    ]) {
      const input = field(candidate, 'items') ?? field(candidate, 'userInputItems');
      const attachments = field(candidate, 'media');
      const originalText =
        field(candidate, 'userResponse') ??
        field(candidate, 'text') ??
        field(candidate, 'userInput');
      if (
        Array.isArray(input) &&
        (!items?.length ||
          (!items.some((item) => textItem(item) === undefined) &&
            input.some((item) => textItem(item) === undefined)))
      )
        items = input;
      if (Array.isArray(attachments) && !media?.length) media = attachments;
      if (typeof originalText === 'string') text ??= originalText;
      if (commentOverrides === undefined) commentOverrides = field(candidate, 'commentOverrides');
      if (stepComments === undefined) {
        const artifactComments = field(candidate, 'artifactComments');
        const fileDiffComments = field(candidate, 'fileDiffComments');
        const fileComments = field(candidate, 'fileComments');
        if ([artifactComments, fileDiffComments, fileComments].some(Array.isArray)) {
          stepComments = {
            artifactComments: Array.isArray(artifactComments) ? artifactComments : [],
            fileDiffComments: Array.isArray(fileDiffComments) ? fileDiffComments : [],
            fileComments: Array.isArray(fileComments) ? fileComments : [],
          };
        }
      }
    }
  }
  const itemText = items?.map(textItem).filter((part) => part !== undefined);
  let editText = text ?? (itemText?.length ? itemText.join('') : (content.textContent ?? ''));
  const existing = messageTokens(editText).map(({ value }) => value);
  const prefix: string[] = [];
  for (const item of items ?? []) {
    const placeholder = userMessageItemPlaceholder(item);
    if (!placeholder) continue;
    const index = existing.indexOf(placeholder);
    if (index === -1) prefix.push(placeholder);
    else existing.splice(index, 1);
  }
  if (prefix.length) editText = [...prefix, editText].filter(Boolean).join(' ');
  return {
    text: editText,
    items: items ?? [],
    media: media ?? [],
    commentOverrides: commentOverrides === undefined ? stepComments : commentOverrides,
  };
}

type HostMethod = (...args: unknown[]) => unknown;
type ConversationNavigation = (conversationId: string, projectId: string | null) => unknown;

function hostMethod(owner: unknown, names: string[]): HostMethod | undefined {
  for (const name of names) {
    const candidate = field(owner, name);
    if (typeof candidate === 'function') return (...args) => Reflect.apply(candidate, owner, args);
  }
}

function tanStackNavigation(router: unknown): ConversationNavigation | undefined {
  const navigate = hostMethod(router, ['navigate']);
  if (
    navigate &&
    (field(router, 'routeTree') || typeof field(router, 'matchRoutes') === 'function')
  ) {
    return (conversationId, projectId) =>
      navigate({
        to: '/c/$conversationId',
        params: { conversationId },
        ...(projectId ? { search: { project: projectId } } : {}),
      });
  }
}

function hostCommandRegistry(owner: unknown) {
  const lookup = hostMethod(owner, ['getSlashCommand', 'getSkill', 'resolveSlashCommand']);
  const construct = hostMethod(owner, ['createSlashCommandItem', 'createSkillItem']);
  const registry =
    field(owner, 'slashCommands') ??
    field(owner, 'skills') ??
    field(owner, 'commands') ??
    field(owner, 'slashCommandRegistry') ??
    field(owner, 'skillRegistry') ??
    (Array.isArray(owner) || owner instanceof Map ? owner : undefined);
  if (!lookup && !registry && !construct) return;
  return async (commands: readonly string[]) => {
    const items: unknown[] = [];
    for (const command of commands) {
      const name = command.slice(1);
      const entry = lookup
        ? await lookup(name)
        : registry instanceof Map
          ? (registry.get(name) ?? registry.get(command))
          : Array.isArray(registry)
            ? registry.find((item) => {
                const label = field(item, 'name') ?? field(item, 'command') ?? field(item, 'id');
                return (
                  label === name ||
                  label === command ||
                  userMessageItemPlaceholder(item) === command
                );
              })
            : (field(registry, name) ?? field(registry, command));
      const create = hostMethod(entry, ['createItem', 'toUserInputItem']);
      const item = create
        ? await create()
        : construct
          ? await construct(name, entry)
          : (field(entry, 'userInputItem') ?? field(entry, 'item') ?? entry);
      if (userMessageItemPlaceholder(item) !== command) return;
      items.push(item);
    }
    return items;
  };
}

export function findHostSlashCommandSuggestions(root: Document, query: string) {
  const items = new Map<string, MentionSuggestion>();
  const seen = new Set<unknown>();
  const search = query.toLowerCase();
  searchConversationFibers(root, (fiber) => {
    for (const source of fiberSources(fiber)) {
      for (const context of [source, field(source, 'cascadeContext'), field(source, 'services')]) {
        const composer = field(context, 'composer') ?? field(context, 'composerService');
        const service = field(context, 'slashCommandService');
        for (const owner of [context, composer, service]) {
          const registry =
            field(owner, 'slashCommands') ??
            field(owner, 'slashCommandRegistry') ??
            (owner === service ? field(owner, 'commands') : undefined);
          if (!registry || seen.has(registry)) continue;
          seen.add(registry);
          const entries =
            registry instanceof Map
              ? registry.entries()
              : Array.isArray(registry)
                ? registry.map((item) => [undefined, item])
                : isRecord(registry)
                  ? Object.entries(registry)
                  : [];
          for (const [key, entry] of entries) {
            const name = field(entry, 'name') ?? field(entry, 'command') ?? key ?? entry;
            if (typeof name !== 'string' || !/^\/?[\p{L}\p{N}][\p{L}\p{N}_-]{0,255}$/u.test(name))
              continue;
            const value = name.replace(/^\//, '');
            const label = value.toLowerCase();
            if (label.includes(search) && !items.has(label)) {
              items.set(label, { kind: 'slash', value, label: '/' + value });
              if (items.size === 30) return true;
            }
          }
        }
      }
    }
  });
  return [...items.values()];
}

export function findHostSessionServices(root: Document) {
  const services: {
    forkConversation?: HostMethod;
    startCascade?: HostMethod;
    deleteCascadeTrajectory?: HostMethod;
    renameConversation?: HostMethod;
    getConversationTitle?: HostMethod;
    revertToIndex?: HostMethod;
    sendMessage?: HostMethod;
    parseCommandItems?: HostMethod;
    commandItems?: ReturnType<typeof hostCommandRegistry>;
    submitComposer?: HostMethod;
    navigate?: ConversationNavigation;
    title?: string;
  } = {};
  function capture<K extends keyof typeof services>(key: K, value: (typeof services)[K]) {
    if (value !== undefined && services[key] === undefined) services[key] = value;
  }
  searchConversationFibers(root, (fiber) => {
    for (const source of fiberSources(fiber)) {
      for (const context of [source, field(source, 'cascadeContext'), field(source, 'services')]) {
        const conversation = field(context, 'conversationService') ?? context;
        const steps = field(context, 'stepHandler') ?? context;
        const overview = field(context, 'overview');
        capture('forkConversation', hostMethod(conversation, ['forkConversation']));
        capture('startCascade', hostMethod(conversation, ['startCascade']));
        capture('deleteCascadeTrajectory', hostMethod(conversation, ['deleteCascadeTrajectory']));
        capture(
          'renameConversation',
          hostMethod(conversation, [
            'renameConversation',
            'renameCascade',
            'updateConversationTitle',
          ]),
        );
        const updateAnnotations = field(conversation, 'updateConversationAnnotations');
        if (typeof updateAnnotations === 'function') {
          capture('renameConversation', (cascadeId, title) => {
            const annotations = { title };
            const args =
              updateAnnotations.length === 1
                ? [{ cascadeId, annotations, mergeAnnotations: true }]
                : [[cascadeId], annotations, true];
            return Reflect.apply(updateAnnotations, conversation, args);
          });
        }
        capture('getConversationTitle', hostMethod(conversation, ['getConversationTitle']));
        const readMetadata = hostMethod(conversation, ['getConversationMetadata']);
        if (readMetadata) {
          capture('getConversationTitle', async (conversationId) => {
            const raw = await readMetadata({ conversationId });
            const metadata = field(field(raw, 'response') ?? raw, 'metadata');
            return field(field(metadata, 'annotations'), 'title') ?? field(metadata, 'title');
          });
        }
        const composer = field(context, 'composer') ?? field(context, 'composerService');
        for (const owner of [
          context,
          composer,
          field(context, 'slashCommandService'),
          field(context, 'skillService'),
        ]) {
          capture(
            'parseCommandItems',
            hostMethod(owner, [
              'parseCommandItems',
              'parseSlashCommands',
              'parseUserInputItems',
              'parseComposerInput',
            ]),
          );
          capture(
            'commandItems',
            hostCommandRegistry(owner) ??
              hostCommandRegistry(
                field(owner, 'slashCommandRegistry') ?? field(owner, 'skillRegistry'),
              ),
          );
        }
        capture(
          'submitComposer',
          hostMethod(composer ?? context, ['submitComposer', 'submitUserInput']),
        );
        capture('revertToIndex', hostMethod(steps, ['revertToIndex']));
        capture(
          'sendMessage',
          hostMethod(context, ['sendMessage']) ?? hostMethod(conversation, ['sendMessage']),
        );
        capture(
          'navigate',
          tanStackNavigation(context) ??
            hostMethod(context, [
              'navigateToConversation',
              'openConversation',
              'navigateToCascade',
            ]) ??
            hostMethod(field(context, 'navigation'), [
              'navigateToConversation',
              'openConversation',
              'navigateToCascade',
            ]) ??
            hostMethod(conversation, ['navigateToConversation', 'openConversation']),
        );
        const title = [
          field(overview, 'title'),
          field(field(overview, 'annotations'), 'title'),
          field(overview, 'summary'),
          field(context, 'conversationTitle'),
          field(field(context, 'conversation'), 'title'),
        ].find((value): value is string => typeof value === 'string' && !!value.trim());
        capture('title', title?.trim());
      }
    }
    return services.forkConversation &&
      services.revertToIndex &&
      services.sendMessage &&
      services.navigate &&
      services.renameConversation &&
      services.title &&
      services.startCascade &&
      services.deleteCascadeTrajectory &&
      (services.parseCommandItems || services.commandItems)
      ? true
      : undefined;
  });
  const title = root.querySelector(
    "[data-testid='conversation-title'], [data-testid='cascade-title']",
  );
  capture('title', title?.textContent?.trim() || undefined);
  return services;
}

export function forkConversationUrl(
  href: string,
  conversationId: string,
  projectId?: string | null,
) {
  const url = new URL(href);
  if (projectId && (url.searchParams.has('project') || /^\/c\//i.test(url.pathname))) {
    url.searchParams.set('project', projectId);
  }
  if (isConversationId(conversationPath.exec(url.pathname)?.[2])) {
    url.pathname = url.pathname.replace(conversationPath, `$1${conversationId}`);
  } else if (isConversationId(conversationPath.exec(url.hash.slice(1))?.[2])) {
    url.hash = url.hash.slice(1).replace(conversationPath, `$1${conversationId}`);
  } else {
    const [hash, query] = url.hash.split('?');
    const hashQuery = new URLSearchParams(query);
    const key = conversationQueryKeys.find((name) => isConversationId(url.searchParams.get(name)));
    const hashKey = conversationQueryKeys.find((name) => isConversationId(hashQuery.get(name)));
    if (key) url.searchParams.set(key, conversationId);
    else if (hashKey) {
      hashQuery.set(hashKey, conversationId);
      url.hash = `${hash}?${hashQuery}`;
    } else url.pathname = `/conversation/${conversationId}`;
  }
  return url;
}

const sidebarNavigation = "[data-testid='sidebar-navigation-items']";
const sidebarContainers = [
  "[data-testid='sidebar-project-list']",
  "[data-testid='sidebar-projects']",
  "[data-testid='project-list']",
  "[data-testid='workspace-list']",
  "[data-testid='sidebar-workspace-list']",
  "[role='list'][aria-label='Projects' i]",
  "[role='list'][aria-label='Workspaces' i]",
  "[role='list'][aria-label='项目']",
  "[role='list'][aria-label='工作区']",
  "[data-testid='conversation-list-sidebar']",
  sidebarNavigation,
];
const projectItems = [
  "[data-testid='sidebar-project-item']",
  "[data-testid='sidebar-project']",
  "[data-testid='project-row-sidebar']",
  "[data-testid='project-row']",
  "[data-testid='project-item']",
  "[data-testid='workspace-item']",
  "[data-testid='sidebar-workspace-item']",
  "[data-testid='project-header-container']",
  "[data-testid='project-header']",
];
const projectIdentityAttributes = [
  'data-project-id',
  'data-workspace-id',
  'data-project-path',
  'data-workspace-path',
  'data-project-key',
  'data-workspace-uri',
];
const projectIdentitySelector = projectIdentityAttributes.map((name) => `[${name}]`).join(', ');
const projectItemSelector = projectItems.join(', ');
const projectLinkSelector = 'a[href]';
const projectUuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const projectRoute = /(?:^|\/)(?:p|projects?)\/([^/]+)(?:\/|$)/i;
const conversationRoute = /(?:^|\/)(?:c|conversations?|cascade)(?:\/|$)/i;
export const sidebarConversationRows = conversationRows;
export const sidebarMoreAttribute = 'data-aether-sidebar-more';
export const sidebarLimitHidden = 'data-aether-limit-hidden';
export const sidebarLimitToggle = '[data-aether-ui="project-limit-toggle"]';
export const sidebarLimitChange = 'aether:sidebar-limit-change';
export const sidebarMoreControls = `:is([${sidebarMoreAttribute}], .aether-button${sidebarLimitToggle})`;
export const sidebarSectionHeaders =
  "[data-testid='section-header'], [data-sidebar-section-drop-id='main-section-header'], [data-sidebar-section-drop-id='standalone']";
export const sidebarProjectsHeading = "[data-sidebar-section-drop-id='main-section-header']";
export const sidebarDensityRoots = ["[data-testid='sidebar']", ...sidebarContainers].join(', ');
export const sidebarDensityProjectRows = [
  ...projectItems.filter((selector) => !selector.includes('container')),
  '[data-project-card]',
].join(', ');
export const sidebarDensitySections = [
  "[data-testid='section-header']",
  "[data-testid='sidebar-project-list']",
  "[data-testid='sidebar-projects']",
  "[data-testid='sidebar-workspace-list']",
  "[data-testid='conversation-list-sidebar']",
].join(', ');
export const sidebarProjectAttributes = [
  'data-testid',
  'role',
  'aria-label',
  'title',
  'href',
  'data-sidebar-section-drop-id',
  'data-project-label',
  'data-index',
  'data-conversation-id',
  ...projectIdentityAttributes,
];

export function findSidebarProjectContainer(root: Document): Element | null {
  for (const selector of sidebarContainers) {
    if (selector === sidebarNavigation) {
      const navigation = Array.from(root.querySelectorAll(selector)).find(
        (container) => findSidebarProjectItems(container).length > 0,
      );
      if (navigation) return navigation;
    } else {
      const candidate = root.querySelector(selector);
      if (candidate) return candidate;
    }
  }
  const sidebar = findAnchor(root, ["[data-testid='sidebar']", "[role='complementary']"]);
  if (sidebar && findSidebarProjectItems(sidebar).length) return sidebar;
  const navigation = root.querySelectorAll('nav, aside');
  return (
    Array.from(navigation).find((container) => findSidebarProjectItems(container).length > 0) ??
    null
  );
}

export function isSidebarVirtualRow(row: Element) {
  if (row.hasAttribute('data-index')) return true;
  const style = (row as HTMLElement).style;
  const parent = row.parentElement;
  if (!style || !parent) return false;
  const size = (parent as HTMLElement).style.height;
  if (!size || size === 'auto') return false;
  const position =
    style.position || row.ownerDocument.defaultView?.getComputedStyle?.(row).position;
  return position === 'absolute' && /translate(?:Y|3d)\(/.test(style.transform || '');
}

export function findSidebarVirtualList(container: Element, projects: readonly Element[] = []) {
  for (const project of projects) {
    for (let row: Element | null = project; row && row !== container; row = row.parentElement) {
      if (isSidebarVirtualRow(row)) return row.parentElement;
    }
  }
  const indexed = [...container.querySelectorAll('[data-index], [style*="translate"]')].find(
    (row) => !row.closest('[data-aether-ui]') && isSidebarVirtualRow(row),
  );
  return indexed?.parentElement ?? null;
}

type SidebarScrollAdjustment = (
  item: unknown,
  delta: number,
  virtualizer: SidebarVirtualizer,
) => boolean;

export interface SidebarVirtualizerOptions {
  count: number;
  getScrollElement?: () => Element | null;
  shouldAdjustScrollPositionOnItemSizeChange?: SidebarScrollAdjustment | undefined;
  overscan?: number | undefined;
  rangeExtractor?:
    | ((range: {
        startIndex: number;
        endIndex: number;
        overscan: number;
        count: number;
      }) => number[])
    | undefined;
  onChange?: (virtualizer: SidebarVirtualizer, sync: boolean) => void;
}

export interface SidebarVirtualizer {
  options: SidebarVirtualizerOptions;
  setOptions(options: SidebarVirtualizerOptions): void;
  getVirtualItems(): readonly unknown[];
  measure?(): void;
  shouldAdjustScrollPositionOnItemSizeChange?: SidebarScrollAdjustment | undefined;
}

export function findSidebarVirtualizer(
  list: Element,
  container: Element,
  stats?: { maxHooksSeen: number },
) {
  let unattached: SidebarVirtualizer | undefined;
  const visited = new Set<unknown>();

  function ownsList(scrollElement: unknown) {
    if (scrollElement === container) return true;
    try {
      const contains = field(scrollElement, 'contains');
      return typeof contains === 'function' && contains.call(scrollElement, list) === true;
    } catch {
      return false;
    }
  }

  function inspect(candidate: unknown) {
    if (
      !isRecord(candidate) ||
      typeof candidate.getVirtualItems !== 'function' ||
      typeof candidate.getTotalSize !== 'function' ||
      typeof candidate.setOptions !== 'function' ||
      !isRecord(candidate.options) ||
      typeof candidate.options.count !== 'number'
    )
      return;
    const virtualizer = candidate as unknown as SidebarVirtualizer;
    if (ownsList(candidate.scrollElement)) return virtualizer;
    const { getScrollElement } = candidate.options;
    try {
      const configured =
        typeof getScrollElement === 'function' ? getScrollElement.call(candidate.options) : null;
      if (ownsList(configured)) return virtualizer;
      if (configured == null && candidate.scrollElement == null) unattached ??= virtualizer;
    } catch {
      // Refs can be unavailable while the host is mounting.
    }
  }

  function inspectState(state: unknown) {
    const instance =
      inspect(state) ??
      inspect(field(state, 'current')) ??
      inspect(Array.isArray(state) && state[0]);
    if (instance) return instance;
    if (isRecord(state)) {
      for (const value of Object.values(state)) {
        const instance = inspect(value);
        if (instance) return instance;
      }
    }
  }

  function inspectFiber(fiber: Record<string, unknown>) {
    if (visited.has(fiber)) return;
    visited.add(fiber);
    const instance = inspectState(fiber.memoizedProps);
    if (instance) return instance;
    for (
      let hook = fiber.memoizedState, index = 0;
      isRecord(hook) && index < 300;
      hook = hook.next, index++
    ) {
      if (stats) stats.maxHooksSeen = Math.max(stats.maxHooksSeen, index + 1);
      const instance = inspectState(hook.memoizedState);
      if (instance) return instance;
    }
    return inspectState(fiber.memoizedState);
  }

  for (const element of new Set([list, list.firstElementChild, list.parentElement, container])) {
    for (
      let fiber = reactFiber(element, '__reactFiber$'), depth = 0;
      isRecord(fiber) && depth < 80 && !visited.has(fiber);
      fiber = fiber.return, depth++
    ) {
      const instance = inspectFiber(fiber);
      if (instance) return instance;
    }
  }
  const queue = [field(reactFiber(container, '__reactFiber$'), 'child')];
  for (let index = 0; index < queue.length && index < 120; index++) {
    const fiber = queue[index];
    if (!isRecord(fiber)) continue;
    const instance = inspectFiber(fiber);
    if (instance) return instance;
    if (fiber.child) queue.push(fiber.child);
    if (fiber.sibling) queue.push(fiber.sibling);
  }
  return unattached;
}

export function findSidebarProjectItems(container: Element): Element[] {
  const explicitSelector = `${projectItemSelector}, ${projectIdentitySelector}`;
  const items = Array.from(
    container.querySelectorAll(`${explicitSelector}, ${projectLinkSelector}`),
  ).filter((item) => {
    if (
      item.closest('[data-aether-ui]') ||
      item.closest(`${sidebarConversationRows}, ${sidebarSectionHeaders}`) ||
      item.querySelector(sidebarSectionHeaders)
    )
      return false;
    return item.matches(explicitSelector)
      ? getSidebarProjectId(item) !== null
      : !!projectIdFromLink(item);
  });
  const itemSet = new Set(items);
  return items.filter((item) => {
    for (
      let parent = item.parentElement;
      parent && parent !== container;
      parent = parent.parentElement
    ) {
      if (itemSet.has(parent)) return false;
    }
    return true;
  });
}

export function getSidebarProjectId(item: Element): string | null {
  return getSidebarProjectKeys(item)[0] ?? null;
}

function projectIdFromLink(item: Element) {
  const href = item.getAttribute('href');
  const url = href ? URL.parse(href, 'https://aether.invalid') : null;
  if (!url || conversationRoute.test(url.pathname)) return undefined;
  return [
    url.searchParams.get('project'),
    url.searchParams.get('projectId'),
    url.searchParams.get('project_id'),
    projectRoute.exec(url.pathname)?.[1],
  ].find((candidate) => typeof candidate === 'string' && projectUuid.test(candidate));
}

export function getSidebarProjectKeys(item: Element): string[] {
  const dropRow = item.closest('[data-sidebar-section-drop-id]');
  const identity = item.querySelector(projectIdentitySelector);
  const explicit = [
    dropRow &&
    !dropRow.matches(sidebarSectionHeaders) &&
    !dropRow.querySelector(sidebarSectionHeaders)
      ? dropRow.getAttribute('data-sidebar-section-drop-id')?.trim()
      : undefined,
    ...projectIdentityAttributes.map((name) => item.getAttribute(name)?.trim()),
    ...projectIdentityAttributes.map((name) => identity?.getAttribute(name)?.trim()),
  ].filter(isSafePartitionKey);
  for (const link of [item, ...item.querySelectorAll(projectLinkSelector)]) {
    const projectId = projectIdFromLink(link);
    if (projectId) {
      explicit.push(projectId);
      break;
    }
  }
  const label = getSidebarProjectLabel(item);
  if (isSafePartitionKey(label)) explicit.push(label);
  if (explicit.length) return [...new Set(explicit)];
  const value = [
    item.getAttribute('title'),
    item.getAttribute('aria-label'),
    item.querySelector("[data-testid='project-name'], [data-testid='workspace-name']")?.textContent,
    item.childElementCount === 0 ? item.textContent : null,
  ]
    .map((candidate) => candidate?.trim())
    .find(isSafePartitionKey);
  return value === undefined ? [] : [value];
}

export function getSidebarProjectLabel(item: Element) {
  return (
    item.getAttribute('data-project-label')?.trim() ||
    item.querySelector('[data-project-label]')?.getAttribute('data-project-label')?.trim()
  );
}

function isSidebarProjectTitle(element: Element) {
  const title = element.closest(projectTitle);
  if (title) {
    const action = element.closest(conversationActions);
    return !action || action === title || !title.contains(action);
  }
  const row = element.closest(projectItemSelector);
  const link = element.closest(projectLinkSelector);
  const project =
    link && link.closest(sidebarDensityRoots) && projectIdFromLink(link)
      ? link
      : row && !element.closest(sidebarConversationRows)
        ? row
        : null;
  if (!project) return false;
  const action = element.closest(conversationActions);
  return !action || action === project || !project.contains(action);
}

export function getSidebarConversationProjectKeys(row: Element): string[] {
  const link = row.matches('a[href]') ? row : row.querySelector('a[href]');
  const href = link?.getAttribute('href');
  const query = href ? URL.parse(href, 'https://aether.invalid')?.searchParams : undefined;
  return [
    ...projectIdentityAttributes.map((name) => row.getAttribute(name)?.trim()),
    ...['project', 'projectId', 'project_id'].map((name) => query?.get(name)?.trim()),
  ].filter(isSafePartitionKey);
}

const homeSurfaces = [
  "[data-testid='home-view']",
  "[data-testid='home-page']",
  "[data-view='home']",
  '.surface-home',
];
const mainSurfaces = [
  "[data-testid='overview-panel-host']",
  "[data-testid='main-content']",
  'main',
  "[role='main']",
  '.surface-main',
];
const composerShell = '.surface-composer';
export const effectComposerAnchorSelector = [chat.composer, composerShell, composerCard].join(', ');
export const composerGitAnchorAttribute = 'data-aether-git-anchor';
export const composerGitInsetAttribute = 'data-aether-git-inset';
export const composerTopInsetEvent = 'aether:composer-top-inset-change';
const effectSidebars = "[data-testid='sidebar'], nav, aside";
const effectTurnSelector = `${chat.response}, ${chat.userStep}`;
const inactiveEffectTurnRoots = `${effectSidebars}, ${conversationRows}`;
const conversationSurfaces = [chat.conversation, activeConversation, '.surface-conversation'];
const inactiveEffectRoots = [
  '[data-aether-ui]',
  '[hidden]',
  '.hidden',
  chat.markdown,
  chat.userBubble,
  chat.userMessageContent,
  "[data-testid='planner-response-text']",
  'pre',
  'code',
  '.xterm',
  '.monaco-editor',
].join(', ');
const agentStateDot = '[data-agent-state-dot]';
const attentionDot = "[data-testid='attention-dot']";
const decorativeActivity = `${chat.statusLoadingSpinner}, ${agentStateDot}, ${attentionDot}`;
const approvalStates = [
  attentionDot,
  "[data-status-kind='blocked']",
  "[data-testid='status-blocked']",
  "[data-status='waiting_approval']",
  "[data-status='waiting-approval']",
  "[data-approval-required='true']",
  "[data-testid='waiting-approval-indicator']",
  "[aria-label='Waiting for approval' i]",
  "[aria-label='等待审批']",
].join(', ');
const approvalPrompts = [
  "[data-testid*='approval-toolbar']",
  "[data-testid*='approval-dialog']",
  "[data-testid*='approval-prompt']",
  "[data-testid*='permission-prompt']",
  chat.systemToolbar,
  "[role='alertdialog'][aria-label*='approval' i]",
  "[role='alertdialog'][aria-label*='permission' i]",
  "[role='alertdialog'][aria-label*='审批']",
  "[role='dialog'][aria-label*='approval' i]",
  "[role='dialog'][aria-label*='permission' i]",
  "[role='dialog'][aria-label*='审批']",
  "[role='toolbar'][aria-label*='approval' i]",
].join(', ');
const inlinePermissionCard = "[data-testid='inline-permission-card']";
const inlineCard = "[data-testid='inline-card']";
const pendingInlineCard = `${inlineCard}[data-inline-card-state='pending']`;
const closedInlineCard = [
  "[data-inline-card-state='expired']",
  "[data-inline-card-state='settled']",
  "[data-inline-card-state='dismissed']",
].join(', ');
const questionControls =
  "[data-testid='ask-question-option'], [data-testid='ask-question-writein']";
const inlineInteraction = [
  inlinePermissionCard,
  pendingInlineCard,
  questionControls,
  "[data-testid='ask-question-header-text']",
].join(', ');
const approvalInteraction = `${inlineInteraction}, ${approvalStates}, ${approvalPrompts}`;
const composerOverlayDialogs =
  "dialog, [role='dialog'], [role='alertdialog'], [data-floating-ui-portal], [data-radix-portal]";
export const composerTopOverlaySelector = `${approvalInteraction}, ${inlineCard}, [data-inline-card-state], ${composerOverlayDialogs}`;
export const composerTopOverlayStateAttributes = [
  'data-testid',
  'role',
  'aria-label',
  'data-status',
  'data-status-kind',
  'data-inline-card-state',
  'data-approval-required',
  'data-floating-ui-portal',
  'data-radix-portal',
];
export const composerTopOverlayAttributes = [
  ...composerTopOverlayStateAttributes,
  'hidden',
  'aria-hidden',
  'inert',
  'class',
  'style',
  'open',
  'disabled',
  'aria-disabled',
];
const actionButtons = "button, [role='button']";
const disabledAction = ":disabled, [disabled], [aria-disabled='true']";
const approvalLabel =
  /^(?:(?:allow|approve|accept|run|confirm)(?:\s+(?:once|always|command|this time))?|允许|始终允许|仅此一次|批准|接受|运行|运行命令|确认)$/i;
const activityBusy = [
  chat.inputCancelButton,
  chat.statusLoadingSpinner,
  "[data-status='thinking']",
  "[data-status='generating']",
  "[data-testid='generating-indicator']",
  `${chat.conversation}[aria-busy='true']`,
].join(', ');
const activityTool = [
  "[data-tool-running='true']",
  "[data-testid='tool-running-indicator']",
  "[data-testid='tool-status-running']",
  "[data-status='tool_running']",
].join(', ');
const activityStream = [
  "[data-streaming='true']",
  "[data-status='streaming']",
  "[data-testid='streaming-indicator']",
  `${chat.response}[aria-busy='true']`,
].join(', ');
const activityError = [
  "[data-testid='conversation-error']",
  "[data-testid='agent-error-banner']",
  "[data-testid='error-banner']",
  "[role='alert'][data-status='error']",
  "[data-testid='agent-response'][data-status='error']",
].join(', ');
const sidebarRunning = [
  activityBusy,
  activityTool,
  activityStream,
  agentStateDot,
  "button[aria-label='Stop execution' i]",
  "button[aria-label='停止执行']",
  "[data-status='running']",
  "[aria-busy='true']",
  "[data-testid='conversation-running-indicator']",
  "[data-testid='conversation-loading-indicator']",
  "[role='progressbar']",
  "[aria-label='Running' i]",
  "[aria-label='进行中']",
].join(', ');
const sidebarUnread = [
  "[data-testid='status-unread-dot']",
  "[data-testid='status-unread']",
  "[data-status-kind='unread']",
  "[aria-label='Unread' i]",
  "[aria-label='未读']",
].join(', ');
const sidebarError = [
  "[data-testid='status-canceled']",
  "[data-testid='status-killed']",
  "[data-status='error' i]",
  "[data-status='failed' i]",
  "[data-status-kind='error']",
  "[aria-label*='error' i]",
  "[aria-label*='failed' i]",
  "[aria-label*='错误']",
  "[aria-label*='失败']",
].join(', ');

export const effectActivityAttributes = [
  ...new Set([
    ...sessionAnchorAttributes,
    'data-approval-required',
    'data-agent-state-dot',
    'data-status-kind',
    'data-inline-card-state',
    'data-inline-card-kind',
    'data-selected',
    'data-view',
    'href',
    'role',
    'aria-label',
    'disabled',
    'aria-disabled',
    'inert',
    'class',
  ]),
];

type EffectAnchorVisibility = ReadonlySet<Element> | 'backdrop';

function visibleEffectAnchor(
  element: Element,
  visibility?: EffectAnchorVisibility,
  allowAriaHidden = false,
) {
  if (element.closest(inactiveEffectRoots)) return false;
  if (visibility === 'backdrop') return true;
  for (
    let inert = element.closest('[inert]');
    inert;
    inert = inert.parentElement?.closest('[inert]') ?? null
  ) {
    if (!visibility?.has(inert)) return false;
  }
  return (
    allowAriaHidden ||
    element.matches(decorativeActivity) ||
    !element.closest("[aria-hidden='true']")
  );
}

function effectAnchors(
  root: ParentNode,
  selector: string,
  visibility?: EffectAnchorVisibility,
): Element[] {
  const elements = Array.from(root.querySelectorAll(selector));
  if ('matches' in root && (root as Element).matches(selector)) elements.unshift(root as Element);
  return elements.filter((element) => visibleEffectAnchor(element, visibility));
}

function firstEffectAnchor(
  root: ParentNode,
  selectors: readonly string[],
  accepts: (element: Element) => boolean = () => true,
  visibility?: EffectAnchorVisibility,
) {
  for (const selector of selectors) {
    const anchor = effectAnchors(root, selector, visibility).find(accepts);
    if (anchor) return anchor;
  }
  return null;
}

function renderedEffectBox(element: Element, root: Document) {
  if (!(root.defaultView && root.defaultView.innerWidth > 0)) return;
  const documentBox = root.documentElement?.getBoundingClientRect?.();
  const bodyBox = root.body?.getBoundingClientRect?.();
  if (![documentBox, bodyBox].some((box) => box && box.width > 0 && box.height > 0)) return;
  return element.getBoundingClientRect?.();
}

function hasUsableSurfaceBox(element: Element, root: Document) {
  const box = renderedEffectBox(element, root);
  return !box || (box.width >= 80 && box.height >= 80);
}

function findComposerSurface(composer: Element, root: Document) {
  let surface: Element | null = null;
  for (let node = composer.parentElement; node; node = node.parentElement) {
    if (node.matches('body, html, #root') || node.querySelector(effectSidebars)) break;
    if (hasUsableSurfaceBox(node, root)) surface = node;
  }
  return surface ?? composer.parentElement ?? root.getElementById('root') ?? root.body;
}

function findEffectTurn(surface: Element | null, visibility?: EffectAnchorVisibility) {
  return surface
    ? firstEffectAnchor(
        surface,
        [effectTurnSelector],
        (anchor) => !anchor.closest(inactiveEffectTurnRoots),
        visibility,
      )
    : null;
}

function effectRoute(root: Document) {
  const url = root.defaultView?.location;
  const path = url?.hash.startsWith('#/') ? url.hash.slice(1).split('?')[0] : url?.pathname;
  const search = url?.search;
  const hashSearch = url?.hash.split('?')[1];
  const query = search ? new URLSearchParams(search) : undefined;
  const hashQuery = hashSearch ? new URLSearchParams(hashSearch) : undefined;
  const id =
    conversationPath.exec(path ?? '')?.[2] ??
    conversationQueryKeys
      .flatMap((key) => [query?.get(key), hashQuery?.get(key)])
      .find(isConversationId);
  const desktop = /^(?:file|vscode-file|app|antigravity):$/i.test(url?.protocol ?? '');
  return { path: path ?? '', id, desktop };
}

function resolveEffectSurface(root: Document, visibility?: EffectAnchorVisibility) {
  const { path, id, desktop } = effectRoute(root);
  const backdrop = visibility === 'backdrop';
  const usable = (element: Element) => hasUsableSurfaceBox(element, root);
  const conversation = firstEffectAnchor(root, conversationSurfaces, usable, visibility);
  const home = firstEffectAnchor(root, homeSurfaces, usable, visibility);
  const main = firstEffectAnchor(root, mainSurfaces, usable, visibility);
  const composer = findComposerAnchor(root, visibility);
  let composerMain = composer?.closest(mainSurfaces.join(', ')) ?? null;
  while (composerMain && !usable(composerMain)) {
    composerMain = composerMain.parentElement?.closest(mainSurfaces.join(', ')) ?? null;
  }
  const workArea = composerMain ?? main;
  const fallback =
    !home && !workArea && !conversation && composer ? findComposerSurface(composer, root) : null;
  const element = backdrop
    ? ([conversation, home, main, fallback, root.getElementById('root'), root.body].find(
        (candidate) => candidate && visibleEffectAnchor(candidate, visibility) && usable(candidate),
      ) ?? null)
    : (home ?? workArea ?? conversation ?? fallback);
  const turn =
    findEffectTurn(conversation, visibility) ??
    findEffectTurn(workArea ?? fallback, visibility) ??
    findEffectTurn(home, visibility);
  const viewId =
    conversationId(conversation?.closest(conversationIdSelector) ?? null) ??
    conversationId(turn?.closest(conversationIdSelector) ?? null);
  if (id || viewId || turn) {
    return {
      element: backdrop
        ? element
        : (conversation ??
          workArea ??
          fallback ??
          (composer ? findComposerSurface(composer, root) : home)),
      isHome: false,
      conversationId: id ?? viewId,
    };
  }
  const homeRoute =
    !path ||
    /^\/(?:(?:home|new|start|welcome|launchpad)\/?)?$/i.test(path) ||
    /\/(?:index|workbench)\.html$/i.test(path);
  const settingsRoute = /^\/settings(?:\/|$)/i.test(path);
  const projectRoute = /^\/(?:projects|p)(?:\/|$)/i.test(path);
  const isHome =
    !!element &&
    !settingsRoute &&
    (projectRoute ? !!composer : homeRoute || desktop || !!(home || conversation || composer));
  return { element: isHome || backdrop ? element : conversation, isHome, conversationId: null };
}

export function findEffectSurface(root: Document, ignoredInertRoots?: ReadonlySet<Element>) {
  return resolveEffectSurface(root, ignoredInertRoots);
}

export function findBackdropSurface(root: Document): { element: Element | null; isHome: boolean } {
  const { element, isHome } = resolveEffectSurface(root, 'backdrop');
  return { element, isHome };
}

export function findEffectComposer(root: ParentNode, ignoredInertRoots?: ReadonlySet<Element>) {
  return findComposerAnchor(root, ignoredInertRoots);
}

const composerContainers =
  "[data-testid='composer-card'], [data-testid='composer-container'], [data-testid='composer']";
export const conversationComposerSelector = `${effectComposerAnchorSelector}, ${composerContainers}`;

export function findConversationComposer(view: Element) {
  const composer = findEffectComposer(view) ?? findEffectComposer(view.ownerDocument);
  return composer?.closest(`${composerShell}, ${composerContainers}`) ?? composer;
}

function findComposerAnchor(root: ParentNode, visibility?: EffectAnchorVisibility) {
  const visible = (node: Element) => {
    if (node.closest(effectSidebars)) return false;
    const box = renderedEffectBox(node, node.ownerDocument ?? (root as Document));
    return !box || (box.width > 0 && box.height > 0);
  };
  const input = firstEffectAnchor(root, [chat.composer], visible, visibility);
  if (!input) return firstEffectAnchor(root, [composerShell, composerCard], visible, visibility);
  return (
    firstEffectAnchor(input, [composerShell, composerCard], visible, visibility) ??
    input.closest(`${composerShell}, ${composerCard}`) ??
    input.closest(composerContainers) ??
    (input.matches("textarea, input, [contenteditable='true']") ? input.parentElement : input)
  );
}

function isPendingInlineInteraction(marker: Element, visible?: (element: Element) => boolean) {
  if (marker.checkVisibility?.({ visibilityProperty: true }) === false) return false;
  if (marker.matches(inlinePermissionCard)) return true;
  if (marker.closest(disabledAction)) return false;
  const card = marker.closest(`${inlineCard}, [data-testid='ask-question'], .ask-question`);
  const actions = card?.querySelectorAll(`${actionButtons}, ${questionControls}`);
  return (
    !actions?.length ||
    Array.from(actions).some(
      (action) => !action.closest(disabledAction) && (!visible || visible(action)),
    )
  );
}

function hasApprovalPrompt(
  root: ParentNode,
  excludeSidebar = false,
  visible?: (element: Element) => boolean,
) {
  const inScope = (element: Element) =>
    !element.closest(closedInlineCard) &&
    (!excludeSidebar || !element.closest(conversationRows)) &&
    (!visible || visible(element));
  if (effectAnchors(root, approvalStates).some(inScope)) return true;
  if (
    effectAnchors(root, inlineInteraction).some(
      (marker) => inScope(marker) && isPendingInlineInteraction(marker, visible),
    )
  )
    return true;
  return effectAnchors(root, approvalPrompts)
    .filter(inScope)
    .some((prompt) =>
      effectAnchors(prompt, actionButtons).some(
        (button) =>
          !button.closest(disabledAction) &&
          inScope(button) &&
          approvalLabel.test(
            (button.getAttribute('aria-label') || button.textContent || '').trim(),
          ),
      ),
    );
}

export function composerTopOverlayContainers(composer: Element): Element[] {
  const parent = composer.parentElement;
  if (!parent) return [];
  const inputParent = composer.closest(chat.composer)?.parentElement;
  return inputParent && inputParent !== parent && !inputParent.matches('body, html, #root')
    ? [parent, inputParent]
    : [parent];
}

export function hasComposerTopOverlay(doc: Document, composer: Element): boolean {
  const conversationSelector = conversationSurfaces.join(', ');
  const conversation =
    composer.closest(chat.conversation) ??
    composer.closest(conversationSelector) ??
    firstEffectAnchor(doc, conversationSurfaces);
  const surface = conversation ?? composer.closest([...homeSurfaces, ...mainSurfaces].join(', '));
  const containers = composerTopOverlayContainers(composer);
  const visible = (element: Element) => {
    if (element.closest(`${effectSidebars}, ${conversationRows}, [aria-hidden='true']`))
      return false;
    const owner = element.closest(conversationSelector);
    return (
      (!owner || owner === conversation || !!conversation?.contains(owner)) &&
      element.checkVisibility?.({ visibilityProperty: true }) !== false
    );
  };
  const outer = containers.at(-1);
  const local = outer && !outer.matches('body, html, #root') ? outer : composer;
  if (surface && hasApprovalPrompt(surface, true, visible)) return true;
  if (!surface?.contains(local) && hasApprovalPrompt(local, true, visible)) return true;
  for (const portal of doc.querySelectorAll(`${composerOverlayDialogs}, ${approvalPrompts}`)) {
    if (
      !surface?.contains(portal) &&
      !local.contains(portal) &&
      hasApprovalPrompt(portal, true, visible)
    )
      return true;
  }

  const { left, top, width, height } = composer.getBoundingClientRect();
  if (width <= 0 || height <= 0) return false;
  const messages = `${chat.response}, ${userMessages}`;
  const knownOverlay = `${approvalInteraction}, ${inlineCard}, [data-inline-card-state], [data-approval-required]`;
  for (const container of containers) {
    for (const sibling of container.children) {
      if (sibling.contains(composer) || !visibleEffectAnchor(sibling) || !visible(sibling))
        continue;
      const box = sibling.getBoundingClientRect();
      if (
        box.width <= 0 ||
        box.height <= 0 ||
        box.left >= left + 280 ||
        box.right <= left ||
        box.top >= top ||
        box.bottom <= top - 40
      )
        continue;
      const overflow = doc.defaultView?.getComputedStyle?.(sibling).overflowY;
      if (
        overflow === 'auto' ||
        overflow === 'scroll' ||
        sibling.matches(`[role='log'], ${messages}, ${knownOverlay}`) ||
        sibling.querySelector(`${messages}, ${knownOverlay}`)
      )
        continue;
      return true;
    }
  }
  return false;
}

export function readEffectActivity(root: Document, surface: Element | null) {
  if (!surface) return {};
  const scopes: ParentNode[] = [surface];
  const composer = findEffectComposer(surface) ?? findEffectComposer(root);
  if (composer && !surface.contains(composer)) scopes.push(composer);
  const has = (selector: string) =>
    scopes.some((scope) =>
      effectAnchors(scope, selector).some((node) => !node.closest(conversationRows)),
    );
  // Permission prompts can be mounted in a dialog portal outside the conversation.
  const portalApproval = effectAnchors(root, approvalPrompts).some(
    (prompt) =>
      prompt.matches("[role='alertdialog'], [role='dialog']") && hasApprovalPrompt(prompt, true),
  );
  return {
    waitingApproval: scopes.some((scope) => hasApprovalPrompt(scope, true)) || portalApproval,
    toolRunning: has(activityTool),
    streaming: has(activityStream),
    thinking: has(activityBusy),
    error: has(activityError),
    completed: surface.matches("[data-status='completed']"),
  };
}

export function sidebarRowConversationId(
  row: Element,
  link = row.closest('a[href]') ?? row.querySelector('a[href]'),
) {
  return conversationId(row) ?? conversationPath.exec(link?.getAttribute('href') ?? '')?.[2];
}

export function findSidebarStatusRows(doc: Document) {
  return effectAnchors(doc, sidebarStatusRows);
}

export function readSidebarNativeStatus(row: Element): 'error' | 'unread' | undefined {
  const has = (selector: string) =>
    row.matches(selector) ||
    Array.from(row.querySelectorAll(selector)).some((marker) =>
      visibleEffectAnchor(marker, undefined, true),
    );
  if (has(sidebarError)) return 'error';
  if (has(sidebarUnread)) return 'unread';
  return undefined;
}

export function findSidebarConversationRowsByIds(
  doc: Document,
  ids: ReadonlySet<string>,
): Element[] {
  if (!ids.size) return [];
  return effectAnchors(doc, sidebarConversationRows).filter((row) => {
    const id = sidebarRowConversationId(row);
    return id !== undefined && ids.has(id);
  });
}

export function readSidebarActivity(
  root: Document,
  activeId: string | null,
  activePhase: ActivityPhase,
) {
  const result = new Map<Element, 'running' | 'approval'>();
  const running =
    activePhase === 'thinking' || activePhase === 'tool_running' || activePhase === 'streaming';
  const selected = "[aria-current='page'], [aria-current='true'], [aria-selected='true']";
  for (const row of effectAnchors(root, conversationRows)) {
    const link = row.closest('a[href]') ?? row.querySelector('a[href]');
    const rowId = sidebarRowConversationId(row, link);
    const active =
      row.matches("[data-selected='true']") ||
      (activeId !== null &&
        (rowId ? rowId === activeId : row.matches(selected) || link?.matches(selected)));
    if ((active && activePhase === 'waiting_approval') || hasApprovalPrompt(row)) {
      result.set(row, 'approval');
    } else if (
      (active && running) ||
      effectAnchors(row, sidebarRunning).some(
        (indicator) => !indicator.matches(":disabled, [disabled], [aria-disabled='true']"),
      )
    ) {
      result.set(row, 'running');
    }
  }
  return result;
}

export function changesEffectStream(record: MutationRecord) {
  if (record.type === 'attributes') return false;
  const element =
    record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement;
  return (
    !!element?.closest(chat.response) &&
    !!element.closest(`${chat.markdown}, [data-testid='planner-response-text']`) &&
    !element.closest('[data-aether-ui], pre, code, .xterm')
  );
}

export function changesEffectApprovalLabel(record: MutationRecord) {
  return record.type === 'characterData' && !!record.target.parentElement?.closest(approvalPrompts);
}

const modelTriggerCandidates = [
  modelSelectorTrigger,
  "[data-testid*='model-selector' i]",
  "[data-testid*='model-picker' i]",
];
const modelMenuContent = [
  "[role='listbox']",
  "[role='menu']",
  '[data-radix-menu-content]',
  '[data-radix-popover-content]',
  "[data-slot='popover-content']",
].join(', ');
const nativeEffortSelector = [
  "[data-testid*='effort' i]",
  "[data-testid*='thinking' i]",
  "[data-testid*='reasoning' i]",
  "[aria-label*='Thinking' i]",
  "[aria-label*='Reasoning' i]",
  "[aria-label*='Effort' i]",
  "[aria-label*='思考']",
  "[aria-label*='推理']",
].join(', ');
const optionRoles =
  "[role='option'], [role='menuitem'], [role='menuitemradio'], [data-radix-collection-item]";
const optionDescription =
  "[data-testid*='description' i], [data-slot='description'], [data-description]";
const optionBadge = "[data-testid*='badge' i], [data-slot='badge']";

function availableHostElement(element: Element, allowAriaHidden = false) {
  if (
    element.closest("[data-aether-ui], [hidden], [data-state='closed']") ||
    (!allowAriaHidden && element.closest("[aria-hidden='true']"))
  )
    return false;
  if (element.checkVisibility?.({ visibilityProperty: true }) === false) return false;
  const style = element.ownerDocument.defaultView?.getComputedStyle?.(element);
  return style?.display !== 'none' && style?.visibility !== 'hidden';
}

function insideModelComposer(element: Element) {
  return Boolean(
    element.closest([composerCard, composerShell, chat.composer, ...composerTelemetry].join(', ')),
  );
}

export function findModelSelectorTrigger(root: Document): HTMLElement | null {
  const triggers = [...root.querySelectorAll<HTMLElement>(modelSelectorTrigger)].filter((element) =>
    availableHostElement(element, element.getAttribute('aria-expanded') === 'true'),
  );
  const explicit = triggers.find((element) => element.closest(composerCard)) ?? triggers[0];
  if (explicit) return explicit;
  const controls = [...root.querySelectorAll<HTMLElement>("button, [role='button']")];
  const semantic = controls.filter(
    (element) =>
      element.matches(modelTriggerCandidates.join(', ')) &&
      !element.closest(modelMenuContent) &&
      availableHostElement(element),
  );
  return (
    semantic.find(insideModelComposer) ??
    semantic[0] ??
    controls.find(
      (element) =>
        insideModelComposer(element) &&
        availableHostElement(element) &&
        /^(select model|switch model|toggle model selector|选择模型|切换模型|打开模型选择器)$/i.test(
          element.getAttribute('aria-label')?.trim() ?? '',
        ),
    ) ??
    null
  );
}

function controlledModelContent(root: Document, control: Element) {
  return ['aria-controls', 'aria-owns'].flatMap((attribute) =>
    (control.getAttribute(attribute) ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => root.getElementById(id))
      .filter((element): element is HTMLElement => element !== null),
  );
}

const ignoredModelText = "[aria-hidden='true'], [hidden], [data-aether-ui], svg";

function optionText(
  element: Element,
  ignored = `${optionDescription}, ${optionBadge}, ${ignoredModelText}`,
): string {
  const parts = [...element.childNodes];
  if (!parts.length) return element.textContent ?? '';
  return parts
    .map((child) => {
      if (child.nodeType === 3) return child.textContent ?? '';
      if (child.nodeType !== 1) return '';
      const node = child as Element;
      return node.matches(ignored) ? '' : optionText(node, ignored);
    })
    .filter(Boolean)
    .join(' ');
}

export function readModelTriggerLabel(element: HTMLElement) {
  return optionText(element, ignoredModelText).replace(/^[\s\p{S}\uFE0F]+|[\s\p{S}\uFE0F]+$/gu, '');
}

export function isNativeModelOptionSelected(element: Element) {
  return (
    element.matches(
      "[aria-selected='true'], [aria-checked='true'], [data-state='checked'], [data-selected='true'], [aria-current='true'], [data-active='true']",
    ) ||
    [
      ...element.querySelectorAll(
        "[data-testid*='check' i], [data-icon='check'], .lucide-check, svg[class*='check' i]",
      ),
    ].some((indicator) => availableHostElement(indicator, true))
  );
}

export function readNativeModelOptions(menu: Element): (NativeOption & { element: HTMLElement })[] {
  const candidates = [
    ...menu.querySelectorAll<HTMLElement>(`${optionRoles}, button, li, [role='button']`),
  ];
  return candidates.flatMap((element, index) => {
    if (!availableHostElement(element)) return [];
    const parentOption = element.parentElement?.closest(optionRoles);
    if (parentOption && parentOption !== menu && menu.contains(parentOption)) return [];
    if (element.matches("[role='presentation'], [role='separator'], [role='heading']")) return [];
    if (
      !element.matches("[role='option'], [role='menuitemradio']") &&
      (element.closest("a[href], [role='separator'], footer, [role='contentinfo']") ||
        element.querySelector('a[href]'))
    )
      return [];
    if (!element.matches(optionRoles) && element.querySelector(`${optionRoles}, button`)) return [];
    const primary = element.querySelector(
      "[data-testid*='label' i], [data-slot='label'], [data-label]",
    );
    const label = (
      primary?.textContent ||
      element.getAttribute('data-label') ||
      element.getAttribute('aria-label') ||
      optionText(element)
    )
      .trim()
      .replace(/\s+/g, ' ');
    if (!label) return [];
    const description = element.querySelector(optionDescription)?.textContent?.trim();
    const badges = [
      ...new Set(
        [...element.querySelectorAll(`${optionBadge}, span`)].flatMap((badge) => {
          const text = badge.textContent?.trim() ?? '';
          if (!text || badge.closest(optionDescription)) return [];
          return badge.matches(optionBadge) || (!badge.children.length && isModelStatusBadge(text))
            ? [text]
            : [];
        }),
      ),
    ];
    return [
      {
        element,
        id:
          element.id ||
          element.getAttribute('data-value') ||
          element.getAttribute('data-testid') ||
          `${index}:${label}`,
        label,
        ...(description ? { description } : {}),
        ...(badges.length ? { badges } : {}),
        selected: isNativeModelOptionSelected(element),
        disabled: element.matches(
          ":disabled, [disabled], [aria-disabled='true'], [data-disabled]:not([data-disabled='false'])",
        ),
      },
    ];
  });
}

export function findNativeModelMenu(root: Document, trigger?: Element | null): HTMLElement | null {
  const control = trigger ?? findModelSelectorTrigger(root);
  if (!control) return null;
  for (const menu of controlledModelContent(root, control)) {
    if (menu !== control && availableHostElement(menu)) return menu;
  }
  const semantic = [
    ...root.querySelectorAll<HTMLElement>(
      [
        "[data-testid*='model' i][role='listbox']",
        "[data-testid*='model' i][role='menu']",
        "[data-testid*='model-selector' i]:not([data-testid='model-selector-trigger'])",
      ].join(', '),
    ),
  ].find(
    (menu) =>
      menu !== control &&
      !menu.contains(control) &&
      !menu.closest(nativeEffortSelector) &&
      availableHostElement(menu) &&
      (menu.matches(modelMenuContent) || readNativeModelOptions(menu).length > 0),
  );
  if (semantic) return semantic;
  if (control.getAttribute('aria-expanded') === 'false') return null;
  return (
    [...root.querySelectorAll<HTMLElement>(modelMenuContent)].find(
      (menu) =>
        !menu.closest(nativeEffortSelector) &&
        availableHostElement(menu) &&
        readNativeModelOptions(menu).some(
          ({ label, element }) =>
            !element.closest(nativeEffortSelector) &&
            (/\b(gemini|claude|gpt|orchestrator|o[1-9])\b/i.test(label) ||
              /model/i.test(element.getAttribute('data-testid') ?? '')),
        ),
    ) ?? null
  );
}

export function findNativeEffortSubmenu(root: Document, parentMenu: Element) {
  const candidates = [
    ...root.querySelectorAll<HTMLElement>(
      "[role='menu'], [role='listbox'], [data-radix-menu-content], [data-radix-menu-sub-content]",
    ),
  ];
  for (const container of candidates) {
    if (container === parentMenu || container.contains(parentMenu)) continue;
    if (!availableHostElement(container)) continue;
    const options = readNativeModelOptions(container).filter(({ label }) => normalizeEffort(label));
    if (options.length >= 2) return { container, options };
  }
  return null;
}

export function findNativeEffortControl(root: Document, menu?: Element | null) {
  const controls = [...root.querySelectorAll<HTMLElement>(nativeEffortSelector)].filter(
    (element) => {
      if (!availableHostElement(element)) return false;
      // Never treat a model option row (e.g. "Gemini Neon Medium New") as a standalone effort control.
      if (
        menu?.contains(element) &&
        element.matches(optionRoles) &&
        /\b(gemini|claude|gpt|orchestrator|o[1-9])\b/i.test(optionText(element))
      )
        return false;
      return true;
    },
  );
  const control =
    controls.find((node) => menu?.contains(node)) ??
    controls.find((node) => insideModelComposer(node));
  if (control) {
    const container =
      controlledModelContent(root, control).find((element) => availableHostElement(element)) ??
      control;
    const options = readNativeModelOptions(container).filter(({ label }) => normalizeEffort(label));
    return { element: control, container, options };
  }
  const scopes = [menu, root.querySelector(composerCard), root.querySelector(chat.composer)].filter(
    (scope): scope is Element => Boolean(scope),
  );
  for (const scope of scopes) {
    for (const group of scope.querySelectorAll<HTMLElement>(
      "[role='radiogroup'], [role='tablist'], [role='group']",
    )) {
      if (!availableHostElement(group)) continue;
      const options = readNativeModelOptions(group).filter(({ label }) => normalizeEffort(label));
      if (options.length >= 2) return { element: group, container: group, options };
    }
  }
  return null;
}
