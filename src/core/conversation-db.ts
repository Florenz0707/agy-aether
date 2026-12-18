import { constants } from 'node:fs';
import { copyFile, lstat, mkdtemp, opendir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isRecord } from '../shared/protocol.ts';
import { isConversationId } from '../shared/telemetry.ts';

type WireValue = number | Uint8Array;
type Fields = Map<number, WireValue[]>;
const textDecoder = new TextDecoder();

function wireReader(bytes: Uint8Array) {
  let offset = 0;
  return {
    done: () => offset === bytes.length,
    varint() {
      let value = 0n;
      for (let shift = 0n; shift <= 63n; shift += 7n) {
        const byte = bytes[offset++];
        if (byte === undefined || (shift === 63n && byte > 1)) break;
        value |= BigInt(byte & 127) << shift;
        if (byte < 128) return Number(BigInt.asIntN(64, value));
      }
      throw new Error('Invalid protobuf varint');
    },
    bytes(length: number) {
      if (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - offset)
        throw new Error('Invalid protobuf length');
      const value = bytes.subarray(offset, offset + length);
      offset += length;
      return value;
    },
  };
}

function fields(bytes: unknown): Fields {
  const result: Fields = new Map();
  if (!(bytes instanceof Uint8Array)) return result;
  const reader = wireReader(bytes);
  while (!reader.done()) {
    const key = reader.varint();
    if (key < 8 || key > 0xffffffff) throw new Error('Invalid protobuf field');
    const number = key >>> 3;
    const wire = key & 7;
    let value: WireValue;
    switch (wire) {
      case 0:
        value = reader.varint();
        break;
      case 1:
        reader.bytes(8);
        continue;
      case 2:
        value = reader.bytes(reader.varint());
        break;
      case 5:
        reader.bytes(4);
        continue;
      default:
        throw new Error('Unsupported protobuf wire type');
    }
    const entries = result.get(number);
    if (entries) entries.push(value);
    else result.set(number, [value]);
  }
  return result;
}

const nested = (message: Fields, key: number) => fields(message.get(key)?.[0]);
function uint(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
const numberAt = (message: Fields, key: number) => uint(message.get(key)?.[0]);
function stringAt(message: Fields, key: number) {
  const value = message.get(key)?.[0];
  return value instanceof Uint8Array ? textDecoder.decode(value) : '';
}

function milliseconds(message: Fields, key: number) {
  const bytes = message.get(key)?.[0];
  if (!(bytes instanceof Uint8Array)) return null;
  const value = fields(bytes);
  return (numberAt(value, 1) ?? 0) * 1000 + (numberAt(value, 2) ?? 0) / 1e6;
}

// Antigravity model enum values used when the response omits a model name.
const models = new Map([
  [342, 'GPT-OSS 120B (Medium)'],
  [1016, 'Gemini 3.1 Pro (High)'],
  [1026, 'Claude Opus 4.6 (Thinking)'],
  [1035, 'Claude Sonnet 4.6 (Thinking)'],
  [1071, 'Gemini 3.6 Flash (High)'],
  [1132, 'Gemini 3.5 Flash (High)'],
  [1298, 'Gemini 3.7 Flash'],
  [1318, 'Gemini 3.8 Flash (High)'],
  [1319, 'Gemini 3.8 Flash (Medium)'],
  [1320, 'Gemini 3.8 Flash'],
  [1401, 'Claude Opus 5.5 (Medium)'],
  [1402, 'Claude Opus 5.5 (High)'],
  [1417, 'Gemini 4 Argon (High)'],
  [1418, 'Gemini 4 Argon (Medium)'],
  [1419, 'Gemini 4 Argon (Low)'],
  [1427, 'Gemini 4 Carbon (High)'],
  [1437, 'Gemini 4 Carbon (Medium)'],
  [1525, 'Gemini 4 Hydrogen (High)'],
  [1526, 'Gemini 4 Hydrogen (Medium)'],
  [1527, 'Gemini 4 Hydrogen (Low)'],
  [1528, 'Gemini 4 Hydrogen (XHigh)'],
  [1530, 'Gemini 4 Hydrogen (High)'],
  [1531, 'Gemini 4 Hydrogen (XHigh)'],
  [1532, 'Gemini 4 Neon (High)'],
  [1533, 'Gemini 4 Neon (Medium)'],
  [1535, 'Gemini 4 Neon (XHigh)'],
  [1537, 'Orchestrator (Neon)'],
  [1667, 'Orchestrator (Carbon)'],
  [1668, 'Orchestrator (Argon)'],
  [1669, 'Gemini 4 Hydrogen (Orchestrator)'],
]);

function decodeGeneration(index: number, message: Fields) {
  // CortexStepGeneratorMetadata → ChatModelMetadata → ChatStartMetadata.
  const chat = nested(message, 1);
  const usage = nested(chat, 4);
  const context = nested(nested(chat, 9), 10);
  const breakdown = nested(context, 3);
  const stepIndices: number[] = [];
  for (const value of message.get(2) ?? []) {
    if (typeof value === 'number') {
      if (uint(value) !== null) stepIndices.push(value);
    } else {
      const packed = wireReader(value);
      while (!packed.done()) {
        const step = uint(packed.varint());
        if (step !== null) stepIndices.push(step);
      }
    }
  }
  const input = numberAt(usage, 2);
  const cache = numberAt(usage, 5);
  return {
    index,
    stepIndices,
    modelName:
      stringAt(chat, 21) || stringAt(chat, 19) || models.get(numberAt(chat, 3) ?? -1) || null,
    inputTokens: input ?? 0,
    cacheReadTokens: cache ?? 0,
    outputTokens: numberAt(usage, 3) ?? 0,
    providerInputTokens: input === null && cache === null ? null : (input ?? 0) + (cache ?? 0),
    ttftMs: milliseconds(chat, 11),
    streamingMs: milliseconds(chat, 12),
    context: context.size
      ? {
          usedTokens: numberAt(context, 1),
          maxTokens: numberAt(context, 4),
          categories: (breakdown.get(1) ?? []).map((bytes) => {
            const group = fields(bytes);
            return {
              label: stringAt(group, 1),
              tokens: numberAt(group, 4),
              children: (group.get(5) ?? []).map((item) => {
                const child = fields(item);
                return { label: stringAt(child, 1), tokens: numberAt(child, 3) ?? 0 };
              }),
            };
          }),
        }
      : null,
  };
}

type StepColumns = Record<string, unknown>;

function decodeStep(stepType: number | null, metadata: Fields, row: StepColumns) {
  let tool: Fields;
  try {
    tool = nested(metadata, 4);
  } catch {
    tool = new Map();
  }

  return {
    stepType,
    createdMs: milliseconds(metadata, 1) ?? uint(row.createdMs),
    viewableMs: milliseconds(metadata, 6) ?? uint(row.viewableMs),
    finishedMs: milliseconds(metadata, 7) ?? uint(row.finishedMs),
    completedMs: milliseconds(metadata, 8) ?? uint(row.completedMs),
    startedMs: milliseconds(metadata, 32) ?? uint(row.startedMs),
    toolCallId: stringAt(tool, 1),
    toolName: stringAt(tool, 2),
    toolArgs: stringAt(tool, 3),
    status: typeof row.status === 'string' ? row.status : null,
    failed:
      row.is_error === 1 ||
      row.error === 1 ||
      (typeof row.error === 'string' && !!row.error.trim()),
  };
}

export interface ConversationDb {
  generations: ReturnType<typeof decodeGeneration>[];
  steps: Map<number, ReturnType<typeof decodeStep>>;
  checkpoints: number[];
}

function readTables(db: DatabaseSync): ConversationDb {
  const result: ConversationDb = { generations: [], steps: new Map(), checkpoints: [] };
  const generations = db
    .prepare('PRAGMA table_info(gen_metadata)')
    .all()
    .map((col) => col.name);
  if (generations.includes('idx') && generations.includes('data')) {
    for (const { idx, data } of db
      .prepare('SELECT idx, data FROM gen_metadata ORDER BY idx')
      .iterate()) {
      const index = uint(idx);
      if (index === null) continue;
      try {
        const message = fields(data);
        if (nested(message, 1).size) result.generations.push(decodeGeneration(index, message));
      } catch {
        // A malformed generation leaves valid rows usable.
      }
    }
  }

  const columns = db
    .prepare('PRAGMA table_info(steps)')
    .all()
    .map((col) => col.name);
  if (!columns.includes('idx')) return result;
  const optional = [
    'step_type',
    'metadata',
    'status',
    'step_status',
    'error',
    'is_error',
    'createdMs',
    'viewableMs',
    'finishedMs',
    'completedMs',
    'startedMs',
    'created_ms',
    'viewable_ms',
    'finished_ms',
    'completed_ms',
    'started_ms',
  ].filter((name) => columns.includes(name));
  const selection = ['idx', ...optional].map((name) => `"${name}"`).join(', ');
  for (const raw of db.prepare(`SELECT ${selection} FROM steps ORDER BY idx`).iterate()) {
    const row = {
      ...raw,
      status: raw.status ?? raw.step_status,
      createdMs: raw.createdMs ?? raw.created_ms,
      viewableMs: raw.viewableMs ?? raw.viewable_ms,
      finishedMs: raw.finishedMs ?? raw.finished_ms,
      completedMs: raw.completedMs ?? raw.completed_ms,
      startedMs: raw.startedMs ?? raw.started_ms,
    };

    const index = uint(raw.idx);
    if (index === null) continue;
    const type = uint(raw.step_type);
    if (type === 23) result.checkpoints.push(index);
    try {
      result.steps.set(index, decodeStep(type, fields(raw.metadata), row));
    } catch {
      result.steps.set(index, decodeStep(type, new Map(), row));
    }
  }
  return result;
}

async function fileStat(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return null;
    throw error;
  }
}

async function databaseStamp(path: string) {
  const db = await fileStat(path);
  if (!db?.isFile()) return null;
  const wal = await fileStat(`${path}-wal`);
  if (wal && !wal.isFile()) return null;
  const stamp = [db, wal]
    .map((file) => (file ? `${file.dev}:${file.ino}:${file.mtimeMs}:${file.size}` : ''))
    .join('|');
  return { stamp, hasWal: wal !== null, mtimeMs: Math.max(db.mtimeMs, wal?.mtimeMs ?? -Infinity) };
}

function sqlite() {
  try {
    return process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
  } catch {
    return undefined;
  }
}

function isLockError(error: unknown) {
  if (!isRecord(error)) return false;
  const code = typeof error.errcode === 'number' ? error.errcode : 0;
  return (
    [5, 6].includes(code & 255) ||
    code === 520 ||
    /SQLITE_(?:BUSY|LOCKED|READONLY_CANTLOCK)|database (?:is )?(?:busy|locked)/i.test(
      `${error.code ?? ''} ${error.message ?? ''}`,
    )
  );
}

export function createConversationDbReader(dir: string) {
  const Database = sqlite();
  const cache = new Map<string, { stamp: string; data: ConversationDb }>();
  const cacheLimit = 16;

  function readDatabase(path: string, readOnly = true) {
    if (!Database) throw new Error('SQLite unavailable');
    const db = new Database(path, { readOnly });
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN');
      return readTables(db);
    } finally {
      db.close();
    }
  }

  async function readCopy(
    path: string,
    source: NonNullable<Awaited<ReturnType<typeof databaseStamp>>>,
  ) {
    const temp = await mkdtemp(join(tmpdir(), 'aether-conversation-'));
    try {
      const copy = join(temp, 'conversation.db');
      await copyFile(path, copy, constants.COPYFILE_EXCL);
      if (source.hasWal) await copyFile(`${path}-wal`, `${copy}-wal`, constants.COPYFILE_EXCL);
      if ((await databaseStamp(path))?.stamp !== source.stamp) return null;
      return readDatabase(copy, false);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  return {
    async read(id: string): Promise<ConversationDb | null> {
      if (!Database || !isConversationId(id)) return null;
      try {
        const path = join(await realpath(dir), `${id}.db`);
        const source = await databaseStamp(path);
        if (!source) return null;
        const cached = cache.get(id);
        cache.delete(id);
        if (cached?.stamp === source.stamp) {
          cache.set(id, cached);
          return cached.data;
        }
        const sharedMemory = await fileStat(`${path}-shm`);
        let data: ConversationDb | null;
        if (sharedMemory && !sharedMemory.isFile()) return null;
        try {
          data = source.hasWal && !sharedMemory ? await readCopy(path, source) : readDatabase(path);
        } catch (error) {
          if (!isLockError(error)) throw error;
          data = await readCopy(path, source);
        }
        if (data && (await databaseStamp(path))?.stamp === source.stamp) {
          cache.set(id, { stamp: source.stamp, data });
          const oldest = cache.keys().next().value;
          if (cache.size > cacheLimit && oldest) cache.delete(oldest);
        }
        return data;
      } catch {
        return null;
      }
    },
    async latest() {
      if (!Database) return null;
      let latest: { id: string; mtimeMs: number } | null = null;
      try {
        const root = await realpath(dir);
        const entries = await opendir(root);
        for await (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith('.db')) continue;
          const id = entry.name.slice(0, -3);
          if (!isConversationId(id)) continue;
          const current = await databaseStamp(join(root, entry.name)).catch(() => null);
          if (
            current &&
            (!latest ||
              current.mtimeMs > latest.mtimeMs ||
              (current.mtimeMs === latest.mtimeMs && id > latest.id))
          ) {
            latest = { id, mtimeMs: current.mtimeMs };
          }
        }
      } catch {
        // Antigravity may not have created the conversations directory yet.
      }
      return latest;
    },
  };
}
