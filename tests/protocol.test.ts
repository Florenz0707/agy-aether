import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  decodePushEvent,
  decodeRequest,
  decodeRpcResponse,
  dispatchExpression,
  isRpcResult,
  type PushEvent,
  type RpcRequest,
} from '../src/shared/protocol.ts';
import {
  EMPTY_PARTITIONS,
  EMPTY_QUOTA,
  formatDuration,
  formatPercent,
  formatResetCountdown,
  formatTokens,
  MAX_PRISM_JSON_BYTES,
  type ProjectPartitionsState,
  type QuotaSnapshot,
  type TelemetrySnapshot,
} from '../src/shared/telemetry.ts';

const partitions: ProjectPartitionsState = {
  partitions: [{ id: 'triminfo', name: 'Triminfo', collapsed: false }],
  projectToPartition: { '/work/triminfo': 'triminfo' },
  expandedProjects: ['/work/triminfo'],
};
const quota: QuotaSnapshot = {
  groups: [
    {
      id: 'codex',
      label: 'Codex',
      buckets: [{ window: '5h', remainingFraction: 0.5, resetAt: 1_800_000_000_000 }],
    },
  ],
  updatedAt: 1_799_999_000_000,
  stale: false,
  offline: false,
};
const telemetry: TelemetrySnapshot = {
  conversationId: 'conversation_5',
  model: 'gemini',
  contextUsedTokens: 8,
  contextMaxTokens: 100,
  contextPercent: 8,
  contextCategories: [{ kind: 'history', tokens: 8 }],
  compactions: 1,
  inputTokens: 2,
  cacheReadTokens: 6,
  outputTokens: 4,
  totalTokens: 12,
  cacheHitRate: 0.75,
  speedTokensPerSec: 2,
  latestTtftMs: 250,
  turns: [
    {
      stepIndex: 2,
      inputTokens: 2,
      cacheReadTokens: 6,
      outputTokens: 4,
      totalTokens: 12,
      durationMs: 2000,
      cacheHitRate: 0.75,
      toolCalls: 1,
      subagentTokens: 3,
    },
  ],
};

test('all declared RPC requests survive JSON transport', () => {
  const calls: RpcRequest[] = [
    { method: 'config:get', id: 0 },
    { method: 'config:reset', id: 1 },
    { method: 'config:patch', id: 'x', params: { fonts: { cjk: '星' }, userBubbleTint: true } },
    { method: 'assets:get', id: 2 },
    { method: 'assets:open', id: 3, params: { target: 'customCss', action: 'reveal' } },
    { method: 'runtime:status', id: 4 },
    { method: 'runtime:reloadRenderer', id: 'reload' },
    { method: 'runtime:restartSidecar', id: 'restart' },
    { method: 'fonts:listSystem', id: 5 },
    { method: 'launcher:status', id: 6 },
    { method: 'launcher:create', id: 7 },
    { method: 'launcher:remove', id: 8 },
    { method: 'telemetry:get', id: 9 },
    { method: 'telemetry:setActive', id: 10, params: { conversationId: 'conv_1-A' } },
    { method: 'telemetry:setActive', id: 11, params: { conversationId: null } },
    { method: 'branch:resolveStep', id: 'latest', params: { conversationId: 'conv_1-A' } },
    {
      method: 'branch:resolveStep',
      id: 'turn',
      params: { conversationId: 'conv_1-A', turnNumber: 2 },
    },
    { method: 'quota:get', id: 12 },
    { method: 'quota:refresh', id: 13 },
    { method: 'quota:report', id: 'report', params: quota },
    { method: 'partitions:get', id: 14 },
    { method: 'partitions:save', id: 15, params: partitions },
    { method: 'partitions:prismStatus', id: 16 },
    { method: 'partitions:migratePrism', id: 17 },
    { method: 'partitions:importPrismJson', id: 18, params: { content: '{"groups":[]}' } },
    { method: 'subagents:listWorkers', id: 20 },
    { method: 'subagents:cancelWorker', id: 21, params: { sessionId: 'worker-1' } },
  ];
  for (const call of calls) assert.deepEqual(decodeRequest(JSON.stringify(call)), call);
});

test('maintenance RPCs, notices and symlink states validate strictly', () => {
  for (const method of ['runtime:reloadRenderer', 'runtime:restartSidecar']) {
    assert.equal(decodeRequest(JSON.stringify({ id: 1, method, params: {} })), null);
  }
  const runtime = { version: '0.2.0', mode: 'dev', connected: true, circuitOpen: false };
  assert.equal(isRpcResult('runtime:status', runtime), false);
  assert.equal(isRpcResult('runtime:status', { ...runtime, bundleHash: 'hash' }), true);
  assert.equal(isRpcResult('runtime:status', { ...runtime, bundleHash: 123 }), false);
  assert.equal(isRpcResult('runtime:reloadRenderer', { reloaded: 1, bundleHash: 'hash' }), true);
  assert.equal(isRpcResult('runtime:reloadRenderer', { reloaded: -1, bundleHash: 'hash' }), false);
  assert.equal(isRpcResult('runtime:reloadRenderer', { reloaded: 0.5, bundleHash: 'hash' }), false);
  assert.equal(isRpcResult('runtime:restartSidecar', { restarting: true }), true);
  assert.equal(isRpcResult('runtime:restartSidecar', { restarting: 'true' }), false);
  const notice = { event: 'runtime:notice', data: { tone: 'warning', message: 'Invalid config' } };
  assert.deepEqual(decodePushEvent(notice), notice);
  assert.equal(decodePushEvent({ ...notice, data: { ...notice.data, tone: 'danger' } }), null);
  assert.equal(decodePushEvent({ ...notice, data: { ...notice.data, message: 23 } }), null);
  assert.equal(decodePushEvent({ ...notice, data: { ...notice.data, extra: true } }), null);
  const asset = {
    event: 'assets:cssUpdated',
    data: { path: '/custom.css', bytes: 0, status: 'symlink', content: '' },
  };
  assert.deepEqual(decodePushEvent(asset), asset);
});

test('branch RPC accepts only safe positive turns and consistent ordered results', () => {
  const request = (params: unknown) =>
    decodeRequest(JSON.stringify({ id: 1, method: 'branch:resolveStep', params }));
  for (const turnNumber of [null, '1', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(request({ conversationId: 'conv', turnNumber }), null);
  assert.equal(request({ conversationId: '../conv' }), null);
  assert.equal(request({ conversationId: 'conv', stepIndex: 2 }), null);
  const result = {
    conversationId: 'conv',
    totalTurns: 2,
    turnNumber: 2,
    stepIndex: 7,
    turns: [
      { turnNumber: 1, stepIndex: 0 },
      { turnNumber: 2, stepIndex: 7 },
    ],
  };
  assert.equal(isRpcResult('branch:resolveStep', null), true);
  assert.equal(isRpcResult('branch:resolveStep', result), true);
  for (const invalid of [
    { ...result, totalTurns: 3 },
    { ...result, turnNumber: 3 },
    { ...result, stepIndex: 0 },
    { ...result, turns: [...result.turns].reverse() },
    {
      ...result,
      turns: [
        { turnNumber: 1, stepIndex: 7 },
        { turnNumber: 2, stepIndex: 7 },
      ],
    },
  ])
    assert.equal(isRpcResult('branch:resolveStep', invalid), false);
});

test('Prism import RPC strictly bounds UTF-8 content and validates migration replies', () => {
  const decode = (params: unknown) =>
    decodeRequest(JSON.stringify({ id: 19, method: 'partitions:importPrismJson', params }));
  assert.ok(decode({ content: '{}'.padEnd(MAX_PRISM_JSON_BYTES) }));
  const multibyte = '界'.repeat(Math.floor(MAX_PRISM_JSON_BYTES / 3));
  assert.ok(decode({ content: multibyte }));
  for (const params of [
    { content: multibyte + '界' },
    { content: ' '.repeat(MAX_PRISM_JSON_BYTES + 1) },
    { content: {} },
    { content: '{}', path: '/external.json' },
    null,
  ])
    assert.equal(decode(params), null);
  const result = { state: partitions, importedPartitions: 1, importedProjects: 1 };
  assert.equal(isRpcResult('partitions:importPrismJson', result), true);
  assert.equal(
    isRpcResult('partitions:importPrismJson', { ...result, importedProjects: -1 }),
    false,
  );
});

test('rejects traversal IDs and structurally invalid partition saves', () => {
  for (const conversationId of ['', '../a', '/a', 'a/b', 'a\\b', 'a\n', 'a%2Fb', 5, {}]) {
    assert.equal(
      decodeRequest(
        JSON.stringify({
          id: 1,
          method: 'telemetry:setActive',
          params: { conversationId },
        }),
      ),
      null,
    );
  }
  for (const params of [
    { ...partitions, unexpected: true },
    { ...partitions, partitions: [...partitions.partitions, ...partitions.partitions] },
    { ...partitions, projectToPartition: { project: 'missing' } },
    { ...partitions, projectToPartition: JSON.parse('{"__proto__":"triminfo"}') },
    { ...partitions, projectToPartition: { constructor: 'triminfo' } },
    { ...partitions, expandedProjects: ['prototype'] },
  ]) {
    assert.equal(decodeRequest(JSON.stringify({ id: 1, method: 'partitions:save', params })), null);
  }
  assert.equal(decodeRequest('{"id":1,"method":"telemetry:setActive","params":{}}'), null);
  assert.equal(decodeRequest('{"id":1,"method":"quota:refresh","params":null}'), null);
  for (const params of [EMPTY_QUOTA, { ...quota, extra: true }, { ...quota, stale: 0 }, null]) {
    assert.equal(decodeRequest(JSON.stringify({ id: 1, method: 'quota:report', params })), null);
    assert.equal(isRpcResult('quota:report', params), false);
  }
});

test('validates M2 results and push variants through their nested payloads', () => {
  assert.equal(isRpcResult('telemetry:get', null), true);
  assert.equal(isRpcResult('telemetry:get', telemetry), true);
  assert.equal(isRpcResult('telemetry:setActive', { ...telemetry, contextPercent: 101 }), false);
  assert.equal(isRpcResult('telemetry:get', { ...telemetry, latestTtftMs: Infinity }), false);
  assert.equal(
    isRpcResult('telemetry:get', {
      ...telemetry,
      turns: [{ ...telemetry.turns[0], toolCalls: -1 }],
    }),
    false,
  );
  assert.equal(isRpcResult('quota:get', EMPTY_QUOTA), true);
  assert.equal(isRpcResult('quota:refresh', quota), true);
  assert.equal(isRpcResult('quota:report', quota), true);
  assert.equal(isRpcResult('quota:get', { ...quota, stale: 'false' }), false);
  assert.equal(
    isRpcResult('quota:get', {
      ...quota,
      groups: [
        { id: 'x', label: 'X', buckets: [{ window: '5h', remainingFraction: 2, resetAt: null }] },
      ],
    }),
    false,
  );
  assert.equal(isRpcResult('partitions:get', EMPTY_PARTITIONS), true);
  assert.equal(isRpcResult('partitions:save', partitions), true);
  assert.equal(
    isRpcResult('partitions:prismStatus', {
      status: 'available',
      partitionCount: 1,
      projectCount: 1,
      sourcePath: '/data/obsidian-prism-sidebar.json',
    }),
    true,
  );
  assert.equal(
    isRpcResult('partitions:prismStatus', {
      status: 'available',
      partitionCount: 1,
      projectCount: -1,
      sourcePath: '/data/obsidian-prism-sidebar.json',
    }),
    false,
  );
  assert.equal(
    isRpcResult('partitions:prismStatus', {
      status: 'missing',
      partitionCount: 0,
      projectCount: 0,
    }),
    false,
  );
  assert.equal(
    isRpcResult('partitions:prismStatus', {
      status: 'missing',
      partitionCount: 0,
      projectCount: 0,
      sourcePath: null,
    }),
    true,
  );
  assert.equal(
    isRpcResult('partitions:migratePrism', {
      state: partitions,
      importedPartitions: 1,
      importedProjects: 1,
    }),
    true,
  );
  assert.equal(
    isRpcResult('partitions:migratePrism', {
      state: partitions,
      importedPartitions: 1,
      importedProjects: '1',
    }),
    false,
  );

  const events: PushEvent[] = [
    { event: 'telemetry:updated', data: telemetry },
    { event: 'telemetry:updated', data: null },
    { event: 'quota:updated', data: quota },
    { event: 'partitions:updated', data: partitions },
  ];
  for (const event of events)
    assert.deepEqual(decodePushEvent(JSON.parse(JSON.stringify(event))), event);
  assert.equal(
    decodePushEvent({ event: 'quota:updated', data: { ...quota, offline: null } }),
    null,
  );
  assert.equal(decodePushEvent({ event: 'telemetry:updated' }), null);
  assert.equal(decodePushEvent({ ...events[0], id: 1 }), null);
  assert.equal(decodePushEvent({ event: '__proto__', data: {} }), null);
  assert.equal(decodeRpcResponse({ id: 1, ok: true }), null);
  assert.equal(decodeRpcResponse({ id: 1, ok: false, error: 42 }), null);
  assert.deepEqual(decodeRpcResponse({ id: 1, ok: true, result: quota }), {
    id: 1,
    ok: true,
    result: quota,
  });
});

test('formats metrics and quota countdowns without a renderer', () => {
  assert.equal(formatTokens(24_250), '24,250');
  assert.equal(formatPercent(0.751), '75.1%');
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(745), '745 ms');
  assert.equal(formatDuration(2_500), '2.5 s');
  assert.equal(formatDuration(65_000), '1 分 5 秒');
  assert.equal(formatResetCountdown(null, 300), '—');
  assert.equal(formatResetCountdown(200, 300), '已到重置时间');
  assert.equal(formatResetCountdown(62 * 60_000, 0), '1 小时 2 分钟');
});

test('accepts deep telemetry patches and case-insensitive HEX, while rejecting invalid values', () => {
  const request = (params: unknown) =>
    decodeRequest(JSON.stringify({ id: 1, method: 'config:patch', params }));
  for (const healthy of ['#2582AB', '#2582ab', '']) {
    const params = {
      telemetry: {
        turnFooterFields: { model: false },
        quotaThresholds: { warning: 53 },
        quotaColors: { healthy },
        tokenUnit: 'zh',
        indicatorTone: 'muted',
      },
    };
    assert.deepEqual(request(params), { id: 1, method: 'config:patch', params });
  }
  for (const patch of [
    { quotaThresholds: { critical: '7' } },
    { quotaColors: { normal: '#123' } },
    { quotaColors: { other: '#123456' } },
    { turnFooterFields: { model: 1 } },
    { turnFooterFields: { unknown: true } },
    { tokenUnit: 'si' },
    { indicatorTone: 'gray' },
  ])
    assert.equal(request({ telemetry: patch }), null);
});

test('strictly validates optional turn metrics and exact tool detail payloads', () => {
  const [turn] = telemetry.turns;
  const tool = { name: 'search', status: 'running', durationMs: null, summary: null };
  const withTurn = (fields: object) => ({ ...telemetry, turns: [{ ...turn, ...fields }] });
  for (const fields of [
    {},
    { model: null, ttftMs: null, tools: [] },
    { model: 'Gemini', ttftMs: 1.25, tools: [tool] },
  ]) {
    const value = withTurn(fields);
    assert.equal(isRpcResult('telemetry:get', value), true);
    assert.deepEqual(decodePushEvent({ event: 'telemetry:updated', data: value }), {
      event: 'telemetry:updated',
      data: value,
    });
  }
  for (const fields of [
    { model: 42 },
    { ttftMs: -1 },
    { ttftMs: Infinity },
    { tools: {} },
    { extra: true },
    { tools: [{ ...tool, name: '' }] },
    { tools: [{ ...tool, status: 'stopped' }] },
    { tools: [{ ...tool, durationMs: -1 }] },
    { tools: [{ ...tool, summary: 2 }] },
    { tools: [{ ...tool, summary: 'x'.repeat(121) }] },
    { tools: [{ ...tool, id: 'private' }] },
  ])
    assert.equal(isRpcResult('telemetry:get', withTurn(fields)), false);
});
test('rejects malformed, unknown and unsafe RPC inputs', () => {
  for (const payload of [
    '{',
    'null',
    '[]',
    '{"id":1,"method":"config:patch","params":{"__proto__":{}}}',
  ])
    assert.equal(decodeRequest(payload), null);
  for (const call of [
    { method: 'unknown' },
    { method: 'config:get', id: null },
    { method: 'config:reset', params: true },
    { method: 'assets:open', params: { target: '../../file', action: 'open' } },
    { method: 'assets:open', params: { target: 'dataDir', action: 'exec' } },
    ...[
      [],
      null,
      { enabled: 'false' },
      { locale: 'invalid' },
      { mascot: { mode: 'invalid' } },
      { fonts: [] },
      { fonts: { typo: 'a' } },
      { configVersion: 2 },
    ].map((params) => ({ method: 'config:patch', params })),
  ])
    assert.equal(decodeRequest(JSON.stringify({ id: 1, ...call })), null);
});
test('dispatch treats untrusted message text as data', () => {
  const message = { id: 'x', ok: false as const, error: '"); throw Error(); //\n\\' };
  const received = runInNewContext(dispatchExpression(message), {
    window: { __aether: { dispatch: (data: unknown) => JSON.stringify(data) } },
  });
  assert.equal(received, JSON.stringify(message));
});

test('subagent RPC requests and responses enforce exact public and private fields', () => {
  const provider = {
    id: 'gateway',
    name: 'Gateway',
    protocol: 'gemini' as const,
    baseUrl: 'https://example.invalid/v1beta',
    models: ['Gemini-Model'],
    defaultModel: 'Gemini-Model',
    enabled: true,
  };
  const saved = { ...provider, hasApiKey: true };
  const request = (method: RpcRequest['method'], params?: unknown) =>
    decodeRequest(JSON.stringify({ method, id: 1, params }));
  for (const method of [
    'subagents:listProviders',
    'subagents:detectBackends',
    'subagents:wakeupStatus',
  ] as const) {
    assert.deepEqual(request(method), { method, id: 1 });
    assert.equal(request(method, {}), null);
  }
  for (const params of [
    provider,
    { ...provider, apiKey: 'example-test-key' },
    { ...provider, clearApiKey: true },
  ])
    assert.deepEqual(request('subagents:saveProvider', params)?.method, 'subagents:saveProvider');
  for (const params of [
    saved,
    { ...provider, protocol: 'other' },
    { ...provider, models: [] },
    { ...provider, clearApiKey: 'true' },
    { ...provider, apiKey: 'key', clearApiKey: true },
  ])
    assert.equal(request('subagents:saveProvider', params), null);
  assert.ok(request('subagents:deleteProvider', { id: provider.id }));
  assert.equal(request('subagents:deleteProvider', { id: '..' }), null);
  assert.equal(request('subagents:deleteProvider', { id: provider.id, apiKey: 'secret' }), null);
  assert.ok(request('subagents:testProvider', { id: provider.id }));
  assert.ok(request('subagents:testProvider', { id: provider.id, model: 'Gemini-Model' }));
  assert.equal(request('subagents:testProvider', { id: provider.id, model: '' }), null);
  assert.equal(isRpcResult('subagents:listProviders', [saved]), true);
  assert.equal(isRpcResult('subagents:listProviders', [saved, saved]), false);
  assert.equal(isRpcResult('subagents:deleteProvider', [saved]), true);
  assert.equal(isRpcResult('subagents:saveProvider', saved), true);
  assert.equal(isRpcResult('subagents:saveProvider', { ...saved, apiKey: 'private' }), false);
  const tested = { ok: true, latencyMs: 12, model: provider.defaultModel, message: 'OK' };
  assert.equal(isRpcResult('subagents:testProvider', tested), true);
  assert.equal(isRpcResult('subagents:testProvider', { ...tested, latencyMs: -1 }), false);
  const codex = {
    kind: 'codex',
    available: false,
    version: null,
    command: null,
    defaultModel: null,
    models: [],
  };
  const claude = {
    ...codex,
    kind: 'claude',
    available: true,
    version: '2.0.0',
    command: '/bin/claude',
  };
  assert.equal(isRpcResult('subagents:detectBackends', { codex, claude }), true);
  assert.equal(isRpcResult('subagents:detectBackends', { codex: claude, claude }), false);

  const wakeup = {
    enabled: true,
    nativePushAvailable: true,
    via: 'sidecar',
    sidecarAvailable: true,
    preToolHookConfigured: true,
  };
  assert.equal(isRpcResult('subagents:wakeupStatus', wakeup), true);
  for (const invalid of [
    { ...wakeup, via: 'relay' },
    { ...wakeup, token: 'private' },
    { ...wakeup, nativePushAvailable: 1 },
    { ...wakeup, preToolHookConfigured: undefined },
  ])
    assert.equal(isRpcResult('subagents:wakeupStatus', invalid), false);
});

test('worker RPCs and updates validate exact fields and accept legacy summaries', () => {
  const legacy = {
    id: 'worker-1',
    kind: 'codex',
    target: 'codex::default',
    status: 'running',
    permission: 'read-only',
    createdAt: 100,
    finishedAt: null,
  };
  const current = {
    ...legacy,
    runId: 'run-1',
    batchId: 'batch-1',
    role: '审查',
    heartbeatAt: 115,
    lastActivity: '正在读取文件',
    conversationId: 'conversation-1',
    currentPhase: '读文件',
    progressEvents: [{ at: 115, kind: 'read', summary: 'src/index.ts' }],
    timeoutMs: 5_000,
    elapsedMs: 20,
    alive: true,
  };
  const event = { event: 'subagents:workersUpdated', data: [current] };
  assert.deepEqual(decodePushEvent(event), event);
  assert.equal(isRpcResult('subagents:listWorkers', [legacy]), true);
  assert.equal(isRpcResult('subagents:listWorkers', [current, current]), false);
  assert.equal(isRpcResult('subagents:cancelWorker', null), true);
  assert.equal(
    isRpcResult('subagents:cancelWorker', { ...current, status: 'aborted', finishedAt: 120 }),
    true,
  );
  for (const fields of [
    { id: '../worker' },
    { childPid: 123 },
    { status: 'stopped' },
    { heartbeatAt: null },
    { elapsedMs: -1 },
    { timeoutMs: 0 },
    { alive: 'true' },
    { lastActivity: undefined },
    { lastActivity: 'two\nlines' },
    { lastActivity: 'x'.repeat(161) },
    { conversationId: '../conversation' },
    { conversationId: undefined },
    { currentPhase: '' },
    { currentPhase: 'x'.repeat(33) },
    { currentPhase: 'two\nlines' },
    { progressEvents: null },
    { progressEvents: Array(21).fill(current.progressEvents[0]) },
    ...[
      { at: -1 },
      { at: Number.MAX_SAFE_INTEGER + 1 },
      { at: 1.5 },
      { kind: 'unknown' },
      { summary: '' },
      { summary: 'x'.repeat(121) },
      { summary: 'two\nlines' },
    ].map((fields) => ({ progressEvents: [{ ...current.progressEvents[0], ...fields }] })),
  ]) {
    const invalid = { ...current, ...fields };
    assert.equal(isRpcResult('subagents:listWorkers', [invalid]), false);
    assert.equal(isRpcResult('subagents:cancelWorker', invalid), false);
    assert.equal(decodePushEvent({ ...event, data: [invalid] }), null);
  }
  for (const params of [undefined, null, {}, { sessionId: '..' }, { sessionId: 'x', pid: 1 }]) {
    assert.equal(
      decodeRequest(JSON.stringify({ id: 1, method: 'subagents:cancelWorker', params })),
      null,
    );
  }
  assert.equal(decodeRequest('{"id":1,"method":"subagents:listWorkers","params":{}}'), null);
});

test('target parsing preserves model IDs and clamps permissions consistently', async () => {
  const { clampPermission, parseTarget } = await import('../src/shared/subagents.ts');
  assert.deepEqual(parseTarget(''), { kind: 'auto' });
  assert.deepEqual(parseTarget('auto'), { kind: 'auto' });
  assert.deepEqual(parseTarget('codex::Model-A'), { kind: 'codex', model: 'Model-A' });
  assert.deepEqual(parseTarget('Example::Vendor/Model'), {
    kind: 'direct-api',
    providerId: 'Example',
    model: 'Vendor/Model',
  });
  assert.equal(parseTarget('codex::one::two'), null);
  assert.equal(clampPermission(undefined, 'full-access', 'direct-api'), 'workspace-write');
  assert.equal(clampPermission('full-access', 'read-only', 'claude'), 'read-only');
  assert.throws(() => clampPermission('full-access', 'full-access', 'direct-api'), /full-access/);
});

test('accepts only hexadecimal user bubble colors in config patches', () => {
  const request = (userBubbleColor: unknown) => ({
    id: 1,
    method: 'config:patch',
    params: { userBubbleColor },
  });
  for (const valid of ['#6482f6', '#A1B2C3']) {
    assert.deepEqual(decodeRequest(JSON.stringify(request(valid))), request(valid));
  }
  for (const invalid of ['', '#abc', '#1234567', '#00not0', 'red', 10]) {
    assert.equal(decodeRequest(JSON.stringify(request(invalid))), null);
  }
});

test('workspace and export RPC parameters and results are validated at the wire boundary', () => {
  const detect = { id: 1, method: 'workspace:detectEditors' };
  assert.deepEqual(decodeRequest(JSON.stringify(detect)), detect);
  assert.equal(decodeRequest(JSON.stringify({ ...detect, params: {} })), null);

  const request = (method: string, params: unknown) => ({ id: 1, method, params });
  const decode = (method: string, params: unknown) =>
    decodeRequest(JSON.stringify(request(method, params)));
  const open = 'workspace:openFile';
  for (const params of [
    { path: '/file' },
    { path: '~/dir with spaces/文.md', editor: 'cursor', line: 4, column: 1 },
    { path: '/file', editor: 'reveal' },
  ]) {
    assert.deepEqual(decode(open, params), request(open, params));
  }
  for (const params of [
    null,
    {},
    { path: '' },
    { path: '  ' },
    { path: '/x\u0000' },
    { path: '/x\u0085' },
    { path: '/'.repeat(4097) },
    { path: '/x', editor: 'terminal' },
    { path: '/x', line: 0 },
    { path: '/x', line: '2' },
    { path: '/x', line: 1.5 },
    { path: '/x', column: -1 },
    { path: '/x', column: Number.MAX_SAFE_INTEGER + 1 },
    { path: '/x', extra: true },
  ])
    assert.equal(decode(open, params), null);

  const exp = 'conversation:exportMarkdown';
  for (const params of [
    { conversationId: 'conv_1-A' },
    { conversationId: 'conv_1-A', title: '对话', includeTools: false },
  ])
    assert.deepEqual(decode(exp, params), request(exp, params));
  for (const params of [
    {},
    { conversationId: '../secret' },
    { conversationId: ' id' },
    { conversationId: 'x'.repeat(129) },
    { conversationId: 'id', title: 2 },
    { conversationId: 'id', title: 'bad\nheading' },
    { conversationId: 'id', includeTools: 'true' },
    { conversationId: 'id', other: true },
  ])
    assert.equal(decode(exp, params), null);

  const editor = { id: 'default', label: '系统默认', command: 'open', supportsLine: false };
  assert.equal(isRpcResult('workspace:detectEditors', [editor]), true);
  for (const invalid of [
    [editor, editor],
    [{ ...editor, supportsLine: 1 }],
    [{ ...editor, id: 'other' }],
    [{ ...editor, command: '' }],
    [{ ...editor, extra: true }],
  ]) {
    assert.equal(isRpcResult('workspace:detectEditors', invalid), false);
  }
  assert.equal(isRpcResult(open, { opened: true }), true);
  assert.equal(isRpcResult(open, { opened: false }), false);
  assert.equal(isRpcResult(open, { opened: true, extra: true }), false);
  assert.equal(isRpcResult(exp, { path: '/out.md', bytes: 500, turns: 2 }), true);
  for (const invalid of [
    { path: '', bytes: 500, turns: 2 },
    { path: '/out.md', bytes: -1, turns: 2 },
    { path: '/out.md', bytes: 500, turns: 1.5 },
    { path: '/out.md', bytes: 500, turns: 2, extra: true },
  ])
    assert.equal(isRpcResult(exp, invalid), false);
});

test('mascot pack RPC and push validate manifests, IDs, and local image data', () => {
  const request = { id: 1, method: 'mascots:get' };
  assert.deepEqual(decodeRequest(JSON.stringify(request)), request);
  assert.equal(decodeRequest(JSON.stringify({ ...request, params: {} })), null);

  const open = { id: 2, method: 'assets:open', params: { target: 'mascotsDir', action: 'open' } };
  assert.deepEqual(decodeRequest(JSON.stringify(open)), open);

  const configPatch = {
    id: 3,
    method: 'config:patch',
    params: {
      mascot: { primary: 'custom:local', secondary: 'bunny', patrol: false, scale: 'compact' },
    },
  };
  assert.deepEqual(decodeRequest(JSON.stringify(configPatch)), configPatch);
  for (const fields of [{ primary: 'custom:../local' }, { patrol: 1 }, { scale: 'big' }])
    assert.equal(
      decodeRequest(JSON.stringify({ ...configPatch, params: { mascot: fields } })),
      null,
    );

  const pack = {
    id: 'local',
    manifest: {
      kind: 'gif',
      name: 'Local',
      states: { idle: 'idle.gif', typing: 'idle.gif', resting: 'idle.gif' },
    },
    assets: { 'idle.gif': 'data:image/gif;base64,R0lGODlh' },
  };
  const snapshot = { dir: '/tmp/mascots', packs: [pack], errors: ['bad: missing manifest'] };
  const event = { event: 'assets:mascotsUpdated', data: snapshot };
  assert.equal(isRpcResult('mascots:get', snapshot), true);
  assert.deepEqual(decodePushEvent(event), event);
  for (const packs of [
    [{ ...pack, id: '..' }],
    [{ ...pack, manifest: { ...pack.manifest, id: 'other' } }],
    [{ ...pack, manifest: { ...pack.manifest, states: { walk: 'idle.gif' } } }],
    [
      {
        ...pack,
        manifest: { ...pack.manifest, states: { ...pack.manifest.states, typing: '../idle.gif' } },
      },
    ],
    [{ ...pack, assets: { 'idle.gif': 'https://example.invalid/idle.gif' } }],
    [{ ...pack, assets: { 'idle.gif': 'data:image/png;base64,R0lGODlh' } }],
    [{ ...pack, assets: { 'idle.gif': 'data:image/gif;base64,====' } }],
    [pack, pack],
  ]) {
    const data = { ...snapshot, packs };
    assert.equal(isRpcResult('mascots:get', data), false);
    assert.equal(decodePushEvent({ ...event, data }), null);
  }
});
