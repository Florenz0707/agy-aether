import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { decodeRequest, dispatchExpression, type RpcRequest } from '../src/shared/protocol.ts';

test('all declared RPC requests survive JSON transport', () => {
  const calls: RpcRequest[] = [
    { method: 'config:get', id: 0 },
    { method: 'config:reset', id: 1 },
    { method: 'config:patch', id: 'x', params: { fonts: { cjk: '星' }, userBubbleTint: true } },
    { method: 'assets:get', id: 2 },
    { method: 'assets:open', id: 3, params: { target: 'customCss', action: 'reveal' } },
    { method: 'runtime:status', id: 4 },
    { method: 'fonts:listSystem', id: 5 },
    { method: 'launcher:status', id: 6 },
    { method: 'launcher:create', id: 7 },
    { method: 'launcher:remove', id: 8 },
  ];
  for (const call of calls) assert.deepEqual(decodeRequest(JSON.stringify(call)), call);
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
