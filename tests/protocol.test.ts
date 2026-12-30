import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { UNKNOWN_HOST_VERSION } from '../src/shared/compat.ts';
import {
  CONVERSATION_QUERY_LIMIT,
  CONVERSATION_SEARCH_LIMIT,
} from '../src/shared/conversation-search.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  DRAFT_MAX_BYTES,
  decodePushEvent,
  isDraftKey,
  isSafeGitBranchName,
  type GitStatusSnapshot,
  decodeRequest,
  decodeRpcResponse,
  dispatchExpression,
  isRpcResult,
  type PushEvent,
  type RpcRequest,
  type UpdaterStatus,
} from '../src/shared/protocol.ts';
import {
  EMPTY_PARTITIONS,
  EMPTY_QUOTA,
  formatDuration,
  formatPercent,
  formatResetCountdown,
  formatTokens,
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

test('conversation search RPC validates the scope, ID, query and bounded hit shape', () => {
  const method = 'conversation:search';
  const params = { conversationId: 'chat-a', query: 'needle [v1]', scope: 'all' };
  const request = { id: 1, method, params };
  for (const scope of ['all', 'user', 'assistant']) {
    const call = { ...request, params: { ...params, scope } };
    assert.deepEqual(decodeRequest(JSON.stringify(call)), call);
  }
  for (const invalid of [
    { ...params, conversationId: '../../chat-a' },
    { ...params, scope: 'AI' },
    { ...params, scope: undefined },
    { ...params, query: ' ' },
    { ...params, query: '\0needle' },
    { ...params, query: 'x'.repeat(CONVERSATION_QUERY_LIMIT + 1) },
    { ...params, limit: 1 },
  ]) {
    assert.equal(decodeRequest(JSON.stringify({ ...request, params: invalid })), null);
  }
  const hit = {
    turn: 4,
    role: 'AI',
    before: 'See ',
    match: 'Needle [V1]',
    after: '',
    anchorText: 'See Needle [V1]',
  };
  assert.equal(isRpcResult(method, { hits: [] }), true);
  assert.equal(isRpcResult(method, { hits: [hit, { ...hit, role: '用户' }] }), true);
  for (const invalid of [
    { ...hit, turn: 0 },
    { ...hit, turn: 1.2 },
    { ...hit, role: 'assistant' },
    { ...hit, before: 'x'.repeat(37) },
    { ...hit, match: '' },
    { ...hit, after: 'x'.repeat(57) },
    { ...hit, anchorText: '  ' },
    { ...hit, anchorText: 'x'.repeat(81) },
    { ...hit, extra: true },
  ]) {
    assert.equal(isRpcResult(method, { hits: [invalid] }), false);
  }
  assert.equal(
    isRpcResult(method, { hits: Array(CONVERSATION_SEARCH_LIMIT + 1).fill(hit) }),
    false,
  );
  assert.equal(isRpcResult(method, { hits: [hit], extra: true }), false);
});

test('turn summary RPC validates the conversation ID and per-turn summary shape', () => {
  const method = 'conversation:turnSummaries';
  const params = { conversationId: 'chat-a' };
  const request = { id: 1, method, params };
  assert.deepEqual(decodeRequest(JSON.stringify(request)), request);
  for (const invalid of [{}, { conversationId: '../chat-a' }, { ...params, count: 5 }])
    assert.equal(decodeRequest(JSON.stringify({ ...request, params: invalid })), null);
  for (const summaries of [[], ['first', '', '🙂'.repeat(59) + '…']])
    assert.equal(isRpcResult(method, { summaries }), true);
  for (const summaries of [null, 'first', ['first', null], ['🙂'.repeat(61)]])
    assert.equal(isRpcResult(method, { summaries }), false);
  assert.equal(isRpcResult(method, { summaries: [], extra: true }), false);
});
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
    { method: 'updater:status', id: 'update-status' },
    { method: 'updater:check', id: 'update-auto', params: {} },
    { method: 'updater:check', id: 'update-check', params: { force: true } },
    { method: 'updater:install', id: 'update-current', params: {} },
    { method: 'updater:install', id: 'update-install', params: { tag: 'v1.2.0' } },
    { method: 'drafts:get', id: 'draft-get', params: { key: 'composer:abc' } },
    { method: 'drafts:list', id: 'draft-list', params: { prefix: 'edit:abc:' } },
    { method: 'drafts:list', id: 'draft-list-all', params: {} },
    { method: 'drafts:save', id: 'draft-save', params: { key: 'composer:new:abc', text: ' ' } },
    { method: 'drafts:delete', id: 'draft-delete', params: { key: 'edit:abc:0' } },
    { method: 'drafts:clear', id: 'draft-clear' },
    {
      method: 'mentions:suggest',
      id: 'edit-mentions',
      params: { kind: 'mention', query: '', workspacePath: '/work/repo', conversationId: null },
    },
    {
      method: 'config:patch',
      id: 'draft-toggle',
      params: {
        workflow: { draftPersistence: false, composerGitBar: false },
        telemetry: { showTurnAnomalyBadges: false },
      },
    },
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
    { method: 'git:status', id: 'git-status', params: { workspacePath: '/work/repo' } },
    { method: 'git:status', id: 'git-force', params: { workspacePath: '/work/repo', force: true } },
    { method: 'git:listBranches', id: 'git-branches', params: { workspacePath: '/work/repo' } },
    {
      method: 'git:checkout',
      id: 'git-switch',
      params: { workspacePath: '/work/repo', branch: 'feat/next' },
    },
    { method: 'quota:get', id: 12 },
    { method: 'quota:refresh', id: 13 },
    { method: 'quota:report', id: 'report', params: quota },
    { method: 'partitions:get', id: 14 },
    { method: 'partitions:save', id: 15, params: partitions },
    { method: 'subagents:listWorkers', id: 20 },
    { method: 'subagents:cancelWorker', id: 21, params: { sessionId: 'worker-1' } },
  ];
  for (const call of calls) assert.deepEqual(decodeRequest(JSON.stringify(call)), call);
});

test('validates suggestion requests and results', () => {
  const method = 'mentions:suggest';
  const request = (params: unknown) => decodeRequest(JSON.stringify({ id: 1, method, params }));
  assert.ok(request({ kind: 'slash', query: '' }));
  assert.ok(request({ kind: 'mention', query: 'x'.repeat(256), workspacePath: null }));
  for (const params of [
    { kind: 'file', query: '' },
    { kind: 'slash' },
    { kind: 'slash', query: 'x'.repeat(257) },
    { kind: 'mention', query: '', workspacePath: '/'.repeat(4097) },
    { kind: 'mention', query: '', workspacePath: '/path\0' },
    { kind: 'mention', query: '', conversationId: '../conversation' },
    { kind: 'mention', query: '', extra: true },
  ])
    assert.equal(request(params), null);
  const item = { kind: 'slash', value: 'review', label: '/review', source: 'plugin' };
  assert.equal(isRpcResult(method, { items: [item] }), true);
  assert.equal(isRpcResult(method, { items: [item], extra: true }), false);
  assert.equal(isRpcResult(method, { items: [{ ...item, detail: false }] }), false);
  assert.equal(isRpcResult(method, { items: [{ ...item, source: 'unknown' }] }), false);
  assert.equal(isRpcResult(method, { items: Array(31).fill(item) }), false);
});

test('maintenance RPCs, notices and symlink states validate strictly', () => {
  for (const method of ['runtime:reloadRenderer', 'runtime:restartSidecar']) {
    assert.equal(decodeRequest(JSON.stringify({ id: 1, method, params: {} })), null);
  }
  const runtime = {
    version: '0.2.0',
    mode: 'dev',
    connected: true,
    circuitOpen: false,
    hostVersion: UNKNOWN_HOST_VERSION,
  };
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

test('validates sidebar status icon config patches', () => {
  const request = (sidebarStatusIcons: unknown) => ({
    id: 1,
    method: 'config:patch',
    params: { effects: { sidebarStatusIcons } },
  });
  for (const value of [true, false]) {
    assert.deepEqual(decodeRequest(JSON.stringify(request(value))), request(value));
  }
  for (const value of ['false', 0, null, {}]) {
    assert.equal(decodeRequest(JSON.stringify(request(value))), null);
  }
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
    reasoningEffort: 'high',
    usage: { inputTokens: 11, outputTokens: 5, cachedInputTokens: 0, totalTokens: 16 },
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
  assert.equal(isRpcResult('subagents:listWorkers', [{ ...current, reasoningEffort: '' }]), true);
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
    { reasoningEffort: 'extreme' },
    { reasoningEffort: undefined },
    { reasoningEffort: 1 },
    { usage: undefined },
    { usage: null },
    { usage: [11, 5, 0, 16] },
    { usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
    { usage: { ...current.usage, internal: 2 } },
    ...[
      { inputTokens: -1 },
      { outputTokens: 0.5 },
      { cachedInputTokens: Infinity },
      { totalTokens: NaN },
      { totalTokens: '16' },
    ].map((fields) => ({ usage: { ...current.usage, ...fields } })),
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

test('strictly validates draft keys, UTF-8 sizes, RPC fields and config workflow flag', () => {
  const key = 'edit:chat_1:0';
  for (const invalid of [
    'composer:../chat',
    'composer:/tmp/chat',
    'composer:new:..',
    'composer:\\tmp',
    'composer:x\n',
    'composer:x\u0000',
    'composer:项目',
    'composer:' + 'a'.repeat(250),
    'edit:chat:-1',
    'edit:chat:1.2',
    'edit:chat:9007199254740992',
  ]) {
    assert.equal(isDraftKey(invalid), false);
    assert.equal(
      decodeRequest(JSON.stringify({ id: 1, method: 'drafts:get', params: { key: invalid } })),
      null,
    );
  }
  assert.equal(isDraftKey(key), true);
  assert.equal(isDraftKey('composer:new:project-a'), true);
  const request = (method: string, params: unknown) =>
    decodeRequest(JSON.stringify({ id: 1, method, params }));
  const max = '🦀'.repeat(DRAFT_MAX_BYTES / 4);
  assert.ok(request('drafts:save', { key, text: max }));
  assert.ok(request('drafts:save', { key: 'edit:chat:2', text: 'draft', reverted: true }));
  assert.equal(
    request('drafts:save', { key: 'composer:chat', text: 'draft', reverted: true }),
    null,
  );
  assert.equal(
    request('drafts:save', { key: 'edit:chat:2', text: 'draft', reverted: 'true' }),
    null,
  );
  assert.equal(request('drafts:save', { key, text: max + 'a' }), null);
  assert.equal(request('drafts:save', { key, text: 'draft', extra: true }), null);
  assert.equal(request('drafts:list', { prefix: 'edit:../:' }), null);
  assert.equal(request('drafts:list', { extra: true }), null);
  assert.equal(request('drafts:delete', { key, text: 'draft' }), null);
  assert.equal(request('drafts:clear', {}), null);
  assert.equal(request('config:patch', { workflow: { draftPersistence: 'false' } }), null);
  assert.ok(isRpcResult('config:get', DEFAULT_CONFIG));
  assert.equal(
    isRpcResult('config:get', {
      ...DEFAULT_CONFIG,
      workflow: { ...DEFAULT_CONFIG.workflow, draftPersistence: null },
    }),
    false,
  );

  const entry = { key, text: 'draft', updatedAt: 7 };
  const older = { ...entry, key: 'composer:chat_1', updatedAt: 6 };
  assert.ok(isRpcResult('drafts:get', null));
  assert.ok(isRpcResult('drafts:get', entry));
  assert.ok(isRpcResult('drafts:save', null));
  assert.ok(isRpcResult('drafts:save', entry));
  assert.ok(isRpcResult('drafts:get', { ...entry, key: 'edit:chat:2', reverted: true }));
  assert.equal(isRpcResult('drafts:get', { ...entry, extra: true }), false);
  assert.equal(isRpcResult('drafts:save', { ...entry, text: ' ' }), false);
  assert.equal(isRpcResult('drafts:get', { ...entry, updatedAt: -1 }), false);
  assert.ok(isRpcResult('drafts:list', [entry, older]));
  assert.equal(isRpcResult('drafts:list', [older, entry]), false);
  assert.equal(isRpcResult('drafts:list', [entry, entry]), false);
  assert.ok(isRpcResult('drafts:delete', { deleted: false }));
  assert.equal(isRpcResult('drafts:delete', { deleted: 0 }), false);
  assert.ok(isRpcResult('drafts:clear', { cleared: 0 }));
  assert.equal(isRpcResult('drafts:clear', { cleared: 1.2 }), false);
});

test('validates partial reading config patches and canonical reading snapshots', () => {
  const request = (reading: unknown) =>
    decodeRequest(JSON.stringify({ id: 1, method: 'config:patch', params: { reading } }));
  const reading = {
    codeBlockCollapse: false,
    codeBlockCollapseLines: 32.2,
    inlineDiffDenoise: false,
    userMessageExpand: true,
    userMessagePreviewLines: 18,
  };
  assert.deepEqual(request(reading), { id: 1, method: 'config:patch', params: { reading } });
  assert.ok(request({ userMessageExpand: false }));
  for (const invalid of [
    [],
    null,
    { extra: true },
    { codeBlockCollapse: 1 },
    { inlineDiffDenoise: 'true' },
    { userMessageExpand: null },
    { codeBlockCollapseLines: '35' },
    { userMessagePreviewLines: null },
  ])
    assert.equal(request(invalid), null);
  assert.equal(
    decodeRequest(
      '{"id":1,"method":"config:patch","params":{"reading":{"userMessagePreviewLines":1e999}}}',
    ),
    null,
  );
  assert.ok(isRpcResult('config:get', DEFAULT_CONFIG));
  assert.equal(isRpcResult('config:get', { ...DEFAULT_CONFIG, reading }), false);
});

test('validates Git paths, branch names, and RPC results without accepting extra fields', () => {
  const checkout = (branch: unknown, workspacePath: string) =>
    decodeRequest(
      JSON.stringify({ id: 1, method: 'git:checkout', params: { workspacePath, branch } }),
    );
  for (const branch of [
    '',
    '-f',
    'a b',
    'a\tb',
    'a\nb',
    'a\u0085b',
    'a..b',
    'a~1',
    'a^',
    'a:b',
    'a\\b',
    'a?b',
    'a*b',
    'a[b',
    'a@{b',
    'a.',
    'a.lock',
    'a/',
    'a//b',
    '.hidden',
    'HEAD',
    'x'.repeat(256),
  ]) {
    assert.equal(isSafeGitBranchName(branch), false, branch);
    assert.equal(checkout(branch, '/work/repo'), null);
  }
  assert.equal(isSafeGitBranchName('feature/本地'), true);
  assert.equal(isSafeGitBranchName('x'.repeat(255)), true);
  assert.equal(checkout('main', 'relative'), null);
  assert.equal(
    decodeRequest(
      JSON.stringify({
        id: 1,
        method: 'git:status',
        params: { workspacePath: '/repo', force: 'true' },
      }),
    ),
    null,
  );
  const status: GitStatusSnapshot = {
    repoRoot: '/work/repo',
    repoName: 'repo',
    branch: 'main',
    detached: false,
    commitShort: 'a1b2c3d',
    staged: 0,
    unstaged: 1,
    untracked: 0,
    dirtyCount: 1,
    added: 0,
    modified: 1,
    deleted: 0,
    ahead: 0,
    behind: 2,
  };
  assert.equal(isRpcResult('git:status', status), true);
  assert.equal(isRpcResult('git:status', null), true);
  assert.equal(isRpcResult('git:status', { ...status, ahead: -1 }), false);
  for (const key of ['added', 'modified', 'deleted'] as const) {
    for (const invalid of [-1, 0.5, '1', undefined])
      assert.equal(isRpcResult('git:status', { ...status, [key]: invalid }), false, key);
  }
  assert.equal(isRpcResult('git:status', { ...status, dirtyCount: 2 }), false);
  assert.equal(isRpcResult('git:checkout', { branch: 'main', status }), true);
  assert.equal(
    isRpcResult('git:checkout', { branch: 'main', status: { ...status, deleted: -1 } }),
    false,
  );
  assert.equal(isRpcResult('git:checkout', { branch: '--force', status }), false);
  const branch = {
    name: 'next',
    current: false,
    worktreePath: '/work/linked',
    isOtherWorktree: true,
  };
  const validBranch = (entry: unknown) => isRpcResult('git:listBranches', { branches: [entry] });
  const changes = { added: 2, modified: 1, deleted: 0, dirtyCount: 3 };
  assert.equal(validBranch(branch), true);
  assert.equal(validBranch({ ...branch, added: 2 }), true);
  assert.equal(validBranch({ ...branch, ...changes }), true);
  for (const key of Object.keys(changes)) {
    for (const invalid of [-1, 0.5, '1', undefined, Number.MAX_SAFE_INTEGER + 1])
      assert.equal(validBranch({ ...branch, ...changes, [key]: invalid }), false, key);
  }
  assert.equal(validBranch({ ...branch, ...changes, dirtyCount: 2 }), false);
  assert.equal(validBranch({ ...branch, ...changes, ahead: 1 }), false);
  assert.equal(
    isRpcResult('git:listBranches', { branches: [{ ...branch, worktreePath: 'relative' }] }),
    false,
  );
});

test('telemetry accepts legacy turns and strictly validates optional anomaly fields', () => {
  const turn = telemetry.turns[0];
  const snapshot = (fields: Record<string, unknown>) => ({
    ...telemetry,
    turns: [{ ...turn, ...fields }],
  });
  const withAnomaly = snapshot({
    compacted: true,
    cacheDropped: false,
    anomalyDetail: {
      prevContextTokens: 142_000,
      afterContextTokens: 38_000,
      manualCompaction: true,
    },
  });
  assert.equal(isRpcResult('telemetry:get', telemetry), true);
  assert.equal(isRpcResult('telemetry:get', withAnomaly), true);
  assert.equal(
    isRpcResult('telemetry:get', snapshot({ anomalyDetail: { manualCompaction: false } })),
    true,
  );
  const event = { event: 'telemetry:updated', data: withAnomaly };
  assert.deepEqual(decodePushEvent(event), event);
  for (const fields of [
    { compacted: 1 },
    { cacheDropped: 'true' },
    { anomalyDetail: null },
    { anomalyDetail: { prevCacheHitRate: 1.1 } },
    { anomalyDetail: { gapMs: -1 } },
    { anomalyDetail: { prevContextTokens: 0.4 } },
    { anomalyDetail: { manualCompaction: 'true' } },
    { anomalyDetail: { unknown: true } },
  ])
    assert.equal(isRpcResult('telemetry:get', snapshot(fields)), false);
  assert.equal(
    decodeRequest(
      JSON.stringify({
        id: 1,
        method: 'config:patch',
        params: { workflow: { composerGitBar: 'true' } },
      }),
    ),
    null,
  );
});

test('validates updater requests, results and progress pushes at the bridge boundary', () => {
  for (const [method, params] of [
    ['updater:status', {}],
    ['updater:check', null],
    ['updater:check', { force: 'true' }],
    ['updater:check', { force: true, extra: true }],
    ['updater:install', { tag: 'v1.2.0-rc.1' }],
    ['updater:install', { tag: 'v01.2.0' }],
    ['updater:install', { tag: 'v1.2.0\n' }],
    ['updater:install', { tag: 'v1.2.0', path: '/tmp/file' }],
  ]) {
    assert.equal(decodeRequest(JSON.stringify({ id: 1, method, params })), null);
  }

  const status: UpdaterStatus = {
    currentVersion: '1.1.0',
    mode: 'installed',
    phase: 'downloading',
    lastCheckedAt: 1,
    available: {
      tag: 'v1.2.0',
      version: '1.2.0',
      publishedAt: null,
      releaseUrl: 'https://example.test/release',
      notes: '更新',
      assetName: 'agy-aether-v1.2.0.tar.gz',
      assetUrl: 'https://example.test/package',
      checksumUrl: 'https://example.test/checksum',
      assetSize: 20,
    },
    progress: {
      phase: 'downloading',
      downloadedBytes: 5,
      totalBytes: 20,
      percent: 25,
      message: '下载',
    },
    error: null,
    rollbackNotice: null,
  };
  const event = (data: unknown) => ({ event: 'updater:progress', data });
  for (const method of ['updater:status', 'updater:check', 'updater:install'] as const) {
    assert.equal(isRpcResult(method, status), true);
  }
  assert.deepEqual(decodePushEvent(event(status)), event(status));
  for (const invalid of [
    { ...status, phase: 'finished' },
    { ...status, mode: 'unknown' },
    { ...status, extra: true },
    { ...status, progress: { ...status.progress, downloadedBytes: -1 } },
    { ...status, progress: { ...status.progress, percent: 101 } },
    { ...status, progress: { ...status.progress, phase: 'extracting' } },
    { ...status, available: { ...status.available, releaseUrl: 'javascript:invalid' } },
    { ...status, available: { ...status.available, assetName: '../package.zip' } },
    { ...status, available: { ...status.available, version: '2.0.0' } },
  ]) {
    assert.equal(isRpcResult('updater:status', invalid), false);
    assert.equal(decodePushEvent(event(invalid)), null);
  }
});
