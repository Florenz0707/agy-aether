import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { readHostQuota } from '../src/injected/host-quota.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  BINDING,
  decodeRequest,
  type Downstream,
  type RpcRequest,
} from '../src/shared/protocol.ts';
import { EMPTY_QUOTA, normalizeQuotaSnapshot } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const updatedAt = 1_800_000_000_000;
const data = {
  groups: [
    {
      displayName: 'Gemini',
      buckets: [
        { bucketId: 'gemini-5h', remainingFraction: 0.8 },
        {
          bucketId: 'gemini-5h',
          remaining: { case: 'remainingFraction', value: 0.6 },
          resetTimeMs: 50,
        },
        { bucketId: 'gemini-5h', remainingFraction: 0.2, disabled: true },
        {
          bucketId: 'gemini-weekly',
          remainingFraction: 0.3,
          resetTime: { seconds: 70n, nanos: 12_000_000 },
        },
        { window: 'weekly', remainingFraction: 0.9 },
      ],
    },
    {
      displayName: 'Claude and GPT',
      buckets: [
        { remainingFraction: 1.01, resetTime: 65, description: '' },
        {
          window: 'weekly',
          remainingFraction: 1,
          resetTime: '2026-12-13T00:00:00Z',
          description: 'limit',
        },
      ],
    },
  ],
};

test('normalizes rendered quota oneofs, resets, disabled buckets and the most restrictive window', () => {
  assert.deepEqual(normalizeQuotaSnapshot({ response: data }, updatedAt), {
    groups: [
      {
        id: 'Claude and GPT',
        label: 'Claude and GPT',
        buckets: [
          { window: '5h', remainingFraction: 1, resetAt: null },
          { window: 'weekly', remainingFraction: 1, resetAt: Date.parse('2026-12-13T00:00:00Z') },
        ],
      },
      {
        id: 'Gemini',
        label: 'Gemini',
        buckets: [
          { window: '5h', remainingFraction: 0.6, resetAt: 50 },
          { window: 'weekly', remainingFraction: 0.3, resetAt: 70_012 },
        ],
      },
    ],
    updatedAt,
    stale: false,
    offline: false,
  });
});

test('reads the composer legacy service with its receiver and forwards force refresh options', async () => {
  const { doc, document } = rendererDom();
  const legacy = {
    retrieveUserQuotaSummary(options: unknown) {
      assert.equal(this, legacy);
      assert.deepEqual(options, { forceRefresh: true });
      return Promise.resolve({ response: data });
    },
  };
  const composer = doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  Object.defineProperty(composer, '__reactFiber$legacy', {
    value: { return: { memoizedProps: { value: { conversationService: legacy } } } },
  });
  doc.body.append(composer);
  const snapshot = await readHostQuota(document, { forceRefresh: true });
  assert.ok(snapshot?.updatedAt);
  assert.deepEqual(snapshot, normalizeQuotaSnapshot({ response: data }, snapshot.updatedAt));
});

test('walks the current React container tree and reads Redux when its cloud service fails', async () => {
  const { doc, document } = rendererDom();
  const root = doc.createElement('div');
  root.id = 'root';
  doc.body.append(root);
  const entry = { fulfilledTimeStamp: updatedAt, data, status: 'fulfilled' };
  const store = { getState: () => ({ modelQuotaApi: { queries: { all: entry } } }) };
  const calls: boolean[] = [];
  const cloud = {
    retrieveUserQuotaSummary(force: boolean) {
      assert.equal(this, cloud);
      calls.push(force);
      if (force) return data;
      throw new Error('host not ready');
    },
  };
  const state = { memoizedProps: { value: { store } } };
  const services = {
    memoizedProps: { value: { core: { cloudCodeService: cloud } } },
    sibling: state,
  };
  Object.assign(root, { __reactContainer$test: { stateNode: { current: { child: services } } } });

  assert.deepEqual(await readHostQuota(document), {
    ...normalizeQuotaSnapshot({ response: data }, updatedAt),
    stale: true,
  });
  assert.equal((await readHostQuota(document, { forceRefresh: true }))?.stale, false);
  assert.deepEqual(calls, [false, true]);
  entry.status = 'rejected';
  assert.equal(await readHostQuota(document), null);
});

test('bundle falls back to RPC before hydration, retries via the host, and polls only while visible and enabled', async (t) => {
  const { doc, document } = rendererDom();
  const requests: RpcRequest[] = [];
  const host = {
    document,
    crypto,
    [BINDING](payload: string) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  } as Window;
  const scheduled = new Map<number, { callback: () => void; delay: number; repeating: boolean }>();
  let sequence = 0;
  function schedule(callback: () => void, delay: number, repeating: boolean) {
    scheduled.set(++sequence, { callback, delay, repeating });
    return sequence;
  }
  function runTimer(delay: number) {
    const match = [...scheduled].find(([, timer]) => timer.delay === delay);
    assert.ok(match, `Missing ${delay}ms timer`);
    const [id, timer] = match;
    if (!timer.repeating) scheduled.delete(id);
    timer.callback();
  }
  const dispatch = (message: Downstream) => host.__aether?.dispatch(message);
  const config = {
    ...DEFAULT_CONFIG,
    telemetry: { ...DEFAULT_CONFIG.telemetry, showQuota5h: false },
  };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  runInNewContext(readFileSync(new URL('../dist/injected/bundle.js', import.meta.url), 'utf8'), {
    window: host,
    URLSearchParams,
    AbortController,
    setTimeout: (callback: () => void, delay: number) => schedule(callback, delay, false),
    setInterval: (callback: () => void, delay: number) => schedule(callback, delay, true),
    clearTimeout: (id: number) => scheduled.delete(id),
    clearInterval: (id: number) => scheduled.delete(id),
  });
  t.after(() => host.__aether?.teardown());
  const bootstrap = requests.find(({ method }) => method === 'config:get');
  assert.ok(bootstrap);
  dispatch({ id: bootstrap.id, ok: true, result: config });
  await flush();
  const fallback = requests.at(-1);
  assert.equal(fallback?.method, 'quota:refresh');
  dispatch({ id: fallback.id, ok: true, result: EMPTY_QUOTA });
  await flush();

  const composer = doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  let retrieve = (): unknown => ({ response: data });
  Object.assign(composer, {
    __reactFiber$hydrated: {
      return: {
        memoizedProps: {
          value: { cloudCodeService: { retrieveUserQuotaSummary: () => retrieve() } },
        },
      },
    },
  });
  doc.body.append(composer);
  runTimer(2000);
  await flush();
  const report = requests.at(-1);
  assert.equal(report?.method, 'quota:report');
  assert.equal(report.params.groups.length, 2);
  dispatch({ id: report.id, ok: true, result: report.params });
  await flush();

  doc.hidden = true;
  runTimer(60_000);
  await flush();
  assert.equal(requests.at(-1), report);
  dispatch({ event: 'quota:updated', data: { ...report.params, stale: true } });
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  await flush();
  const visible = requests.at(-1);
  assert.equal(visible?.method, 'quota:report');
  assert.notEqual(visible.id, report.id);
  dispatch({ id: visible.id, ok: true, result: visible.params });
  await flush();

  dispatch({
    event: 'config:updated',
    data: { ...config, telemetry: { ...config.telemetry, showQuotaWeekly: false } },
  });
  assert.equal(
    [...scheduled.values()].some(({ delay }) => delay === 60_000),
    false,
  );
  const count = requests.length;
  doc.dispatchEvent(new Event('visibilitychange'));
  await flush();
  assert.equal(requests.length, count);
  retrieve = () => new Promise(() => {});
  dispatch({ event: 'config:updated', data: config });
  assert.ok([...scheduled.values()].some(({ delay }) => delay === 2500));
  host.__aether?.teardown();
  assert.equal(scheduled.size, 0);
  await flush();
  assert.equal(requests.length, count);
});
