import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  readdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createConversationDbReader } from '../src/core/conversation-db.ts';
import { generation, openConversation } from './conversation-db-fixture.ts';
import { tempDir } from './helpers.ts';

test('decodes real SQLite rows, packed and unpacked steps, timestamps, context, and checkpoints', async (t) => {
  const dir = tempDir(t);
  const id = 'conversation';
  openConversation(dir, id, { corrupt: true }).close();
  const reader = createConversationDbReader(dir);
  const result = await reader.read(id);
  assert.ok(result);
  assert.equal(await reader.read(id), result);
  assert.deepEqual(result.checkpoints, [9, 10]);
  assert.deepEqual(result.steps.get(7), {
    stepType: 15,
    createdMs: 100000,
    startedMs: 101000,
    viewableMs: null,
    finishedMs: null,
    completedMs: null,
    toolCallId: '',
    toolName: '',
    toolArgs: '',
    status: null,
    failed: false,
  });
  assert.equal(result.steps.get(8)?.viewableMs, 102000);
  assert.equal(result.steps.get(8)?.finishedMs, 105000);
  assert.equal(result.steps.get(8)?.completedMs, 106500);
  assert.equal(result.steps.get(8)?.toolCallId, 'call-1');
  assert.equal(result.steps.get(8)?.toolName, 'search');
  assert.equal(result.steps.get(8)?.toolArgs, '{"query":"private"}');
  assert.equal(result.generations.length, 1);
  assert.deepEqual(result.generations[0], {
    index: 0,
    stepIndices: [7, 8],
    modelName: 'Gemini 3.1 Pro (High)',
    inputTokens: 200,
    cacheReadTokens: 600,
    outputTokens: 100,
    providerInputTokens: 800,
    ttftMs: 350,
    streamingMs: 2000,
    context: {
      usedTokens: 1000,
      maxTokens: 4000,
      categories: [
        { label: 'System Prompt', tokens: 20, children: [] },
        { label: 'Skills', tokens: 5, children: [] },
        { label: 'System Tools', tokens: 15, children: [] },
        { label: 'Chat Messages', tokens: 50, children: [] },
        { label: 'Current', tokens: 10, children: [{ label: 'User', tokens: 10 }] },
        { label: 'Free Space', tokens: 1000, children: [] },
      ],
    },
  });
  const path = join(dir, `${id}.db`);
  const db = new DatabaseSync(path);
  try {
    db.prepare('UPDATE gen_metadata SET data = ? WHERE idx = 0').run(generation({ used: 1001 }));
  } finally {
    db.close();
  }
  utimesSync(path, 500, 500);
  const updated = await reader.read(id);
  assert.notEqual(updated, result);
  assert.equal(updated?.generations[0]?.context?.usedTokens, 1001);
});

test('preserves optional step status, error and timestamp columns with missing or corrupt metadata', async (t) => {
  const dir = tempDir(t);
  const db = openConversation(dir, 'timed');
  db.exec(`
    ALTER TABLE steps ADD COLUMN step_status TEXT;
    ALTER TABLE steps ADD COLUMN is_error INTEGER;
    ALTER TABLE steps ADD COLUMN started_ms INTEGER;
    ALTER TABLE steps ADD COLUMN completedMs INTEGER;
    UPDATE steps SET step_status = 'failed', is_error = 1, started_ms = 102500,
      completedMs = 105000 WHERE idx = 10;
    UPDATE steps SET step_status = 'running', started_ms = 100500 WHERE idx = 7;
  `);
  db.close();
  const data = await createConversationDbReader(dir).read('timed');
  assert.ok(data);
  assert.equal(data.steps.get(7)?.status, 'running');
  assert.equal(data.steps.get(7)?.startedMs, 101000);
  assert.deepEqual(data.steps.get(10), {
    stepType: 23,
    startedMs: 102500,
    completedMs: 105000,
    createdMs: null,
    viewableMs: null,
    finishedMs: null,
    toolCallId: '',
    toolName: '',
    toolArgs: '',
    status: 'failed',
    failed: true,
  });
});

test('reads WAL-only updates and invalidates by WAL stamp while the base file stays unchanged', async (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'live.db');
  const db = openConversation(dir, 'live', { wal: true, minimalSteps: true });
  t.after(() => db.close());
  const reader = createConversationDbReader(dir);
  const base = statSync(path);
  const before = await reader.read('live');
  assert.ok(before);
  assert.equal(before.steps.get(7)?.stepType, null);
  assert.deepEqual(before.checkpoints, []);

  db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(
    1,
    generation({
      used: 2000,
      max: 8000,
      modelName: 'Gemini preview',
    }),
  );
  assert.equal(statSync(path).mtimeMs, base.mtimeMs);
  const after = await reader.read('live');
  assert.notEqual(after, before);
  assert.equal(after?.generations.at(-1)?.modelName, 'Gemini preview');
  assert.equal(after?.generations.at(-1)?.context?.usedTokens, 2000);
  assert.equal(await reader.read('live'), after);
});

test('uses a writable private copy for WAL without shared memory and removes all temporary files', async (t) => {
  const dir = tempDir(t);
  const copies = tempDir(t);
  const id = 'without-shm';
  const host = join(dir, 'host.db');
  const path = join(dir, `${id}.db`);
  const db = openConversation(dir, 'host', { wal: true });
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(1, generation({ used: 2000 }));
    for (const suffix of ['', '-wal', '-shm']) copyFileSync(host + suffix, path + suffix);
  } finally {
    db.close();
  }
  assert.ok(statSync(`${path}-wal`).size > 0);
  unlinkSync(`${path}-shm`);

  const open = t.mock.method(process.getBuiltinModule('node:sqlite'), 'DatabaseSync');
  const tempVariable = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';
  const before = process.env[tempVariable];
  process.env[tempVariable] = copies;
  try {
    const result = await createConversationDbReader(dir).read(id);
    assert.deepEqual(
      result?.generations.map(({ context }) => context?.usedTokens),
      [1000, 2000],
    );
  } finally {
    if (before === undefined) delete process.env[tempVariable];
    else process.env[tempVariable] = before;
  }

  assert.equal(open.mock.callCount(), 1);
  assert.equal(open.mock.calls[0]?.arguments[1]?.readOnly, false);
  assert.equal(existsSync(`${path}-shm`), false);
  assert.deepEqual(readdirSync(copies), []);
});

test('reads a private snapshot when the host holds an exclusive SQLite lock', async (t) => {
  const dir = tempDir(t);
  const db = openConversation(dir, 'locked');
  t.after(() => db.close());
  db.exec('BEGIN EXCLUSIVE');
  const result = await createConversationDbReader(dir).read('locked');
  assert.equal(result?.generations[0]?.context?.usedTokens, 1000);
});

test('ignores invalid conversation IDs, non-files, and symlinked database or WAL files', async (t) => {
  const dir = tempDir(t);
  openConversation(dir, 'real').close();
  symlinkSync(join(dir, 'real.db'), join(dir, 'linked.db'));
  symlinkSync(join(dir, 'real.db'), join(dir, 'real.db-wal'));
  const reader = createConversationDbReader(dir);
  for (const id of ['../outside', 'missing', 'linked', 'real']) {
    assert.equal(await reader.read(id), null, id);
  }
  assert.equal(await reader.latest(), null);
});
