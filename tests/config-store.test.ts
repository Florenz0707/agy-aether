import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { createConfigStore } from '../src/core/config-store.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { fail, settleWatch, tempDir, until } from './helpers.ts';

test('corrupt JSON falls back without destroying the source', (t) => {
  const path = join(tempDir(t), 'config.json');
  atomicWrite(path, '{');
  const errors: unknown[] = [];
  const store = createConfigStore(path, (error) => errors.push(error));
  t.after(store.close);
  assert.equal(errors.length, 1);
  assert.deepEqual(store.get(), DEFAULT_CONFIG);
  assert.equal(readFileSync(path, 'utf8'), '{');
});

test('nested patch, validation, roundtrip, external updates and reset', async (t) => {
  const path = join(tempDir(t), 'config.json');
  const store = createConfigStore(path, fail);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), DEFAULT_CONFIG);
  store.patch({ fonts: { latin: 'Inter' }, userBubbleTint: true });
  const saved = store.patch({ fonts: { code: ' Menlo ' }, effects: { composerGlowSpeed: 10 } });
  assert.equal(saved.fonts.latin, 'Inter');
  assert.equal(saved.fonts.code, 'Menlo');
  assert.equal(saved.effects.composerGlowSpeed, 2);
  store.close();
  const next = createConfigStore(path, fail);
  t.after(next.close);
  assert.deepEqual(next.get(), saved);
  const values: boolean[] = [];
  const off = next.subscribe((value) => values.push(value.enabled));
  await settleWatch();
  atomicWrite(path, '{"enabled":false}');
  await until(() => !next.get().enabled);
  off();
  assert.deepEqual(next.reset(), DEFAULT_CONFIG);
  assert.deepEqual(values, [false]);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), DEFAULT_CONFIG);
});

test('migrates legacy telemetry and preserves sibling values through nested patches', (t) => {
  const path = join(tempDir(t), 'legacy.json');
  atomicWrite(path, '{"telemetry":{"showQuotaRing":false,"showContextRing":true}}');
  const store = createConfigStore(path, fail);
  t.after(store.close);
  assert.equal(store.get().telemetry.showQuota5h, false);
  assert.equal(store.get().telemetry.showTurnTiming, true);
  store.patch({
    telemetry: {
      tokenUnit: 'zh',
      turnFooterFields: { model: false },
      quotaThresholds: { healthy: 92 },
      quotaColors: { healthy: '#8AFF0D' },
    },
  });
  const { telemetry } = store.patch({
    telemetry: {
      turnFooterFields: { duration: false },
      quotaThresholds: { warning: 50 },
      quotaColors: { critical: '#AB12CD' },
    },
  });
  assert.equal(telemetry.tokenUnit, 'zh');
  assert.deepEqual(telemetry.turnFooterFields, {
    ...DEFAULT_CONFIG.telemetry.turnFooterFields,
    model: false,
    duration: false,
  });
  assert.deepEqual(telemetry.quotaThresholds, { healthy: 92, warning: 50, critical: 15 });
  assert.deepEqual(telemetry.quotaColors, {
    healthy: '#8aff0d',
    warning: '',
    normal: '',
    critical: '#ab12cd',
  });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), store.get());
});
