import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import { createFontEnumerator } from '../src/injected/font-enumerator.ts';
import { BINDING, decodeRequest } from '../src/shared/protocol.ts';

function fallback(read: () => string[]) {
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.equal(request?.method, 'fonts:listSystem');
      bridge.handleDownstream({ id: request.id, ok: true, result: read() });
    },
  });
  return bridge;
}

test('uses native font families once, removes duplicate faces and adds CJK labels', async () => {
  let queries = 0;
  const host = {
    async queryLocalFonts() {
      assert.equal(this, host);
      queries++;
      return ['PingFang SC', 'pingfang sc', ' Inter ', 'Inter', '', 'Maple Mono NF CN'].map(
        (family) => ({ family }),
      );
    },
  };
  const list = createFontEnumerator(
    host,
    fallback(() => assert.fail('Unexpected fallback')),
  );
  const pending = list();
  assert.equal(list(), pending);
  const fonts = await pending;
  assert.equal(queries, 1);
  assert.equal(await list(), fonts);
  assert.deepEqual(fonts, [
    { family: 'Inter', label: 'Inter' },
    { family: 'Maple Mono NF CN', label: '枫树等宽字体 (Maple Mono NF CN)' },
    { family: 'PingFang SC', label: '苹方-简 (PingFang SC)' },
  ]);
});

test('uses the same normalized and cached result when the browser API is missing or denied', async () => {
  for (const host of [
    {},
    {
      async queryLocalFonts() {
        throw new Error('Permission denied');
      },
    },
  ]) {
    let calls = 0;
    const list = createFontEnumerator(
      host,
      fallback(() => {
        calls++;
        return ['Noto Sans SC', 'noto sans sc', 'MiSans', ' '];
      }),
    );
    assert.deepEqual(await list(), [
      { family: 'MiSans', label: '小米 MiSans (MiSans)' },
      { family: 'Noto Sans SC', label: 'Noto Sans 简体中文 (Noto Sans SC)' },
    ]);
    await list();
    assert.equal(calls, 1);
  }
});

test('caches an empty local result and retries failed sidecar reads', async () => {
  const empty = createFontEnumerator(
    { queryLocalFonts: async () => [] },
    fallback(() => assert.fail('Unexpected fallback')),
  );
  assert.deepEqual(await empty(), []);
  assert.equal(await empty(), await empty());

  let calls = 0;
  const list = createFontEnumerator(
    {},
    fallback(() => {
      if (++calls === 1) throw new Error('Sidecar unavailable');
      return ['Source Han Sans SC'];
    }),
  );
  await assert.rejects(list(), /Sidecar unavailable/);
  assert.deepEqual(await list(), [
    { family: 'Source Han Sans SC', label: '思源黑体 (Source Han Sans SC)' },
  ]);
  assert.equal(calls, 2);
});
