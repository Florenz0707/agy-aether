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
export const protectedRoots = [
  '.xterm',
  '.google-symbols',
  '.codicon',
  "[class*='material-symbols']",
];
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
