import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  renameSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { resolvePaths } from '../src/core/paths.ts';
import { createTranscriptParser } from '../src/core/transcript-parser.ts';
import { generation, openConversation } from './conversation-db-fixture.ts';
import { tempDir } from './helpers.ts';

const session = '6f17935b-d1e2-4990-bf93-3d78c2d36263';
const transcript = (dir: string, id: string) =>
  join(dir, id, '.system_generated', 'logs', 'transcript.jsonl');
const fullTranscript = (dir: string, id: string) =>
  join(dirname(transcript(dir, id)), 'transcript_full.jsonl');
const line = (row: Record<string, unknown>) => JSON.stringify(row) + '\n';

function planner(step_index: number, values: Record<string, unknown> = {}) {
  return {
    type: 'PLANNER_RESPONSE',
    step_index,
    model: 'gemini-3.1-pro-preview',
    input_tokens: 100,
    cache_read_tokens: 50,
    output_tokens: 20,
    ...values,
  };
}

test('transcript aggregates context, tool usage, sessions and individual turns', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    line({
      type: 'USER_INPUT',
      step_index: 0,
      created_at: '2026-12-10T10:00:00Z',
      text: '12345678',
    }) +
      line(
        planner(1, {
          created_at: '2026-12-10T10:00:01Z',
          duration_ms: 500,
          ttft_ms: 200,
          tool_calls: [
            { name: 'spawn_agent', arguments: '12345678', result: { usage: { output_tokens: 9 } } },
          ],
        }),
      ) +
      line({
        type: 'GENERIC',
        step_index: 2,
        created_at: '2026-12-10T10:00:02Z',
        subagent_tokens: 2,
      }) +
      line(
        planner(3, {
          created_at: '2026-12-10T10:00:04Z',
          input_tokens: 128,
          cache_read_tokens: 64,
          system_tokens: 12,
        }),
      ) +
      line({ type: 'CHECKPOINT', step_index: 4 }) +
      line({ type: 'USER_INPUT', step_index: 5, created_at: '2026-12-10T10:01:00Z' }) +
      line(
        planner(6, {
          model: 'MODEL_CLAUDE_4_5_SONNET',
          input_tokens: 120,
          cache_read_tokens: 80,
          output_tokens: 40,
          tool_tokens: 6,
          system_tokens: 12,
          created_at: '2026-12-10T10:01:02Z',
          first_token_at: '2026-12-10T10:01:00.500Z',
          completed_at: '2026-12-10T10:01:03Z',
        }),
      ),
  );
  const reader = createTranscriptParser(root);
  const snapshot = await reader.read(session);
  assert.ok(snapshot);
  assert.equal(snapshot.conversationId, session);
  assert.equal(snapshot.model, 'MODEL_CLAUDE_4_5_SONNET');
  assert.equal(snapshot.contextMaxTokens, 200_000);
  assert.equal(snapshot.contextUsedTokens, 200);
  assert.equal(snapshot.contextPercent, 0.1);
  assert.deepEqual(snapshot.contextCategories, [
    { kind: 'system', tokens: 12 },
    { kind: 'tools', tokens: 6 },
    { kind: 'history', tokens: 182 },
    { kind: 'current', tokens: 0 },
  ]);
  assert.equal(snapshot.compactions, 1);
  assert.equal(snapshot.inputTokens, 348);
  assert.equal(snapshot.cacheReadTokens, 194);
  assert.equal(snapshot.outputTokens, 80);
  assert.equal(snapshot.totalTokens, 622);
  assert.equal(snapshot.cacheHitRate, 194 / 542);
  assert.equal(snapshot.speedTokensPerSec, 16);
  assert.equal(snapshot.latestTtftMs, 500);
  assert.deepEqual(snapshot.turns, [
    {
      stepIndex: 3,
      inputTokens: 228,
      cacheReadTokens: 114,
      outputTokens: 40,
      totalTokens: 382,
      durationMs: 4000,
      cacheHitRate: 114 / 342,
      toolCalls: 1,
      subagentTokens: 11,
    },
    {
      stepIndex: 6,
      inputTokens: 120,
      cacheReadTokens: 80,
      outputTokens: 40,
      totalTokens: 240,
      durationMs: 3000,
      cacheHitRate: 0.4,
      toolCalls: 0,
      subagentTokens: 0,
    },
  ]);
  assert.equal(await reader.read(session), snapshot);
});

test('transcript consumes only the append, tolerates invalid rows and joins split UTF-8 bytes', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, line(planner(1, { ignored: 'x'.repeat(130_000) })));
  const reader = createTranscriptParser(root);
  const initial = await reader.read(session);
  assert.ok(initial);
  assert.equal(initial.contextMaxTokens, 1_048_576);

  const bytes = Buffer.from(
    JSON.stringify(planner(2, { model: '测试', output_tokens: 5 })) + '  \r',
  );
  const split = bytes.indexOf(Buffer.from('测')) + 1;
  appendFileSync(path, 'bad json\n{}\n');
  appendFileSync(path, bytes.subarray(0, split));
  assert.equal(await reader.read(session), initial);
  appendFileSync(path, bytes.subarray(split));
  const updates = await Promise.all([reader.read(session), reader.read(session)]);
  const updated = updates[0];
  assert.ok(updated);
  assert.equal(updates[1], updated);
  assert.equal(updated.model, '测试');
  assert.equal(updated.totalTokens, 325);
  assert.deepEqual(
    updated.turns.map((turn) => turn.stepIndex),
    [2],
  );
  appendFileSync(
    path,
    '\n' + line({ type: 'GENERIC', step_index: 3, input_tokens: Number.MAX_SAFE_INTEGER }),
  );
  assert.equal((await reader.read(session))?.totalTokens, 325);
});

test('transcript restarts on truncation, truncate-and-refill and atomic replacement', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, line(planner(1, { input_tokens: 555, padding: 'x'.repeat(1000) })));
  const original = statSync(path);
  const reader = createTranscriptParser(root);
  assert.equal((await reader.read(session))?.inputTokens, 555);

  writeFileSync(path, line(planner(2, { input_tokens: 12 })));
  assert.equal(statSync(path).ino, original.ino);
  assert.equal((await reader.read(session))?.inputTokens, 12);

  writeFileSync(path, line(planner(3, { input_tokens: 63, padding: 'z'.repeat(2000) })));
  assert.equal((await reader.read(session))?.inputTokens, 63);

  writeFileSync(path + '.new', line(planner(4, { input_tokens: 71, padding: 'y'.repeat(5000) })));
  renameSync(path + '.new', path);
  assert.notEqual(statSync(path).ino, original.ino);
  assert.equal((await reader.read(session))?.inputTokens, 71);
});

test('transcript detects latest by log time, ignoring traversal and symlinks', async (t) => {
  const root = tempDir(t);
  const outside = tempDir(t);
  const older = transcript(root, 'older');
  const latest = transcript(root, 'latest');
  const badFinal = transcript(root, 'bad-final');
  const badParent = transcript(root, 'bad-parent');
  for (const path of [older, latest, badFinal, badParent]) {
    mkdirSync(dirname(path === badParent ? dirname(path) : path), { recursive: true });
  }
  const outsideLog = join(outside, 'transcript.jsonl');
  writeFileSync(outsideLog, line(planner(1)));
  symlinkSync(outsideLog, badFinal);
  symlinkSync(outside, dirname(badParent), 'dir');
  symlinkSync(dirname(dirname(dirname(latest))), join(root, 'linked'), 'dir');
  writeFileSync(older, line(planner(1)));
  writeFileSync(latest, line(planner(1)));
  utimesSync(older, 100, 100);
  utimesSync(latest, 200, 200);
  const reader = createTranscriptParser(root);
  assert.equal(await reader.latest(), 'latest');
  for (const id of [
    '../latest',
    '%2e%2e',
    'older/../latest',
    'older\\..',
    'linked',
    'bad-parent',
    'bad-final',
    'absent',
  ]) {
    assert.equal(await reader.read(id), null, id);
  }
});

test('transcript honors host context limit and lacks speculative timing for an incomplete turn', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    line(planner(1, { context_max_tokens: 50, output_tokens: 0 })) +
      line({ type: 'USER_INPUT', step_index: 2 }),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.ok(snapshot);
  assert.equal(snapshot.contextMaxTokens, 50);
  assert.equal(snapshot.contextPercent, 100);
  assert.equal(snapshot.latestTtftMs, null);
  assert.equal(snapshot.speedTokensPerSec, null);
  assert.equal(snapshot.turns.length, 1);
  assert.equal(snapshot.turns[0]?.durationMs, null);
});

test('paths resolve the Antigravity conversation directory and its override', () => {
  const home = '/example/home';
  assert.equal(
    resolvePaths({}, home).conversationsDir,
    join(home, '.gemini', 'antigravity', 'conversations'),
  );
  assert.equal(
    resolvePaths({ AGY_AETHER_CONVERSATIONS_DIR: '/example/databases' }, home).conversationsDir,
    '/example/databases',
  );
});

test('builds a complete telemetry snapshot from SQLite when the brain directory is absent', async (t) => {
  const conversations = tempDir(t);
  openConversation(conversations, session).close();
  const parser = createTranscriptParser(join(conversations, 'missing-brain'), conversations);
  const snapshot = await parser.read(session);
  assert.deepEqual(snapshot, {
    conversationId: session,
    model: 'Gemini 3.1 Pro (High)',
    contextUsedTokens: 416,
    contextMaxTokens: 4000,
    contextPercent: 10.4,
    contextCategories: [
      { kind: 'system', tokens: 200 },
      { kind: 'tools', tokens: 120 },
      { kind: 'history', tokens: 96 },
      { kind: 'current', tokens: 0 },
    ],
    inputTokens: 200,
    cacheReadTokens: 600,
    outputTokens: 100,
    totalTokens: 900,
    cacheHitRate: 0.75,
    speedTokensPerSec: 50,
    latestTtftMs: 350,
    compactions: 2,
    turns: [
      {
        stepIndex: 7,
        durationMs: 5500,
        inputTokens: 200,
        cacheReadTokens: 600,
        outputTokens: 100,
        totalTokens: 900,
        cacheHitRate: 0.75,
        toolCalls: 1,
        subagentTokens: 0,
      },
    ],
  });
  assert.equal(await parser.read(session), snapshot);
  assert.equal(await parser.latest(), session);
});

test('fuses authoritative DB context and speed with transcript turns without double-counting tokens', async (t) => {
  const conversations = tempDir(t);
  const brain = tempDir(t);
  openConversation(conversations, session).close();
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    line(
      planner(7, {
        context_max_tokens: 128000,
        ttft_ms: 50,
        duration_ms: 100,
        system_tokens: 1,
        tool_calls: [{ name: 'search' }, { name: 'read' }],
      }),
    ) + line({ type: 'CHECKPOINT', step_index: 8 }),
  );
  const parser = createTranscriptParser(brain, conversations);
  const snapshot = await parser.read(session);
  assert.ok(snapshot);
  assert.equal(snapshot.contextMaxTokens, 4000);
  assert.equal(snapshot.contextUsedTokens, 416);
  assert.equal(snapshot.contextPercent, 10.4);
  assert.equal(snapshot.contextCategories.find(({ kind }) => kind === 'system')?.tokens, 200);
  assert.equal(
    snapshot.contextCategories.reduce((sum, { tokens }) => sum + tokens, 0),
    416,
  );
  assert.equal(snapshot.speedTokensPerSec, 50);
  assert.equal(snapshot.latestTtftMs, 350);
  assert.equal(snapshot.compactions, 2);
  assert.equal(snapshot.totalTokens, 170);
  assert.equal(snapshot.turns[0]?.toolCalls, 2);
  assert.equal(snapshot.turns[0]?.durationMs, 100);

  appendFileSync(
    path,
    line({ type: 'CHECKPOINT', step_index: 9 }) + line({ type: 'CHECKPOINT', step_index: 10 }),
  );
  assert.equal((await parser.read(session))?.compactions, 3);
});

test('uses provider input when a DB-only context window omits its used token count', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  db.prepare('UPDATE gen_metadata SET data = ? WHERE idx = 0').run(
    generation({ used: null, step: 11 }),
  );
  db.close();
  const snapshot = await createTranscriptParser(join(conversations, 'brain'), conversations).read(
    session,
  );
  assert.ok(snapshot);
  assert.equal(snapshot.contextUsedTokens, 800);
  assert.equal(snapshot.contextPercent, 20);
  assert.equal(
    snapshot.contextCategories.reduce((sum, { tokens }) => sum + tokens, 0),
    800,
  );
});

test('uses landed provider input and inherits the most recent limit for the same model', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  const add = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  add.run(1, generation({ max: 6000 }));
  add.run(2, generation({ max: 9999, modelName: 'Different model' }));
  add.run(3, generation({ used: 1100, max: null, step: 11, input: 300, cache: 400 }));
  add.run(
    4,
    generation({
      used: 5,
      max: 8000,
      step: null,
      modelName: 'Canceled model',
      input: 0,
      cache: 0,
      output: 0,
    }),
  );
  db.close();

  const snapshot = await createTranscriptParser(join(conversations, 'brain'), conversations).read(
    session,
  );
  assert.equal(snapshot?.model, 'Gemini 3.1 Pro (High)');
  assert.equal(snapshot.contextUsedTokens, 700);
  assert.equal(snapshot.contextMaxTokens, 6000);
});

test('uses context estimates for landed generations without provider usage and for context-only fallback', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  const add = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  add.run(1, generation({ used: 950, step: 11, input: 0, cache: 0 }));
  add.run(2, generation({ used: 130, step: null, input: null, cache: null }));
  db.close();
  const fallback = 'context-only';
  const fallbackDb = openConversation(conversations, fallback);
  fallbackDb
    .prepare('UPDATE gen_metadata SET data = ? WHERE idx = 0')
    .run(generation({ used: 450, step: null, input: null, cache: null }));
  fallbackDb.close();

  const parser = createTranscriptParser(join(conversations, 'brain'), conversations);
  assert.equal((await parser.read(session))?.contextUsedTokens, 950);
  assert.equal((await parser.read(fallback))?.contextUsedTokens, 450);
});

test('falls back to transcript context when a landed DB generation has no provider input or context estimate', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(
    1,
    generation({ used: null, max: null, step: 11, input: null, cache: null, modelName: 'Other' }),
  );
  db.close();
  const brain = tempDir(t);
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, line(planner(11, { context_max_tokens: 8000 })));

  const snapshot = await createTranscriptParser(brain, conversations).read(session);
  assert.equal(snapshot?.contextUsedTokens, 150);
  assert.equal(snapshot.contextMaxTokens, 8000);
});

test('maps Antigravity context groups and counts only the last USER_INPUT child as current', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  db.prepare('UPDATE gen_metadata SET data = ? WHERE idx = 0').run(
    generation({
      used: 1200,
      step: 11,
      input: 400,
      cache: 600,
      categories: [
        { label: 'System Prompt', tokens: 30 },
        { label: 'Skills', tokens: 20 },
        { label: 'Rules', tokens: 10 },
        { label: 'Plugins', tokens: 15 },
        { label: 'Subagents', tokens: 25 },
        { label: 'Tools', tokens: 25 },
        { label: 'System Tools', tokens: 15 },
        { label: 'Mcp Tools', tokens: 60 },
        {
          label: 'Chat Messages',
          tokens: 700,
          children: [
            { label: '695: USER_INPUT', tokens: 100 },
            { label: '696: PLANNER_RESPONSE', tokens: 200 },
            { label: '698: USER_INPUT', tokens: 50 },
            { label: '699: PLANNER_RESPONSE', tokens: 50 },
            { label: '700: GENERIC', tokens: 100 },
          ],
        },
        {
          label: 'Messages',
          tokens: 100,
          children: [{ label: '694: GENERIC', tokens: 100 }],
        },
        { label: 'Free Space', tokens: 2800 },
      ],
    }),
  );
  db.close();

  const snapshot = await createTranscriptParser(join(conversations, 'brain'), conversations).read(
    session,
  );
  assert.equal(snapshot?.contextUsedTokens, 1000);
  assert.deepEqual(snapshot.contextCategories, [
    { kind: 'system', tokens: 100 },
    { kind: 'tools', tokens: 100 },
    { kind: 'history', tokens: 750 },
    { kind: 'current', tokens: 50 },
  ]);
});

test('estimates compacted history once a checkpoint passes the landed steps, until the next generation', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session, { wal: true });
  t.after(() => db.close());
  db.prepare('UPDATE gen_metadata SET data = ? WHERE idx = 0').run(
    generation({
      used: 130_000,
      max: 140_000,
      step: 20,
      input: 60_000,
      cache: 60_000,
      categories: [
        { label: 'System Prompt', tokens: 4000 },
        { label: 'Mcp Tools', tokens: 2000 },
        { label: 'Messages', tokens: 114_000 },
      ],
    }),
  );
  const add = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  add.run(1, generation({ step: null, used: 125_000, input: 0, cache: 0, output: 0 }));
  const checkpoint = db.prepare('INSERT INTO steps (idx, step_type) VALUES (?, 23)');
  checkpoint.run(21);
  const parser = createTranscriptParser(join(conversations, 'brain'), conversations);
  const before = await parser.read(session);
  assert.equal(before?.contextUsedTokens, 120_000);
  assert.equal(before.contextPercent, (120_000 / 140_000) * 100);

  checkpoint.run(22);
  const compacted = await parser.read(session);
  assert.equal(compacted?.contextUsedTokens, 18_000);
  assert.equal(compacted.contextPercent, (18_000 / 140_000) * 100);
  assert.equal(compacted.compactions, before.compactions + 1);
  assert.equal(compacted.totalTokens, before.totalTokens);
  assert.deepEqual(compacted.contextCategories, [
    { kind: 'system', tokens: 4000 },
    { kind: 'tools', tokens: 2000 },
    { kind: 'history', tokens: 12_000 },
    { kind: 'current', tokens: 0 },
  ]);

  add.run(2, generation({ step: null, used: null, max: null, input: 12_000, cache: 8000 }));
  assert.equal((await parser.read(session))?.contextUsedTokens, 20_000);
  add.run(3, generation({ step: 23, used: 25000, max: null, input: 14_000, cache: 7000 }));
  assert.equal((await parser.read(session))?.contextUsedTokens, 21_000);
});

test('keeps the compacted estimate below the pre-compaction total even with only fixed categories', async (t) => {
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  db.prepare('UPDATE gen_metadata SET data = ? WHERE idx = 0').run(
    generation({ categories: [{ label: 'Rules', tokens: 800 }] }),
  );
  db.close();

  const snapshot = await createTranscriptParser(join(conversations, 'brain'), conversations).read(
    session,
  );
  assert.equal(snapshot?.contextUsedTokens, 799);
  assert.equal(snapshot.contextCategories.find(({ kind }) => kind === 'system')?.tokens, 799);
});

test('reads transcript_full.jsonl when the regular transcript is missing and switches when it appears', async (t) => {
  const brain = tempDir(t);
  const full = fullTranscript(brain, session);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, line(planner(2, { output_tokens: 30 })));
  const parser = createTranscriptParser(brain);
  assert.equal((await parser.read(session))?.outputTokens, 30);
  assert.equal(await parser.latest(), session);
  writeFileSync(transcript(brain, session), line(planner(3, { output_tokens: 20 })));
  assert.equal((await parser.read(session))?.outputTokens, 20);
});

test('selects the latest conversation by either transcript variant or a database WAL update', async (t) => {
  const brain = tempDir(t);
  const conversations = tempDir(t);
  const db = openConversation(conversations, 'sqlite-live', { wal: true });
  t.after(() => db.close());
  const path = join(conversations, 'sqlite-live.db');
  const full = fullTranscript(brain, 'full-chat');
  const regular = transcript(brain, 'regular-chat');
  for (const file of [full, regular]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, line(planner(1)));
  }
  utimesSync(path, 100, 100);
  utimesSync(regular, 200, 200);
  utimesSync(full, 300, 300);
  utimesSync(`${path}-wal`, 400, 400);
  assert.equal(await createTranscriptParser(brain, conversations).latest(), 'sqlite-live');
  utimesSync(`${path}-wal`, 250, 250);
  assert.equal(await createTranscriptParser(brain, conversations).latest(), 'full-chat');
  utimesSync(regular, 500, 500);
  assert.equal(await createTranscriptParser(brain, conversations).latest(), 'regular-chat');
});

test('transcript infers 1M context window for Gemini 4 models', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, line(planner(0, { model: 'gemini-4-neon-high' })));
  const snapshot = await createTranscriptParser(root).read(session);
  assert.ok(snapshot);
  assert.equal(snapshot.contextMaxTokens, 1_048_576);
});
