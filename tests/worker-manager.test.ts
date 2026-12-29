import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { createKeychainStore } from '../src/core/keychain.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { createProvidersStore } from '../src/core/providers-store.ts';
import { createWorkerManager, type WorkerManagerOptions } from '../src/mcp/worker-manager.ts';
import type { AetherConfig } from '../src/shared/config.ts';
import { tempDir, until } from './helpers.ts';

const SECRET = 'private-example-value-724';

function fakeCodex(cwd: string) {
  const command = join(cwd, 'codex');
  writeFileSync(
    command,
    '#!' +
      process.execPath +
      '\n' +
      String.raw`
const fs = require('node:fs');
const cp = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex 1.0.0');
  process.exit();
}
if (args[0] === 'mcp') {
  console.log('[]');
  process.exit();
}
const prompt = fs.readFileSync(0, 'utf8');
fs.writeFileSync('invocation.json', JSON.stringify({ args, prompt }));
if (prompt === 'observe progress') {
  const secret = process.env.OPENAI_API_KEY;
  process.stdout.write('Working ' + secret.slice(0, 6));
  setTimeout(() => process.stdout.write(secret.slice(6) + ' ' + 'x'.repeat(170) + '\n'), 40);
  setInterval(() => {}, 25);
} else if (prompt === 'report live usage') {
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 12, cached_input_tokens: 5, output_tokens: 8 } }));
  setInterval(() => {}, 25);
} else if (prompt === 'structured progress') {
  const report = (type, item) => console.log(JSON.stringify({ type, item }));
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'native-thread' }));
  report('item.completed', { type: 'agent_message', text: 'done' });
  for (let i = 0; i < 21; i++) {
    const item = { type: 'command_execution', command: 'step-' + i + ' ' + process.env.OPENAI_API_KEY + '\n' + 'x'.repeat(140) };
    report('item.started', item);
    report('item.completed', item);
  }
} else if (prompt === 'watchdog') {
  const child = cp.spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => require('node:fs').appendFileSync('heartbeat', 'x'), 25)"], {stdio: 'ignore'});
  fs.writeFileSync('descendant', String(child.pid));
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 25);
} else if (prompt === 'partial timeout' || prompt === 'partial failure') {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'partial-thread' }));
  if (prompt === 'partial timeout') setInterval(() => {}, 25);
  else {
    console.log(JSON.stringify({ type: 'turn.failed' }));
    process.exitCode = 1;
  }
} else {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'native-thread' }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Codex result ' + process.env.OPENAI_API_KEY } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 12, cached_input_tokens: 5, output_tokens: 8 } }));
}
`,
    { mode: 0o700 },
  );
  return command;
}

function setup(t: TestContext, overrides: Partial<AetherConfig['subagents']> = {}) {
  const cwd = tempDir(t);
  const env = {
    PATH: cwd,
    HOME: cwd,
    OPENAI_API_KEY: SECRET,
    AGY_AETHER_DATA_DIR: join(cwd, 'data'),
  };
  const paths = resolvePaths(env, cwd);
  atomicWrite(paths.config, JSON.stringify({ subagents: overrides }));
  const keychain = createKeychainStore({ secretsFile: paths.secrets, platform: 'linux' });
  function create(options: WorkerManagerOptions = {}) {
    const manager = createWorkerManager({ cwd, paths, env, keychain, ...options });
    t.after(() => manager.shutdown());
    return manager;
  }
  return { cwd, env, paths, keychain, create };
}

function directResponse(text: string) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 15, completion_tokens: 7, total_tokens: 22 },
    }),
    { headers: { 'content-type': 'application/json' } },
  );
}

async function setupDirect(t: TestContext, overrides: Partial<AetherConfig['subagents']> = {}) {
  const base = setup(t, { enableCodexCli: false, enableClaudeCli: false, ...overrides });
  await createProvidersStore({ providersFile: base.paths.providers, keychain: base.keychain }).save(
    {
      id: 'direct-fixture',
      name: 'Fixture',
      baseUrl: 'https://test.invalid',
      models: ['Model-X'],
      defaultModel: 'Model-X',
      protocol: 'openai',
      enabled: true,
      apiKey: SECRET,
    },
  );
  return base;
}

function promptFromRequest(init: RequestInit | undefined) {
  assert.equal(typeof init?.body, 'string');
  const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
  return body.messages[0]?.content ?? '';
}

test('auto-selects Codex, applies target/effort lock and ceiling, and resumes the native session', async (t) => {
  const { cwd, paths, create } = setup(t, {
    defaultTarget: 'codex::Locked-Model',
    defaultEffort: 'high',
    lockDefaultTarget: true,
    permissionCeiling: 'read-only',
  });
  fakeCodex(cwd);
  const manager = create();
  const ask = await manager.ask({ prompt: 'review', target: 'claude::Other' });
  assert.equal(ask.target, 'codex::Locked-Model');
  assert.equal(ask.text, 'Codex result [redacted]');
  const usage = { inputTokens: 12, cachedInputTokens: 5, outputTokens: 8, totalTokens: 20 };
  assert.deepEqual(ask.usage, usage);

  const first = await manager.runWorker({
    prompt: 'first task',
    target: 'claude::Other',
    reasoningEffort: 'low',
    permission: 'full-access',
  });
  assert.equal(first.status, 'completed');
  assert.equal(first.permission, 'read-only');
  assert.equal(first.kind, 'codex');
  assert.equal(first.output, 'Codex result [redacted]');
  assert.equal(first.reasoningEffort, 'high');
  assert.deepEqual(first.usage, usage);
  const file = join(paths.workersDir, first.sessionId + '.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file, 'utf8'), new RegExp(SECRET));
  const firstInvocation = JSON.parse(readFileSync(join(cwd, 'invocation.json'), 'utf8'));
  assert.ok(firstInvocation.args.includes('model_reasoning_effort="high"'));
  assert.ok(firstInvocation.args.includes('Locked-Model'));
  assert.ok(firstInvocation.args.includes('read-only'));

  await manager.shutdown();
  const diagnostics = readFileSync(paths.mcpLog, 'utf8');
  const events = diagnostics
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    events.map(({ event, status }) => [event, status]),
    [
      ['worker_start', 'running'],
      ['worker_spawn', 'running'],
      ['worker_finish', 'completed'],
    ],
  );
  const [start, spawned, finish] = events;
  assert.ok(start && spawned && finish);
  assert.equal(start.sessionId, first.sessionId);
  assert.equal(start.childPid, null);
  assert.ok(spawned.childPid > 0);
  assert.equal(finish.childPid, spawned.childPid);
  assert.equal(finish.activeWorkers, 0);
  assert.ok(finish.durationMs >= 0);
  assert.ok(finish.rssMb > 0);
  assert.ok(finish.externalMb >= 0);
  assert.doesNotMatch(diagnostics, /first task|Codex result|private-example-value-724/);

  const reopened = create();
  const resumed = await reopened.runWorker({ sessionId: first.sessionId });
  assert.equal(resumed.sessionId, first.sessionId);
  assert.notEqual(resumed.runId, first.runId);
  assert.equal(resumed.status, 'completed');
  assert.deepEqual(resumed.usage, usage);
  const lastInvocation = JSON.parse(readFileSync(join(cwd, 'invocation.json'), 'utf8'));
  assert.ok(lastInvocation.args.includes('resume'));
  assert.ok(lastInvocation.args.includes('native-thread'));
  assert.match(lastInvocation.prompt, /continue/i);
  assert.equal(
    (await reopened.runWorker({ sessionId: first.sessionId, waitOnly: true })).runId,
    resumed.runId,
  );
});

test('saving a terminal worker prunes only older terminal files', async (t) => {
  const { paths, create } = await setupDirect(t, { nativeWakeup: false });
  const manager = create({ fetch: async () => directResponse('done') });
  const first = await manager.runWorker({ prompt: 'seed' });
  const seed: Record<string, unknown> = JSON.parse(
    readFileSync(join(paths.workersDir, first.sessionId + '.json'), 'utf8'),
  );
  function write(id: string, status: string, index: number) {
    atomicWrite(
      join(paths.workersDir, id + '.json'),
      JSON.stringify({
        ...seed,
        id,
        sessionId: id,
        status,
        pid: 0x7fffffff,
        createdAt: index,
        finishedAt: status === 'completed' ? index + 1 : null,
      }),
    );
  }
  for (let index = 0; index < 102; index++) write('past-' + index, 'completed', index);
  write('never-prune-queued', 'queued', 0);
  write('never-prune-running', 'running', 0);

  const latest = await manager.runWorker({ prompt: 'trigger retention' });
  const filenames = readdirSync(paths.workersDir).filter((file) => file.endsWith('.json'));
  assert.equal(filenames.length, 102);
  for (let index = 0; index < 4; index++) assert.ok(!filenames.includes(`past-${index}.json`));
  assert.ok(filenames.includes('past-4.json'));
  assert.ok(filenames.includes('past-101.json'));
  assert.ok(filenames.includes(first.sessionId + '.json'));
  assert.ok(filenames.includes(latest.sessionId + '.json'));
  assert.ok(filenames.includes('never-prune-queued.json'));
  assert.ok(filenames.includes('never-prune-running.json'));
  await manager.shutdown();
});

test('Claude usage reaches both ask and the persisted worker result', async (t) => {
  const { cwd, create } = setup(t);
  writeFileSync(
    join(cwd, 'claude'),
    '#!' +
      process.execPath +
      '\n' +
      String.raw`
if (process.argv[2] === '--version') {
  console.log('claude 1.0.0');
  process.exit();
}
require('node:fs').readFileSync(0, 'utf8');
console.log(JSON.stringify({
  type: 'result',
  subtype: 'success',
  result: 'Claude result',
  session_id: 'claude-thread',
  usage: { input_tokens: 10, cache_read_input_tokens: 7, cache_creation_input_tokens: 5, output_tokens: 4 },
}));
`,
    { mode: 0o700 },
  );
  const manager = create();
  const usage = { inputTokens: 22, cachedInputTokens: 7, outputTokens: 4, totalTokens: 26 };
  const ask = await manager.ask({ prompt: 'review', target: 'claude::default' });
  assert.equal(ask.kind, 'claude');
  assert.deepEqual(ask.usage, usage);
  const worker = await manager.runWorker({ prompt: 'work', target: 'claude::default' });
  assert.equal(worker.status, 'completed');
  assert.deepEqual(worker.usage, usage);
  const persisted = await manager.runWorker({ sessionId: worker.sessionId, waitOnly: true });
  assert.deepEqual(persisted.usage, usage);
});

test('Direct-API uses the first enabled model, preserves safe context, and rejects full access', async (t) => {
  const { create, paths } = await setupDirect(t);
  const prompts: string[] = [];
  const manager = create({
    fetch: async (_url, init) => {
      const prompt = promptFromRequest(init);
      prompts.push(prompt);
      return directResponse('Direct result ' + SECRET);
    },
  });
  await assert.rejects(
    manager.runWorker({ prompt: 'denied', permission: 'full-access' }),
    /does not support full-access/,
  );
  assert.equal(prompts.length, 0);
  const ask = await manager.ask({ prompt: 'question', target: 'auto' });
  assert.equal(ask.kind, 'direct-api');
  assert.equal(ask.target, 'direct-fixture::Model-X');
  assert.equal(ask.usage.totalTokens, 22);
  const first = await manager.runWorker({ prompt: 'initial prompt', role: 'reviewer' });
  const second = await manager.runWorker({ sessionId: first.sessionId, prompt: 'next prompt' });
  assert.equal(first.status, 'completed');
  assert.equal(second.status, 'completed');
  assert.equal(second.role, 'reviewer');
  assert.equal(second.currentPhase, '生成结果');
  assert.deepEqual(
    second.progressEvents?.map(({ kind }) => kind),
    ['thinking', 'output'],
  );
  assert.match(prompts.at(-1) ?? '', /Direct result \[redacted\]/);
  assert.match(prompts.at(-1) ?? '', /next prompt/);
  assert.doesNotMatch(prompts.at(-1) ?? '', new RegExp(SECRET));
  assert.doesNotMatch(
    readFileSync(join(paths.workersDir, first.sessionId + '.json'), 'utf8'),
    /initial prompt|next prompt|private-example-value/,
  );
  const summary = await manager.listWorkers();
  assert.equal(summary.providers[0]?.hasApiKey, true);
  assert.doesNotMatch(JSON.stringify(summary), new RegExp(SECRET));
  assert.deepEqual(summary.active, []);
  assert.equal(summary.recent[0]?.runId, second.runId);
});

test('lists the effective effort and cumulative Direct-API usage before and after completion', async (t) => {
  const { create, cwd } = await setupDirect(t, { defaultEffort: 'low' });
  writeFileSync(join(cwd, 'fixture.txt'), 'example workspace file');
  let complete: ((response: Response) => void) | undefined;
  let requests = 0;
  const manager = create({
    fetch: async () => {
      if (++requests > 1) return new Promise<Response>((resolve) => (complete = resolve));
      return Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: 'read',
                  type: 'function',
                  function: {
                    name: 'read_file',
                    arguments: JSON.stringify({ path: 'fixture.txt' }),
                  },
                },
              ],
            },
          },
        ],
        usage: {
          prompt_tokens: 100,
          prompt_tokens_details: { cached_tokens: 30 },
          completion_tokens: 12,
        },
      });
    },
  });
  const started = await manager.runWorker({
    prompt: 'read the file',
    reasoningEffort: 'high',
    async: true,
  });
  assert.equal(started.reasoningEffort, 'high');
  try {
    await until(() => complete !== undefined);
    const running = (await manager.listWorkers()).active[0];
    assert.equal(running?.sessionId, started.sessionId);
    assert.equal(running?.reasoningEffort, 'high');
    assert.deepEqual(running?.usage, {
      inputTokens: 100,
      cachedInputTokens: 30,
      outputTokens: 12,
      totalTokens: 112,
    });
  } finally {
    complete?.(directResponse('done'));
  }
  const finished = await manager.runWorker({ sessionId: started.sessionId, waitOnly: true });
  assert.equal(finished.status, 'completed');
  assert.equal(finished.reasoningEffort, 'high');
  assert.deepEqual(finished.usage, {
    inputTokens: 115,
    cachedInputTokens: 30,
    outputTokens: 19,
    totalTokens: 134,
  });
  const recent = (await manager.listWorkers()).recent[0];
  assert.deepEqual(recent?.usage, finished.usage);
  assert.equal(recent?.reasoningEffort, 'high');
});

test('publishes Codex usage from a completed turn while the CLI process is still running', async (t) => {
  const { cwd, paths, create } = setup(t);
  fakeCodex(cwd);
  const manager = create();
  const start = await manager.runWorker({
    prompt: 'report live usage',
    reasoningEffort: 'low',
    async: true,
  });
  const file = join(paths.workersDir, start.sessionId + '.json');
  await until(() => JSON.parse(readFileSync(file, 'utf8')).usage.totalTokens === 20);
  const running = (await manager.listWorkers()).active[0];
  assert.equal(running?.status, 'running');
  assert.equal(running?.reasoningEffort, 'low');
  const usage = { inputTokens: 12, cachedInputTokens: 5, outputTokens: 8, totalTokens: 20 };
  assert.deepEqual(running?.usage, usage);
  const cancelled = await manager.cancelWorker(start.sessionId);
  assert.equal(cancelled?.status, 'aborted');
  assert.equal(cancelled?.reasoningEffort, 'low');
  assert.deepEqual(cancelled?.usage, usage);
});

test('async workers support any/all waits, fallback without a verified owner, and produce one batch wake', async (t) => {
  const { create, env } = await setupDirect(t);
  const jobs = new Map<string, (answer: Response) => void>();
  const sent: string[][] = [];
  const agentEnv = {
    ...env,
    ANTIGRAVITY_AGENTAPI_EXE: process.execPath,
    ANTIGRAVITY_LS_ADDRESS: 'test-ls',
  };
  const mockFetch: typeof fetch = async (_url, init) => {
    const prompt = promptFromRequest(init);
    return new Promise<Response>((done) => jobs.set(prompt, done));
  };
  const mockExec: NonNullable<WorkerManagerOptions['execFile']> = (_file, args, _opts, done) => {
    sent.push(args);
    queueMicrotask(() => done(null));
  };
  const unowned = create({ env: agentEnv, fetch: mockFetch, execFile: mockExec });
  const fallback = await unowned.runWorker({ prompt: 'unowned', async: true });
  assert.equal(fallback.status, 'running');
  assert.equal(fallback.wakeArmed, false);
  assert.match(fallback.wakeFallbackReason ?? '', /ownership/);
  jobs.get('unowned')?.(directResponse('done'));
  assert.equal(
    (await unowned.runWorker({ sessionId: fallback.sessionId, waitOnly: true })).status,
    'completed',
  );
  const owned = create({
    env: { ...agentEnv, ANTIGRAVITY_CONVERSATION_ID: 'conversation-123' },
    fetch: mockFetch,
    execFile: mockExec,
  });
  const [first, second] = await Promise.all([
    owned.runWorker({ prompt: 'one', batchId: 'batch-123', async: true }),
    owned.runWorker({ prompt: 'two', batchId: 'batch-123', async: true }),
  ]);
  assert.equal(first.wakeMode, 'push');
  assert.equal(second.wakeMode, 'push');
  const stillPending = await owned.waitWorkers({ batchId: 'batch-123', until: 'all', waitMs: -10 });
  assert.equal(stillPending.satisfied, false);
  assert.equal(stillPending.pendingIds.length, 2);
  jobs.get('one')?.(directResponse('unsafe worker output'));
  await until(() => jobs.has('two'));
  await delay(20);
  assert.equal(sent.length, 0);
  jobs.get('two')?.(directResponse('unsafe worker output'));
  await until(() => sent.length === 1);
  assert.equal(sent[0]?.at(-2), 'conversation-123');
  assert.doesNotMatch(sent[0]?.at(-1) ?? '', /unsafe worker output/);
  const all = await owned.waitWorkers({ batchId: 'batch-123', until: 'all', waitMs: Infinity });
  assert.equal(all.satisfied, true);
  assert.equal(all.workers.length, 2);
  for (const worker of all.workers) {
    const serialized = JSON.stringify(worker);
    assert.match(serialized, /"usage":\{.*"durationMs":.*"output":/);
  }
  const any = await owned.waitWorkers({
    sessionIds: [first.sessionId, second.sessionId],
    until: 'any',
  });
  assert.equal(any.satisfied, true);
  assert.equal(sent.length, 1);
});

test('wait-until-any can acknowledge an armed batch synchronously without a duplicate push', async (t) => {
  const { create, env } = await setupDirect(t);
  const jobs = new Map<string, (answer: Response) => void>();
  const sent: string[][] = [];
  const manager = create({
    env: {
      ...env,
      ANTIGRAVITY_AGENTAPI_EXE: process.execPath,
      ANTIGRAVITY_LS_ADDRESS: 'test-ls',
      ANTIGRAVITY_CONVERSATION_ID: 'test-conversation',
    },
    fetch: async (_url, init) =>
      new Promise<Response>((done) => jobs.set(promptFromRequest(init), done)),
    execFile: (_file, args, _opts, done) => {
      sent.push(args);
      done(null);
    },
  });
  const [first, second] = await Promise.all([
    manager.runWorker({ prompt: 'first', batchId: 'batch', async: true }),
    manager.runWorker({ prompt: 'second', batchId: 'batch', async: true }),
  ]);
  const waiting = manager.waitWorkers({ batchId: 'batch', until: 'any', waitMs: 2000 });
  jobs.get('first')?.(directResponse('first'));
  const any = await waiting;
  assert.equal(any.satisfied, true);
  assert.deepEqual(any.pendingIds, [second.sessionId]);
  assert.equal(
    any.workers.find(({ sessionId }) => sessionId === first.sessionId)?.status,
    'completed',
  );
  jobs.get('second')?.(directResponse('second'));
  const all = await manager.waitWorkers({ batchId: 'batch', until: 'all', waitMs: 2000 });
  assert.equal(all.satisfied, true);
  assert.deepEqual(all.pendingIds, []);
  assert.deepEqual(sent, []);
});

test('a batch ID collision cannot arm another conversation or disclose its worker metadata', async (t) => {
  const { create, env } = await setupDirect(t);
  const jobs = new Map<string, (answer: Response) => void>();
  const sent: string[][] = [];
  function withOwner(owner: string) {
    return create({
      env: {
        ...env,
        ANTIGRAVITY_AGENTAPI_EXE: process.execPath,
        ANTIGRAVITY_LS_ADDRESS: 'test-ls',
        ANTIGRAVITY_CONVERSATION_ID: owner,
      },
      fetch: async (_url, init) =>
        new Promise<Response>((done) => jobs.set(promptFromRequest(init), done)),
      execFile: (_file, args, _opts, done) => {
        sent.push(args);
        done(null);
      },
    });
  }
  const first = withOwner('conversation-one');
  const second = withOwner('conversation-two');
  const one = await first.runWorker({
    prompt: 'first',
    role: 'first-role',
    batchId: 'shared-id',
    async: true,
  });
  assert.equal(one.wakeArmed, true);
  const two = await second.runWorker({
    prompt: 'second',
    role: 'private-role',
    batchId: 'shared-id',
    async: true,
  });
  assert.equal(two.wakeArmed, false);
  assert.match(two.wakeFallbackReason ?? '', /different Antigravity conversation/);
  jobs.get('first')?.(directResponse('first result'));
  await until(() => sent.length === 1);
  assert.equal(sent[0]?.at(-2), 'conversation-one');
  assert.match(sent[0]?.at(-1) ?? '', /first-role/);
  assert.doesNotMatch(sent[0]?.at(-1) ?? '', /private-role/);
  jobs.get('second')?.(directResponse('second result'));
  await second.runWorker({ sessionId: two.sessionId, waitOnly: true });
  assert.equal(sent.length, 1);
});

test('a resumed session retains the prior terminal run for an armed all-workers batch', async (t) => {
  const { create, env } = await setupDirect(t);
  const jobs = new Map<string, (answer: Response) => void>();
  const sent: string[][] = [];
  const manager = create({
    env: {
      ...env,
      ANTIGRAVITY_AGENTAPI_EXE: process.execPath,
      ANTIGRAVITY_LS_ADDRESS: 'test-ls',
      ANTIGRAVITY_CONVERSATION_ID: 'test-conversation',
    },
    fetch: async (_url, init) => {
      const prompt = promptFromRequest(init);
      if (prompt.includes('continue first')) return directResponse('new run completed');
      return new Promise<Response>((done) => jobs.set(prompt, done));
    },
    execFile: (_file, args, _opts, done) => {
      sent.push(args);
      done(null);
    },
  });
  const [first, second] = await Promise.all([
    manager.runWorker({ prompt: 'first', batchId: 'batch', async: true }),
    manager.runWorker({ prompt: 'second', batchId: 'batch', async: true }),
  ]);
  jobs.get('first')?.(directResponse('prior run completed'));
  await manager.runWorker({ sessionId: first.sessionId, waitOnly: true });
  const resumed = await manager.runWorker({
    sessionId: first.sessionId,
    prompt: 'continue first',
    notifyOnComplete: false,
  });
  assert.notEqual(resumed.runId, first.runId);
  assert.equal(sent.length, 0);
  jobs.get('second')?.(directResponse('second completed'));
  await until(() => sent.length === 1);
  const content = sent[0]?.at(-1) ?? '';
  assert.ok(content.includes(first.runId));
  assert.ok(content.includes(second.runId));
  assert.ok(!content.includes(resumed.runId));
});

test('worker timeout and shutdown persist terminal state and stop the child process group', async (t) => {
  const { cwd, paths, create } = setup(t);
  fakeCodex(cwd);
  const manager = create();
  const timed = await manager.runWorker({ prompt: 'watchdog', timeoutMs: 650 });
  assert.equal(timed.status, 'timeout');

  const file = join(cwd, 'heartbeat');
  const descendants = join(cwd, 'descendant');
  const previousPid = readFileSync(descendants, 'utf8');
  const started = await manager.runWorker({
    prompt: 'watchdog',
    async: true,
    notifyOnComplete: false,
  });
  await until(() => existsSync(file) && readFileSync(descendants, 'utf8') !== previousPid);
  await manager.shutdown();
  const size = statSync(file).size;
  await delay(100);
  assert.equal(statSync(file).size, size);
  const record = JSON.parse(
    readFileSync(join(paths.workersDir, started.sessionId + '.json'), 'utf8'),
  );
  assert.equal(record.status, 'aborted');
});

test('worker saves rollout usage and native session ID after Codex times out or fails', async (t) => {
  const { cwd, env, paths, create } = setup(t);
  fakeCodex(cwd);
  const codexHome = join(cwd, 'codex-home');
  const day = new Date().toISOString().slice(0, 10).split('-');
  const directory = join(codexHome, 'sessions', ...day);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'rollout-test-partial-thread.jsonl'),
    JSON.stringify({
      total_token_usage: {
        input_tokens: 21,
        cached_input_tokens: 10,
        output_tokens: 6,
        total_tokens: 28,
      },
    }),
  );
  const manager = create({ codex: { env: { ...env, CODEX_HOME: codexHome } } });
  for (const [prompt, status] of [
    ['partial timeout', 'timeout'],
    ['partial failure', 'failed'],
  ] as const) {
    const result = await manager.runWorker({ prompt, timeoutMs: 1200 });
    const record = JSON.parse(
      readFileSync(join(paths.workersDir, result.sessionId + '.json'), 'utf8'),
    );
    assert.equal(result.status, status);
    assert.equal(record.status, status);
    assert.equal(record.nativeSessionId, 'partial-thread');
    assert.deepEqual(record.usage, {
      inputTokens: 21,
      cachedInputTokens: 10,
      outputTokens: 6,
      totalTokens: 28,
    });
  }
});

test('worker persists a heartbeat and redacted progress, and stops writing after cancellation', async (t) => {
  const { cwd, paths, create } = setup(t);
  fakeCodex(cwd);
  const manager = create();
  const started = await manager.runWorker({
    prompt: 'observe progress',
    async: true,
    timeoutMs: 15_000,
    notifyOnComplete: false,
  });
  const file = join(paths.workersDir, started.sessionId + '.json');
  const record = () =>
    JSON.parse(readFileSync(file, 'utf8')) as {
      childPid?: number;
      ownerPid?: number;
      heartbeatAt?: number;
      lastActivity?: string;
      status: string;
    };
  await until(() => record().lastActivity !== undefined);
  const first = record();
  assert.equal(first.ownerPid, process.pid);
  assert.ok(first.childPid && first.childPid !== process.pid);
  assert.ok(first.heartbeatAt);
  assert.equal(first.lastActivity, 'Working [redacted]...');
  assert.doesNotMatch(readFileSync(file, 'utf8'), new RegExp(SECRET));
  const heartbeatAt = first.heartbeatAt;
  await until(() => (record().heartbeatAt ?? 0) > heartbeatAt, 7000);
  const active = (await manager.listWorkers()).active.find(({ id }) => id === started.sessionId);
  assert.equal(active?.alive, true);
  assert.equal(active?.timeoutMs, 15_000);
  assert.ok((active?.elapsedMs ?? 0) >= 4500);
  assert.equal(active?.lastActivity, first.lastActivity);
  assert.equal((await manager.cancelWorker(started.sessionId))?.status, 'aborted');
  await until(() => {
    try {
      process.kill(first.childPid!, 0);
      return false;
    } catch (error) {
      assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
      return true;
    }
  });
  assert.equal(record().status, 'aborted');
});

test('listing a running worker whose child PID died persists failed state', async (t) => {
  const { cwd, paths, create } = setup(t);
  fakeCodex(cwd);
  const manager = create();
  const finished = await manager.runWorker({ prompt: 'seed' });
  const path = join(paths.workersDir, finished.sessionId + '.json');
  const deadPid = 2_147_483_647;
  assert.throws(() => process.kill(deadPid, 0), { code: 'ESRCH' });
  const prior = JSON.parse(readFileSync(path, 'utf8'));
  atomicWrite(
    path,
    JSON.stringify({
      ...prior,
      childPid: deadPid,
      heartbeatAt: Date.now() - 6000,
      status: 'running',
      finishedAt: null,
    }),
  );
  const listed = (await manager.listWorkers()).recent.find(({ id }) => id === finished.sessionId);
  assert.equal(listed?.status, 'failed');
  assert.equal(listed?.alive, false);
  assert.ok(listed?.finishedAt && listed.finishedAt >= finished.createdAt);
  assert.equal(listed.elapsedMs, listed.durationMs);
  assert.ok(listed.error);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).status, 'failed');
});

test('global and subagent toggles reject jobs before invoking a backend', async (t) => {
  const { create, paths } = setup(t, { enabled: false });
  const disabled = create();
  assert.equal((await disabled.listWorkers()).config.enabled, false);
  await assert.rejects(disabled.runWorker({ prompt: 'disabled' }), /disabled/);
  assert.throws(() => disabled.ask({ prompt: 'disabled' }), /disabled/);
  await disabled.shutdown();
  atomicWrite(paths.config, JSON.stringify({ enabled: false, subagents: { enabled: true } }));
  const globallyDisabled = create();
  assert.equal((await globallyDisabled.listWorkers()).config.enabled, false);
  await assert.rejects(globallyDisabled.waitWorkers({ batchId: 'anything' }), /disabled/);
});

test('worker records verified conversation ownership with wakeup and notifications disabled', async (t) => {
  const { cwd, env, paths, create } = setup(t, { nativeWakeup: false });
  fakeCodex(cwd);
  const unowned = await create().runWorker({ prompt: 'legacy task', notifyOnComplete: false });
  assert.equal(unowned.conversationId, undefined);
  const manager = create({ env: { ...env, ANTIGRAVITY_CONVERSATION_ID: 'conversation-a' } });
  const fresh = await manager.runWorker({ prompt: 'new task', notifyOnComplete: false });
  const resumed = await manager.runWorker({
    sessionId: unowned.sessionId,
    notifyOnComplete: false,
  });
  for (const worker of [fresh, resumed]) {
    assert.equal(worker.conversationId, 'conversation-a');
    assert.equal(worker.wakeArmed, false);
    const stored = JSON.parse(
      readFileSync(join(paths.workersDir, worker.sessionId + '.json'), 'utf8'),
    );
    assert.equal(stored.conversationId, 'conversation-a');
    assert.equal(stored.wakeOwnerId, undefined);
  }
  const other = create({ env: { ...env, ANTIGRAVITY_CONVERSATION_ID: 'conversation-b' } });
  assert.equal(
    (await other.runWorker({ sessionId: fresh.sessionId, notifyOnComplete: false })).conversationId,
    'conversation-a',
  );
});

test('worker keeps only the latest 20 unique progress events and flushes them on completion', async (t) => {
  const { cwd, paths, create } = setup(t);
  fakeCodex(cwd);
  const worker = await create().runWorker({
    prompt: 'structured progress',
    notifyOnComplete: false,
  });
  assert.equal(worker.status, 'completed');
  assert.equal(worker.currentPhase, '执行命令');
  assert.ok(worker.progressEvents);
  assert.equal(worker.progressEvents.length, 20);
  for (const [index, event] of worker.progressEvents.entries()) {
    assert.equal(event.kind, 'command');
    assert.ok(Number.isSafeInteger(event.at) && event.at >= worker.createdAt);
    assert.equal(event.summary, `执行命令: step-${index + 1} [redacted]...`);
  }
  assert.equal(worker.lastActivity, worker.progressEvents?.at(-1)?.summary);
  const raw = readFileSync(join(paths.workersDir, worker.sessionId + '.json'), 'utf8');
  assert.ok(!raw.includes(SECRET));
  assert.deepEqual(JSON.parse(raw).progressEvents, worker.progressEvents);
});
