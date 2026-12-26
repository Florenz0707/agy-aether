import {
  UNKNOWN_HOST_VERSION,
  type HostVersionInfo,
  type ModuleHealthEntry,
} from '../shared/compat.ts';
import type { AetherConfig } from '../shared/config.ts';
import type { OpenFileInput, WorkspaceEditor } from '../shared/protocol.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import { getModelPickerDiagnostics } from './model-picker.ts';
import { getPartitionsDiagnostics } from './partitions-ui.ts';
import {
  chat,
  field,
  findActiveConversationId,
  findEffectSurface,
  reactFiber,
} from './selectors.ts';
import { createButton, createToastManager, ensureUiKitStyle } from './ui-kit.ts';

const marker = 'data-aether-ui';
const kitStyle = 'style[data-aether-ui="ui-kit-style"]';
const conversationScope = [
  chat.conversation,
  "[data-testid='active-conversation']",
  '.surface-conversation',
].join(', ');
const chatScope = [
  conversationScope,
  "[data-testid='planner-response-text']",
  chat.response,
  chat.userStep,
  chat.userMessage,
  chat.toolGroup,
  chat.markdown,
  '.post-body',
  '.post-md',
  '.prose',
].join(', ');
const workspaceAttributes = [
  'data-workspace-root',
  'data-workspace-path',
  'data-workspace-uri',
  'data-project-root',
  'data-project-path',
];
const workspaceFields = new Set([
  'workspaceroot',
  'workspacepath',
  'workspaceuri',
  'workspacefolder',
  'workspacefolders',
  'projectroot',
  'projectpath',
  'reporoot',
  'rootpath',
  'rooturi',
  'cwd',
  'repositoryroot',
  'activeworkspace',
]);
const fileAttributes = [
  'data-file-path',
  'data-path',
  'data-filepath',
  'data-file',
  'data-uri',
  'data-file-uri',
  'data-resource-uri',
  'data-full-path',
  'data-relative-path',
  'data-abs-path',
  'data-href',
  'href',
  'title',
  'aria-label',
];
const fileFields = new Set([
  'filepath',
  'fullpath',
  'absolutepath',
  'abspath',
  'relativepath',
  'relpath',
  'fspath',
  'fileuri',
  'resourceuri',
  'uri',
  'path',
  'href',
  'url',
  'targetfile',
  'targetpath',
  'sourcefile',
  'documentpath',
  'artifactpath',
  'directorypath',
  'searchpath',
]);
const nestedFields = new Set([
  'file',
  'item',
  'node',
  'resource',
  'entry',
  'link',
  'data',
  'step',
  'toolcall',
  'call',
  'args',
  'arguments',
  'metadata',
  'change',
  'diff',
  'artifact',
  'payload',
  'params',
]);
const workspaceContainers = new Set([
  ...nestedFields,
  'workspace',
  'project',
  'value',
  'state',
  'context',
]);
const fileRows =
  "div, button, li, a, tr, [role='treeitem'], [role='listitem'], [role='row'], [role='button']";
const fileContainers = `${fileRows}, span, code, kbd, samp, [role='tab'], [data-testid*='file' i], [data-testid*='code' i], [data-testid*='tool' i]`;
const fileChild = "a[href], code, button, span, [data-testid*='file' i]";
const cardScope =
  "tr, [role='row'], [role='button'], [role='treeitem'], button, [data-testid*='file' i], [data-testid*='tool' i]";
const pathEvidence = fileAttributes.filter(
  (name) => name !== 'href' && name !== 'data-href' && name !== 'aria-label',
);
const fileEvidence = ['a[href]', ...pathEvidence.map((name) => `[${name}]`)].join(', ');
const editable = "input, textarea, [contenteditable='true'], [contenteditable='']";
const excluded = `.xterm, ${editable}`;
const excludedSurface = [
  "[data-testid='sidebar']",
  'aside',
  'nav',
  "[data-testid='conversation-row-sidebar']",
  "[data-testid='conversation-row-history']",
  "[data-testid='project-name']",
  "[data-testid='workspace-name']",
  '[data-aether-partition-member]',
  "[data-testid='titlebar']",
  "[data-testid='titlebar-actions']",
  "[data-testid='agent-input-box']",
].join(', ');
const styles = `
[data-aether-ui="file-context-menu"], [data-aether-ui="file-context-submenu"] {
  position: fixed; z-index: 10001; inline-size: max-content;
  max-inline-size: calc(100vw - 16px); max-block-size: calc(100vh - 16px); overflow: auto;
  padding: 4px; border: 1px solid var(--aether-ui-border); border-radius: 9px;
  background: var(--aether-ui-popover); box-shadow: var(--aether-ui-shadow);
}
[data-aether-ui="file-context-menu"] button {
  display: grid; justify-items: start; inline-size: 100%; text-align: start; white-space: normal;
}
[data-aether-ui="file-context-menu"] hr { border: 0; border-block-start: 1px solid var(--aether-ui-border); margin: 4px 2px; }
[data-aether-ui="file-context-submenu-status"], [data-aether-ui="file-context-status"] { padding: 5px 9px; color: var(--aether-ui-muted); }
[data-aether-ui="file-context-status"][data-tone="error"] { color: var(--aether-ui-danger); }
`;

type FileReference = Pick<OpenFileInput, 'path' | 'line' | 'column'>;
const absolutePath = /^(?:\/(?!\/)|[a-z]:[\\/])/i;
const lineSuffix = /:(\d+)(?::(\d+))?(?:-\d+(?::\d+)?)?$/;

const fileUrl = /^(?:file|vscode|cursor|antigravity|vscode-file|antigravity-file):\/\//i;
const hashLocation = /^#L?(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/i;
const cardVerb =
  /^(?:(?:read(?:ing)?|edit(?:ed|ing)?|view(?:ed|ing)?|analyzed|created|deleted|updated|wrote|open|reveal)(?: file)?|file|(?:已经?|正在)?(?:读取|编辑|查看|分析|创建|删除|修改))(?:\s*[:：]\s*|\s+)/i;
const verbChip = /^(?:已经?|正在)(?:读取|编辑|查看|分析|创建|删除|修改)[：:]?$/;
const badge =
  /(?:modified|added|deleted|renamed|untracked|staged|unstaged|read[ -]only|diff|open|accept|reject|stage|unstage|discard|revert|view|已修改|新增|已删除|未跟踪|查看|打开|还原|撤销)/i;
const stats =
  /(?:[+-]\d+(?:,?\s*[+-]\d+)*|\d+\s*(?:files?|lines?)|\d+(?:\.\d+)?\s*(?:ms|s|bytes?|[KM]i?B))/i;
const metadata = `(?:${badge.source}|${stats.source}|[MADRU?])`;
const trailingMetadata = new RegExp(
  `(?:\\s+(?:[·•]\\s*)?(?:\\(${metadata}\\)|${metadata}))+$`,
  'i',
);
const rowMetadata = new RegExp(`^(?:\\(${metadata}\\)|${metadata}|\\d+)$`, 'i');
const cardLocation =
  /\s+(?:[·•]\s*)?(?:\((?:lines?\s+|第\s*)?(L?\d+(?:C\d+)?(?:\s*[-–]\s*L?\d+(?:C\d+)?)?)(?:\s*行)?\)|(?:lines?\s+|第\s*)?(L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|\d+\s*[-–]\s*\d+|\d+(?=\s*行))(?:\s*行)?|lines?\s+(\d+))$/i;
const projectDirectories = new Set([
  'src',
  'tests',
  'test',
  'docs',
  'scripts',
  'lib',
  'app',
  'apps',
  'packages',
  'public',
]);
const specialBasename =
  /^(?:Makefile|GNUmakefile|Dockerfile|Containerfile|LICENSE|LICENCE|README|COPYING|CHANGELOG|NOTICE|AUTHORS|Gemfile|Rakefile|Procfile|Jenkinsfile|\.gitignore|\.gitattributes|\.dockerignore|\.editorconfig|\.env(?:\.[\w-]+)?)$/i;
const basenameExtension =
  /^(?:[^.]+\.)+(?:[cm]?[jt]sx?|jsonc?|mdx?|txt|css|s[ac]ss|less|html?|xml|ya?ml|toml|ini|conf|sql|py|rb|go|rs|java|kt|swift|[ch]|cc|cpp|hpp|cs|sh|zsh|fish|vue|svelte|svg|png|jpe?g|webp|gif|pdf|lock|log|proto)$/i;

function parseFileReference(
  value: string,
  mode: 'text' | 'basename' | 'label' | 'attribute' = 'text',
): FileReference | undefined {
  if (value.length > 4096 || hasUnsafeControl(value)) return;
  const text = value.trim();
  if (!text || /[\r\n\t]/.test(text)) return;
  const label =
    mode === 'attribute' || fileUrl.test(text)
      ? text
      : text.replace(cardVerb, '').replace(trailingMetadata, '');
  const wrapped = /^(["'`])(.+)\1$/.exec(label);
  let path = wrapped?.[2] ?? label;
  const isFileUrl = fileUrl.test(path);
  let hash: RegExpExecArray | null = null;
  if (isFileUrl) {
    try {
      const url = new URL(path);
      const authority = url.host.toLowerCase();
      if (url.protocol === 'file:') {
        if (authority && authority !== 'localhost') return;
      } else if (url.protocol.endsWith('-file:')) {
        const app = url.protocol.replace('-file:', '-app');
        if (authority && !['file', 'localhost', app].includes(authority)) return;
      } else if (authority !== 'file') return;
      if (url.username || url.password) return;
      hash = hashLocation.exec(url.hash);
      if (url.hash && !hash) return;
      path = decodeURIComponent(url.pathname);
    } catch {
      return;
    }
    if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
  }

  if (!isFileUrl) {
    const fragment = /#[^#]+$/.exec(path);
    hash = fragment && hashLocation.exec(fragment[0]);
    if (hash && fragment) path = path.slice(0, fragment.index);
  }
  const location = lineSuffix.exec(path);
  if (location) path = path.slice(0, location.index);
  const explicit = mode === 'attribute';
  const windows = /^[a-z]:[\\/]/i.test(path);
  if (
    !path ||
    /[<>|\r\n\t]/.test(path) ||
    hasUnsafeControl(path) ||
    (!windows && /^[a-z][\w+.-]*:/i.test(path)) ||
    path.startsWith('//')
  )
    return;
  const rooted = absolutePath.test(path) || path.startsWith('~/');
  const segments = (windows ? path.slice(2) : path).split(/[\\/]/);
  const leaf = segments.at(-1) ?? '';
  const hasExtension = /[^.]\.[\p{L}\d_-]+$/u.test(leaf);
  const knownBasename =
    specialBasename.test(leaf) || (!/\s/.test(leaf) && basenameExtension.test(leaf));
  if (
    (!leaf && (!explicit || !rooted)) ||
    (!explicit &&
      !isFileUrl &&
      !wrapped &&
      /\s/.test(path) &&
      !(mode === 'label' && rooted && hasExtension)) ||
    (!rooted &&
      !explicit &&
      !location &&
      !hash &&
      !/^\.{1,2}[\\/]/.test(path) &&
      !hasExtension &&
      !specialBasename.test(leaf))
  )
    return;
  if (
    !rooted &&
    !explicit &&
    segments.length === 1 &&
    !((mode === 'basename' || mode === 'label') && knownBasename) &&
    !(location && hasExtension)
  )
    return;

  const line = Number(hash?.[1] ?? location?.[1]);
  const column = Number(hash ? hash[2] : location?.[2]);
  return {
    path: windows || !rooted ? path.replaceAll('\\', '/') : path,
    ...(Number.isSafeInteger(line) && line > 0 ? { line } : {}),
    ...(Number.isSafeInteger(line) && line > 0 && Number.isSafeInteger(column) && column > 0
      ? { column }
      : {}),
  };
}

function hasUnsafeControl(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) return true;
  }
  return false;
}

function extractFileFromCardText(text: string): FileReference | undefined {
  if (text.length > 260 || hasUnsafeControl(text)) return;
  // Recognize card metadata around one path. Free-form prose may mention the same filename.
  let label = text.trim().replace(/[\r\n\t]+/g, ' ');
  if (!fileUrl.test(label)) label = label.replace(cardVerb, '');
  label = label.replace(trailingMetadata, '');
  const location = cardLocation.exec(label);
  if (location) label = label.slice(0, location.index).replace(trailingMetadata, '');
  if (fileUrl.test(label) && /\s/.test(label)) return;
  const file = parseFileReference(label, 'basename');
  if (!file || !location || file.line !== undefined) return file;
  const hash = hashLocation.exec(
    `#${(location[1] ?? location[2] ?? location[3] ?? '').replace(/\s/g, '').replace('–', '-')}`,
  );
  const line = Number(hash?.[1]);
  const column = Number(hash?.[2]);
  if (!Number.isSafeInteger(line) || line < 1) return file;
  return {
    ...file,
    line,
    ...(Number.isSafeInteger(column) && column > 0 ? { column } : {}),
  };
}

function probe<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    // Host-owned React data can contain getters or revoked proxies.
    return undefined;
  }
}

function reactField(value: unknown, key: string) {
  return probe(() => field(value, key));
}

function* reactProps(element: Element, visited: Set<unknown>) {
  yield probe(() => reactFiber(element, '__reactProps$'));
  const container = probe(() => reactFiber(element, '__reactContainer$'));
  const current =
    reactField(reactField(container, 'stateNode'), 'current') ??
    reactField(container, 'current') ??
    container;
  const start =
    probe(() => reactFiber(element, '__reactFiber$')) ?? reactField(current, 'child') ?? current;
  let fiber = start;
  const seen = new Set<unknown>();
  for (let depth = 0; fiber && depth < 24 && !seen.has(fiber); depth++) {
    seen.add(fiber);
    if (!visited.has(fiber)) {
      visited.add(fiber);
      yield reactField(fiber, 'memoizedProps');
      yield reactField(fiber, 'pendingProps');
    }
    fiber = reactField(fiber, 'return');
  }
}

function* propValues(
  source: unknown,
  fields: ReadonlySet<string>,
  containers: ReadonlySet<string>,
  depth: number,
  localObjectPrototype: unknown,
  visited = new WeakSet<object>(),
): Generator<[string, unknown]> {
  if (!source || typeof source !== 'object' || visited.has(source)) return;
  const prototype: unknown = probe(() => Object.getPrototypeOf(source) as unknown);
  if (
    prototype !== Object.prototype &&
    prototype !== null &&
    (localObjectPrototype === undefined || prototype !== localObjectPrototype)
  )
    return;
  visited.add(source);
  const nested: unknown[] = [];
  for (const name of probe(() => Object.keys(source)) ?? []) {
    const key = name.toLowerCase();
    const value = probe(() => Object.getOwnPropertyDescriptor(source, name)?.value as unknown);
    if (fields.has(key)) yield [key, value];
    if (depth && containers.has(key)) nested.push(value);
  }
  for (const value of nested) {
    yield* propValues(value, fields, containers, depth - 1, localObjectPrototype, visited);
  }
  visited.delete(source);
}

function pathValue(value: unknown, mode: 'text' | 'attribute') {
  if (typeof value === 'string') return parseFileReference(value, mode);
  const scheme = reactField(value, 'scheme');
  if (scheme !== undefined && scheme !== 'file') return;
  const path = reactField(value, 'fsPath') ?? reactField(value, 'path');
  if (typeof path === 'string') return parseFileReference(path, mode);
}

function* attributeFiles(element: Element, names: readonly string[] = fileAttributes) {
  for (const name of names) {
    const value = element.getAttribute(name);
    if (!value) continue;
    const mode =
      name === 'title' || name === 'aria-label'
        ? 'label'
        : name === 'href' || name === 'data-href'
          ? 'text'
          : 'attribute';
    const file =
      parseFileReference(value, mode) ??
      (mode === 'label' ? extractFileFromCardText(value) : undefined);
    if (file) yield file;
  }
}

function* elementFiles(element: Element, visited: Set<unknown>) {
  yield* attributeFiles(element);
  const localPrototype = probe(() => element.ownerDocument.defaultView?.Object.prototype);
  for (const props of reactProps(element, visited)) {
    for (const [name, value] of propValues(props, fileFields, nestedFields, 3, localPrototype)) {
      const file = pathValue(value, name === 'href' || name === 'url' ? 'text' : 'attribute');
      if (file) yield file;
    }
  }
}

function isRowMetadata(label: string) {
  return !label || rowMetadata.test(label) || verbChip.test(label);
}

function rowDirectory(label: string) {
  const path = label.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '');
  const leaf = path.split('/').at(-1) ?? '';
  if (
    /^[\p{L}\d_.-]+(?:\/[\p{L}\d_.-]+)*$/u.test(path) &&
    !path.split('/').some((part) => part === '.' || part === '..') &&
    !specialBasename.test(leaf) &&
    !/[^.]\.[\p{L}\d_-]+$/u.test(leaf) &&
    (projectDirectories.has(path) || path.includes('/') || label.startsWith('./'))
  )
    return path;
}

function* rowLabels(node: Node, depth: number): Generator<string> {
  if (node.nodeType !== 1 && node.nodeType !== 3) return;
  const element = node.nodeType === 1 ? (node as Element) : undefined;
  if (element?.matches(`svg, [data-aether-ui], ${excluded}`)) return;
  if (depth && element?.children.length) {
    for (const child of element.childNodes) yield* rowLabels(child, depth - 1);
    return;
  }
  const label = node.textContent?.trim() ?? '';
  if (isRowMetadata(label)) return;
  if (extractFileFromCardText(label) || rowDirectory(label)) {
    yield label;
  } else {
    for (const line of label.split(/\r\n?|\n|\t/)) {
      if (!isRowMetadata(line.trim())) yield line.trim();
    }
  }
}

function splitFileRow(element: Element, child: Element | null) {
  if (!element.matches(fileRows)) return;
  const text = element.textContent ?? '';
  if (text.length > 260 || hasUnsafeControl(text)) return;
  if (
    child &&
    !child.matches('svg') &&
    ![...rowLabels(child, 1)].some(
      (label) => rowDirectory(label) || extractFileFromCardText(label),
    ) &&
    !isRowMetadata(child.textContent?.trim() ?? '') &&
    !element.matches(cardScope)
  )
    return;
  const labels = [...rowLabels(element, 2)];
  if (labels.length > 8) return;
  const card = extractFileFromCardText(labels.join(' '));
  if (card?.line !== undefined) return card;
  const files: FileReference[] = [];
  const directories = new Set<string>();
  for (const label of labels) {
    const directory = rowDirectory(label);
    if (directory) {
      directories.add(directory);
      continue;
    }
    const file = extractFileFromCardText(label);
    if (!file && cardLocation.test(` ${label}`)) continue;
    if (!file) return;
    files.push(file);
  }
  const [file] = files;
  if (!file || files.length > 1 || directories.size > 1) return;
  const [directory] = directories;
  return directory && !file.path.includes('/')
    ? { ...file, path: `${directory}/${file.path}` }
    : file;
}

function wrappedFile(element: Element) {
  if (!element.matches(cardScope)) return;
  const text = element.textContent ?? '';
  if (text.length > 260 || hasUnsafeControl(text)) return;
  let candidate: FileReference | undefined;
  for (const label of element.querySelectorAll(fileChild)) {
    if (label.closest(`[data-aether-ui], ${excluded}`)) continue;
    const file =
      attributeFiles(label).next().value ??
      (!label.children.length ? extractFileFromCardText(label.textContent ?? '') : undefined);
    if (!file) continue;
    if (candidate && candidate.path !== file.path) return;
    candidate = file;
  }
  if (!candidate) return;
  // Plain text may describe a file without making the whole row a file target.
  const candidateLeaf = candidate.path.split(/[\\/]/).at(-1);
  for (const label of rowLabels(element, 5)) {
    const file = extractFileFromCardText(label);
    if (
      !rowDirectory(label) &&
      !cardLocation.test(` ${label}`) &&
      (!file || file.path.split(/[\\/]/).at(-1) !== candidateLeaf)
    )
      return;
  }
  return candidate;
}

function* containerFiles(element: Element, visited: Set<unknown>, child: Element | null) {
  yield* elementFiles(element, visited);
  if (!element.matches(fileContainers)) return;
  const text = element.textContent?.trim() ?? '';
  const file = rowDirectory(text) ? undefined : extractFileFromCardText(text);
  if (file?.line !== undefined) yield file;
  const split = splitFileRow(element, child);
  if (split) yield split;
  if (file) yield file;
  const wrapped = wrappedFile(element);
  if (wrapped) yield wrapped;
}

function parentAcrossShadow(element: Element): Element | null {
  return element.parentElement ?? (element.getRootNode?.() as ShadowRoot | undefined)?.host ?? null;
}

function uniquePath(paths: Iterable<string | undefined>) {
  const matches = new Set<string>();
  for (const path of paths) {
    if (path) matches.add(path);
    if (matches.size > 1) return;
  }
  return matches.values().next().value;
}

function findFile(target: Element, top: Document) {
  const visited = new Set<unknown>();
  let fallback: FileReference | undefined;
  let child: Element | null = null;
  for (
    let element: Element | null = target, depth = 0;
    element && depth < 16;
    child = element, element = parentAcrossShadow(element), depth++
  ) {
    if (element.matches('body, html, [data-aether-ui]')) break;
    for (const file of containerFiles(element, visited, child)) {
      if (file.path.includes('/') && (!fallback || file.path.endsWith(`/${fallback.path}`))) {
        return { ...fallback, ...file };
      }
      if (!file.path.includes('/')) fallback ??= file;
    }
  }
  if (!fallback) return;
  const suffix = `/${fallback.path}`;
  const local = target.ownerDocument;
  const path =
    uniquePath(pathsEndingIn(local, suffix)) ??
    (local !== top ? uniquePath(pathsEndingIn(top, suffix)) : undefined);
  return path ? { ...fallback, path } : fallback;
}

function* documentPaths(doc: Document) {
  for (const node of doc.querySelectorAll(fileEvidence)) {
    if (node.closest('[data-aether-ui]')) continue;
    const href = node.matches('a') ? node.getAttribute('href') : null;
    if (href && (fileUrl.test(href) || absolutePath.test(href) || href.startsWith('~/'))) {
      const path = parseFileReference(href)?.path;
      if (path) yield path;
    }
    for (const file of attributeFiles(node, pathEvidence)) {
      yield file.path;
    }
  }
}

function* pathsEndingIn(doc: Document, suffix: string) {
  for (const path of documentPaths(doc)) {
    if (path.endsWith(suffix)) yield path;
  }
}

function inferWorkspaceRoot(doc: Document, relative: string) {
  const parts = relative.split('/');
  if (parts.some((part) => part === '..' || part === '.')) return;
  let best = 0;
  const roots = new Set<string>();
  for (const path of documentPaths(doc)) {
    if (!absolutePath.test(path) && !path.startsWith('~/')) continue;
    const segments = path.split('/');
    for (let start = 1; start < segments.length - 1; start++) {
      let shared = 0;
      while (shared < parts.length && parts[shared] === segments[start + shared]) shared++;
      if (
        shared < best ||
        (shared < 2 && !(shared === 1 && projectDirectories.has(parts[0] ?? '')))
      )
        continue;
      const root = segments.slice(0, start).join('/');
      if (!root || /^(?:~|\/(?:Users|home)(?:\/[^/]+)?|[a-z]:)$/i.test(root)) continue;
      if (shared > best) {
        best = shared;
        roots.clear();
      }
      roots.add(root);
    }
  }
  return uniquePath(roots);
}

function closestAttribute(target: Element, names: readonly string[]) {
  for (let element: Element | null = target; element; element = parentAcrossShadow(element)) {
    for (const name of names) {
      const value = element.getAttribute(name);
      if (value) {
        const path = parseFileReference(value, 'attribute')?.path;
        if (path && (absolutePath.test(path) || path.startsWith('~/'))) return path;
      }
    }
  }
}

function workspaceRoot(target: Element, relativePath: string) {
  const doc = target.ownerDocument;
  const localPrototype = probe(() => doc.defaultView?.Object.prototype);
  const conversation = target.closest(conversationScope) ?? doc.querySelector(conversationScope);
  const app = doc.querySelector('#root');
  const visited = new Set<unknown>();
  const local = closestAttribute(target, workspaceAttributes);
  if (local) return local;

  const ancestors: Element[] = [];
  for (
    let node: Element | null = target;
    node && ancestors.length < 16;
    node = parentAcrossShadow(node)
  ) {
    ancestors.push(node);
  }
  const anchors = [
    ...ancestors,
    conversation,
    conversation?.firstElementChild,
    app,
    app?.firstElementChild,
  ];
  for (const element of anchors) {
    if (!element) continue;
    for (const props of reactProps(element, visited)) {
      for (const [name, value] of propValues(
        props,
        workspaceFields,
        workspaceContainers,
        2,
        localPrototype,
      )) {
        const folder =
          name === 'workspacefolders'
            ? probe(() => (Array.isArray(value) ? (value[0] as unknown) : value))
            : value;
        const path = (
          pathValue(folder, 'attribute') ??
          pathValue(reactField(folder, 'uri') ?? reactField(folder, 'rootUri'), 'attribute')
        )?.path;
        if (path && (absolutePath.test(path) || path.startsWith('~/'))) return path;
      }
    }
  }

  const conversationRoot = conversation && closestAttribute(conversation, workspaceAttributes);
  if (conversationRoot) return conversationRoot;
  const selector = workspaceAttributes.map((name) => '[' + name + ']').join(', ');
  const roots = new Set<string>();
  for (const node of doc.querySelectorAll(selector)) {
    if (node.closest('[data-aether-ui]')) continue;
    const path = closestAttribute(node, workspaceAttributes);
    if (path) roots.add(path);
  }
  const knownRoot = uniquePath(roots);
  const relative = relativePath.replace(/^\.\//, '');
  if (
    knownRoot ||
    absolutePath.test(relative) ||
    relative.startsWith('~/') ||
    !relative.includes('/')
  )
    return knownRoot;
  return inferWorkspaceRoot(doc, relative);
}

function filePaths(target: Element, path: string, top: Document, frame?: HTMLIFrameElement) {
  const root =
    probe(() => workspaceRoot(target, path)) ??
    (frame ? probe(() => workspaceRoot(frame, path)) : undefined) ??
    (frame ? probe(() => workspaceRoot(top.documentElement, path)) : undefined);
  const home =
    probe(() => closestAttribute(target, ['data-home-dir', 'data-home-path'])) ??
    /^\/(?:Users|home)\/[^/]+/.exec(root ?? '')?.[0];
  const expandHome = (value: string) =>
    value.startsWith('~/') && home && absolutePath.test(home)
      ? `${home.replace(/\/$/, '')}/${value.slice(2)}`
      : value;
  const workspace = root ? expandHome(root).replace(/\/$/, '') : undefined;
  const expanded = expandHome(path);
  const relative = !absolutePath.test(expanded) && !expanded.startsWith('~/');
  const full =
    relative && workspace !== undefined
      ? `${workspace}/${expanded.replace(/^\.\//, '')}`
      : expanded;
  const prefix = workspace === undefined ? undefined : `${workspace}/`;
  return {
    absolute: absolutePath.test(full) ? full : undefined,
    open: absolutePath.test(full) || full.startsWith('~/') ? full : undefined,
    relative: relative
      ? path.replace(/^\.\//, '')
      : prefix && full.startsWith(prefix)
        ? full.slice(prefix.length)
        : (path.split('/').filter(Boolean).at(-1) ?? path),
  };
}

function place(doc: Document, element: HTMLElement, x: number, y: number, submenuAnchor?: DOMRect) {
  const { width, height } = element.getBoundingClientRect();
  const viewportWidth = doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth;
  const viewportHeight = doc.defaultView?.innerHeight ?? doc.documentElement.clientHeight;
  const right = viewportWidth - width - 8;
  const bottom = viewportHeight - height - 8;
  const fitX = x > right && submenuAnchor ? submenuAnchor.left - width : x;
  element.style.left = `${Math.max(8, Math.min(right, fitX))}px`;
  element.style.top = `${Math.max(8, Math.min(bottom, y))}px`;
}

function eventElements(event: Event) {
  const path = event.composedPath?.() ?? [];
  const elements = path.filter((node): node is Element => (node as Node).nodeType === 1);
  if (elements.length) return elements;
  const target = event.target as Node | null;
  const element = target?.nodeType === 1 ? (target as Element) : target?.parentElement;
  return element ? [element] : [];
}

const diagnosticTags = new Set(
  'a article aside body button canvas code dd details div dl dt em footer h1 h2 h3 header html iframe img input kbd label li main nav ol p path pre samp section small span strong summary svg table tbody td textarea th thead tr ul use'.split(
    ' ',
  ),
);
const diagnosticRoles = new Set(
  'article button cell checkbox code dialog document grid gridcell group heading link list listitem main menu menuitem navigation none option presentation region row rowgroup status tab table textbox toolbar tooltip tree treeitem'.split(
    ' ',
  ),
);
// Host attributes can contain arbitrary strings. Export only literal structural identifiers.
const diagnosticTestIds = new Set([
  ...Object.values(chat).flatMap((selector) => {
    const testid = /^\[data-testid='([a-z-]+)'\]$/.exec(selector)?.[1];
    return testid ? [testid] : [];
  }),
  'active-conversation',
  'changes-file-row',
  'changed-files',
  'changed-file-row',
  'composer',
  'composer-card',
  'composer-container',
  'file-chip',
  'file-link',
  'file-row',
  'home-page',
  'home-view',
  'main-content',
  'overview-panel-host',
  'planner-response-text',
  'sidebar',
  'titlebar',
  'titlebar-actions',
  'tool-card',
]);

function elementShape(element: Element) {
  const tag = diagnosticTags.has(element.localName) ? element.localName : 'other';
  const testid = element.getAttribute('data-testid');
  return {
    tag,
    ...(testid && diagnosticTestIds.has(testid) ? { testid } : {}),
  };
}

function targetShape(element: Element) {
  const length = element.textContent?.trim().length ?? 0;
  const role = element.getAttribute('role');
  return {
    ...elementShape(element),
    ...(role && diagnosticRoles.has(role) ? { role } : {}),
    hasHref: element.hasAttribute('href'),
    hasTitle: element.hasAttribute('title'),
    hasFileAttr: fileAttributes.some(
      (name) =>
        name !== 'title' && name !== 'aria-label' && name !== 'href' && element.hasAttribute(name),
    ),
    hasReactProps: Boolean(probe(() => reactFiber(element, '__reactProps$'))),
    textShape: !length ? 'empty' : length <= 24 ? 'len<=24' : length <= 80 ? 'len<=80' : 'len>80',
  } as const;
}

type ContextDecision = {
  enabled: boolean;
  inAetherUi: boolean;
  inExcluded: boolean;
  hadSelection: boolean;
  currentSelection: boolean;
  inChatScope: boolean;
  inEffectSurface: boolean;
  fileKind: 'none' | 'abs' | 'rel' | 'bare';
  hasConversationId: boolean;
  opened: boolean;
  reason:
    | 'disabled'
    | 'aether-ui'
    | 'shift'
    | 'no-target'
    | 'excluded'
    | 'selection'
    | 'no-match'
    | 'probe-error'
    | 'opened';
};

type ContextEvent = {
  kind: 'pointerdown' | 'mousedown' | 'contextmenu';
  source: 'top' | 'iframe';
  defaultPrevented: boolean;
  button: number;
  ctrlKey: boolean;
  shiftKey: boolean;
  decision?: ContextDecision;
  targetChain: ReturnType<typeof targetShape>[];
};

const contextEvents = new WeakMap<Document, ContextEvent[]>();

function frameDocument(frame: HTMLIFrameElement) {
  return probe(() => (frame.contentWindow ? frame.contentDocument : null));
}

function* accessibleFrames(
  root: Document,
  chain: readonly HTMLIFrameElement[] = [],
  visited = new Set<Document>(),
): Generator<{ doc: Document | null; chain: readonly HTMLIFrameElement[] }> {
  if (visited.has(root)) return;
  visited.add(root);
  for (const frame of root.querySelectorAll('iframe')) {
    const child = frameDocument(frame) ?? null;
    const frames = [...chain, frame];
    yield { doc: child, chain: frames };
    if (child) yield* accessibleFrames(child, frames, visited);
  }
}

export function collectUiDiagnostics(
  doc: Document,
  config: AetherConfig,
  ignoredInertRoots?: ReadonlySet<Element>,
  compatibility?: { hostVersion: HostVersionInfo; moduleHealth: readonly ModuleHealthEntry[] },
) {
  const { homeGlow, convGlow, ambientIntensity, homeRipple, convRipple } = config.effects;
  const surface = probe(() => findEffectSurface(doc, ignoredInertRoots));
  const element = surface?.element;
  const glow = [...(doc.body?.children ?? [])].find((child): child is HTMLElement =>
    child.matches('[data-aether-ui="ambient-glow"]'),
  );
  const bounds = element?.getBoundingClientRect();
  const glowBounds = glow?.getBoundingClientRect();
  const theme = glow?.getAttribute('data-theme');
  const opacity = glow?.style.opacity ? Number(glow.style.opacity) : undefined;
  const frames = [...accessibleFrames(doc)];
  return {
    hostVersion: compatibility?.hostVersion ?? UNKNOWN_HOST_VERSION,
    moduleHealth: compatibility?.moduleHealth ?? [],
    flags: {
      enabled: config.enabled,
      fileContextMenu: config.workflow.fileContextMenu,
      homeGlow,
      convGlow,
      ambientIntensity,
      homeRipple,
      convRipple,
    },
    effectSurface: {
      found: Boolean(element),
      isHome: surface?.isHome ?? false,
      hasConversationId: Boolean(surface?.conversationId),
      ...(element ? elementShape(element) : {}),
      ...(bounds ? { rect: { w: bounds.width, h: bounds.height } } : {}),
    },
    ambientGlow: {
      mounted: Boolean(glow),
      ...(theme === 'light' || theme === 'dark' ? { theme } : {}),
      ...(Number.isFinite(opacity) ? { opacity } : {}),
      ...(glowBounds
        ? {
            rect: {
              l: glowBounds.left,
              t: glowBounds.top,
              w: glowBounds.width,
              h: glowBounds.height,
            },
          }
        : {}),
    },
    iframes: { total: frames.length, sameOrigin: frames.filter((frame) => frame.doc).length },
    modelPicker: getModelPickerDiagnostics(doc),
    sidebarPartitions: getPartitionsDiagnostics(doc),
    recentContextEvents: structuredClone(contextEvents.get(doc) ?? []),
  };
}

export function createFileContextMenu(doc: Document): RendererModule {
  const win = doc.defaultView;
  const handledEvents = new WeakSet<Event>();
  const documents = new Map<
    Document,
    { controller: AbortController; observer: MutationObserver | undefined }
  >();
  const frames = new Map<HTMLIFrameElement, AbortController>();
  let context: RendererContext | undefined;
  let lifecycle: AbortController | undefined;
  let menu: HTMLElement | undefined;
  let submenu: HTMLElement | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let previousFocus: HTMLElement | null = null;
  let toastStyle: HTMLStyleElement | undefined;
  let toasts: ReturnType<typeof createToastManager> | undefined;
  let activeToast: HTMLElement | undefined;
  let editors: Promise<WorkspaceEditor[]> | undefined;
  let priorPress:
    { source: Document; time: number; selection: boolean; fromPointer: boolean } | undefined;

  function hasSelection(source: Document) {
    return probe(() => Boolean(source.defaultView?.getSelection?.()?.toString().trim())) ?? false;
  }

  function resetContextSelection() {
    priorPress = undefined;
  }

  function record(
    kind: ContextEvent['kind'],
    event: MouseEvent,
    source: Document,
    path: Element[],
  ) {
    const entries = contextEvents.get(doc) ?? [];
    const entry: ContextEvent = {
      kind,
      source: source === doc ? 'top' : 'iframe',
      defaultPrevented: event.defaultPrevented,
      button: Number.isFinite(event.button) ? event.button : 0,
      ctrlKey: Boolean(event.ctrlKey),
      shiftKey: Boolean(event.shiftKey),
      targetChain: path.slice(0, 8).map(targetShape),
    };
    entries.push(entry);
    if (entries.length > 5) entries.shift();
    contextEvents.set(doc, entries);
    return entry;
  }

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, name: string) {
    const element = doc.createElement(tag);
    element.setAttribute(marker, name);
    return element;
  }

  function cancelSubmenuClose() {
    if (closeTimer !== undefined) clearTimeout(closeTimer);
    closeTimer = undefined;
  }

  function closeMenu(restoreFocus = false) {
    cancelSubmenuClose();
    menu?.remove();
    menu = undefined;
    submenu = undefined;
    if (restoreFocus && previousFocus?.isConnected) previousFocus.focus();
    previousFocus = null;
  }

  function syncToastMotion() {
    const paused = doc.hidden || !doc.hasFocus();
    const animation = paused ? 'paused' : '';
    if (activeToast) activeToast.style.animationPlayState = animation;
    const progress = activeToast?.querySelector<HTMLElement>('.aether-toast-progress');
    if (progress) progress.style.animationPlayState = animation;
  }

  function feedback(message: string) {
    const existing = doc.querySelector<HTMLStyleElement>(kitStyle);
    const content = node('span', 'file-context-toast-content');
    content.textContent = message;
    toasts ??= createToastManager(doc);
    activeToast = toasts.show({ message: content, tone: 'success', key: 'file-context-action' });
    syncToastMotion();
    content.parentElement?.setAttribute(marker, 'file-context-toast-message');
    if (!existing) toastStyle = doc.querySelector<HTMLStyleElement>(kitStyle) ?? undefined;
  }

  async function run(action: () => Promise<string>, failure: string) {
    const owner = lifecycle;
    const parent = menu;
    if (!parent || parent.getAttribute('aria-busy') === 'true') return;
    parent.setAttribute('aria-busy', 'true');
    function report(message: string, tone: 'error') {
      let status = parent?.querySelector<HTMLElement>('[data-aether-ui="file-context-status"]');
      if (!status) {
        status = node('div', 'file-context-status');
        status.setAttribute('role', 'status');
        parent?.append(status);
      }
      status.setAttribute('data-tone', tone);
      status.textContent = message;
    }
    try {
      const message = await action();
      if (owner && lifecycle === owner) {
        if (menu === parent) closeMenu(true);
        feedback(message);
      }
    } catch (error) {
      if (owner && lifecycle === owner && menu === parent) {
        cancelSubmenuClose();
        submenu?.remove();
        submenu = undefined;
        parent
          .querySelector<HTMLElement>('[aria-haspopup="menu"]')
          ?.setAttribute('aria-expanded', 'false');
        report(
          error instanceof Error && error.message ? `${failure}：${error.message}` : failure,
          'error',
        );
      }
    } finally {
      parent.removeAttribute('aria-busy');
    }
  }

  function item(parent: HTMLElement, label: string, onClick: () => void, disabled = false) {
    const { element } = createButton(doc, {
      label,
      variant: 'ghost',
      size: 'sm',
      onClick,
      disabled,
    });
    element.setAttribute('role', 'menuitem');
    parent.append(element);
    return element;
  }

  async function copy(path: string, success: string) {
    const clipboard = win?.navigator.clipboard;
    if (!clipboard) throw new Error('剪贴板不可用');
    await clipboard.writeText(path);
    return success;
  }

  function addEditorMenu(
    parent: HTMLElement,
    bridge: RendererContext['bridge'],
    file: FileReference,
    path: string | undefined,
  ) {
    let focusOnLoad = false;

    function scheduleClose() {
      cancelSubmenuClose();
      if (submenu) closeTimer = setTimeout(close, 150);
    }

    function close() {
      cancelSubmenuClose();
      submenu?.remove();
      submenu = undefined;
      focusOnLoad = false;
      trigger.setAttribute('aria-expanded', 'false');
    }

    async function open(focusFirst = false) {
      cancelSubmenuClose();
      if (!path || menu !== parent) return;
      focusOnLoad ||= focusFirst;
      if (submenu) {
        if (focusFirst) submenu.querySelector<HTMLElement>('button')?.focus();
        return;
      }
      const panel = node('div', 'file-context-submenu');
      panel.setAttribute('role', 'menu');
      panel.setAttribute('aria-label', '打开方式');
      submenu = panel;
      const status = node('div', 'file-context-submenu-status');
      status.setAttribute('role', 'status');
      status.textContent = '正在检测编辑器…';
      panel.append(status);
      panel.addEventListener('mouseenter', cancelSubmenuClose);
      panel.addEventListener('mouseleave', scheduleClose);
      panel.addEventListener('focusin', cancelSubmenuClose);
      panel.addEventListener('focusout', onFocusOut);
      panel.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          trigger.focus();
          close();
        }
      });
      parent.append(panel);
      trigger.setAttribute('aria-expanded', 'true');
      const position = () => {
        const bounds = trigger.getBoundingClientRect();
        place(doc, panel, bounds.right, bounds.top, bounds);
      };
      position();

      const request = (editors ??= bridge.call('workspace:detectEditors'));
      try {
        const available = await request;
        if (submenu !== panel) return;
        if (available.length) status.remove();
        else status.textContent = '未检测到可用编辑器';
        for (const ed of available) {
          item(panel, ed.label, () => {
            void run(async () => {
              await bridge.call('workspace:openFile', { ...file, path, editor: ed.id });
              return `已使用 ${ed.label} 打开`;
            }, '打开文件失败');
          });
        }
        if (focusOnLoad && doc.activeElement === trigger) {
          panel.querySelector<HTMLElement>('button')?.focus();
        }
      } catch {
        if (editors === request) editors = undefined;
        if (submenu !== panel) return;
        status.textContent = '检测编辑器失败';
      }
      position();
    }

    function onFocusOut(event: FocusEvent) {
      const next = event.relatedTarget as Node | null;
      if (next === trigger || (next && submenu?.contains(next))) return;
      scheduleClose();
    }

    const trigger = item(parent, '打开方式 ▸', () => void open(true), !path);
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('mouseenter', () => void open());
    trigger.addEventListener('mouseleave', scheduleClose);
    trigger.addEventListener('focus', () => void open());
    trigger.addEventListener('focusout', onFocusOut);
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        void open(true);
      }
    });
  }

  function onContextMenu(
    event: MouseEvent,
    source: Document,
    frameChain: readonly HTMLIFrameElement[],
  ) {
    if (handledEvents.has(event)) return;
    handledEvents.add(event);
    const selection = priorPress?.source === source ? priorPress.selection : undefined;
    resetContextSelection();
    const path = eventElements(event);
    const entry = record('contextmenu', event, source, path);
    const decision: ContextDecision = {
      enabled: Boolean(context && lifecycle),
      inAetherUi: [...path, ...frameChain].some((element) => element.closest('[data-aether-ui]')),
      inExcluded: [...path, ...frameChain].some((element) =>
        element.closest(`${excluded}, ${excludedSurface}`),
      ),
      hadSelection: selection ?? false,
      currentSelection: hasSelection(source),
      inChatScope: false,
      inEffectSurface: false,
      fileKind: 'none',
      hasConversationId: false,
      opened: false,
      reason: 'probe-error',
    };
    entry.decision = decision;
    const reason = probe(() =>
      showContextMenu(event, source, frameChain, path, decision, selection),
    );
    if (reason) decision.reason = reason;
    else closeMenu();
  }

  function showContextMenu(
    event: MouseEvent,
    source: Document,
    frameChain: readonly HTMLIFrameElement[],
    path: Element[],
    decision: ContextDecision,
    selection: boolean | undefined,
  ): ContextDecision['reason'] {
    const target = path[0];
    if (decision.inExcluded) {
      closeMenu();
      return 'excluded';
    }
    if (decision.inAetherUi) return 'aether-ui';
    closeMenu();
    if (event.shiftKey) return 'shift';
    if (!target) return 'no-target';

    const bridge = context?.bridge;
    if (!bridge) return 'disabled';
    const topFrame = frameChain[0];
    const localSurface = probe(() => findEffectSurface(source));
    const topSurface = topFrame ? probe(() => findEffectSurface(doc)) : undefined;
    const inSurface = (surface: typeof localSurface, elements: readonly Element[]) => {
      const pane = surface?.element;
      return Boolean(pane && !surface.isHome && elements.some((element) => pane.contains(element)));
    };
    decision.inChatScope = [...path, ...frameChain].some((element) => element.closest(chatScope));
    decision.inEffectSurface =
      inSurface(localSurface, path) || Boolean(topFrame && inSurface(topSurface, [topFrame]));
    const inConversation = decision.inChatScope || decision.inEffectSurface;
    // Changes and standalone file rows can live outside the conversation.
    const file =
      inConversation ||
      path.some((element) => element.closest(`${fileContainers}, ${fileEvidence}`))
        ? probe(() => findFile(target, doc))
        : undefined;
    if (file) {
      decision.fileKind =
        absolutePath.test(file.path) || file.path.startsWith('~/')
          ? 'abs'
          : file.path.includes('/')
            ? 'rel'
            : 'bare';
    }
    const conversationId = inConversation
      ? (probe(() => findActiveConversationId(source)) ??
        localSurface?.conversationId ??
        (topFrame ? probe(() => findActiveConversationId(doc)) : null) ??
        topSurface?.conversationId ??
        null)
      : null;
    decision.hasConversationId = Boolean(conversationId);
    const exportId = (selection ?? decision.currentSelection) ? null : conversationId;
    if (!file && !exportId) return conversationId ? 'selection' : 'no-match';

    previousFocus = doc.activeElement as HTMLElement | null;
    const parent = node('div', 'file-context-menu');
    menu = parent;
    parent.className = 'aether-ui';
    parent.setAttribute('role', 'menu');
    parent.setAttribute('aria-label', file ? '文件操作' : '对话操作');
    ensureUiKitStyle(doc, parent).setAttribute(marker, 'file-context-kit-style');
    const style = node('style', 'file-context-style');
    style.textContent = styles;
    parent.append(style);

    if (file) {
      const paths = filePaths(target, file.path, doc, topFrame);
      const action = (
        label: string,
        fn: () => Promise<string>,
        failure: string,
        disabled = false,
      ) => item(parent, label, () => void run(fn, failure), disabled);
      action(
        '复制绝对路径',
        () => copy(paths.absolute ?? '', '已复制绝对路径'),
        '复制路径失败',
        !paths.absolute,
      );
      action('复制相对路径', () => copy(paths.relative, '已复制相对路径'), '复制路径失败');
      const path = paths.open;
      if (path) {
        action(
          '在 Finder 中显示',
          async () => {
            await bridge.call('workspace:openFile', { path, editor: 'reveal' });
            return '已在 Finder 中显示';
          },
          '在 Finder 中显示失败',
        );
      } else {
        item(parent, '在 Finder 中显示', () => {}, true);
      }
      addEditorMenu(parent, bridge, file, path);
    }
    if (exportId) {
      if (file) {
        const separator = node('hr', 'file-context-separator');
        separator.setAttribute('role', 'separator');
        parent.append(separator);
      }
      const title = doc.title;
      item(parent, '导出当前对话为 Markdown', () => {
        void run(async () => {
          const result = await bridge.call('conversation:exportMarkdown', {
            conversationId: exportId,
            title,
          });
          return `已导出 Markdown：${result.path}`;
        }, '导出 Markdown 失败');
      });
    }

    (doc.body ?? doc.documentElement).append(parent);
    let x = event.clientX;
    let y = event.clientY;
    for (const frame of frameChain) {
      const rect = frame.getBoundingClientRect();
      x += rect.left + (frame.clientLeft || 0);
      y += rect.top + (frame.clientTop || 0);
    }
    place(doc, parent, x, y);
    parent.querySelector<HTMLElement>('button:not([disabled])')?.focus();
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    decision.opened = true;
    return 'opened';
  }

  function onPress(event: MouseEvent, source: Document, kind: 'pointerdown' | 'mousedown') {
    if (handledEvents.has(event)) return;
    handledEvents.add(event);
    const secondary = event.button === 2 || (event.ctrlKey && event.button === 0);
    if (secondary) {
      record(kind, event, source, eventElements(event));
      const isBackup =
        kind === 'mousedown' &&
        priorPress?.source === source &&
        priorPress.fromPointer &&
        event.timeStamp - priorPress.time <= 500;
      if (!isBackup) {
        priorPress = {
          source,
          time: event.timeStamp,
          selection: hasSelection(source),
          fromPointer: kind === 'pointerdown',
        };
      }
      return;
    }
    if (kind === 'mousedown') return;
    resetContextSelection();
    if (!menu || event.button !== 0 || event.ctrlKey) return;
    const inside = probe(() =>
      eventElements(event).some((element) => menu?.contains(element) || submenu?.contains(element)),
    );
    if (inside !== false) return;
    closeMenu();
  }

  function onKey(event: KeyboardEvent) {
    if (!menu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeMenu(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const active = doc.activeElement;
      const container = submenu?.contains(active) ? submenu : menu;
      const buttons = [...container.children].filter(
        (element): element is HTMLButtonElement =>
          element.matches('button') && !(element as HTMLButtonElement).disabled,
      );
      const index = buttons.findIndex((button) => button === active);
      const next =
        index < 0 && event.key === 'ArrowUp'
          ? buttons.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      event.preventDefault();
      buttons[next]?.focus();
    }
  }

  function dismiss() {
    closeMenu();
  }

  function onBlur(event: Event) {
    if (event.target !== win) return;
    resetContextSelection();
    dismiss();
    syncToastMotion();
  }

  function onVisibility() {
    if (doc.hidden) {
      resetContextSelection();
      dismiss();
    }
    syncToastMotion();
  }

  function stop() {
    resetContextSelection();
    lifecycle?.abort();
    lifecycle = undefined;
    for (const { controller, observer } of documents.values()) {
      controller.abort();
      observer?.disconnect();
    }
    for (const controller of frames.values()) controller.abort();
    documents.clear();
    frames.clear();
    contextEvents.delete(doc);
    closeMenu();
    toasts?.destroy();
    toasts = undefined;
    activeToast = undefined;
    if (
      toastStyle &&
      !doc.querySelector(
        'style[data-aether-ui="telemetry-styles"], style[data-aether-ui="settings-trigger-style"], style[data-aether-ui="partition-styles"], style[data-aether-ui="session-actions-style"], .aether-toast-stack',
      )
    )
      toastStyle.remove();
    toastStyle = undefined;
    editors = undefined;
  }

  function scanFrames() {
    const owner = lifecycle;
    if (!owner) return;
    const present = new Set<HTMLIFrameElement>();
    const accessible = new Set<Document>([doc]);
    for (const { doc: source, chain } of accessibleFrames(doc)) {
      const frame = chain.at(-1);
      if (!frame) continue;
      present.add(frame);
      if (!frames.has(frame)) {
        const controller = new AbortController();
        frame.addEventListener('load', scanFrames, {
          signal: controller.signal,
        });
        frames.set(frame, controller);
      }
      if (source) {
        accessible.add(source);
        attach(source, chain, owner);
      }
    }
    for (const [frame, controller] of frames) {
      if (present.has(frame)) continue;
      controller.abort();
      frames.delete(frame);
    }
    for (const [source, { controller, observer }] of documents) {
      if (accessible.has(source)) continue;
      controller.abort();
      observer?.disconnect();
      documents.delete(source);
      if (priorPress?.source === source) resetContextSelection();
    }
  }

  function attach(source: Document, chain: readonly HTMLIFrameElement[], owner: AbortController) {
    if (documents.has(source)) return;
    const controller = source === doc ? owner : new AbortController();
    const options = { capture: true, signal: controller.signal };
    const frameWindow = source.defaultView ?? probe(() => chain.at(-1)?.contentWindow);
    const contextMenu = (event: Event) => onContextMenu(event as MouseEvent, source, chain);
    const pointerDown = (event: Event) => onPress(event as MouseEvent, source, 'pointerdown');
    const mouseDown = (event: Event) => onPress(event as MouseEvent, source, 'mousedown');
    const keyDown = (event: Event) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      onKey(event as KeyboardEvent);
    };
    for (const target of [frameWindow, source]) {
      target?.addEventListener('contextmenu', contextMenu, options);
      target?.addEventListener('pointerdown', pointerDown, options);
      target?.addEventListener('mousedown', mouseDown, options);
      target?.addEventListener('pointercancel', resetContextSelection, options);
      target?.addEventListener('keydown', keyDown, options);
    }
    const observe = win?.MutationObserver;
    const observer = observe
      ? new observe((records) => {
          for (const record of records) {
            const nodes = [...record.addedNodes, ...record.removedNodes];
            if (
              !nodes.length ||
              nodes.some(
                (node) =>
                  node.nodeType === 1 &&
                  ((node as Element).matches('iframe') ||
                    (node as Element).querySelector('iframe')),
              )
            ) {
              scanFrames();
              break;
            }
          }
        })
      : undefined;
    observer?.observe(source, { childList: true, subtree: true });
    documents.set(source, { controller, observer });
  }

  function update(state: RendererState) {
    if (!state.config.enabled || !state.config.workflow.fileContextMenu) {
      stop();
      return;
    }
    if (lifecycle || !context) return;
    lifecycle = new AbortController();
    const options = { signal: lifecycle.signal };
    attach(doc, [], lifecycle);
    scanFrames();
    doc.addEventListener('visibilitychange', onVisibility, options);
    win?.addEventListener('blur', onBlur, options);
    win?.addEventListener('focus', syncToastMotion, options);
    win?.addEventListener('resize', dismiss, options);
  }

  return {
    mount(state, nextContext) {
      context = nextContext;
      update(state);
    },
    update,
    unmount() {
      stop();
      context = undefined;
    },
  };
}
