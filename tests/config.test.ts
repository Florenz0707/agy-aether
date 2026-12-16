import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG, sanitizeConfig } from '../src/shared/config.ts';
import { createAetherRuntimeInfo } from '../src/sidecar/main.ts';

test('sanitizeConfig falls back safely on invalid or empty input', () => {
  assert.deepEqual(sanitizeConfig(null), DEFAULT_CONFIG);
  assert.deepEqual(sanitizeConfig('invalid'), DEFAULT_CONFIG);
});

test('accepts en in config files as an alias for the native locale', () => {
  assert.equal(sanitizeConfig({ locale: 'en' }).locale, 'native');
  assert.equal(sanitizeConfig({ locale: 'native' }).locale, 'native');
});

test('sanitizeConfig clamps numeric ranges and filters unknown enums', () => {
  const result = sanitizeConfig({
    locale: 'unknown',
    fonts: {
      latin: '  Inter  ',
      cjk: 'PingFang SC',
      code: 'FiraCode Nerd Font Mono',
      codeLigatures: false,
    },
    effects: {
      ambientIntensity: 999,
      composerGlowSpeed: 0.05,
      convRipple: 'extreme',
    },
    mascot: {
      mode: 'dual',
      primary: 'whale',
      secondary: 'not-a-mascot',
    },
  });

  assert.equal(result.locale, 'zh-CN');
  assert.equal(result.fonts.latin, 'Inter');
  assert.equal(result.fonts.codeLigatures, false);
  assert.equal(result.effects.ambientIntensity, 100);
  assert.equal(result.effects.composerGlowSpeed, 0.25);
  assert.equal(result.effects.convRipple, 'subtle');
  assert.equal(result.mascot.mode, 'dual');
  assert.equal(result.mascot.primary, 'whale');
  assert.equal(result.mascot.secondary, 'cat');
});

test('createAetherRuntimeInfo returns isolated default runtime metadata', () => {
  const a = createAetherRuntimeInfo();
  const b = createAetherRuntimeInfo();
  a.config.compactChat = false;

  assert.equal(a.name, 'agy-aether');
  assert.equal(b.config.compactChat, true);
});

test('user bubble tint is opt-in and strictly boolean', () => {
  assert.equal(DEFAULT_CONFIG.userBubbleTint, false);
  for (const value of [false, 'true', 1, null, {}])
    assert.equal(sanitizeConfig({ userBubbleTint: value }).userBubbleTint, false);
  assert.equal(createAetherRuntimeInfo({ userBubbleTint: true }).config.userBubbleTint, true);
});

test('validates compact sidebar and both ripple trigger modes', () => {
  assert.equal(DEFAULT_CONFIG.compactSidebar, false);
  assert.equal(DEFAULT_CONFIG.effects.rippleTrigger, 'click-and-move');
  for (const rippleTrigger of ['click-only', 'click-and-move'] as const) {
    const config = sanitizeConfig({ compactSidebar: true, effects: { rippleTrigger } });
    assert.equal(config.compactSidebar, true);
    assert.equal(config.effects.rippleTrigger, rippleTrigger);
  }
  const invalid = sanitizeConfig({ compactSidebar: 'true', effects: { rippleTrigger: 'move' } });
  assert.equal(invalid.compactSidebar, false);
  assert.equal(invalid.effects.rippleTrigger, 'click-and-move');
});

test('migrates old telemetry flags to the independent settings', () => {
  for (const enabled of [true, false]) {
    const old = {
      showQuotaRing: enabled,
      showContextRing: !enabled,
      showSpeedAndCache: enabled,
      showTurnFooter: false,
    };
    const { telemetry } = sanitizeConfig({ telemetry: old });
    assert.deepEqual(telemetry, {
      enabled: true,
      showQuota5h: enabled,
      showQuotaWeekly: enabled,
      showSpeed: enabled,
      showCacheHit: enabled,
      showContext: !enabled,
      showTurnFooter: false,
    });
  }
});

test('preserves independent current telemetry flags and fills missing flags from legacy config', () => {
  const config = sanitizeConfig({
    telemetry: {
      enabled: false,
      showQuotaRing: false,
      showContextRing: false,
      showSpeedAndCache: true,
      showQuota5h: true,
      showQuotaWeekly: 'true',
      showSpeed: false,
      showCacheHit: true,
      showContext: true,
      showTurnFooter: false,
    },
  });
  assert.deepEqual(config.telemetry, {
    enabled: false,
    showQuota5h: true,
    showQuotaWeekly: false,
    showSpeed: false,
    showCacheHit: true,
    showContext: true,
    showTurnFooter: false,
  });
  assert.deepEqual(sanitizeConfig(config), config);
  assert.deepEqual(
    sanitizeConfig({ telemetry: { showQuotaRing: 'false', showContext: 0 } }).telemetry,
    DEFAULT_CONFIG.telemetry,
  );
});

test('subagent configuration preserves legacy flags and validates the new defaults', () => {
  const subagents = {
    ...DEFAULT_CONFIG.subagents,
    enabled: false,
    enableClaudeCli: false,
    enableCodexCli: false,
    enableDirectApi: false,
    defaultTarget: 'Example::Model-A',
    defaultEffort: 'xhigh',
    permissionCeiling: 'read-only',
    lockDefaultTarget: true,
    nativeWakeup: false,
  };
  assert.deepEqual(sanitizeConfig({ subagents }).subagents, subagents);
  assert.deepEqual(
    sanitizeConfig({
      subagents: {
        defaultTarget: 'invalid',
        defaultEffort: 'HIGH',
        permissionCeiling: 'admin',
        lockDefaultTarget: 'true',
        nativeWakeup: 'false',
      },
    }).subagents,
    DEFAULT_CONFIG.subagents,
  );
});
