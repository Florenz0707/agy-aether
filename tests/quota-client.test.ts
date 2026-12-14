import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createQuotaClient } from '../src/core/quota-client.ts';
import { EMPTY_QUOTA, normalizeQuotaSnapshot } from '../src/shared/telemetry.ts';
import { tempDir } from './helpers.ts';

const time = Date.parse('2026-12-13T00:00:00Z');
const env = {
  ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9123',
  ANTIGRAVITY_CSRF_TOKEN: 'mock-token',
};

const grouped = {
  userStatus: {
    quotaGroups: [
      {
        id: 'gemini',
        displayName: 'Gemini',
        buckets: [
          { period: 'weekly', remainingPercent: 40, resetAt: '2026-12-13T00:00:00Z' },
          { windowSeconds: 18_000, remainingFraction: 0, resetAt: time },
        ],
      },
    ],
  },
};

test('quota normalizes grouped and legacy model response variants', () => {
  const response = normalizeQuotaSnapshot(
    {
      userStatus: {
        ...grouped.userStatus,
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Claude',
              modelOrAlias: { model: 'claude' },
              quotaInfo: {
                remainingFraction: 0.5,
                resetTime: { seconds: String(time / 1000), nanos: 253_000_000 },
              },
              weeklyQuota: { period: 'QUOTA_WINDOW_WEEKLY', remaining: 30, limit: 40 },
            },
            { id: 'invalid', quotaInfo: { remainingFraction: Infinity } },
            { id: 'daily', quotaInfo: { window: 'daily', remainingFraction: 1 } },
          ],
        },
      },
    },
    time,
  );
  assert.deepEqual(response, {
    groups: [
      {
        id: 'claude',
        label: 'Claude',
        buckets: [
          { window: '5h', remainingFraction: 0.5, resetAt: time + 253 },
          { window: 'weekly', remainingFraction: 0.75, resetAt: null },
        ],
      },
      {
        id: 'gemini',
        label: 'Gemini',
        buckets: [
          { window: '5h', remainingFraction: 0, resetAt: time },
          { window: 'weekly', remainingFraction: 0.4, resetAt: time },
        ],
      },
    ],
    updatedAt: time,
    stale: false,
    offline: false,
  });
  assert.equal(
    normalizeQuotaSnapshot(
      { groups: [{ id: 'bad', quotas: [{ window: '5h', remainingFraction: 1.1 }] }] },
      time,
    ),
    null,
  );
  assert.deepEqual(
    normalizeQuotaSnapshot(
      { quotaGroups: { shared: { buckets: { '5h': { remainingFraction: 1 } } } } },
      time,
    )?.groups,
    [
      {
        id: 'shared',
        label: 'shared',
        buckets: [{ window: '5h', remainingFraction: 1, resetAt: null }],
      },
    ],
  );
});

test('quota credentials stay on the loopback POST and the last valid state is atomically cached', async (t) => {
  const cacheFile = join(tempDir(t), 'quota-cache.json');
  let calls = 0;
  const client = createQuotaClient({
    cacheFile,
    env,
    now: () => time,
    fetch: async (url, init) => {
      calls++;
      assert.equal(
        String(url),
        'http://127.0.0.1:9123/exa.language_server_pb.LanguageServerService/GetUserStatus',
      );
      assert.equal(init?.method, 'POST');
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('x-codeium-csrf-token'), 'mock-token');
      assert.equal(new Headers(init?.headers).get('connect-protocol-version'), '1');
      return Response.json(grouped);
    },
  });
  assert.deepEqual(client.get(), EMPTY_QUOTA);
  const [online, duplicate] = await Promise.all([client.refresh(), client.refresh()]);
  assert.equal(calls, 1);
  assert.equal(online.offline, false);
  assert.deepEqual(duplicate, online);
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, 'utf8')), online);
  assert.equal(readFileSync(cacheFile, 'utf8').includes('mock-token'), false);

  const offline = createQuotaClient({
    cacheFile,
    env: {},
    fetch: () => assert.fail('unexpected request'),
  });
  assert.deepEqual(offline.get(), { ...online, stale: true, offline: true });
  assert.deepEqual(await offline.refresh(), { ...online, stale: true, offline: true });
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, 'utf8')), online);
});

test('quota timeout includes the response body and recovers on a subsequent successful refresh', async (t) => {
  const cacheFile = join(tempDir(t), 'quota-cache.json');
  let attempt = 0;
  let signal: AbortSignal | null | undefined;
  const client = createQuotaClient({
    cacheFile,
    env,
    timeoutMs: 20,
    now: () => time,
    fetch: async (_url, init) => {
      signal = init?.signal;
      if (++attempt === 1) {
        const response = new Response();
        response.json = () => new Promise(() => {});
        return response;
      }
      if (attempt === 3) return new Response('unavailable', { status: 503 });
      return Response.json(grouped);
    },
  });
  assert.deepEqual(await client.refresh(), EMPTY_QUOTA);
  assert.equal(signal?.aborted, true);
  assert.equal(existsSync(cacheFile), false);
  const online = await client.refresh();
  assert.equal(online.stale, false);
  assert.deepEqual(await client.refresh(), { ...online, stale: true, offline: true });
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, 'utf8')), online);
});

test('quota rejects unsafe address and an invalid response cannot replace its cache', async (t) => {
  const cacheFile = join(tempDir(t), 'quota-cache.json');
  writeFileSync(cacheFile, 'invalid json');
  for (const address of [
    'example.com:123',
    '127.0.0.1@example.com',
    'localhost:1/path',
    'https://localhost:123',
  ]) {
    const client = createQuotaClient({
      cacheFile,
      env: { ...env, ANTIGRAVITY_LS_ADDRESS: address },
      fetch: () => assert.fail('unexpected request'),
    });
    assert.deepEqual(await client.refresh(), EMPTY_QUOTA);
  }
  const client = createQuotaClient({
    cacheFile,
    env,
    fetch: async () => Response.json({ userStatus: {} }),
  });
  assert.deepEqual(await client.refresh(), EMPTY_QUOTA);
  assert.equal(readFileSync(cacheFile, 'utf8'), 'invalid json');
});

test('quota does not read a cache through a symlink', async (t) => {
  const dir = tempDir(t);
  const realFile = join(dir, 'other-cache.json');
  const cacheFile = join(dir, 'quota-cache.json');
  const cached = JSON.stringify(normalizeQuotaSnapshot(grouped, time));
  writeFileSync(realFile, cached);
  symlinkSync(realFile, cacheFile);
  const client = createQuotaClient({ cacheFile, env: {} });
  assert.deepEqual(await client.refresh(), EMPTY_QUOTA);
  assert.equal(readFileSync(realFile, 'utf8'), cached);
});

test('records renderer snapshots and keeps a report received during an older LS request', async (t) => {
  const cacheFile = join(tempDir(t), 'quota-cache.json');
  let finish: (response: Response) => void = () => {};
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const client = createQuotaClient({ cacheFile, env, fetch: () => pending, now: () => time });
  const fallback = client.refresh();
  const snapshot = normalizeQuotaSnapshot(grouped, time + 1);
  assert.ok(snapshot);
  assert.throws(() => client.record(EMPTY_QUOTA), /Invalid quota snapshot/);
  assert.deepEqual(client.record(snapshot), snapshot);
  assert.deepEqual(client.record({ ...snapshot, updatedAt: time, stale: true }), snapshot);
  assert.deepEqual(client.record({ ...snapshot, stale: true }), snapshot);
  finish(new Response(null, { status: 503 }));
  assert.deepEqual(await fallback, snapshot);
  assert.deepEqual(client.get(), snapshot);
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, 'utf8')), snapshot);
});
