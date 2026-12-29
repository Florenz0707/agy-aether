import { isSafeMascotPackId } from './mascot-pack.ts';
import {
  DEFAULT_QUOTA_COLORS,
  DEFAULT_QUOTA_THRESHOLDS,
  normalizeHexColor,
  sanitizeQuotaThresholds,
  type IndicatorTone,
  type QuotaColors,
  type QuotaThresholds,
  type TokenUnit,
} from './telemetry.ts';
import {
  parseTarget,
  REASONING_EFFORTS,
  SUBAGENT_PERMISSIONS,
  type ReasoningEffort,
  type SubagentPermission,
} from './subagents.ts';

export const BUILTIN_MASCOT_IDS = [
  'crab',
  'cat',
  'whale',
  'dragon',
  'dog',
  'fox',
  'duck',
  'cockatiel',
  'slime',
  'bot',
  'turtle',
  'bunny',
] as const;
export type BuiltinMascotId = (typeof BUILTIN_MASCOT_IDS)[number];
export type MascotId = BuiltinMascotId | `custom:${string}`;
export type MascotScale = 'auto' | 'compact' | 'normal';
export type MascotMode = 'off' | 'single' | 'dual';
export type ConvRippleLevel = 'off' | 'subtle' | 'medium';
export type RippleTriggerMode = 'click-only' | 'click-and-move';
export type ComposerGlowStyle = 'aurora' | 'cobalt' | 'emerald' | 'amber' | 'rose' | 'mono';
export type SidebarGlowStyle = 'sweep' | 'inner-pulse' | 'outer-pulse';
export type UserBubblePreset = 'accent' | 'slate' | 'ocean' | 'sage' | 'sand' | 'plum' | 'custom';
export type SidebarGlowColor = 'sync' | ComposerGlowStyle;

export interface AetherConfig {
  configVersion: number;
  enabled: boolean;
  locale: 'zh-CN' | 'native';
  customI18nHotReload: boolean;
  compactChat: boolean;
  compactSidebar: boolean;
  userBubbleTint: boolean;
  userBubblePreset: UserBubblePreset;
  userBubbleColor: string;
  userBubbleStrength: number;
  customCssEnabled: boolean;
  fonts: {
    latin: string;
    cjk: string;
    code: string;
    codeLigatures: boolean;
  };
  reading: {
    codeBlockCollapse: boolean;
    codeBlockCollapseLines: number;
    inlineDiffDenoise: boolean;
    userMessageExpand: boolean;
    userMessagePreviewLines: number;
  };
  effects: {
    homeGlow: boolean;
    convGlow: boolean;
    ambientIntensity: number;
    homeRipple: boolean;
    rippleTrigger: RippleTriggerMode;
    convRipple: ConvRippleLevel;
    composerGlow: boolean;
    composerGlowStyle: ComposerGlowStyle;
    composerGlowSpeed: number;
    composerGlowThickness: number;
    sidebarGlow: boolean;
    sidebarGlowStyle: SidebarGlowStyle;
    sidebarGlowColor: SidebarGlowColor;
    sidebarGlowSpeed: number;
    sidebarHideNativeSpinner: boolean;
    sidebarStatusIcons: boolean;
    smoothCaret: boolean;
    smoothCaretWidth: number;
    smoothCaretDamping: number;
    smoothCaretTrail: boolean;
    smoothCaretColor: string;
  };
  mascot: {
    mode: MascotMode;
    primary: MascotId;
    secondary: MascotId;
    interactive: boolean;
    patrol: boolean;
    scale: MascotScale;
  };
  telemetry: {
    enabled: boolean;
    showQuota5h: boolean;
    showQuotaWeekly: boolean;
    showSpeed: boolean;
    showCacheHit: boolean;
    showContext: boolean;
    showTurnFooter: boolean;
    showTurnAnomalyBadges: boolean;
    showTurnTiming: boolean;
    turnFooterFields: {
      tokens: boolean;
      cacheHit: boolean;
      duration: boolean;
      model: boolean;
      subagent: boolean;
    };
    tokenUnit: TokenUnit;
    indicatorTone: IndicatorTone;
    quotaThresholds: QuotaThresholds;
    quotaColors: QuotaColors;
  };
  workflow: {
    modelPickerEnhanced: boolean;
    projectPartitions: boolean;
    branchSession: boolean;
    messageEdit: boolean;
    draftPersistence: boolean;
    composerGitBar: boolean;
    sidebarProjectLimit: number;
    turnOutline: boolean;
    taskbarUnreadBadge: boolean;
    fileContextMenu: boolean;
  };
  subagents: {
    enabled: boolean;
    enableCodexCli: boolean;
    enableClaudeCli: boolean;
    enableDirectApi: boolean;
    defaultTarget: string;
    defaultEffort: ReasoningEffort;
    permissionCeiling: SubagentPermission;
    lockDefaultTarget: boolean;
    nativeWakeup: boolean;
  };
  runtime: {
    autoRelaunchWithDebugPort: boolean;
    autoCheckUpdates: boolean;
  };
}

export const DEFAULT_CONFIG: AetherConfig = {
  configVersion: 1,
  enabled: true,
  locale: 'zh-CN',
  customI18nHotReload: true,
  compactChat: true,
  compactSidebar: false,
  userBubbleTint: false,
  userBubblePreset: 'accent',
  userBubbleColor: '#6482f6',
  userBubbleStrength: 20,
  customCssEnabled: false,
  fonts: {
    latin: '',
    cjk: '',
    code: '',
    codeLigatures: true,
  },
  reading: {
    codeBlockCollapse: true,
    codeBlockCollapseLines: 25,
    inlineDiffDenoise: true,
    userMessageExpand: true,
    userMessagePreviewLines: 12,
  },
  effects: {
    homeGlow: true,
    convGlow: true,
    ambientIntensity: 70,
    homeRipple: true,
    rippleTrigger: 'click-and-move',
    convRipple: 'subtle',
    composerGlow: true,
    composerGlowStyle: 'aurora',
    composerGlowSpeed: 1,
    composerGlowThickness: 1.5,
    sidebarGlow: true,
    sidebarGlowStyle: 'sweep',
    sidebarGlowColor: 'sync',
    sidebarGlowSpeed: 1,
    sidebarHideNativeSpinner: true,
    sidebarStatusIcons: true,
    smoothCaret: true,
    smoothCaretWidth: 2,
    smoothCaretDamping: 1,
    smoothCaretTrail: true,
    smoothCaretColor: '',
  },
  mascot: {
    mode: 'single',
    primary: 'crab',
    secondary: 'cat',
    interactive: true,
    patrol: true,
    scale: 'auto',
  },
  telemetry: {
    enabled: true,
    showQuota5h: true,
    showQuotaWeekly: true,
    showSpeed: true,
    showCacheHit: true,
    showContext: true,
    showTurnFooter: true,
    showTurnAnomalyBadges: true,
    showTurnTiming: true,
    turnFooterFields: { tokens: true, cacheHit: true, duration: true, model: true, subagent: true },
    tokenUnit: 'compact',
    indicatorTone: 'semantic',
    quotaThresholds: { ...DEFAULT_QUOTA_THRESHOLDS },
    quotaColors: { ...DEFAULT_QUOTA_COLORS },
  },
  workflow: {
    modelPickerEnhanced: true,
    projectPartitions: true,
    branchSession: true,
    messageEdit: true,
    draftPersistence: true,
    composerGitBar: true,
    sidebarProjectLimit: 0,
    turnOutline: true,
    taskbarUnreadBadge: true,
    fileContextMenu: true,
  },
  subagents: {
    enabled: true,
    enableCodexCli: true,
    enableClaudeCli: true,
    enableDirectApi: true,
    defaultTarget: '',
    defaultEffort: '',
    permissionCeiling: 'workspace-write',
    lockDefaultTarget: false,
    nativeWakeup: true,
  },
  runtime: {
    autoRelaunchWithDebugPort: true,
    autoCheckUpdates: true,
  },
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function asMascotId(value: unknown, fallback: MascotId): MascotId {
  if (typeof value === 'string' && value.startsWith('custom:')) {
    const id = value.slice(7);
    if (isSafeMascotPackId(id)) return `custom:${id}`;
  }
  return BUILTIN_MASCOT_IDS.find((id) => id === value) ?? fallback;
}
const MASCOT_SCALES: readonly MascotScale[] = ['auto', 'compact', 'normal'];
const MASCOT_MODES: readonly MascotMode[] = ['off', 'single', 'dual'];
const CONV_RIPPLE_LEVELS: readonly ConvRippleLevel[] = ['off', 'subtle', 'medium'];
const COMPOSER_GLOW_STYLES: readonly ComposerGlowStyle[] = [
  'aurora',
  'cobalt',
  'emerald',
  'amber',
  'rose',
  'mono',
];
const SIDEBAR_GLOW_STYLES: readonly SidebarGlowStyle[] = ['sweep', 'inner-pulse', 'outer-pulse'];
const SIDEBAR_GLOW_COLORS: readonly SidebarGlowColor[] = ['sync', ...COMPOSER_GLOW_STYLES];
const USER_BUBBLE_PRESETS: readonly UserBubblePreset[] = [
  'accent',
  'slate',
  'ocean',
  'sage',
  'sand',
  'plum',
  'custom',
];

function objectFields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function sanitizeConfig(raw: unknown): AetherConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const reading = objectFields(obj.reading);
  const readingDefaults = DEFAULT_CONFIG.reading;
  const fonts =
    obj.fonts && typeof obj.fonts === 'object' ? (obj.fonts as Record<string, unknown>) : {};
  const effects =
    obj.effects && typeof obj.effects === 'object' ? (obj.effects as Record<string, unknown>) : {};
  const mascot =
    obj.mascot && typeof obj.mascot === 'object' ? (obj.mascot as Record<string, unknown>) : {};
  const telemetry =
    obj.telemetry && typeof obj.telemetry === 'object'
      ? (obj.telemetry as Record<string, unknown>)
      : {};
  const footer = objectFields(telemetry.turnFooterFields);
  const colors = objectFields(telemetry.quotaColors);
  const defaults = DEFAULT_CONFIG.telemetry;
  const workflow =
    obj.workflow && typeof obj.workflow === 'object'
      ? (obj.workflow as Record<string, unknown>)
      : {};
  const subagents =
    obj.subagents && typeof obj.subagents === 'object'
      ? (obj.subagents as Record<string, unknown>)
      : {};
  const runtime =
    obj.runtime && typeof obj.runtime === 'object' ? (obj.runtime as Record<string, unknown>) : {};

  const defaultTarget = asString(subagents.defaultTarget, DEFAULT_CONFIG.subagents.defaultTarget);
  function telemetryFlag(
    key: 'showQuota5h' | 'showQuotaWeekly' | 'showSpeed' | 'showCacheHit' | 'showContext',
    legacyKey: 'showQuotaRing' | 'showContextRing' | 'showSpeedAndCache',
  ): boolean {
    return asBoolean(
      telemetry[key],
      asBoolean(telemetry[legacyKey], DEFAULT_CONFIG.telemetry[key]),
    );
  }

  return {
    configVersion: DEFAULT_CONFIG.configVersion,
    enabled: asBoolean(obj.enabled, DEFAULT_CONFIG.enabled),
    locale:
      obj.locale === 'en'
        ? 'native'
        : asEnum(obj.locale, ['zh-CN', 'native'] as const, DEFAULT_CONFIG.locale),
    customI18nHotReload: asBoolean(obj.customI18nHotReload, DEFAULT_CONFIG.customI18nHotReload),
    compactChat: asBoolean(obj.compactChat, DEFAULT_CONFIG.compactChat),
    compactSidebar: asBoolean(obj.compactSidebar, DEFAULT_CONFIG.compactSidebar),
    userBubbleTint: asBoolean(obj.userBubbleTint, DEFAULT_CONFIG.userBubbleTint),
    userBubblePreset: asEnum(
      obj.userBubblePreset,
      USER_BUBBLE_PRESETS,
      DEFAULT_CONFIG.userBubblePreset,
    ),
    userBubbleColor: normalizeHexColor(obj.userBubbleColor) || DEFAULT_CONFIG.userBubbleColor,
    userBubbleStrength: Math.round(
      clampNumber(obj.userBubbleStrength, 10, 60, DEFAULT_CONFIG.userBubbleStrength),
    ),
    customCssEnabled: asBoolean(obj.customCssEnabled, DEFAULT_CONFIG.customCssEnabled),
    fonts: {
      latin: asString(fonts.latin, DEFAULT_CONFIG.fonts.latin),
      cjk: asString(fonts.cjk, DEFAULT_CONFIG.fonts.cjk),
      code: asString(fonts.code, DEFAULT_CONFIG.fonts.code),
      codeLigatures: asBoolean(fonts.codeLigatures, DEFAULT_CONFIG.fonts.codeLigatures),
    },
    reading: {
      codeBlockCollapse: asBoolean(reading.codeBlockCollapse, readingDefaults.codeBlockCollapse),
      codeBlockCollapseLines: Math.round(
        clampNumber(reading.codeBlockCollapseLines, 15, 80, readingDefaults.codeBlockCollapseLines),
      ),
      inlineDiffDenoise: asBoolean(reading.inlineDiffDenoise, readingDefaults.inlineDiffDenoise),
      userMessageExpand: asBoolean(reading.userMessageExpand, readingDefaults.userMessageExpand),
      userMessagePreviewLines: Math.round(
        clampNumber(
          reading.userMessagePreviewLines,
          6,
          24,
          readingDefaults.userMessagePreviewLines,
        ),
      ),
    },
    effects: {
      homeGlow: asBoolean(effects.homeGlow, DEFAULT_CONFIG.effects.homeGlow),
      convGlow: asBoolean(effects.convGlow, DEFAULT_CONFIG.effects.convGlow),
      ambientIntensity: clampNumber(
        effects.ambientIntensity,
        0,
        100,
        DEFAULT_CONFIG.effects.ambientIntensity,
      ),
      homeRipple: asBoolean(effects.homeRipple, DEFAULT_CONFIG.effects.homeRipple),
      rippleTrigger: asEnum(
        effects.rippleTrigger,
        ['click-only', 'click-and-move'],
        DEFAULT_CONFIG.effects.rippleTrigger,
      ),
      convRipple: asEnum(effects.convRipple, CONV_RIPPLE_LEVELS, DEFAULT_CONFIG.effects.convRipple),
      composerGlow: asBoolean(effects.composerGlow, DEFAULT_CONFIG.effects.composerGlow),
      composerGlowStyle: asEnum(
        effects.composerGlowStyle,
        COMPOSER_GLOW_STYLES,
        DEFAULT_CONFIG.effects.composerGlowStyle,
      ),
      composerGlowSpeed: clampNumber(
        effects.composerGlowSpeed,
        0.25,
        2,
        DEFAULT_CONFIG.effects.composerGlowSpeed,
      ),
      composerGlowThickness:
        Math.round(
          clampNumber(
            effects.composerGlowThickness,
            1,
            3,
            DEFAULT_CONFIG.effects.composerGlowThickness,
          ) * 2,
        ) / 2,
      sidebarGlow: asBoolean(effects.sidebarGlow, DEFAULT_CONFIG.effects.sidebarGlow),
      sidebarGlowStyle: asEnum(
        effects.sidebarGlowStyle,
        SIDEBAR_GLOW_STYLES,
        DEFAULT_CONFIG.effects.sidebarGlowStyle,
      ),
      sidebarGlowColor: asEnum(
        effects.sidebarGlowColor,
        SIDEBAR_GLOW_COLORS,
        DEFAULT_CONFIG.effects.sidebarGlowColor,
      ),
      sidebarGlowSpeed: clampNumber(
        effects.sidebarGlowSpeed,
        0.25,
        2,
        DEFAULT_CONFIG.effects.sidebarGlowSpeed,
      ),
      sidebarHideNativeSpinner: asBoolean(
        effects.sidebarHideNativeSpinner,
        DEFAULT_CONFIG.effects.sidebarHideNativeSpinner,
      ),
      sidebarStatusIcons: asBoolean(
        effects.sidebarStatusIcons,
        DEFAULT_CONFIG.effects.sidebarStatusIcons,
      ),
      smoothCaret: asBoolean(effects.smoothCaret, DEFAULT_CONFIG.effects.smoothCaret),
      smoothCaretWidth:
        Math.round(
          clampNumber(effects.smoothCaretWidth, 1.5, 4, DEFAULT_CONFIG.effects.smoothCaretWidth) *
            2,
        ) / 2,
      smoothCaretDamping: clampNumber(
        effects.smoothCaretDamping,
        0.5,
        2,
        DEFAULT_CONFIG.effects.smoothCaretDamping,
      ),
      smoothCaretTrail: asBoolean(
        effects.smoothCaretTrail,
        DEFAULT_CONFIG.effects.smoothCaretTrail,
      ),
      smoothCaretColor: normalizeHexColor(effects.smoothCaretColor),
    },
    mascot: {
      mode: asEnum(mascot.mode, MASCOT_MODES, DEFAULT_CONFIG.mascot.mode),
      primary: asMascotId(mascot.primary, DEFAULT_CONFIG.mascot.primary),
      secondary: asMascotId(mascot.secondary, DEFAULT_CONFIG.mascot.secondary),
      interactive: asBoolean(mascot.interactive, DEFAULT_CONFIG.mascot.interactive),
      patrol: asBoolean(mascot.patrol, DEFAULT_CONFIG.mascot.patrol),
      scale: asEnum(mascot.scale, MASCOT_SCALES, DEFAULT_CONFIG.mascot.scale),
    },
    telemetry: {
      enabled: asBoolean(telemetry.enabled, DEFAULT_CONFIG.telemetry.enabled),
      showQuota5h: telemetryFlag('showQuota5h', 'showQuotaRing'),
      showQuotaWeekly: telemetryFlag('showQuotaWeekly', 'showQuotaRing'),
      showSpeed: telemetryFlag('showSpeed', 'showSpeedAndCache'),
      showCacheHit: telemetryFlag('showCacheHit', 'showSpeedAndCache'),
      showContext: telemetryFlag('showContext', 'showContextRing'),
      showTurnFooter: asBoolean(telemetry.showTurnFooter, defaults.showTurnFooter),
      showTurnAnomalyBadges: asBoolean(
        telemetry.showTurnAnomalyBadges,
        defaults.showTurnAnomalyBadges,
      ),
      showTurnTiming: asBoolean(telemetry.showTurnTiming, defaults.showTurnTiming),
      turnFooterFields: {
        tokens: asBoolean(footer.tokens, defaults.turnFooterFields.tokens),
        cacheHit: asBoolean(footer.cacheHit, defaults.turnFooterFields.cacheHit),
        duration: asBoolean(footer.duration, defaults.turnFooterFields.duration),
        model: asBoolean(footer.model, defaults.turnFooterFields.model),
        subagent: asBoolean(footer.subagent, defaults.turnFooterFields.subagent),
      },
      tokenUnit: asEnum(telemetry.tokenUnit, ['compact', 'zh'], defaults.tokenUnit),
      indicatorTone: asEnum(telemetry.indicatorTone, ['semantic', 'muted'], defaults.indicatorTone),
      quotaThresholds: sanitizeQuotaThresholds(telemetry.quotaThresholds),
      quotaColors: {
        healthy: normalizeHexColor(colors.healthy),
        normal: normalizeHexColor(colors.normal),
        warning: normalizeHexColor(colors.warning),
        critical: normalizeHexColor(colors.critical),
      },
    },
    workflow: {
      modelPickerEnhanced: asBoolean(
        workflow.modelPickerEnhanced,
        DEFAULT_CONFIG.workflow.modelPickerEnhanced,
      ),
      projectPartitions: asBoolean(
        workflow.projectPartitions,
        DEFAULT_CONFIG.workflow.projectPartitions,
      ),
      branchSession: asBoolean(workflow.branchSession, DEFAULT_CONFIG.workflow.branchSession),
      messageEdit: asBoolean(workflow.messageEdit, DEFAULT_CONFIG.workflow.messageEdit),
      draftPersistence: asBoolean(
        workflow.draftPersistence,
        DEFAULT_CONFIG.workflow.draftPersistence,
      ),
      composerGitBar: asBoolean(workflow.composerGitBar, DEFAULT_CONFIG.workflow.composerGitBar),
      sidebarProjectLimit: Math.round(
        clampNumber(
          workflow.sidebarProjectLimit,
          -1,
          10,
          DEFAULT_CONFIG.workflow.sidebarProjectLimit,
        ),
      ),
      turnOutline: asBoolean(workflow.turnOutline, DEFAULT_CONFIG.workflow.turnOutline),
      taskbarUnreadBadge: asBoolean(
        workflow.taskbarUnreadBadge,
        DEFAULT_CONFIG.workflow.taskbarUnreadBadge,
      ),
      fileContextMenu: asBoolean(workflow.fileContextMenu, DEFAULT_CONFIG.workflow.fileContextMenu),
    },
    subagents: {
      enabled: asBoolean(subagents.enabled, DEFAULT_CONFIG.subagents.enabled),
      enableCodexCli: asBoolean(subagents.enableCodexCli, DEFAULT_CONFIG.subagents.enableCodexCli),
      enableClaudeCli: asBoolean(
        subagents.enableClaudeCli,
        DEFAULT_CONFIG.subagents.enableClaudeCli,
      ),
      enableDirectApi: asBoolean(
        subagents.enableDirectApi,
        DEFAULT_CONFIG.subagents.enableDirectApi,
      ),
      defaultTarget: parseTarget(defaultTarget)
        ? defaultTarget
        : DEFAULT_CONFIG.subagents.defaultTarget,
      defaultEffort: asEnum(
        subagents.defaultEffort,
        REASONING_EFFORTS,
        DEFAULT_CONFIG.subagents.defaultEffort,
      ),
      permissionCeiling: asEnum(
        subagents.permissionCeiling,
        SUBAGENT_PERMISSIONS,
        DEFAULT_CONFIG.subagents.permissionCeiling,
      ),
      lockDefaultTarget: asBoolean(
        subagents.lockDefaultTarget,
        DEFAULT_CONFIG.subagents.lockDefaultTarget,
      ),
      nativeWakeup: asBoolean(subagents.nativeWakeup, DEFAULT_CONFIG.subagents.nativeWakeup),
    },
    runtime: {
      autoCheckUpdates: asBoolean(
        runtime.autoCheckUpdates,
        DEFAULT_CONFIG.runtime.autoCheckUpdates,
      ),
      autoRelaunchWithDebugPort: asBoolean(
        runtime.autoRelaunchWithDebugPort,
        DEFAULT_CONFIG.runtime.autoRelaunchWithDebugPort,
      ),
    },
  };
}
