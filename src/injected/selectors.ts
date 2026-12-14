import { isRecord } from '../shared/protocol.ts';
import { isConversationId, isSafePartitionKey } from '../shared/telemetry.ts';

export const chat = {
  response: "[data-testid='agent-response']",
  markdown: '[data-markdown-root]',
  userStep: "[data-testid='user-input-step']",
  userBubble: "[data-testid='user-message-bubble']",
  conversation: "[data-testid='conversation-view']",
  composer: "[data-testid='agent-input-box']",
  workedFor: "[data-testid='worked-for-collapsible']",
  toolGroup: "[data-testid='tool-group-collapsible']",
  systemToolbar: "[data-testid='cascade-system-message-toolbar']",
};

export const codeSelector = ':is(pre, code, kbd, samp, .font-mono, .code-block, .monaco-editor)';
export const codeTextSelector = `${codeSelector}, ${codeSelector} *`;
const protectedClasses = ['xterm', 'google-symbols', 'codicon'];
const i18nContentClasses = ['monaco-editor', 'code-block', 'post-body', 'post-md', 'swarm-title'];
const symbolClass = 'material-symbols';
export const protectedRoots = [
  ...protectedClasses.map((name) => `.${name}`),
  `[class*='${symbolClass}']`,
];

export const i18nProtectedRoots = [
  chat.markdown,
  chat.userBubble,
  "[data-testid='planner-response-text']",
  '[data-project-label]',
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
const menuContext = [...menuRoles, "[role='listbox']", "[role='tooltip']", 'label'];
const controlContext = [
  ...menuContext,
  "[role='combobox']",
  "[role='tab']",
  "[role='radio']",
  "[role='button']",
  'button',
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
  const text = label.trim().toLowerCase();
  if (menuLabels.has(text)) return element.closest(menuSelector) !== null;
  if (controlLabels.has(text)) return element.closest(controlSelector) !== null;
  return true;
}

const conversationRows =
  "[data-testid='conversation-row-sidebar'], [data-testid='conversation-row-history']";
const conversationActions = [
  ...menuRoles,
  "[role='tooltip']",
  "[aria-haspopup='menu']",
  "[data-testid*='actions']",
].join(', ');

export function isI18nConversationTitle(element: Element) {
  const link = element.closest('a[href]');
  if (link?.getAttribute('href')?.startsWith('/c/')) {
    const title = element.closest("[data-testid*='conversation-title']");
    if (title && link.contains(title)) return true;
    const action = element.closest("button, [role='button']");
    if (action && action !== link && link.contains(action) && !action.matches(conversationRows))
      return false;
    return true;
  }
  const row = element.closest(conversationRows);
  if (!row) return false;
  const title = element.closest("[data-testid*='conversation-title']");
  if (title && row.contains(title)) return true;
  const action = element.closest(conversationActions);
  return !action || action === row || !row.contains(action);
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

export function changesI18nClassProtection(before: string | null, after: string | null) {
  return i18nCodeClass.test(before ?? '') !== i18nCodeClass.test(after ?? '');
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

export function findTitlebarActions(root: Pick<ParentNode, 'querySelector'> = document) {
  const explicit = findAnchor(root, titlebarActions);
  return explicit ?? findTitlebar(root)?.querySelector('.titlebar-right') ?? null;
}

const composerTelemetry = [
  "[data-testid='composer-telemetry-anchor']",
  "[data-testid='agent-input-toolbar']",
  "[data-testid='composer-toolbar']",
];
const composerCard = '.surface-composer-card';
const modelSelectorTrigger = "[data-testid='model-selector-trigger']";
const conversationAttributes = ['data-conversation-id', 'data-cascade-id', 'data-trajectory-id'];
const conversationIdSelector = conversationAttributes.map((name) => `[${name}]`).join(', ');
const responseStepAttributes = ['data-step-index', 'data-step_index', 'data-response-step-index'];
const responseTurnAttributes = ['data-turn-index', 'data-turn_index'];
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

export function findAssistantResponseAnchors(root: Document): Element[] {
  const conversation = root.querySelector(chat.conversation);
  return Array.from((conversation ?? root).querySelectorAll(chat.response));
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

function fiberConversationId(root: Document, view: Element | null) {
  function inspect(fiber: Record<string, unknown>) {
    const props = fiber.memoizedProps;
    const state = fiber.memoizedState;
    for (const source of [props, field(props, 'value'), state, field(state, 'memoizedState')]) {
      const cascadeContext = field(source, 'cascadeContext');
      const id = [
        field(field(source, 'overview'), 'cascadeId'),
        field(cascadeContext, 'cascadeId'),
        field(field(cascadeContext, 'state'), 'conversationId'),
        field(source, 'effectiveCascadeId'),
      ].find(isConversationId);
      if (id) return id;
    }
  }

  const container = root.querySelector('#root');
  const composer = root.querySelector(`${chat.composer}, [aria-label="Message input"]`);
  const visited = new Set<unknown>();
  const trees: unknown[] = [];
  const maxFibers = 6000;
  for (const node of [composer, view, container, container?.firstElementChild ?? null, root.body]) {
    const tree = reactFiber(node, '__reactContainer$');
    if (tree) trees.push(field(field(tree, 'stateNode'), 'current') ?? tree);
    for (
      let fiber = reactFiber(node, '__reactFiber$');
      isRecord(fiber) && !visited.has(fiber) && visited.size < maxFibers;
      fiber = fiber.return
    ) {
      visited.add(fiber);
      const id = inspect(fiber);
      if (id) return id;
      if (!fiber.return) trees.push(field(fiber.stateNode, 'current') ?? fiber);
    }
  }

  const walked = new Set<unknown>();
  while (trees.length && walked.size < maxFibers) {
    const fiber = trees.pop();
    if (!isRecord(fiber) || walked.has(fiber)) continue;
    walked.add(fiber);
    const id = visited.has(fiber) ? undefined : inspect(fiber);
    if (id) return id;
    if (fiber.sibling) trees.push(fiber.sibling);
    if (fiber.child) trees.push(fiber.child);
  }
  return null;
}

export function findActiveConversationId(root: Document): string | null {
  const href = root.defaultView?.location?.href;
  const url = href ? URL.parse(href) : null;
  if (url) {
    const params = ['conversationId', 'conversation_id', 'cascadeId', 'cascade_id', 'trajectoryId'];
    const route = /(?:^|\/)(?:c|conversation|conversations|cascade)\/([^/?#]+)(?=$|[/?#])/i;
    const hashQuery = new URLSearchParams(url.hash.split('?')[1]);
    const fromUrl = [
      route.exec(url.pathname)?.[1],
      route.exec(url.hash.slice(1))?.[1],
      ...params.flatMap((name) => [url.searchParams.get(name), hashQuery.get(name)]),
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
    conversationId(root.querySelector("[data-testid='active-conversation']")) ??
    selected ??
    fiberConversationId(root, view)
  );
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
const sidebarConversationRows =
  "[data-testid='conversation-row-sidebar'], [data-testid='conversation-row-history']";
export const sidebarSectionHeaders =
  "[data-testid='section-header'], [data-sidebar-section-drop-id='main-section-header'], [data-sidebar-section-drop-id='standalone']";
export const sidebarProjectAttributes = [
  'data-testid',
  'role',
  'aria-label',
  'title',
  'href',
  'data-sidebar-section-drop-id',
  'data-project-label',
  'data-index',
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

export function findSidebarProjectItems(container: Element): Element[] {
  const explicitSelector = `${projectItemSelector}, ${projectIdentitySelector}`;
  const items = Array.from(
    container.querySelectorAll(`${explicitSelector}, ${projectLinkSelector}`),
  ).filter((item) => {
    if (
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
