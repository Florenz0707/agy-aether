import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { createMcpServer } from '../src/mcp/server.ts';
import type { AetherConfig } from '../src/shared/config.ts';
import { VERSION } from '../src/shared/protocol.ts';
import type { WorkerSummary } from '../src/shared/subagents.ts';
import { settleWatch, tempDir, until } from './helpers.ts';

const client = {
  protocolVersion: '2024-11-05',
  capabilities: {},
  clientInfo: { name: 'mcp-test', version: '1.0.0' },
};

function rpc(id: number | string, method: string, params?: unknown) {
  return { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) };
}

function call(name: string, args?: object) {
  return { name, ...(args === undefined ? {} : { arguments: args }) };
}

test('MCP request handling validates tool arguments before invocation', async () => {
  let calls = 0;
  let shutdowns = 0;
  const mcp = createMcpServer({
    listWorkers() {
      return { active: [], recent: [] };
    },
    cancelWorker(sessionId) {
      calls++;
      return { id: sessionId, status: 'aborted' };
    },
    ask(input) {
      calls++;
      return { text: input.prompt };
    },
    runWorker() {
      throw new Error('API key=private-test-value');
    },
    waitWorkers(input) {
      calls++;
      return { pendingIds: input.sessionIds };
    },
    async shutdown() {
      shutdowns++;
    },
  });

  for (const [message, code] of [
    [null, -32600],
    [rpc(1, 'initialize', { protocolVersion: true }), -32602],
    [rpc(2, 'unknown'), -32601],
    [rpc(3, 'tools/call', call('external_worker_run')), -32602],
    [rpc(4, 'tools/call', call('aether_ask', { prompt: '  ' })), -32602],
    [rpc(5, 'tools/call', call('aether_ask', { prompt: 'ok', unknown: true })), -32602],
    [rpc(6, 'tools/call', call('aether_ask', { prompt: 'ok', reasoningEffort: 'ultra' })), -32602],
    [rpc(7, 'tools/call', call('aether_worker_run', { prompt: 'ok', waitOnly: true })), -32602],
    [rpc(8, 'tools/call', call('aether_worker_run')), -32602],
    [rpc(9, 'tools/call', call('aether_wait_workers', { sessionIds: ['../escape'] })), -32602],
    [rpc(10, 'tools/call', call('aether_wait_workers', { sessionIds: [] })), -32602],
    [rpc(11, 'tools/call', call('aether_wait_workers', { batchId: 'batch', waitMs: 0.5 })), -32602],
    [rpc(13, 'tools/call', call('aether_cancel_worker')), -32602],
    [rpc(14, 'tools/call', call('aether_cancel_worker', { sessionId: '../escape' })), -32602],
    [rpc(14, 'tools/call', call('aether_worker_run', { prompt: 'ok', maxSteps: 51 })), -32602],
  ] as const) {
    const response = await mcp.handle(message);
    assert.ok(response && 'error' in response);
    assert.equal(response.error.code, code);
  }

  assert.equal(
    await mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    undefined,
  );
  assert.equal(calls, 0);
  assert.deepEqual(
    await mcp.handle(rpc('ask', 'tools/call', call('aether_ask', { prompt: 'Hello' }))),
    {
      jsonrpc: '2.0',
      id: 'ask',
      result: { content: [{ type: 'text', text: '{"text":"Hello"}' }] },
    },
  );
  const failed = await mcp.handle(
    rpc(12, 'tools/call', call('aether_worker_run', { prompt: 'ok' })),
  );
  assert.deepEqual(failed, {
    jsonrpc: '2.0',
    id: 12,
    result: { content: [{ type: 'text', text: 'API key=[redacted]' }], isError: true },
  });
  await Promise.all([mcp.shutdown(), mcp.shutdown()]);
  assert.equal(shutdowns, 1);
});

interface WireReply {
  jsonrpc: string;
  id: number | null;
  error?: { code: number; message: string };
  result?: unknown;
}

let mcpBundle: Uint8Array | undefined;

function startStdio(
  t: TestContext,
  subagents: Partial<AetherConfig['subagents']> = {},
  preload?: string,
) {
  const home = tempDir(t);
  const env = {
    HOME: home,
    USERPROFILE: home,
    PATH: home,
    AGY_AETHER_DATA_DIR: join(home, 'data'),
  };
  const paths = resolvePaths(env, home);
  atomicWrite(paths.config, JSON.stringify({ subagents }));
  const bin = join(home, 'codex');
  writeFileSync(
    bin,
    '#!' +
      process.execPath +
      '\n' +
      [
        "const fs = require('node:fs');",
        'const args = process.argv.slice(2);',
        "if (args[0] === '--version') { console.log('codex 1.2.3'); process.exit(); }",
        "if (args[0] === 'mcp') { console.log('[]'); process.exit(); }",
        "const prompt = fs.readFileSync(0, 'utf8');",
        "if (prompt === 'hold') {",
        "  process.on('SIGTERM', () => {});",
        "  console.log(JSON.stringify({ type: 'turn.started' }));",
        "  fs.writeFileSync('active-codex', String(process.pid));",
        '  setInterval(() => {}, 1000);',
        '  setTimeout(() => process.exit(2), 8000).unref();',
        '} else {',
        '  const complete = () => {',
        "    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'mcp-test-thread' }));",
        "    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ prompt, args }) } }));",
        '  };',
        "  if (prompt.startsWith('reload-')) {",
        "    fs.writeFileSync(prompt + '-started', '');",
        '    const timer = setInterval(() => {',
        "      if (!fs.existsSync(prompt + '-finish')) return;",
        '      clearInterval(timer);',
        '      complete();',
        '    }, 20);',
        '    setTimeout(() => process.exit(2), 8000).unref();',
        '  } else complete();',
        '}',
      ].join('\n'),
    { mode: 0o700 },
  );

  mcpBundle ??= buildSync({
    entryPoints: [fileURLToPath(new URL('../src/mcp/server.ts', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
  }).outputFiles[0]?.contents;
  assert.ok(mcpBundle);
  const bundle = join(home, 'server.mjs');
  writeFileSync(bundle, mcpBundle);
  const args = preload ? ['--import', 'data:text/javascript,' + encodeURIComponent(preload)] : [];
  const child = spawn(process.execPath, [...args, bundle], { cwd: home, env, stdio: 'pipe' });
  const closed = once(child, 'close');
  const frames: string[] = [];
  const stdout = createInterface({ input: child.stdout, crlfDelay: Infinity });
  stdout.on('line', (line) => frames.push(line));
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (diagnostics += chunk));
  t.after(() => {
    if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
  });

  const sent = (message: unknown) => child.stdin.write(JSON.stringify(message) + '\n');
  let nextId = 1;
  async function receive(id: number | null): Promise<WireReply> {
    let reply: WireReply | undefined;
    await until(() => {
      reply = frames
        .map((frame) => JSON.parse(frame) as WireReply)
        .find((frame) => frame.id === id);
      return reply !== undefined;
    });
    assert.ok(reply);
    assert.equal(reply.jsonrpc, '2.0');
    return reply;
  }

  function request(method: string, params?: unknown) {
    const id = nextId++;
    sent(rpc(id, method, params));
    return receive(id);
  }

  return {
    home,
    paths,
    bundle,
    child,
    closed,
    frames,
    request,
    receive,
    sent,
    diagnostics: () => diagnostics,
  };
}

function toolPayload<T>(reply: WireReply): T {
  assert.equal(reply.error, undefined);
  const result = reply.result as { content: [{ type: string; text: string }]; isError?: boolean };
  assert.equal(result.isError, undefined, result.content[0].text);
  assert.equal(result.content[0].type, 'text');
  return JSON.parse(result.content[0].text) as T;
}

test('bundled stdio MCP negotiates, lists tools and enforces locked defaults and permission ceiling', async (t) => {
  const mcp = startStdio(t, {
    enabled: true,
    defaultTarget: 'codex::Locked-Model',
    defaultEffort: 'low',
    lockDefaultTarget: true,
    permissionCeiling: 'read-only',
    nativeWakeup: false,
  });

  const initialize = await mcp.request('initialize', client);
  assert.deepEqual(initialize.result, {
    protocolVersion: client.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: 'aether', version: VERSION },
  });
  mcp.sent({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.deepEqual((await mcp.request('ping')).result, {});
  mcp.child.stdin.write('{bad json\n');
  assert.equal((await mcp.receive(null)).error?.code, -32700);

  const list = (await mcp.request('tools/list')).result as {
    tools: { name: string; inputSchema: { type: string; additionalProperties: boolean } }[];
  };
  assert.deepEqual(
    list.tools.map(({ name }) => name),
    [
      'aether_list_workers',
      'aether_cancel_worker',
      'aether_ask',
      'aether_worker_run',
      'aether_wait_workers',
    ],
  );
  for (const { inputSchema } of list.tools) {
    assert.equal(inputSchema.type, 'object');
    assert.equal(inputSchema.additionalProperties, false);
  }

  const listed = toolPayload<Record<string, unknown>>(
    await mcp.request('tools/call', call('aether_list_workers')),
  );
  assert.ok('wakeupStatus' in listed);

  const holding = toolPayload<WorkerSummary & { sessionId: string }>(
    await mcp.request(
      'tools/call',
      call('aether_worker_run', {
        prompt: 'hold',
        async: true,
        timeoutMs: 12_000,
      }),
    ),
  );
  const path = join(mcp.paths.workersDir, holding.sessionId + '.json');
  await until(() => typeof JSON.parse(readFileSync(path, 'utf8')).lastActivity === 'string');
  const active = toolPayload<{ active: WorkerSummary[] }>(
    await mcp.request('tools/call', call('aether_list_workers')),
  ).active.find(({ id }) => id === holding.sessionId);
  assert.equal(active?.alive, true);
  assert.equal(active?.status, 'running');
  assert.equal(active?.timeoutMs, 12_000);
  assert.ok(active?.heartbeatAt);
  assert.ok((active.elapsedMs ?? 0) > 0);
  assert.equal(active.lastActivity, '处理任务中');
  const aborted = toolPayload<WorkerSummary>(
    await mcp.request('tools/call', call('aether_cancel_worker', { sessionId: holding.sessionId })),
  );
  assert.equal(aborted.status, 'aborted');
  assert.equal(aborted.alive, false);

  const ask = toolPayload<{ text: string }>(
    await mcp.request(
      'tools/call',
      call('aether_ask', { prompt: 'review', target: 'claude::Ignored', reasoningEffort: 'max' }),
    ),
  );
  const askInvocation = JSON.parse(ask.text) as { prompt: string; args: string[] };
  assert.equal(askInvocation.prompt, 'review');
  assert.ok(askInvocation.args.includes('Locked-Model'));
  assert.ok(askInvocation.args.includes('model_reasoning_effort="low"'));
  assert.ok(askInvocation.args.includes('read-only'));

  const worker = toolPayload<{
    sessionId: string;
    permission: string;
    status: string;
    output: string;
  }>(
    await mcp.request(
      'tools/call',
      call('aether_worker_run', {
        prompt: 'worker',
        batchId: 'mcp-roundtrip',
        permission: 'full-access',
        target: 'claude::Ignored',
        waitMs: 5000,
      }),
    ),
  );
  assert.equal(worker.status, 'completed');
  assert.equal(worker.permission, 'read-only');
  const workerInvocation = JSON.parse(worker.output) as { args: string[] };
  assert.ok(workerInvocation.args.includes('read-only'));
  assert.ok(workerInvocation.args.includes('Locked-Model'));
  assert.ok(!workerInvocation.args.includes('danger-full-access'));
  assert.ok(worker.sessionId);

  const waited = toolPayload<{
    workers: { sessionId: string; status: string }[];
    pendingIds: string[];
  }>(
    await mcp.request(
      'tools/call',
      call('aether_wait_workers', { batchId: 'mcp-roundtrip', waitMs: 0 }),
    ),
  );
  assert.deepEqual(waited.pendingIds, []);
  assert.deepEqual(
    waited.workers.map(({ sessionId, status }) => [sessionId, status]),
    [[worker.sessionId, 'completed']],
  );

  const resumed = toolPayload<{ sessionId: string; status: string; output: string }>(
    await mcp.request(
      'tools/call',
      call('aether_worker_run', { sessionId: worker.sessionId, waitMs: 5000 }),
    ),
  );
  assert.equal(resumed.sessionId, worker.sessionId);
  assert.equal(resumed.status, 'completed');
  const resumeInvocation = JSON.parse(resumed.output) as { prompt: string; args: string[] };
  assert.ok(resumeInvocation.prompt);
  assert.ok(resumeInvocation.args.includes('resume'));
  assert.ok(resumeInvocation.args.includes('mcp-test-thread'));

  mcp.child.stdin.end();
  assert.deepEqual(await mcp.closed, [0, null]);
  assert.equal(mcp.diagnostics(), '');
  const lines = readFileSync(mcp.paths.mcpLog, 'utf8').trim().split('\n');
  const events = lines.map((line) => JSON.parse(line));
  assert.equal(events[0]?.event, 'server_start');
  assert.equal(events.at(-1)?.event, 'server_stop');
  for (const event of [events[0], events.at(-1)]) {
    assert.equal(event?.pid, mcp.child.pid);
    assert.equal(event?.ppid, process.pid);
    assert.ok(event?.rssMb > 0);
    assert.ok(event?.heapUsedMb > 0);
    assert.ok(event?.externalMb >= 0);
  }
  assert.doesNotMatch(lines.join('\n'), /Locked-Model|mcp-test-thread|review/);
});

test('bundled stdio MCP rejects disabled backend operations and exits after stdin closes', async (t) => {
  const mcp = startStdio(t, { enabled: false });
  for (const name of ['aether_ask', 'aether_worker_run']) {
    const response = await mcp.request('tools/call', call(name, { prompt: 'disabled' }));
    assert.equal(response.error, undefined);
    assert.match(JSON.stringify(response.result), /disabled/i);
    assert.equal((response.result as { isError?: boolean }).isError, true);
  }
  mcp.child.stdin.end();
  assert.deepEqual(await mcp.closed, [0, null]);
  assert.equal(mcp.diagnostics(), '');
});

test('bundled stdio MCP exits on an idle update even while stdin is open', async (t) => {
  const mcp = startStdio(t);
  assert.deepEqual((await mcp.request('ping')).result, {});
  atomicWrite(mcp.bundle, readFileSync(mcp.bundle, 'utf8') + '\n// rebuilt');
  await until(() => mcp.child.exitCode !== null);
  assert.deepEqual(await mcp.closed, [0, null]);
});

test('bundled stdio MCP delivers active Worker and Ask results before reloading', async (t) => {
  const mcp = startStdio(t, { enabled: true, nativeWakeup: false });
  mcp.sent(
    rpc(101, 'tools/call', call('aether_worker_run', { prompt: 'reload-worker', waitMs: 5000 })),
  );
  mcp.sent(rpc(102, 'tools/call', call('aether_ask', { prompt: 'reload-ask' })));
  await until(() =>
    ['reload-worker', 'reload-ask'].every((name) => existsSync(join(mcp.home, name + '-started'))),
  );
  atomicWrite(mcp.bundle, readFileSync(mcp.bundle, 'utf8') + '\n// rebuilt');
  await settleWatch(3200);
  assert.deepEqual((await mcp.request('ping')).result, {});
  writeFileSync(join(mcp.home, 'reload-worker-finish'), '');
  const worker = toolPayload<{ status: string }>(await mcp.receive(101));
  assert.equal(worker.status, 'completed');
  assert.equal(mcp.child.exitCode, null);
  writeFileSync(join(mcp.home, 'reload-ask-finish'), '');
  const ask = toolPayload<{ text: string }>(await mcp.receive(102));
  assert.match(ask.text, /reload-ask/);
  await until(() => mcp.child.exitCode !== null);
  assert.deepEqual(await mcp.closed, [0, null]);
  assert.equal(mcp.diagnostics(), '');
});

for (const shutdown of ['SIGINT', 'SIGTERM', 'SIGHUP', 'stdin close'] as const) {
  test('bundled stdio MCP cleans up pending workers on ' + shutdown, async (t) => {
    const mcp = startStdio(t, { enabled: true, nativeWakeup: false });
    mcp.sent(rpc(0, 'tools/call', call('aether_worker_run', { prompt: 'hold', waitMs: 150_000 })));
    const started = join(mcp.home, 'active-codex');
    await until(() => existsSync(started));
    const pid = Number(readFileSync(started, 'utf8'));
    assert.ok(pid > 0);
    // A long worker wait must leave the server responsive to unrelated requests.
    assert.deepEqual((await mcp.request('ping')).result, {});
    if (shutdown === 'stdin close') mcp.child.stdin.end();
    else mcp.child.kill(shutdown);
    assert.deepEqual(await mcp.closed, [0, null]);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.equal(mcp.diagnostics(), '');
  });
}

test('bundled stdio MCP stops an active single-turn ask when stdin closes', async (t) => {
  const mcp = startStdio(t, { enabled: true, nativeWakeup: false });
  mcp.sent(rpc(0, 'tools/call', call('aether_ask', { prompt: 'hold' })));
  const started = join(mcp.home, 'active-codex');
  await until(() => existsSync(started));
  const pid = Number(readFileSync(started, 'utf8'));
  mcp.child.stdin.end();
  assert.deepEqual(await mcp.closed, [0, null]);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('bundled stdio MCP exits and records a timeout when a backend ignores shutdown', async (t) => {
  const mcp = startStdio(
    t,
    { enabled: true, nativeWakeup: false },
    `import { writeFileSync } from 'node:fs';
     globalThis.fetch = () => {
       writeFileSync('direct-fetch-started', '');
       return new Promise(() => {});
     };`,
  );
  atomicWrite(
    mcp.paths.providers,
    JSON.stringify([
      {
        id: 'mock-direct',
        name: 'Fixture',
        protocol: 'openai',
        baseUrl: 'https://test.invalid',
        models: ['Model-X'],
        defaultModel: 'Model-X',
        enabled: true,
      },
    ]),
  );
  atomicWrite(mcp.paths.secrets, JSON.stringify({ 'mock-direct': null }));
  mcp.sent(
    rpc(0, 'tools/call', call('aether_ask', { prompt: 'hold', target: 'mock-direct::Model-X' })),
  );
  await until(() => existsSync(join(mcp.home, 'direct-fetch-started')));
  mcp.child.stdin.end();
  assert.deepEqual(await mcp.closed, [0, null]);
  const lines = readFileSync(mcp.paths.mcpLog, 'utf8').trim().split('\n');
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).event),
    ['server_start', 'server_stop', 'shutdown_timeout'],
  );
});
