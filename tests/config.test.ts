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
      ...DEFAULT_CONFIG.telemetry,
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
    ...DEFAULT_CONFIG.telemetry,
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

test('sanitizes telemetry customizations without losing valid adjacent fields', () => {
  const { telemetry } = sanitizeConfig({
    telemetry: {
      showTurnTiming: false,
      turnFooterFields: { duration: false, cacheHit: 'false', unknown: true },
      tokenUnit: 'zh',
      indicatorTone: 'muted',
      quotaThresholds: { healthy: 92.4, warning: 51, critical: -4 },
      quotaColors: { healthy: ' #ABCDEF ', normal: '#12345', warning: 42, critical: '#123456' },
    },
  });
  assert.equal(telemetry.showTurnTiming, false);
  assert.deepEqual(telemetry.turnFooterFields, {
    ...DEFAULT_CONFIG.telemetry.turnFooterFields,
    duration: false,
  });
  assert.equal(telemetry.tokenUnit, 'zh');
  assert.equal(telemetry.indicatorTone, 'muted');
  assert.deepEqual(telemetry.quotaThresholds, { healthy: 92, warning: 51, critical: 0 });
  assert.deepEqual(telemetry.quotaColors, {
    healthy: '#abcdef',
    normal: '',
    warning: '',
    critical: '#123456',
  });
  const invalid = sanitizeConfig({
    telemetry: {
      showTurnTiming: 0,
      tokenUnit: 'si',
      indicatorTone: 'bright',
      quotaThresholds: { healthy: 2, warning: 70, critical: 100 },
    },
  });
  assert.deepEqual(invalid.telemetry, DEFAULT_CONFIG.telemetry);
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

test('Wave 1 options default correctly for existing config files', () => {
  const config = sanitizeConfig({
    configVersion: 1,
    userBubbleTint: true,
    effects: { composerGlowStyle: 'mono', sidebarGlow: false },
    workflow: { messageEdit: false },
  });
  assert.equal(config.userBubbleTint, true);
  assert.equal(config.userBubblePreset, 'accent');
  assert.equal(config.userBubbleColor, '#6482f6');
  assert.equal(config.userBubbleStrength, 20);
  assert.deepEqual(config.effects, {
    ...DEFAULT_CONFIG.effects,
    composerGlowStyle: 'mono',
    sidebarGlow: false,
    composerGlowThickness: 1.5,
    sidebarGlowColor: 'sync',
    sidebarGlowSpeed: 1,
    sidebarHideNativeSpinner: true,
  });
  assert.deepEqual(config.workflow, {
    modelPickerEnhanced: true,
    projectPartitions: true,
    branchSession: true,
    messageEdit: false,
    draftPersistence: true,
    composerGitBar: true,
    sidebarProjectLimit: 0,
    turnOutline: true,
    taskbarUnreadBadge: true,
    fileContextMenu: true,
  });
});

test('sanitizes Wave 1 appearance and workflow settings', () => {
  const valid = sanitizeConfig({
    userBubblePreset: 'custom',
    userBubbleColor: ' #A1B2c3 ',
    userBubbleStrength: 35.7,
    workflow: {
      sidebarProjectLimit: -1,
      turnOutline: false,
      taskbarUnreadBadge: false,
      fileContextMenu: false,
      modelPickerEnhanced: false,
    },
    effects: {
      composerGlowThickness: 1.75,
      sidebarGlowColor: 'rose',
      sidebarGlowSpeed: 0.6,
      sidebarHideNativeSpinner: false,
    },
  });
  assert.equal(valid.userBubblePreset, 'custom');
  assert.equal(valid.userBubbleColor, '#a1b2c3');
  assert.equal(valid.userBubbleStrength, 36);
  assert.equal(valid.effects.composerGlowThickness, 2);
  assert.equal(valid.effects.sidebarGlowColor, 'rose');
  assert.equal(valid.effects.sidebarGlowSpeed, 0.6);
  assert.equal(valid.effects.sidebarHideNativeSpinner, false);
  assert.equal(DEFAULT_CONFIG.workflow.modelPickerEnhanced, true);
  assert.equal(
    sanitizeConfig({ workflow: { modelPickerEnhanced: 0 } }).workflow.modelPickerEnhanced,
    true,
  );
  assert.deepEqual(valid.workflow, {
    ...DEFAULT_CONFIG.workflow,
    modelPickerEnhanced: false,
    sidebarProjectLimit: -1,
    turnOutline: false,
    taskbarUnreadBadge: false,
    fileContextMenu: false,
  });

  const low = sanitizeConfig({
    userBubbleColor: '',
    userBubblePreset: 'pink',
    userBubbleStrength: 3,
    workflow: { sidebarProjectLimit: -9, turnOutline: 'false', taskbarUnreadBadge: 0 },
    effects: { composerGlowThickness: 0, sidebarGlowColor: 'pink', sidebarGlowSpeed: 0 },
  });
  assert.equal(low.userBubblePreset, 'accent');
  assert.equal(low.userBubbleColor, '#6482f6');
  assert.equal(low.userBubbleStrength, 10);
  assert.equal(low.workflow.sidebarProjectLimit, -1);
  assert.equal(low.workflow.turnOutline, true);
  assert.equal(low.workflow.taskbarUnreadBadge, true);
  assert.equal(low.effects.composerGlowThickness, 1);
  assert.equal(low.effects.sidebarGlowColor, 'sync');
  assert.equal(low.effects.sidebarGlowSpeed, 0.25);

  const high = sanitizeConfig({
    userBubbleColor: 'rgb(0 0 0)',
    userBubbleStrength: 80,
    workflow: { sidebarProjectLimit: 15, fileContextMenu: 'false' },
    effects: { composerGlowThickness: 4, sidebarGlowSpeed: 8, sidebarHideNativeSpinner: 0 },
  });
  assert.equal(high.userBubbleColor, '#6482f6');
  assert.equal(high.userBubbleStrength, 60);
  assert.equal(high.workflow.sidebarProjectLimit, 10);
  assert.equal(high.workflow.fileContextMenu, true);
  assert.equal(high.effects.composerGlowThickness, 3);
  assert.equal(high.effects.sidebarGlowSpeed, 2);
  assert.equal(high.effects.sidebarHideNativeSpinner, true);
  assert.equal(
    sanitizeConfig({ workflow: { sidebarProjectLimit: '4' } }).workflow.sidebarProjectLimit,
    0,
  );
  assert.equal(
    sanitizeConfig({ workflow: { sidebarProjectLimit: 6 } }).workflow.sidebarProjectLimit,
    6,
  );
});

test('conversation glow defaults on in old configs and accepts only booleans', () => {
  assert.equal(DEFAULT_CONFIG.effects.convGlow, true);
  for (const value of [undefined, null, 'false', 0, {}]) {
    const { effects } = sanitizeConfig({ effects: { homeGlow: false, convGlow: value } });
    assert.equal(effects.homeGlow, false);
    assert.equal(effects.convGlow, true);
  }
  assert.equal(sanitizeConfig({ effects: { convGlow: false } }).effects.convGlow, false);
  assert.equal(sanitizeConfig({ effects: { convGlow: true } }).effects.convGlow, true);
});

test('sidebar status icons default to enabled and accept only explicit booleans', () => {
  assert.equal(DEFAULT_CONFIG.effects.sidebarStatusIcons, true);
  for (const sidebarStatusIcons of [undefined, null, 'false', 0, {}, true]) {
    assert.equal(
      sanitizeConfig({ effects: { sidebarStatusIcons } }).effects.sidebarStatusIcons,
      true,
    );
  }
  assert.equal(
    sanitizeConfig({ effects: { sidebarStatusIcons: false } }).effects.sidebarStatusIcons,
    false,
  );
});

test('smooth caret defaults and strictly normalizes effects from older or malformed configs', () => {
  const keys = [
    'smoothCaret',
    'smoothCaretWidth',
    'smoothCaretDamping',
    'smoothCaretTrail',
    'smoothCaretColor',
  ] as const;
  const values = (effects: typeof DEFAULT_CONFIG.effects) => keys.map((key) => effects[key]);
  assert.deepEqual(values(DEFAULT_CONFIG.effects), [true, 2, 1, true, '']);
  assert.deepEqual(values(sanitizeConfig({ effects: {} }).effects), [true, 2, 1, true, '']);
  assert.deepEqual(
    values(
      sanitizeConfig({
        effects: {
          smoothCaret: false,
          smoothCaretWidth: 2.26,
          smoothCaretDamping: 0.55,
          smoothCaretTrail: false,
          smoothCaretColor: ' #A1B2c3 ',
        },
      }).effects,
    ),
    [false, 2.5, 0.55, false, '#a1b2c3'],
  );
  assert.deepEqual(
    values(
      sanitizeConfig({
        effects: {
          smoothCaret: 'false',
          smoothCaretWidth: '4',
          smoothCaretDamping: Infinity,
          smoothCaretTrail: 0,
          smoothCaretColor: 'red; color: blue',
        },
      }).effects,
    ),
    [true, 2, 1, true, ''],
  );
  for (const [width, damping, expectedWidth, expectedDamping] of [
    [0, 4, 1.5, 2],
    [10, 0, 4, 0.5],
  ]) {
    const { effects } = sanitizeConfig({
      effects: { smoothCaretWidth: width, smoothCaretDamping: damping },
    });
    assert.equal(effects.smoothCaretWidth, expectedWidth);
    assert.equal(effects.smoothCaretDamping, expectedDamping);
  }
});

test('mascot preferences preserve legacy choices and validate custom IDs and size', () => {
  assert.deepEqual(sanitizeConfig({ mascot: { mode: 'dual', primary: 'dragon' } }).mascot, {
    ...DEFAULT_CONFIG.mascot,
    mode: 'dual',
    primary: 'dragon',
    patrol: true,
    scale: 'auto',
  });
  for (const scale of ['auto', 'compact', 'normal']) {
    const { mascot } = sanitizeConfig({
      mascot: { primary: 'custom:my_pet-2', secondary: 'cockatiel', patrol: false, scale },
    });
    assert.equal(mascot.primary, 'custom:my_pet-2');
    assert.equal(mascot.secondary, 'cockatiel');
    assert.equal(mascot.patrol, false);
    assert.equal(mascot.scale, scale);
  }
  for (const primary of [
    'custom:',
    'custom:../crab',
    'custom:Foo',
    'custom:pet\n',
    `custom:${'x'.repeat(49)}`,
  ]) {
    assert.deepEqual(
      sanitizeConfig({ mascot: { primary, patrol: 'false', scale: 'large' } }).mascot,
      DEFAULT_CONFIG.mascot,
    );
  }
});

test('draft persistence defaults on for old or invalid config and preserves false', () => {
  assert.equal(DEFAULT_CONFIG.workflow.draftPersistence, true);
  assert.equal(
    sanitizeConfig({ workflow: { messageEdit: false } }).workflow.draftPersistence,
    true,
  );
  assert.equal(
    sanitizeConfig({ workflow: { draftPersistence: 'false' } }).workflow.draftPersistence,
    true,
  );
  assert.equal(
    sanitizeConfig({ workflow: { draftPersistence: false } }).workflow.draftPersistence,
    false,
  );
});

test('reading settings default for older configs and normalize toggle and line values', () => {
  const defaults = {
    codeBlockCollapse: true,
    codeBlockCollapseLines: 25,
    inlineDiffDenoise: true,
    userMessageExpand: true,
    userMessagePreviewLines: 12,
  };
  assert.deepEqual(DEFAULT_CONFIG.reading, defaults);
  assert.deepEqual(sanitizeConfig({ fonts: {} }).reading, defaults);
  for (const reading of [
    null,
    {
      codeBlockCollapse: 1,
      inlineDiffDenoise: 'false',
      userMessageExpand: null,
      codeBlockCollapseLines: NaN,
      userMessagePreviewLines: Infinity,
    },
  ])
    assert.deepEqual(sanitizeConfig({ reading }).reading, defaults);
  assert.deepEqual(
    sanitizeConfig({
      reading: {
        codeBlockCollapse: false,
        inlineDiffDenoise: false,
        userMessageExpand: false,
        codeBlockCollapseLines: 24.8,
        userMessagePreviewLines: 13.7,
      },
    }).reading,
    {
      codeBlockCollapse: false,
      inlineDiffDenoise: false,
      userMessageExpand: false,
      codeBlockCollapseLines: 25,
      userMessagePreviewLines: 14,
    },
  );
  for (const [input, code, message] of [
    [-1, 15, 6],
    [99, 80, 24],
  ]) {
    const { reading } = sanitizeConfig({
      reading: { codeBlockCollapseLines: input, userMessagePreviewLines: input },
    });
    assert.equal(reading.codeBlockCollapseLines, code);
    assert.equal(reading.userMessagePreviewLines, message);
  }
});

test('defaults the Git bar and anomaly badges for older configs and honors boolean overrides', () => {
  for (const [value, expected] of [
    [undefined, true],
    ['false', true],
    [false, false],
    [true, true],
  ]) {
    const config = sanitizeConfig({
      telemetry: { showTurnAnomalyBadges: value },
      workflow: { composerGitBar: value },
    });
    assert.equal(config.telemetry.showTurnAnomalyBadges, expected);
    assert.equal(config.workflow.composerGitBar, expected);
  }
});

test('autoCheckUpdates defaults on for legacy runtime settings and accepts an explicit opt-out', () => {
  assert.deepEqual(sanitizeConfig({ runtime: { autoRelaunchWithDebugPort: false } }).runtime, {
    autoRelaunchWithDebugPort: false,
    autoCheckUpdates: true,
  });
  assert.equal(
    sanitizeConfig({ runtime: { autoCheckUpdates: false } }).runtime.autoCheckUpdates,
    false,
  );
  assert.equal(
    sanitizeConfig({ runtime: { autoCheckUpdates: 'false' } }).runtime.autoCheckUpdates,
    true,
  );
});
