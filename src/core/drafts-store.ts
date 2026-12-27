import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
} from 'node:fs';
import { isDraftEntry, isDraftKey, DRAFT_MAX_BYTES, type DraftEntry } from '../shared/protocol.ts';
import { atomicWrite, hasCode } from './atomic-fs.ts';

const maxAge = 7 * 24 * 60 * 60 * 1000;
const maxEntries = 50;

function parseDrafts(json: string): DraftEntry[] {
  const value = JSON.parse(json) as { version?: unknown; drafts?: unknown } | null;
  if (value?.version !== 1 || !value.drafts || typeof value.drafts !== 'object')
    throw new Error('Invalid draft store');
  const entries: unknown[] = Array.isArray(value.drafts)
    ? value.drafts
    : Object.entries(value.drafts).map(([key, entry]) => ({ ...entry, key }));
  if (
    !entries.every(isDraftEntry) ||
    new Set(entries.map(({ key }) => key)).size !== entries.length
  )
    throw new Error('Invalid draft store');
  return entries;
}

export function createDraftsStore(path: string, now = Date.now) {
  function write(drafts: DraftEntry[]) {
    try {
      atomicWrite(path, JSON.stringify({ version: 1, drafts }) + '\n', 0o600);
      chmodSync(path, 0o600);
    } catch {
      throw new Error('Unable to write drafts');
    }
  }

  function load() {
    let entries: DraftEntry[];
    try {
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) throw new Error('Invalid draft store');
        if ((stat.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
        entries = parseDrafts(readFileSync(fd, 'utf8'));
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) {
        try {
          if (lstatSync(path).isDirectory()) return [];
          renameSync(path, `${path}.corrupt-${randomUUID()}`);
        } catch {
          return [];
        }
        try {
          write([]);
        } catch {
          // An unavailable data directory must not prevent startup or reads.
        }
      }
      return [];
    }
    const cutoff = now() - maxAge;
    const drafts = entries
      .filter(({ updatedAt }) => updatedAt >= cutoff)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, maxEntries);
    if (drafts.length !== entries.length) write(drafts);
    return drafts;
  }

  function deleteDraft(key: string) {
    const drafts = load();
    const remaining = drafts.filter((draft) => draft.key !== key);
    if (remaining.length === drafts.length) return false;
    write(remaining);
    return true;
  }

  return {
    get(key: string) {
      return load().find((draft) => draft.key === key) ?? null;
    },
    list(prefix?: string) {
      return load().filter(({ key }) => !prefix || key.startsWith(prefix));
    },
    save(key: string, text: string, reverted?: boolean) {
      if (!isDraftKey(key)) throw new Error('Invalid draft key');
      if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > DRAFT_MAX_BYTES)
        throw new Error('Draft exceeds the size limit');
      if (!text.trim()) {
        deleteDraft(key);
        return null;
      }
      const entry = {
        key,
        text,
        updatedAt: now(),
        ...(reverted !== undefined ? { reverted } : {}),
      };
      const drafts = [entry, ...load().filter((draft) => draft.key !== key)]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, maxEntries);
      write(drafts);
      return entry;
    },
    delete: deleteDraft,
    clear() {
      const cleared = load().length;
      if (cleared) write([]);
      return cleared;
    },
  };
}
