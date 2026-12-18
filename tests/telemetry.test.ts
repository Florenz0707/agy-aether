import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_QUOTA_THRESHOLDS,
  formatModelShortName,
  formatTaskDuration,
  formatTokens,
  normalizeHexColor,
  resolveQuotaColorMap,
  resolveQuotaTone,
  sanitizeQuotaThresholds,
} from '../src/shared/telemetry.ts';

test('formats integer, compact and Chinese token units at their boundaries', () => {
  assert.equal(formatTokens(24_250), '24,250');
  for (const [amount, compact, zh] of [
    [0, '0', '0'],
    [984, '984', '984'],
    [999, '999', '999'],
    [1_000, '1K', '1,000'],
    [2_500, '2.5K', '2,500'],
    [9_999, '10K', '9,999'],
    [10_000, '10K', '1万'],
    [18_200, '18.2K', '1.8万'],
    [1_500_000, '1.5M', '150万'],
    [100_000_000, '100M', '1亿'],
    [1_250_000_000, '1.3B', '12.5亿'],
  ] as const) {
    assert.equal(formatTokens(amount, 'compact'), compact);
    assert.equal(formatTokens(amount, 'zh'), zh);
  }
});

test('clamps ordered quota thresholds and resolves inclusive and exclusive cutoffs', () => {
  const custom = sanitizeQuotaThresholds({ healthy: 120, warning: 28.6, critical: -7 });
  assert.deepEqual(custom, { healthy: 100, warning: 29, critical: 0 });
  assert.deepEqual(
    sanitizeQuotaThresholds({ healthy: 20, warning: 40, critical: 70 }),
    DEFAULT_QUOTA_THRESHOLDS,
  );
  assert.deepEqual(
    sanitizeQuotaThresholds({}, { healthy: 1, warning: 1, critical: 1 }),
    DEFAULT_QUOTA_THRESHOLDS,
  );
  const thresholds = { healthy: 80, warning: 56, critical: 27 };
  for (const [fraction, tone] of [
    [0, 'critical'],
    [0.27, 'critical'],
    [0.2701, 'warning'],
    [0.5599, 'warning'],
    [0.56, 'normal'],
    [0.7999, 'normal'],
    [0.8, 'healthy'],
  ] as const)
    assert.equal(resolveQuotaTone(fraction, thresholds), tone);
});

test('normalizes quota colors and shortens provider model IDs', () => {
  assert.equal(normalizeHexColor(' #ABCDEF '), '#abcdef');
  assert.equal(normalizeHexColor(null), '');
  assert.deepEqual(resolveQuotaColorMap({ healthy: '#258267', warning: '#abc', critical: 'red' }), {
    healthy: '#258267',
    normal: null,
    warning: null,
    critical: null,
  });
  assert.equal(formatModelShortName(' vendors/MODEL_CLAUDE_4_6 '), 'CLAUDE 4 6');
  assert.equal(formatModelShortName('Gemini 3.1 Pro (High)'), 'Gemini 3.1 Pro (High)');
  for (const input of [null, undefined, '', 'MODEL_'])
    assert.equal(formatModelShortName(input), null);
});

test('formats task durations in seconds and handles unavailable measurements', () => {
  assert.equal(formatTaskDuration('pending', 2_000), '--');
  for (const ms of [null, NaN, Infinity, -1]) {
    assert.equal(formatTaskDuration('running', ms), '--');
  }
  for (const [ms, expected] of [
    [0, '<1s'],
    [999, '<1s'],
    [1_000, '1s'],
    [1_250, '1.3s'],
    [1_500, '1.5s'],
    [12_400, '12.4s'],
    [65_000, '65s'],
  ] as const) {
    assert.equal(formatTaskDuration('done', ms), expected);
  }
});
