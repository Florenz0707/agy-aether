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
import { generation, openConversation, stepMetadata } from './conversation-db-fixture.ts';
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
      model: 'gemini-3.1-pro-preview',
      ttftMs: 200,
      tools: [{ name: 'spawn_agent', status: 'done', durationMs: null, summary: '参数值已隐藏' }],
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
      model: 'MODEL_CLAUDE_4_5_SONNET',
      ttftMs: 500,
      tools: [],
      compacted: true,
      anomalyDetail: { prevContextTokens: 192, afterContextTokens: 200 },
    },
  ]);
  assert.equal(await reader.read(session), snapshot);
});

function toolResult(step_index: number, value: unknown) {
  return {
    type: 'GENERIC',
    step_index,
    content:
      'Created At: 2026-12-21T08:00:00Z\nCompleted At: 2026-12-21T08:00:34Z\nDuration: 34s\n' +
      JSON.stringify(value, null, 2),
  };
}

test('transcript counts a wrapped MCP call with a prefixed GENERIC result', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    line(
      planner(1, {
        tool_calls: [{ name: 'call_mcp_tool', args: { ToolName: '"aether_worker_run"' } }],
      }),
    ) +
      line(
        toolResult(2, {
          runId: 'run-1',
          kind: 'codex',
          target: 'codex::gpt-6.2-sol',
          output: 'A quote " and brace } in the output.',
          usage: {
            inputTokens: 19679,
            outputTokens: 15,
            cachedInputTokens: 11264,
            totalTokens: 19694,
          },
        }),
      ),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.equal(snapshot?.turns[0]?.subagentTokens, 19694);
  assert.equal(snapshot?.turns[0]?.totalTokens, 170);
});

test('transcript counts ask and wait usage and deduplicates worker runs across turns', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  const worker = {
    runId: 'worker-1',
    kind: 'codex',
    target: 'codex::gpt-6.2-sol',
    usage: { totalTokens: 21 },
  };
  const otherWorker = {
    runId: 'worker-2',
    kind: 'direct-api',
    target: 'direct-api::model',
    usage: { inputTokens: 28, outputTokens: 4, cachedInputTokens: 10 },
  };
  const ask = {
    kind: 'claude',
    target: 'claude::sonnet',
    usage: { totalTokens: 15 },
  };
  writeFileSync(
    path,
    [
      planner(1, {
        tool_calls: [
          { name: 'mcp_aether_aether_worker_run', result: worker },
          { name: 'aether_ask', output: JSON.stringify(ask) + '\ntrailing metadata' },
          { name: 'aether_wait_workers' },
        ],
      }),
      toolResult(2, { workers: [worker, otherWorker] }),
      { type: 'USER_INPUT', step_index: 3 },
      planner(4, {
        tool_calls: [
          {
            function: {
              name: 'call_mcp_tool',
              arguments: JSON.stringify({ ToolName: 'external_wait_workers' }),
            },
          },
        ],
      }),
      toolResult(5, {
        workers: [worker, otherWorker, { ...otherWorker, runId: 'worker-3' }],
      }),
      planner(6, { tool_calls: [{ name: 'aether_wait_workers' }] }),
      toolResult(7, { workers: [worker, otherWorker] }),
      toolResult(8, ask),
    ]
      .map(line)
      .join(''),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.deepEqual(
    snapshot?.turns.map((turn) => turn.subagentTokens),
    [68, 32],
  );
});

test('transcript counts completed async worker usage once after a zero-token start', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  const worker = { runId: 'run-async-1', kind: 'codex', target: 'codex::gpt-6.2-sol' };
  const running = { ...worker, status: 'running', usage: { totalTokens: 0 } };
  const completed = { ...worker, status: 'completed', usage: { totalTokens: 733728 } };
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(1, { tool_calls: [{ name: 'aether_worker_run', arguments: { async: true } }] }),
      toolResult(2, running),
      { type: 'USER_INPUT', step_index: 3 },
      planner(4, { tool_calls: [{ name: 'aether_wait_workers' }] }),
      toolResult(5, { workers: [completed] }),
      { type: 'USER_INPUT', step_index: 6 },
      planner(7, { tool_calls: [{ name: 'aether_wait_workers' }] }),
      toolResult(8, { workers: [completed] }),
    ]
      .map(line)
      .join(''),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.deepEqual(
    snapshot?.turns.map((turn) => turn.subagentTokens),
    [0, 733728, 0],
  );
});

test('transcript settles async worker references from disk without waiting or appending a row', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  const workersDir = join(root, 'workers');
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(workersDir);
  const worker = {
    sessionId: 'worker-session',
    runId: 'run-async',
    kind: 'codex',
    target: 'codex::gpt-6.2-sol',
    status: 'running',
    usage: { totalTokens: 0 },
  };
  const wakeOnly = { sessionId: 'wake-session', runId: 'run-wake', status: 'completed' };
  const completed = { ...worker, status: 'completed', usage: { totalTokens: 87 } };
  const workerPath = join(workersDir, worker.sessionId + '.json');
  writeFileSync(workerPath, JSON.stringify(worker));
  writeFileSync(
    join(workersDir, wakeOnly.sessionId + '.json'),
    JSON.stringify({ ...wakeOnly, runId: 'older-run', usage: { totalTokens: 900 } }),
  );
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(1, { tool_calls: [{ name: 'aether_worker_run', arguments: { async: true } }] }),
      toolResult(2, worker),
      {
        type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
        step_index: 3,
        content:
          '<SYSTEM_MESSAGE>\n' +
          JSON.stringify({ ready: [completed, wakeOnly] }) +
          '\nUse aether_wait_workers to retrieve results.\n</SYSTEM_MESSAGE>',
      },
    ]
      .map(line)
      .join(''),
  );

  const reader = createTranscriptParser(root, undefined, workersDir);
  const running = await reader.read(session);
  assert.equal(running?.turns[0]?.subagentTokens, 0);
  assert.equal(await reader.read(session), running);
  writeFileSync(workerPath, JSON.stringify(completed));
  writeFileSync(
    join(workersDir, wakeOnly.sessionId + '.json'),
    JSON.stringify({ ...wakeOnly, usage: { totalTokens: 20 } }),
  );
  const settled = await reader.read(session);
  assert.equal(settled?.turns[0]?.subagentTokens, 107);
  assert.equal(await reader.read(session), settled);
  assert.equal(
    (await createTranscriptParser(root, undefined, workersDir).read(session))?.turns[0]
      ?.subagentTokens,
    107,
  );

  appendFileSync(
    path,
    line({ type: 'USER_INPUT', step_index: 4 }) +
      line(planner(5, { tool_calls: [{ name: 'aether_wait_workers' }] })) +
      line(
        toolResult(6, {
          workers: [completed, { ...completed, ...wakeOnly, usage: { totalTokens: 20 } }],
        }),
      ),
  );
  const replay = await createTranscriptParser(root, undefined, workersDir).read(session);
  for (const snapshot of [await reader.read(session), replay]) {
    assert.deepEqual(
      snapshot?.turns.map((turn) => turn.subagentTokens),
      [107, 0],
    );
  }
});

test('transcript recovers and deduplicates worker usage from both sides of truncated output', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  const worker = {
    runId: 'worker-1',
    kind: 'codex',
    target: 'codex::gpt-6.2-sol',
    usage: { totalTokens: 21 },
    durationMs: 100,
    output: 'complete output',
  };
  const reply = toolResult(2, {
    workers: [
      worker,
      { ...worker, runId: 'worker-2', output: 'before-TRUNCATE-after' },
      { ...worker, runId: 'worker-3', usage: { totalTokens: 7 } },
      worker,
    ],
  });
  writeFileSync(
    path,
    [
      planner(1, { tool_calls: [{ name: 'aether_wait_workers' }] }),
      {
        ...reply,
        content: reply.content.replace('TRUNCATE', '\n<truncated 1222 bytes>\n'),
        truncated_fields: ['content'],
      },
    ]
      .map(line)
      .join(''),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.equal(snapshot?.turns[0]?.subagentTokens, 49);
});

test('transcript reads matching full content for a truncated legacy worker result', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  const worker = {
    runId: 'worker-1',
    kind: 'codex',
    target: 'codex::gpt-6.2-sol',
    output: 'before-TRUNCATE-after',
    usage: { totalTokens: 37 },
  };
  const reply = toolResult(3, worker);
  const start = reply.content.indexOf('TRUNCATE');
  writeFileSync(
    path,
    [
      planner(1, { tool_calls: [{ name: 'aether_worker_run' }] }),
      {
        ...reply,
        step_index: 2,
        content: reply.content.slice(0, start) + '\n<truncated 1222 bytes>\n}',
      },
      {
        ...reply,
        content: reply.content.slice(0, start) + '\n<truncated 1222 bytes>\n}',
        truncated_fields: ['content'],
      },
    ]
      .map(line)
      .join(''),
  );
  const reader = createTranscriptParser(root);
  const fullPath = fullTranscript(root, session);
  writeFileSync(
    fullPath,
    line(toolResult(2, { ...worker, runId: 'decoy', usage: { totalTokens: 999 } })),
  );
  assert.equal((await reader.read(session))?.turns[0]?.subagentTokens, 0);
  appendFileSync(fullPath, line(reply));
  const snapshot = await reader.read(session);
  assert.equal(snapshot?.turns[0]?.subagentTokens, 37);
  assert.equal((await createTranscriptParser(root).read(session))?.turns[0]?.subagentTokens, 37);
});

test('transcript ignores read_file JSON and clears pending external calls at a new turn', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  const usage = { totalTokens: 1000 };
  const worker = { kind: 'codex', target: 'codex::gpt-6.2-sol', usage };
  writeFileSync(
    path,
    [
      planner(1, { tool_calls: [{ name: 'read_file' }] }),
      toolResult(2, worker),
      planner(3, {
        tool_calls: [{ name: 'external_ask' }, { name: 'read_file' }],
      }),
      toolResult(4, { usage }),
      toolResult(5, { ...worker, kind: 'unknown' }),
      toolResult(6, { ...worker, usage: { totalTokens: 17 } }),
      planner(7, { tool_calls: [{ name: 'aether_worker_run' }] }),
      { type: 'USER_INPUT', step_index: 8 },
      planner(9, { tool_calls: [{ name: 'read_file' }] }),
      toolResult(10, worker),
    ]
      .map(line)
      .join(''),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.deepEqual(
    snapshot?.turns.map((turn) => turn.subagentTokens),
    [17, 0],
  );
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
        model: 'Gemini 3.1 Pro (High)',
        ttftMs: 350,
        tools: [
          { name: 'search', status: 'done', durationMs: 4500, summary: '参数：query（值已隐藏）' },
        ],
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
  assert.equal(snapshot.totalTokens, 900);
  assert.equal(snapshot.turns[0]?.toolCalls, 2);
  assert.equal(snapshot.turns[0]?.durationMs, 100);

  appendFileSync(
    path,
    line({ type: 'CHECKPOINT', step_index: 9 }) + line({ type: 'CHECKPOINT', step_index: 10 }),
  );
  assert.equal((await parser.read(session))?.compactions, 3);
});

test('fuses zero-token JSONL turns with SQLite generations, tool steps and an unlogged latest turn', async (t) => {
  const conversations = tempDir(t);
  const brain = tempDir(t);
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  const zero = { input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 };
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0, created_at: 100 },
      planner(2, {
        ...zero,
        model: 'Requested A',
        ttft_ms: 10,
        tool_calls: [
          {
            id: 'read-1',
            function: { name: 'read', arguments: '{"path":"/private/config","token":"secret"}' },
            status: 'running',
            subagent_tokens: 10,
          },
        ],
      }),
      planner(5, {
        ...zero,
        completed_at: 105,
        tool_calls: [
          { id: 'read-1', name: 'read', status: 'error' },
          {
            id: 'search-1',
            name: 'search',
            status: 'done',
            duration_ms: 125,
            args: { query: 'private query' },
          },
        ],
      }),
      { type: 'USER_INPUT', step_index: 10, created_at: 110 },
      planner(14, { ...zero, model: 'Requested B', ttft_ms: 680, duration_ms: 470 }),
    ]
      .map(line)
      .join(''),
  );
  const db = openConversation(conversations, session);
  db.exec('DELETE FROM gen_metadata; DELETE FROM steps; ALTER TABLE steps ADD COLUMN status TEXT');
  const step = db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?)');
  step.run(0, 14, stepMetadata({ created: 100_000 }), null);
  step.run(2, 15, null, null);
  step.run(
    3,
    24,
    stepMetadata({
      started: 101_000,
      completed: 102_250,
      tool: {
        id: 'read-1',
        name: 'read',
      },
    }),
    'failed',
  );
  step.run(4, 24, stepMetadata({ tool: { id: 'search-1', name: 'search' } }), null);
  step.run(5, 15, stepMetadata({ completed: 105_000 }), null);
  step.run(10, 14, stepMetadata({ created: 110_000 }), null);
  step.run(14, 15, null, null);
  step.run(20, 14, stepMetadata({ created: 120_000 }), null);
  step.run(24, 15, stepMetadata({ completed: 123_000 }), null);
  const add = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  add.run(
    0,
    generation({
      stepIndices: [2, 3],
      input: 40,
      cache: 60,
      output: 20,
      modelName: 'First A',
      ttftMs: 110,
    }),
  );
  add.run(
    1,
    generation({
      stepIndices: [5],
      input: 20,
      cache: 80,
      output: 30,
      modelName: 'Actual A',
      ttftMs: 210,
    }),
  );
  add.run(
    2,
    generation({
      stepIndices: [14],
      input: 50,
      cache: 50,
      output: 10,
      modelName: null,
      ttftMs: null,
    }),
  );
  add.run(
    3,
    generation({
      stepIndices: [24],
      input: 25,
      cache: 75,
      output: 5,
      modelName: 'Actual C',
      ttftMs: 300,
    }),
  );
  db.close();

  const snapshot = await createTranscriptParser(brain, conversations).read(session);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.turns, [
    {
      stepIndex: 5,
      inputTokens: 60,
      cacheReadTokens: 140,
      outputTokens: 50,
      totalTokens: 250,
      cacheHitRate: 0.7,
      model: 'Actual A',
      ttftMs: 110,
      durationMs: 5_000,
      toolCalls: 2,
      subagentTokens: 10,
      tools: [
        { name: 'read', status: 'error', durationMs: 1250, summary: '参数：path（值已隐藏）' },
        { name: 'search', status: 'done', durationMs: 125, summary: '参数：query（值已隐藏）' },
      ],
    },
    {
      stepIndex: 14,
      inputTokens: 50,
      cacheReadTokens: 50,
      outputTokens: 10,
      totalTokens: 110,
      cacheHitRate: 0.5,
      model: 'Requested B',
      ttftMs: 680,
      durationMs: 470,
      toolCalls: 0,
      subagentTokens: 0,
      tools: [],
    },
    {
      stepIndex: 24,
      inputTokens: 25,
      cacheReadTokens: 75,
      outputTokens: 5,
      totalTokens: 105,
      cacheHitRate: 0.75,
      model: 'Actual C',
      ttftMs: 300,
      durationMs: 3000,
      toolCalls: 0,
      subagentTokens: 0,
      tools: [],
    },
  ]);
  assert.equal(snapshot.totalTokens, 465);
  assert.equal(snapshot.cacheHitRate, 265 / 400);
  assert.equal(snapshot.model, 'Actual C');
  assert.equal(snapshot.latestTtftMs, 300);
  assert.doesNotMatch(JSON.stringify(snapshot), /\/private\/|secret|private query|read-1/);
  const pureDb = await createTranscriptParser(join(conversations, 'absent'), conversations).read(
    session,
  );
  assert.deepEqual(
    pureDb?.turns.map(({ stepIndex, totalTokens }) => [stepIndex, totalTokens]),
    [
      [5, 250],
      [14, 110],
      [24, 105],
    ],
  );
});

test('uses transcript step intervals when SQLite lacks user boundaries and retains JSONL-only token usage', async (t) => {
  const conversations = tempDir(t);
  const brain = tempDir(t);
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(5),
      { type: 'USER_INPUT', step_index: 8 },
      planner(12, { input_tokens: 90 }),
    ]
      .map(line)
      .join(''),
  );
  const db = openConversation(conversations, session, { minimalSteps: true });
  db.exec('DELETE FROM gen_metadata');
  const add = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  add.run(0, generation({ stepIndices: [2], input: 10, cache: 30, output: 15 }));
  add.run(1, generation({ stepIndices: [5], input: 20, cache: 20, output: 5 }));
  add.run(2, generation({ stepIndices: [10], input: 0, cache: 0, output: 0 }));
  add.run(3, generation({ stepIndices: [19], input: 10, cache: 10, output: 10 }));
  db.close();
  const snapshot = await createTranscriptParser(brain, conversations).read(session);
  assert.ok(snapshot);
  assert.deepEqual(
    snapshot.turns.map(({ stepIndex, totalTokens }) => [stepIndex, totalTokens]),
    [
      [5, 100],
      [12, 160],
      [19, 30],
    ],
  );
  assert.equal(snapshot.totalTokens, 290);
  assert.equal(snapshot.cacheHitRate, 110 / 240);
});

test('aligns complete disjoint step numbering by turn order', async (t) => {
  const conversations = tempDir(t);
  const brain = tempDir(t);
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(3),
      { type: 'USER_INPUT', step_index: 4 },
      planner(7),
    ]
      .map(line)
      .join(''),
  );
  const db = openConversation(conversations, session, { minimalSteps: true });
  const add = db.prepare('INSERT OR REPLACE INTO gen_metadata VALUES (?, ?)');
  add.run(0, generation({ stepIndices: [23], modelName: 'Actual A' }));
  add.run(1, generation({ stepIndices: [27], modelName: 'Actual B' }));
  db.close();
  const snapshot = await createTranscriptParser(brain, conversations).read(session);
  assert.deepEqual(
    snapshot?.turns.map(({ stepIndex, model }) => [stepIndex, model]),
    [
      [3, 'Actual A'],
      [7, 'Actual B'],
    ],
  );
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

test('parses pending and running tool aliases and keeps later stages on stale updates', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  const pending = ['pending', 'queued', 'waiting', 'not_started', 'todo', 'unstarted'];
  const running = ['running', 'in_progress', 'started', 'executing'];
  const tool = (name: string, status: string) => ({ id: name, name, status });
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(1, {
        tool_calls: [
          ...pending.map((status) => tool(status, status)),
          ...running.map((status) => tool(status, status)),
          tool('finished', 'done'),
          tool('failed', 'error'),
          tool('starts', 'queued'),
        ],
      }),
      planner(2, {
        tool_calls: [
          tool('running', 'queued'),
          tool('finished', 'executing'),
          tool('failed', 'waiting'),
          tool('starts', 'executing'),
        ],
      }),
    ]
      .map(line)
      .join(''),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.deepEqual(
    snapshot?.turns[0]?.tools?.map(({ name, status }) => [name, status]),
    [
      ...pending.map((name) => [name, 'pending']),
      ...running.map((name) => [name, 'running']),
      ['finished', 'done'],
      ['failed', 'error'],
      ['starts', 'running'],
    ],
  );
});

test('keeps JSONL tools in the current user turn before and after its planner response', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(2, { tool_calls: [{ name: 'previous', status: 'done' }] }),
      { type: 'USER_INPUT', step_index: 3 },
      {
        type: 'GENERIC',
        step_index: 4,
        tool_calls: [{ id: 'live', name: 'current', status: 'running' }],
      },
    ]
      .map(line)
      .join(''),
  );
  const parser = createTranscriptParser(root);
  const toolsByTurn = async () =>
    (await parser.read(session))?.turns.map(({ stepIndex, tools }) => [
      stepIndex,
      tools?.map(({ name, status }) => [name, status]),
    ]);
  assert.deepEqual(await toolsByTurn(), [
    [2, [['previous', 'done']]],
    [4, [['current', 'running']]],
  ]);
  appendFileSync(
    path,
    line(
      planner(5, {
        tool_calls: [{ id: 'live', name: 'current', status: 'done' }],
      }),
    ),
  );
  assert.deepEqual(await toolsByTurn(), [
    [2, [['previous', 'done']]],
    [5, [['current', 'done']]],
  ]);
});

test('fuses sparse JSONL without joining different database user turns and includes unlanded tools', async (t) => {
  const conversations = tempDir(t);
  const brain = tempDir(t);
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, line(planner(8, { tool_calls: [{ name: 'logged', status: 'done' }] })));
  const db = openConversation(conversations, session);
  t.after(() => db.close());
  db.exec('DELETE FROM gen_metadata; DELETE FROM steps; ALTER TABLE steps ADD COLUMN status TEXT');
  const step = db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?)');
  const gen = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  step.run(0, 14, null, null);
  step.run(1, 24, stepMetadata({ tool: { id: 'first', name: 'first' } }), 'done');
  step.run(2, 15, null, null);
  gen.run(0, generation({ stepIndices: [1, 2] }));
  step.run(5, 14, null, null);
  step.run(6, 24, stepMetadata({ tool: { id: 'second', name: 'second' } }), 'done');
  step.run(8, 15, null, null);
  gen.run(1, generation({ stepIndices: [6, 8] }));
  step.run(10, 14, null, null);
  step.run(12, 24, stepMetadata({ tool: { id: 'third', name: 'third' } }), 'running');

  const snapshot = await createTranscriptParser(brain, conversations).read(session);
  assert.deepEqual(
    snapshot?.turns.map(({ stepIndex, tools }) => [stepIndex, tools?.map(({ name }) => name)]),
    [
      [2, ['first']],
      [8, ['second', 'logged']],
      [12, ['third']],
    ],
  );
  assert.equal(snapshot?.turns.at(-1)?.tools?.[0]?.status, 'running');

  db.exec('DELETE FROM gen_metadata');
  const dbOnly = await createTranscriptParser(join(brain, 'missing'), conversations).read(session);
  assert.deepEqual(
    dbOnly?.turns.map(({ stepIndex, tools }) => [stepIndex, tools?.map(({ name }) => name)]),
    [
      [1, ['first']],
      [6, ['second']],
      [12, ['third']],
    ],
  );
});

test('only flags a short-interval cache drop for comparable turns with enough input', async (t) => {
  const cases = [
    { name: 'same normalized model', expected: true },
    { name: 'new model', model: 'another-model' },
    { name: 'missing model', model: null },
    { name: 'overlapping turns', start: 101 },
    { name: 'five minutes exactly', start: 402 },
    { name: 'over five minutes', start: 403 },
    { name: 'prior rate under 50%', previousInput: 1600, previousCache: 1500 },
    { name: 'prior input under 2000', previousInput: 999, previousCache: 1000 },
    { name: 'drop under 30 points', currentInput: 700, currentCache: 300 },
    {
      name: '35% current rate',
      previousInput: 1000,
      previousCache: 3000,
      currentInput: 650,
      currentCache: 350,
    },
    { name: 'missing current usage', currentInput: null, currentCache: null },
    { name: 'a checkpoint explains the drop', checkpoint: true },
    {
      name: 'all inclusive thresholds',
      previousInput: 1000,
      previousCache: 1000,
      currentInput: 800,
      currentCache: 200,
      expected: true,
    },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, async (t) => {
      const root = tempDir(t);
      const path = transcript(root, session);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        [
          { type: 'USER_INPUT', step_index: 0, created_at: 100 },
          planner(1, {
            model: 'MODEL_GEMINI_3_1_PRO',
            input_tokens: scenario.previousInput ?? 1500,
            cache_read_tokens: scenario.previousCache ?? 1500,
            created_at: 101,
            completed_at: 102,
          }),
          ...(scenario.checkpoint ? [{ type: 'CHECKPOINT', step_index: 2, created_at: 120 }] : []),
          { type: 'USER_INPUT', step_index: 3, created_at: scenario.start ?? 180 },
          planner(4, {
            model: scenario.model === undefined ? ' Gemini-3-1-Pro ' : scenario.model,
            input_tokens: scenario.currentInput === undefined ? 880 : scenario.currentInput,
            cache_read_tokens: scenario.currentCache === undefined ? 120 : scenario.currentCache,
            completed_at: 410,
          }),
        ]
          .map(line)
          .join(''),
      );
      const snapshot = await createTranscriptParser(root).read(session);
      const previous = snapshot?.turns[0];
      const current = snapshot?.turns[1];
      assert.ok(previous && current);
      assert.equal(previous.cacheDropped, undefined);
      assert.equal(current.cacheDropped, scenario.expected ? true : undefined);
      if (scenario.expected)
        assert.deepEqual(current.anomalyDetail, {
          prevCacheHitRate: previous.cacheHitRate,
          gapMs: 78_000,
        });
      else if (!scenario.checkpoint) assert.equal(current.anomalyDetail, undefined);
    });
  }
});

test('binds checkpoints before the first request, between turns and during tool activity', async (t) => {
  const root = tempDir(t);
  const path = transcript(root, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      { type: 'CHECKPOINT', step_index: 0, created_at: 99 },
      { type: 'USER_INPUT', step_index: 1, created_at: 100 },
      planner(2, { input_tokens: 40_000, cache_read_tokens: 0, completed_at: 101 }),
      { type: 'CHECKPOINT', step_index: 3, created_at: 102 },
      { type: 'USER_INPUT', step_index: 4, created_at: 103 },
      planner(5, { input_tokens: 142_000, cache_read_tokens: 0, completed_at: 104 }),
      { type: 'USER_INPUT', step_index: 6, created_at: 105 },
      planner(7, {
        input_tokens: 0,
        cache_read_tokens: 142_000,
        created_at: 106,
        tool_calls: [{ name: 'read' }],
      }),
      { type: 'CHECKPOINT', step_index: 8, created_at: 107 },
      planner(9, { input_tokens: 38_000, cache_read_tokens: 0, completed_at: 108 }),
      planner(10, { input_tokens: 39_000, cache_read_tokens: 0, completed_at: 109 }),
      { type: 'USER_INPUT', step_index: 11, created_at: 110 },
      planner(12, { completed_at: 111, model: 'different-model' }),
      { type: 'CHECKPOINT', step_index: 13, created_at: 112 },
    ]
      .map(line)
      .join(''),
  );
  const snapshot = await createTranscriptParser(root).read(session);
  assert.equal(snapshot?.compactions, 4);
  assert.deepEqual(
    snapshot.turns.map(({ compacted, anomalyDetail }) => ({ compacted, anomalyDetail })),
    [
      { compacted: true, anomalyDetail: { afterContextTokens: 40_000 } },
      {
        compacted: true,
        anomalyDetail: { prevContextTokens: 40_000, afterContextTokens: 142_000 },
      },
      {
        compacted: true,
        anomalyDetail: { prevContextTokens: 142_000, afterContextTokens: 38_000 },
      },
      { compacted: undefined, anomalyDetail: undefined },
    ],
  );
});

test('carries compaction across unanswered inputs to the first planner reply', async (t) => {
  for (const [name, input, manual, fallback] of [
    [
      'wrapped command',
      { content: '<USER_REQUEST>\n/compact focus on changes</USER_REQUEST>' },
      true,
      false,
    ],
    ['plain command', { user_input: '  /COMPACT  ' }, true, true],
    ['automatic checkpoint', { text: '/compaction is a different command' }, false, false],
  ] as const) {
    await t.test(name, async (t) => {
      const root = tempDir(t);
      const path = transcript(root, session);
      mkdirSync(dirname(path), { recursive: true });
      const parser = createTranscriptParser(root);
      writeFileSync(
        path,
        [
          ...(fallback
            ? []
            : [
                { type: 'USER_INPUT', step_index: 0, created_at: 100 },
                planner(1, { input_tokens: 2000, cache_read_tokens: 8000, completed_at: 101 }),
              ]),
          { type: 'USER_INPUT', step_index: 2, created_at: 102, ...input },
          { type: 'CHECKPOINT', step_index: 3, input_tokens: 2000, cache_read_tokens: 9000 },
          { type: 'USER_INPUT', step_index: 4, created_at: 103 },
          { type: 'USER_INPUT', step_index: 5, created_at: 104, content: 'continue' },
        ]
          .map(line)
          .join(''),
      );
      const pending = await parser.read(session);
      assert.equal(pending?.compactions, 1);
      assert.equal(pending.turns.length, fallback ? 0 : 1);
      assert.ok(pending.turns.every(({ compacted }) => !compacted));
      appendFileSync(
        path,
        [
          { type: 'GENERIC', step_index: 6, input_tokens: 9000 },
          planner(7, { input_tokens: null, cache_read_tokens: null }),
          planner(8, { input_tokens: 2000, cache_read_tokens: 0, completed_at: 106 }),
        ]
          .map(line)
          .join(''),
      );
      const reply = (await parser.read(session))?.turns.at(-1);
      assert.equal(reply?.stepIndex, 8);
      assert.equal(reply.compacted, true);
      assert.equal(reply.cacheDropped, undefined);
      assert.deepEqual(reply.anomalyDetail, {
        prevContextTokens: fallback ? 11_000 : 10_000,
        afterContextTokens: 2000,
        ...(manual && { manualCompaction: true }),
      });
    });
  }
});

test('uses final DB usage and turn times for cache detection while retaining logged compaction', async (t) => {
  const brain = tempDir(t);
  const conversations = tempDir(t);
  const db = openConversation(conversations, session);
  db.exec('DELETE FROM steps; DELETE FROM gen_metadata');
  const put = db.prepare('INSERT INTO steps VALUES (?, ?, ?)');
  const gen = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  const modelName = 'same-model';
  for (const [index, user, reply] of [
    [0, 0, 1],
    [1, 3, 4],
    [2, 7, 8],
  ] as const) {
    const start = 100_000 + index * 60_000;
    put.run(user, 14, stepMetadata({ created: start }));
    put.run(reply, 15, stepMetadata({ created: start + 500, completed: start + 2000 }));
    gen.run(
      index,
      generation({
        stepIndices: [reply],
        modelName,
        input: index === 1 ? 880 : 300,
        cache: index === 1 ? 120 : 2700,
      }),
    );
  }
  put.run(6, 23, null);
  db.close();
  const path = transcript(brain, session);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(1, { input_tokens: 100, cache_read_tokens: 50 }),
      { type: 'USER_INPUT', step_index: 3 },
      planner(4, { input_tokens: 142_000, cache_read_tokens: 0 }),
      { type: 'CHECKPOINT', step_index: 6 },
      { type: 'USER_INPUT', step_index: 7 },
      planner(8, { input_tokens: 38_000, cache_read_tokens: 0 }),
    ]
      .map(line)
      .join(''),
  );
  const fused = await createTranscriptParser(brain, conversations).read(session);
  assert.equal(fused?.turns[1]?.cacheDropped, true);
  assert.deepEqual(fused.turns[1].anomalyDetail, { prevCacheHitRate: 0.9, gapMs: 58_000 });
  assert.equal(fused.turns[2]?.compacted, true);
  assert.deepEqual(fused.turns[2].anomalyDetail, {
    prevContextTokens: 142_000,
    afterContextTokens: 38_000,
  });
  const database = await createTranscriptParser(tempDir(t), conversations).read(session);
  assert.equal(database?.turns[1]?.cacheDropped, true);
  assert.equal(database.turns[2]?.compacted, true);

  writeFileSync(
    path,
    [
      { type: 'USER_INPUT', step_index: 0 },
      planner(1, { input_tokens: null, cache_read_tokens: null }),
      { type: 'USER_INPUT', step_index: 3 },
      planner(4, { input_tokens: null, cache_read_tokens: null }),
      { type: 'USER_INPUT', step_index: 5, text: '/compact' },
      { type: 'CHECKPOINT', step_index: 6 },
      { type: 'USER_INPUT', step_index: 7 },
      planner(8, { input_tokens: null, cache_read_tokens: null }),
    ]
      .map(line)
      .join(''),
  );
  const supplemented = await createTranscriptParser(brain, conversations).read(session);
  const compacted = supplemented?.turns[2];
  assert.equal(compacted?.compacted, true);
  assert.equal(compacted.cacheDropped, undefined);
  assert.deepEqual(compacted.anomalyDetail, {
    manualCompaction: true,
    prevContextTokens: 1000,
    afterContextTokens: 1000,
  });
});
