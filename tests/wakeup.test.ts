import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  armBatchWake,
  createWakeupRelayHandler,
  createWakeupRelayServer,
  findArmedBatchesForSession,
  markBatchAcked,
  probeWakeupCapability,
  recordOwnerClaim,
  resolveVerifiedWakeOwner,
  suppressBatches,
  triggerBatchWakeIfReady,
  type WakeExecFile,
  type WakeWorker,
} from '../src/mcp/wakeup.ts';
import { parseWakeupHookPayload } from '../src/mcp/wakeup-hook.ts';
import { tempDir } from './helpers.ts';

const run = 'aether_worker_run';
const wait = 'aether_wait_workers';
const apiEnv = {
  ANTIGRAVITY_AGENTAPI_EXE: '/test/agentapi',
  ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9001',
};
const batchId = 'review';
const ownerId = 'conversation-1';
const first: WakeWorker = {
  sessionId: 'first',
  runId: 'run-1',
  status: 'completed',
  role: 'reviewer',
};
const second: WakeWorker = {
  sessionId: 'second',
  runId: 'run-2',
  status: 'failed',
  role: 'tester',
};
const members = [first, second];
const aborted = { ...second, status: 'running' } as const;
const hookBundle = fileURLToPath(new URL('../dist/mcp/wakeup-hook.mjs', import.meta.url));

function paths(root: string) {
  return { wakeupDir: join(root, 'wakeup'), pluginDir: join(root, 'plugin') };
}

function batchFile({ wakeupDir }: ReturnType<typeof paths>, id = batchId) {
  return join(wakeupDir, 'batches', id + '.json');
}

function readBatch(p: ReturnType<typeof paths>, id = batchId) {
  return JSON.parse(readFileSync(batchFile(p, id), 'utf8')) as {
    batchId: string;
    generation: number;
    wakeToken: string;
    phase: string;
  };
}

function stubExec(
  action: (args: string[], reply: (error: Error | null) => void) => void,
): WakeExecFile {
  return (file, args, options, reply) => {
    assert.equal(file, apiEnv.ANTIGRAVITY_AGENTAPI_EXE);
    assert.equal(options.env.ANTIGRAVITY_LS_ADDRESS, apiEnv.ANTIGRAVITY_LS_ADDRESS);
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.equal(options.timeout, 15000);
    assert.deepEqual(args.slice(0, 5), [
      'agentapi',
      'send-message',
      '--title',
      'Aether worker update',
      ownerId,
    ]);
    action(args, reply);
  };
}

test('PreToolUse parses direct and wrapped Aether calls and ignores unrelated namespaces', () => {
  const env = { ANTIGRAVITY_CONVERSATION_ID: 'verified-env' };
  const payloads = [
    { conversationId: ownerId, name: run, args: { prompt: 'review' } },
    {
      conversation_id: ownerId,
      toolCall: { toolName: 'mcp_agy-aether_aether_worker_run', toolInput: '{"prompt":"review"}' },
    },
    {
      cascadeId: ownerId,
      tool_call: {
        tool_name: 'call_mcp_tool',
        tool_input:
          '{"ToolName":"mcp__aether__aether_worker_run","Arguments":"{\\"prompt\\":\\"review\\"}"}',
      },
    },
    {
      cascade_id: ownerId,
      tool_call: {
        name: 'mcp_tool',
        arguments: { name: 'aether/aether_worker_run', input: { prompt: 'review' } },
      },
    },
  ];
  for (const payload of payloads)
    assert.deepEqual(parseWakeupHookPayload(payload, env), {
      conversationId: ownerId,
      tool: run,
      prompt: 'review',
    });
  assert.deepEqual(
    parseWakeupHookPayload(
      { name: wait, args: { sessionIds: ['first', 'second'], conversationId: 'untrusted' } },
      env,
    ),
    { conversationId: 'verified-env', tool: wait, sessionIds: ['first', 'second'] },
  );
  for (const name of [
    'external_worker_run',
    'external_aether_worker_run',
    'mcp_agy-powertools_aether_worker_run',
    'aether_list_workers',
    'aether_ask',
    'aether_worker_run\n',
  ]) {
    assert.equal(parseWakeupHookPayload({ name, conversationId: ownerId }, {}), null);
    assert.equal(
      parseWakeupHookPayload(
        { name: 'mcp_tool', conversationId: ownerId, args: { ToolName: name } },
        {},
      ),
      null,
    );
  }
  assert.equal(
    parseWakeupHookPayload({ name: run, args: { conversationId: 'untrusted' } }, {}),
    null,
  );
  assert.equal(parseWakeupHookPayload({ name: run, conversationId: '../wrong' }, {}), null);
  assert.equal(
    parseWakeupHookPayload({ name: run, conversationId: ownerId, cascade_id: 'conflict' }, {}),
    null,
  );
});

test('bundled PreToolUse always allows and records only valid Aether calls', (t) => {
  const wakeupDir = tempDir(t);
  const env = { ...process.env, AGY_AETHER_DATA_DIR: wakeupDir, ANTIGRAVITY_CONVERSATION_ID: '' };
  const file = join(wakeupDir, 'wakeup', 'owner-claims.json');
  for (const input of ['not JSON', '{"name":"external_worker_run","conversationId":"owner"}']) {
    assert.equal(
      execFileSync(process.execPath, [hookBundle], { input, env, encoding: 'utf8', timeout: 5000 }),
      '{"decision":"allow"}\n',
    );
    assert.equal(existsSync(file), false);
  }
  const input = JSON.stringify({
    name: run,
    conversationId: ownerId,
    arguments: { prompt: 'do not persist this prompt', batchId },
  });
  assert.equal(
    execFileSync(process.execPath, [hookBundle], { input, env, encoding: 'utf8', timeout: 5000 }),
    '{"decision":"allow"}\n',
  );
  const stored = readFileSync(file, 'utf8');
  assert.match(stored, /"conversationId":"conversation-1"/);
  assert.match(stored, /"promptHash":"[a-f0-9]{64}"/);
  assert.doesNotMatch(stored, /do not persist/);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test(
  'bundled PreToolUse returns before the host timeout when stdin stays open',
  { timeout: 5000 },
  async (t) => {
    const child = spawn(process.execPath, [hookBundle], { stdio: ['pipe', 'pipe', 'pipe'] });
    t.after(() => child.kill());
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.stdin.write('{"name":');
    assert.deepEqual(await once(child, 'close'), [0, null]);
    assert.equal(output, '{"decision":"allow"}\n');
  },
);

test('owner claims verify explicit scope, expire, consume once, and reject ambiguous ownership', async (t) => {
  const p = paths(tempDir(t));
  let at = 50_000;
  const options = { env: {}, now: () => at };
  const batch = {
    tool: run,
    batchId,
    prompt: 'private prompt',
    cwd: '/work',
    role: 'review',
  } as const;
  await Promise.all([
    recordOwnerClaim(p, { ...batch, conversationId: ownerId }, options),
    recordOwnerClaim(p, { ...batch, conversationId: 'other-owner' }, options),
  ]);
  assert.equal(await resolveVerifiedWakeOwner(p, batch, options), null);
  assert.equal(
    await resolveVerifiedWakeOwner(p, batch, {
      ...options,
      env: { ANTIGRAVITY_CONVERSATION_ID: ownerId },
    }),
    null,
  );
  at += 30_000;
  assert.equal(await resolveVerifiedWakeOwner(p, batch, options), null);
  assert.deepEqual(
    JSON.parse(readFileSync(join(p.wakeupDir, 'owner-claims.json'), 'utf8')) as unknown,
    [],
  );
  await recordOwnerClaim(p, { ...batch, conversationId: ownerId }, options);
  at += 6000;
  assert.equal(
    await resolveVerifiedWakeOwner(p, { ...batch, prompt: 'other prompt' }, options),
    null,
  );
  assert.equal(await resolveVerifiedWakeOwner(p, batch, options), ownerId);
  assert.equal(await resolveVerifiedWakeOwner(p, batch, options), null);

  await recordOwnerClaim(
    p,
    { tool: wait, sessionIds: ['second', 'first'], conversationId: ownerId },
    options,
  );
  at += 5100;
  assert.equal(
    await resolveVerifiedWakeOwner(p, { tool: wait, sessionIds: ['first', 'second'] }, options),
    ownerId,
  );
  await recordOwnerClaim(
    p,
    { tool: run, sessionId: 'resume-id', conversationId: ownerId },
    options,
  );
  at += 5100;
  assert.equal(
    await resolveVerifiedWakeOwner(p, { tool: run, sessionId: 'resume-id' }, options),
    ownerId,
  );
  await recordOwnerClaim(p, { tool: run, conversationId: ownerId }, options);
  assert.equal(await resolveVerifiedWakeOwner(p, { tool: run }, options), ownerId);
  await recordOwnerClaim(p, { tool: run, conversationId: ownerId }, options);
  at += 5000;
  assert.equal(await resolveVerifiedWakeOwner(p, { tool: run }, options), null);
  assert.equal(
    await resolveVerifiedWakeOwner(
      p,
      { tool: wait },
      { ...options, env: { ANTIGRAVITY_CONVERSATION_ID: 'verified-env' } },
    ),
    'verified-env',
  );
  assert.equal(
    await resolveVerifiedWakeOwner(
      p,
      { tool: wait },
      { ...options, env: { ANTIGRAVITY_CONVERSATION_ID: '../unsafe' } },
    ),
    null,
  );
});

test('owner claim file keeps only the latest 64 fresh claims', async (t) => {
  const p = paths(tempDir(t));
  let now = 40_000;
  const options = { env: {}, now: () => now++ };
  for (let i = 0; i < 70; i++)
    await recordOwnerClaim(
      p,
      { tool: run, sessionId: 'session-' + i, conversationId: ownerId },
      options,
    );
  const claims = JSON.parse(readFileSync(join(p.wakeupDir, 'owner-claims.json'), 'utf8')) as {
    sessionId: string;
  }[];
  assert.equal(claims.length, 64);
  assert.equal(claims[0]?.sessionId, 'session-6');
  assert.equal(claims.at(-1)?.sessionId, 'session-69');
});

test('batch wake merges members, sends once when all settle, redacts metadata, and preserves generation', async (t) => {
  const p = paths(tempDir(t));
  const invocations: string[][] = [];
  const options = {
    env: { ...apiEnv, OPENAI_API_KEY: 'opaque-secret' },
    execFile: stubExec((args, reply) => {
      invocations.push(args);
      reply(null);
    }),
  };
  assert.equal(await armBatchWake(p, { batchId, ownerId, members: [first] }), true);
  const original = readBatch(p);
  assert.match(original.wakeToken, /^[a-f0-9]{64}$/);
  assert.equal(await armBatchWake(p, { batchId, ownerId: 'other-owner', members }), false);
  assert.equal(await armBatchWake(p, { batchId, ownerId, members: [second] }), true);
  const merged = readBatch(p);
  assert.ok(merged.generation > original.generation);
  assert.notEqual(merged.wakeToken, original.wakeToken);
  assert.deepEqual(findArmedBatchesForSession(p, second.sessionId, second.runId), [batchId]);
  assert.equal(await triggerBatchWakeIfReady(p, batchId, [first, aborted], options), false);
  const malicious = { ...second, role: 'opaque-secret', output: 'untrusted output sk-example' };
  assert.ok(
    (
      await Promise.all([
        triggerBatchWakeIfReady(p, batchId, [first, malicious], options),
        triggerBatchWakeIfReady(p, batchId, [first, malicious], options),
      ])
    ).some(Boolean),
  );
  assert.equal(invocations.length, 1);
  const content = invocations[0]?.[5] ?? '';
  assert.ok(content.length <= 1800);
  assert.match(content, /^<SYSTEM_MESSAGE>\n/);
  assert.match(content, /aether_wait_workers/);
  assert.match(content, /aether_worker_run/);
  assert.doesNotMatch(content, /opaque-secret|untrusted output|sk-example/);
  assert.doesNotMatch(
    readFileSync(batchFile(p), 'utf8'),
    /opaque-secret|untrusted output|sk-example/,
  );
  assert.deepEqual(JSON.parse(content.split('\n')[1] ?? '') as unknown, {
    batchId,
    generation: merged.generation,
    until: 'all',
    ready: [
      { sessionId: first.sessionId, runId: first.runId, status: first.status, role: first.role },
      { sessionId: second.sessionId, runId: second.runId, status: second.status, role: null },
    ],
    pendingCount: 0,
  });
  assert.equal(await armBatchWake(p, { batchId, ownerId, members }), false);
  const resumed = { ...second, runId: 'run-3' };
  assert.equal(await armBatchWake(p, { batchId, ownerId, members: [resumed] }), true);
  assert.ok(readBatch(p).generation > merged.generation);
  assert.equal(await triggerBatchWakeIfReady(p, batchId, members, options), false);
  if (process.platform !== 'win32') assert.equal(statSync(batchFile(p)).mode & 0o777, 0o600);
});

test('batch wake any preserves explicit intent, retries a transient failure, and respects acknowledgement and suppression', async (t) => {
  const p = paths(tempDir(t));
  let attempts = 0;
  const options = {
    env: apiEnv,
    execFile: stubExec((args, reply) => {
      attempts++;
      assert.match(args[5] ?? '', /"pendingCount":1/);
      reply(attempts === 1 ? new Error('transient') : null);
    }),
  };
  await armBatchWake(p, { batchId, ownerId, members: [first], until: 'any' });
  await armBatchWake(p, { batchId, ownerId, members: [second] });
  await markBatchAcked(p, batchId, 'unverified-owner');
  const resumedFirst = { ...first, runId: 'run-resumed', status: 'running' } as const;
  assert.equal(
    await triggerBatchWakeIfReady(p, batchId, [first, resumedFirst, aborted], options),
    true,
  );
  assert.equal(attempts, 2);
  assert.equal(readBatch(p).phase, 'sent');

  for (const id of ['acked', 'suppressed']) {
    await armBatchWake(p, { batchId: id, ownerId, members });
    if (id === 'acked') await markBatchAcked(p, id, ownerId);
    else await suppressBatches(p, [id]);
    assert.equal(await triggerBatchWakeIfReady(p, id, members, options), false);
    assert.equal(await armBatchWake(p, { batchId: id, ownerId, members }), false);
    assert.equal(readBatch(p, id).phase, id);
  }
  assert.equal(attempts, 2);
});

test('relay authenticates health and delivery, rejects replay authorization errors, and uses sidecar environment', async (t) => {
  const p = paths(tempDir(t));
  mkdirSync(p.pluginDir);
  writeFileSync(
    join(p.pluginDir, 'hooks.json'),
    JSON.stringify({
      'agy-aether/external-wakeup': {
        enabled: true,
        PreToolUse: [{ hooks: [{ type: 'command', command: 'node ./dist/mcp/wakeup-hook.mjs' }] }],
      },
    }),
  );
  let attempts = 0;
  const options = {
    env: apiEnv,
    execFile: stubExec((_args, reply) => {
      attempts++;
      reply(null);
    }),
  };
  let token: string;
  let port: number;
  let fetchRelay: typeof fetch = fetch;
  let runningRelay: Awaited<ReturnType<typeof createWakeupRelayServer>> | undefined;
  try {
    const relay = await createWakeupRelayServer(p, options);
    runningRelay = relay;
    t.after(relay.close);
    const discoveryFile = join(p.wakeupDir, 'relay.json');
    const discovery = JSON.parse(readFileSync(discoveryFile, 'utf8')) as {
      token: string;
      pid: number;
      port: number;
    };
    ({ token, port } = discovery);
    assert.equal(discovery.pid, process.pid);
    assert.equal(port, relay.port);
    if (process.platform !== 'win32') assert.equal(statSync(discoveryFile).mode & 0o777, 0o600);
    await fetch('http://127.0.0.1:' + port + '/health');
  } catch (error) {
    const code =
      error && typeof error === 'object'
        ? 'code' in error
          ? error.code
          : 'cause' in error &&
              error.cause &&
              typeof error.cause === 'object' &&
              'code' in error.cause
            ? error.cause.code
            : undefined
        : undefined;
    if (!['EPERM', 'EACCES'].includes(String(code))) throw error;
    if (runningRelay) {
      await runningRelay.close();
      runningRelay = undefined;
    }
    t.diagnostic('Loopback denied. Exercising the same relay handler with injected fetch.');
    token = 'aa'.repeat(32);
    port = 9999;
    const handle = createWakeupRelayHandler(p, token, options);
    fetchRelay = async (input, init) => {
      const result = await handle({
        method: init?.method ?? 'GET',
        path: new URL(String(input)).pathname,
        authorization: new Headers(init?.headers).get('Authorization') ?? undefined,
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      });
      return new Response(JSON.stringify(result.body), { status: result.status });
    };
    mkdirSync(p.wakeupDir, { recursive: true });
    writeFileSync(
      join(p.wakeupDir, 'relay.json'),
      JSON.stringify({
        pid: process.pid,
        port,
        token,
        agentApiAvailable: true,
        startedAt: Date.now(),
      }),
      { mode: 0o600 },
    );
  }
  const base = 'http://127.0.0.1:' + port;
  assert.equal((await fetchRelay(base + '/health')).status, 403);
  assert.equal(
    (await fetchRelay(base + '/health', { headers: { Authorization: 'Bearer ' + 'f'.repeat(64) } }))
      .status,
    403,
  );
  const headers = { Authorization: 'Bearer ' + token };
  const status = await probeWakeupCapability(p, true, { fetch: fetchRelay, env: {} });
  assert.deepEqual(status, {
    enabled: true,
    nativePushAvailable: true,
    via: 'sidecar',
    sidecarAvailable: true,
    preToolHookConfigured: true,
  });
  await armBatchWake(p, { batchId, ownerId, members });
  function post(body: string) {
    return fetchRelay(base + '/wake', { method: 'POST', headers, body });
  }
  assert.equal((await post(' '.repeat(32769))).status, 413);
  assert.equal((await post('bad JSON')).status, 400);
  const { generation, wakeToken } = readBatch(p);
  const request = { batchId, generation, wakeToken };
  assert.equal((await post(JSON.stringify(request))).status, 403);
  assert.equal(
    await triggerBatchWakeIfReady(p, batchId, members, { env: {}, fetch: fetchRelay }),
    true,
  );
  assert.equal((await post(JSON.stringify(request))).status, 200);
  assert.equal(
    (await post(JSON.stringify({ ...request, generation: generation + 1 }))).status,
    403,
  );
  assert.equal(
    (await post(JSON.stringify({ ...request, wakeToken: 'bb'.repeat(32) }))).status,
    403,
  );
  assert.equal(attempts, 1);
  if (runningRelay) {
    const replacement = await createWakeupRelayServer(p, options);
    t.after(replacement.close);
    const discoveryFile = join(p.wakeupDir, 'relay.json');
    await runningRelay.close();
    const discovery = JSON.parse(readFileSync(discoveryFile, 'utf8')) as { port: number };
    assert.equal(discovery.port, replacement.port);
    await replacement.close();
    assert.equal(existsSync(discoveryFile), false);
  }
});

test('an unavailable relay falls back to local agentapi without following redirects', async (t) => {
  const p = paths(tempDir(t));
  mkdirSync(p.wakeupDir);
  writeFileSync(
    join(p.wakeupDir, 'relay.json'),
    JSON.stringify({
      pid: process.pid,
      port: 9999,
      token: 'aa'.repeat(32),
      agentApiAvailable: true,
      startedAt: Date.now(),
    }),
    { mode: 0o600 },
  );
  let attempts = 0;
  const options = {
    env: apiEnv,
    fetch: (async (_input, init) => {
      assert.equal(init?.redirect, 'error');
      return Response.redirect('http://example.invalid', 307);
    }) satisfies typeof fetch,
    execFile: stubExec((_args, reply) => {
      attempts++;
      reply(null);
    }),
  };
  assert.equal((await probeWakeupCapability(p, true, options)).via, 'local-agentapi');
  await armBatchWake(p, { batchId, ownerId, members });
  assert.equal(await triggerBatchWakeIfReady(p, batchId, members, options), true);
  assert.equal(attempts, 1);
});
