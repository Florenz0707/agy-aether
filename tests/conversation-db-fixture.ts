import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function varint(input: number) {
  let value = BigInt(input);
  const bytes: number[] = [];
  while (value >= 128n) {
    bytes.push(Number(value & 127n) | 128);
    value >>= 7n;
  }
  return Buffer.from([...bytes, Number(value)]);
}

function wire(key: number, value: number | string | Buffer) {
  if (typeof value === 'number') return Buffer.concat([varint(key * 8), varint(value)]);
  const bytes = typeof value === 'string' ? Buffer.from(value) : value;
  return Buffer.concat([varint(key * 8 + 2), varint(bytes.length), bytes]);
}

function duration(seconds: number, nanos = 0) {
  return Buffer.concat([wire(1, seconds), wire(2, nanos)]);
}

function timestamp(ms: number) {
  return duration(Math.floor(ms / 1000), (ms % 1000) * 1_000_000);
}

export function stepMetadata({
  tool,
  started,
  created,
  viewable,
  finished,
  completed,
}: {
  tool?: { id: string; name?: string; args?: string };
  started?: number;
  created?: number;
  viewable?: number;
  finished?: number;
  completed?: number;
}) {
  const fields = [
    [1, created],
    [6, viewable],
    [7, finished],
    [8, completed],
    [32, started],
  ] as const;
  return Buffer.concat([
    ...fields.flatMap(([key, value]) => (value === undefined ? [] : [wire(key, timestamp(value))])),
    ...(tool
      ? [
          wire(
            4,
            Buffer.concat([wire(1, tool.id), wire(2, tool.name ?? ''), wire(3, tool.args ?? '')]),
          ),
        ]
      : []),
  ]);
}

interface ContextGroup {
  label: string;
  tokens: number;
  children?: { label: string; tokens: number }[];
}

function group({ label, tokens, children = [] }: ContextGroup) {
  return wire(
    1,
    Buffer.concat([
      wire(1, label),
      wire(4, tokens),
      ...children.map((child) =>
        wire(5, Buffer.concat([wire(1, child.label), wire(3, child.tokens)])),
      ),
    ]),
  );
}

const defaultGroups: ContextGroup[] = [
  { label: 'System Prompt', tokens: 20 },
  { label: 'Skills', tokens: 5 },
  { label: 'System Tools', tokens: 15 },
  { label: 'Chat Messages', tokens: 50 },
  { label: 'Current', tokens: 10, children: [{ label: 'User', tokens: 10 }] },
  { label: 'Free Space', tokens: 1000 },
];

export function generation({
  used = 1000,
  max = 4000,
  step = 7,
  stepIndices,
  modelName,
  input = 200,
  cache = 600,
  output = 100,
  ttftMs = 350,
  streamingMs = 2_000,
  categories = defaultGroups,
}: {
  used?: number | null;
  max?: number | null;
  step?: number | null;
  stepIndices?: number[];
  modelName?: string | null;
  input?: number | null;
  cache?: number | null;
  output?: number;
  ttftMs?: number | null;
  streamingMs?: number | null;
  categories?: ContextGroup[];
} = {}) {
  const usage = Buffer.concat([
    ...(input === null ? [] : [wire(2, input)]),
    wire(3, output),
    ...(cache === null ? [] : [wire(5, cache)]),
  ]);
  const context = Buffer.concat([
    ...(used === null ? [] : [wire(1, used)]),
    ...(categories.length ? [wire(3, Buffer.concat(categories.map(group)))] : []),
    ...(max === null ? [] : [wire(4, max)]),
  ]);
  const chat = Buffer.concat([
    // Unknown fixed32 and fixed64 fields appear before telemetry fields.
    varint(50 * 8 + 5),
    Buffer.from([1, 2, 3, 4]),
    varint(51 * 8 + 1),
    Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]),
    ...(modelName === null ? [] : [wire(3, 1016)]),
    wire(4, usage),
    ...(context.length ? [wire(9, wire(10, context))] : []),
    ...(ttftMs === null ? [] : [wire(11, timestamp(ttftMs))]),
    ...(streamingMs === null ? [] : [wire(12, timestamp(streamingMs))]),
    ...(modelName ? [wire(19, 'raw-model-id'), wire(21, modelName)] : []),
  ]);
  return Buffer.concat([
    wire(1, chat),
    ...(stepIndices
      ? stepIndices.map((index) => wire(2, index))
      : step === null
        ? []
        : [wire(2, varint(step)), wire(2, step + 1)]),
  ]);
}

export function openConversation(
  dir: string,
  id: string,
  options: { wal?: boolean; minimalSteps?: boolean; corrupt?: boolean } = {},
) {
  const db = new DatabaseSync(join(dir, `${id}.db`));
  try {
    if (options.wal) db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
    db.exec('CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)');
    db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(0, generation());
    if (options.corrupt) {
      db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(1, Uint8Array.of(10, 255));
    }
    if (options.minimalSteps) {
      db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY); INSERT INTO steps VALUES (7)');
    } else {
      db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, metadata BLOB)');
      const row = db.prepare('INSERT INTO steps VALUES (?, ?, ?)');
      row.run(7, 15, stepMetadata({ created: 100_000, started: 101_000 }));
      row.run(
        8,
        24,
        stepMetadata({
          tool: { id: 'call-1', name: 'search', args: '{"query":"private"}' },
          viewable: 102_000,
          finished: 105_000,
          completed: 106_500,
        }),
      );
      row.run(9, 23, null);
      row.run(10, 23, Uint8Array.of(10, 255));
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
