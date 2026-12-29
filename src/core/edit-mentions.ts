import { constants } from 'node:fs';
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import type { MentionSuggestInput, MentionSuggestion } from '../shared/protocol.ts';

const ignoredDirectories = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  'target',
  '__pycache__',
  '.venv',
  '.cache',
  '.DS_Store',
]);
const maxFiles = 3000;
const maxSuggestions = 30;

async function directory(path: string | null | undefined) {
  if (!path || !isAbsolute(path)) return undefined;
  try {
    const canonical = await realpath(path);
    if ((await stat(canonical)).isDirectory()) return canonical;
  } catch {
    // A workspace can disappear or become inaccessible between requests.
  }
}

async function within(root: string, path: string) {
  const canonical = await realpath(path).catch(() => undefined);
  if (!canonical) return;
  const fromRoot = relative(root, canonical);
  if (fromRoot === '..' || fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot)) return;
  const fromTarget = relative(canonical, path);
  if (
    fromTarget &&
    fromTarget !== '..' &&
    !fromTarget.startsWith('..' + sep) &&
    !isAbsolute(fromTarget)
  )
    return;
  return canonical;
}

function entries(path: string) {
  return readdir(path, { withFileTypes: true }).catch(() => []);
}

async function scopedEntries(root: string, path: string) {
  const canonical = await within(root, path);
  return canonical ? entries(canonical) : [];
}

async function skillMetadata(root: string, path: string) {
  const canonical = await within(root, path);
  if (!canonical) return;
  const file = await open(
    canonical,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => undefined);
  if (!file) return;
  try {
    if (!(await file.stat()).isFile()) return;
    const buffer = Buffer.alloc(16 * 1024);
    const { bytesRead } = await file.read(buffer);
    const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
      buffer.toString('utf8', 0, bytesRead),
    )?.[1];
    const lines = header?.split(/\r?\n/) ?? [];
    function scalar(key: string) {
      const index = lines.findIndex((line) => line.startsWith(key + ':'));
      const value = lines[index]?.slice(key.length + 1).trim();
      if (!value) return;
      if (/^[>|][-+]?(?:\s+#.*)?$/.test(value)) {
        const first = lines.slice(index + 1).find((line) => line.trim());
        return first && /^\s/.test(first) ? first.trim() : undefined;
      }
      const quoted = /^(["'])(.*)\1(?:\s+#.*)?$/.exec(value);
      return quoted?.[2] ?? value.replace(/\s+#.*$/, '');
    }
    const description = scalar('description');
    const detail = description ? Array.from(description).slice(0, 80).join('') : undefined;
    return { name: scalar('name'), detail };
  } catch {
    return;
  } finally {
    await file.close().catch(() => {});
  }
}

async function slashCommands(home: string, workspacePath: string | null | undefined) {
  const [workspace, userHome] = await Promise.all([directory(workspacePath), directory(home)]);
  const items = new Map<string, MentionSuggestion>();
  function add(name: string, source: NonNullable<MentionSuggestion['source']>, detail?: string) {
    if (!name || /[\r\n\0]/.test(name) || name.length > 4096 || items.has(name.toLowerCase()))
      return;
    items.set(name.toLowerCase(), {
      kind: 'slash',
      value: name,
      label: '/' + name,
      source,
      ...(detail ? { detail } : {}),
    });
  }
  async function skills(
    root: string,
    path: string,
    source: NonNullable<MentionSuggestion['source']>,
  ) {
    const children = await scopedEntries(root, path);
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!child.isDirectory() && !child.isSymbolicLink()) continue;
      const skill = await within(root, join(path, child.name));
      const meta = skill && (await skillMetadata(root, join(skill, 'SKILL.md')));
      if (meta) add(meta.name || child.name, source, meta.detail);
    }
  }
  async function workflows(root: string, path: string, source: 'workspace' | 'global') {
    for (const child of await scopedEntries(root, path)) {
      if (!child.name.endsWith('.md')) continue;
      if (
        child.isFile() ||
        (child.isSymbolicLink() && (await isScopedFile(root, join(path, child.name))))
      )
        add(basename(child.name, '.md'), source);
    }
  }
  if (workspace) {
    await skills(workspace, join(workspace, '.agents', 'skills'), 'workspace');
    await workflows(workspace, join(workspace, '.agents', 'workflows'), 'workspace');
  }
  if (userHome) {
    const config = await within(userHome, join(userHome, '.gemini', 'config'));
    if (config) {
      await skills(config, join(config, 'skills'), 'global');
      await workflows(config, join(config, 'workflows'), 'global');
      const plugins = join(config, 'plugins');
      const installed = await scopedEntries(config, plugins);
      for (const plugin of installed.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!plugin.isDirectory() && !plugin.isSymbolicLink()) continue;
        const path = await within(config, join(plugins, plugin.name));
        if (path) await skills(config, join(path, 'skills'), 'plugin');
      }
    }
    const builtin = await within(userHome, join(userHome, '.gemini', 'antigravity', 'builtin'));
    if (builtin) await skills(builtin, join(builtin, 'skills'), 'builtin');
  }
  return [...items.values()];
}

async function isScopedFile(root: string, path: string) {
  const canonical = await within(root, path);
  return canonical && (await stat(canonical).catch(() => undefined))?.isFile();
}

async function workspaceFiles(workspacePath: string | null | undefined) {
  const root = await directory(workspacePath);
  if (!root) return [];
  const files: MentionSuggestion[] = [];
  const queue = [{ path: root, parent: '', depth: 0 }];
  for (const { path, parent, depth } of queue) {
    if ((await realpath(path).catch(() => undefined)) !== path) continue;
    for (const child of (await entries(path)).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ignoredDirectories.has(child.name) || /[\r\n]/.test(child.name)) continue;
      const value = parent ? parent + '/' + child.name : child.name;
      if (value.length > 4096) continue;
      if (child.isDirectory() && depth < 10)
        queue.push({ path: join(path, child.name), parent: value, depth: depth + 1 });
      if (child.isFile()) {
        files.push({
          kind: 'mention',
          value,
          label: child.name,
          detail: parent,
          source: 'workspace',
        });
        if (files.length === maxFiles) return files;
      }
    }
  }
  return files;
}

function slashRank(name: string, query: string) {
  if (name.startsWith(query)) return 3;
  const start = name.indexOf(query);
  if (start < 0) return 0;
  for (let match = start; match >= 0; match = name.indexOf(query, match + 1)) {
    if (!/[\p{L}\p{N}]/u.test(name.charAt(match - 1))) return 2;
  }
  return 1;
}

function fileRank(item: MentionSuggestion, query: string) {
  const path = item.value.toLowerCase();
  const name = item.label.toLowerCase();
  if (!query) {
    if (
      /^(readme|agents|license|package\.json|pyproject\.toml|cargo\.toml|go\.mod|makefile)(\.|$)/.test(
        name,
      )
    )
      return 3;
    return item.detail ? 1 : 2;
  }
  if (name === query) return 5;
  if (name.startsWith(query)) return 4;
  if (path.startsWith(query)) return 3;
  if (name.includes(query)) return 2;
  return path.includes(query) ? 1 : 0;
}

export function createEditMentionProvider({ home }: { home: string }) {
  const cache = new Map<string, { expires: number; items: Promise<MentionSuggestion[]> }>();
  return {
    async suggest({ kind, query, workspacePath }: MentionSuggestInput) {
      const key = kind + ':' + (workspacePath ?? '');
      let entry = cache.get(key);
      if (!entry || entry.expires <= Date.now()) {
        cache.delete(key);
        if (cache.size >= 8) cache.delete(cache.keys().next().value ?? '');
        entry = {
          expires: Infinity,
          items:
            kind === 'slash' ? slashCommands(home, workspacePath) : workspaceFiles(workspacePath),
        };
        cache.set(key, entry);
        const scan = entry;
        void scan.items.then(
          () => {
            scan.expires = Date.now() + (kind === 'slash' ? 10_000 : 15_000);
          },
          () => {
            scan.expires = 0;
          },
        );
      }
      const search = query.toLowerCase().trim().replaceAll('\\', '/');
      return {
        items: (await entry.items)
          .map((item) => ({
            item,
            rank:
              kind === 'slash'
                ? search
                  ? slashRank(item.value.toLowerCase(), search)
                  : 1
                : fileRank(item, search),
          }))
          .filter(({ rank }) => rank > 0)
          .sort((a, b) => b.rank - a.rank || a.item.value.localeCompare(b.item.value))
          .slice(0, maxSuggestions)
          .map(({ item }) => item),
      };
    },
  };
}
