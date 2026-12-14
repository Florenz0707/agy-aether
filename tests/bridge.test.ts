import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type PushEvent, type RpcRequest } from '../src/shared/protocol.ts';
import { EMPTY_PARTITIONS, EMPTY_QUOTA } from '../src/shared/telemetry.ts';

function setup(timeoutMs?: number) {
  const requests: RpcRequest[] = [];
  const host = {
    crypto,
    [BINDING](payload: string) {
      assert.equal(this, host);
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  };
  return { host, requests, bridge: createBridge(host, timeoutMs) };
}

test('correlates out-of-order results and RPC errors using the shared request contract', async () => {
  const { bridge, requests } = setup();
  const config = bridge.call('config:patch', { userBubbleTint: true });
  const fonts = bridge.call('fonts:listSystem');
  const open = bridge.call('assets:open', { target: 'customCss', action: 'open' });
  const [configRequest, fontsRequest, openRequest] = requests;
  assert.ok(configRequest && fontsRequest && openRequest);
  assert.deepEqual(configRequest, {
    id: configRequest.id,
    method: 'config:patch',
    params: { userBubbleTint: true },
  });
  assert.deepEqual(fontsRequest, { id: fontsRequest.id, method: 'fonts:listSystem' });
  assert.equal(new Set(requests.map(({ id }) => id)).size, requests.length);

  bridge.handleDownstream({ id: 'unknown', ok: false, error: 'Ignore this' });
  bridge.handleDownstream({ id: openRequest.id, ok: false, error: 'Cannot open CSS' });
  bridge.handleDownstream({ id: fontsRequest.id, ok: true, result: ['Inter'] });
  bridge.handleDownstream({ id: fontsRequest.id, ok: true, result: ['Duplicate'] });
  const updated = { ...DEFAULT_CONFIG, userBubbleTint: true };
  bridge.handleDownstream({ id: configRequest.id, ok: true, result: updated });

  assert.deepEqual(await config, updated);
  assert.deepEqual(await fonts, ['Inter']);
  await assert.rejects(open, /Cannot open CSS/);
  bridge.dispose();
});

test('push events reach subscribers until they unsubscribe or the bridge is disposed', () => {
  const { bridge } = setup();
  const config: PushEvent = { event: 'config:updated', data: DEFAULT_CONFIG };
  const teardown: PushEvent = { event: 'runtime:teardown' };
  const seen: PushEvent[] = [];
  const alsoSeen: PushEvent[] = [];
  const unsubscribe = bridge.subscribe((event) => seen.push(event));
  bridge.subscribe((event) => alsoSeen.push(event));
  bridge.handleDownstream(config);
  unsubscribe();
  bridge.handleDownstream(teardown);
  bridge.dispose();
  bridge.handleDownstream(config);
  assert.deepEqual(seen, [config]);
  assert.deepEqual(alsoSeen, [config, teardown]);
});

test('validates M2 result by pending method and filters invalid push payloads', async () => {
  const { bridge, requests } = setup();
  const seen: PushEvent[] = [];
  bridge.subscribe((event) => seen.push(event));
  const quota = bridge.call('quota:get');
  const active = bridge.call('telemetry:setActive', { conversationId: 'conv_1' });
  const [quotaRequest, activeRequest] = requests;
  assert.ok(quotaRequest && activeRequest);
  const rejected = assert.rejects(active, /Invalid Aether RPC result: telemetry:setActive/);
  bridge.handleDownstream({ id: activeRequest.id, ok: true, result: EMPTY_QUOTA });
  bridge.handleDownstream({ id: quotaRequest.id, ok: true, result: EMPTY_QUOTA });
  bridge.handleDownstream({ event: 'quota:updated', data: [] });
  bridge.handleDownstream({ event: 'partitions:updated', data: EMPTY_PARTITIONS });
  assert.deepEqual(await quota, EMPTY_QUOTA);
  await rejected;
  assert.deepEqual(seen, [{ event: 'partitions:updated', data: EMPTY_PARTITIONS }]);
  bridge.dispose();
});

test('times out requests independently and ignores late replies', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { bridge, requests } = setup(20);
  const late = bridge.call('config:get');
  const lateRequest = requests[0];
  assert.ok(lateRequest);
  const timedOut = assert.rejects(late, /timed out: config:get/);
  t.mock.timers.tick(10);
  const fonts = bridge.call('fonts:listSystem');
  const fontsRequest = requests[1];
  assert.ok(fontsRequest);
  t.mock.timers.tick(10);
  await timedOut;
  bridge.handleDownstream({ id: lateRequest.id, ok: true, result: DEFAULT_CONFIG });
  bridge.handleDownstream({ id: fontsRequest.id, ok: true, result: ['Inter'] });
  assert.deepEqual(await fonts, ['Inter']);
  bridge.dispose();
});

test('dispose rejects all pending and future calls, and reinjection gets fresh IDs', async () => {
  const { host, bridge, requests } = setup();
  const oldConfig = bridge.call('config:get');
  const oldAssets = bridge.call('assets:get');
  bridge.dispose();
  bridge.dispose();
  await assert.rejects(oldConfig, /bridge disposed/);
  await assert.rejects(oldAssets, /bridge disposed/);
  await assert.rejects(bridge.call('launcher:status'), /bridge disposed/);
  assert.equal(requests.length, 2);

  const replacement = createBridge(host);
  const nextConfig = replacement.call('config:get');
  const oldRequest = requests[0];
  const nextRequest = requests[2];
  assert.ok(oldRequest && nextRequest);
  assert.notEqual(oldRequest.id, nextRequest.id);
  replacement.handleDownstream({ id: oldRequest.id, ok: false, error: 'Stale response' });
  replacement.handleDownstream({ id: nextRequest.id, ok: true, result: DEFAULT_CONFIG });
  assert.deepEqual(await nextConfig, DEFAULT_CONFIG);
  replacement.dispose();
});

test('missing and throwing bindings reject without leaving active requests', async () => {
  const missing = createBridge({ crypto });
  await assert.rejects(missing.call('config:get'), /binding unavailable/);
  missing.dispose();

  const throwing = createBridge({
    crypto,
    [BINDING]() {
      throw new Error('Binding failure');
    },
  });
  await assert.rejects(throwing.call('config:get'), /Binding failure/);
  throwing.dispose();
});
