export const RENDERER_MODULE_IDS = [
  'style',
  'i18n',
  'settings',
  'telemetry',
  'partitions',
  'session-actions',
  'chat-reading-ux',
  'draft-guard',
  'worker-progress',
  'model-picker',
  'git-branch-bar',
  'turn-outline',
  'file-context-menu',
  'smooth-caret',
  'ambient-backdrop',
  'working-glow',
  'sidebar-status-icons',
  'mascot-rig',
  'sidebar-enhancements',
] as const;

export type RendererModuleId = (typeof RENDERER_MODULE_IDS)[number];
export type ModuleHealthStatus = 'healthy' | 'degraded' | 'disabled';

export interface ModuleHealthEntry {
  id: RendererModuleId;
  status: ModuleHealthStatus;
  errorCount: number;
  degradedReason?: string;
  degradedAt?: number;
}

export const MODULE_BREAKER_WINDOW_MS = 10_000;
export const MODULE_BREAKER_THRESHOLD = 3;

export function sanitizeModuleError(error: unknown): string {
  let message: unknown;
  try {
    message = error instanceof Error ? error.message : error;
  } catch {
    // Error subclasses may expose a throwing message accessor.
  }
  if (typeof message !== 'string') return '未知模块错误';
  return (
    message
      .replace(/(["'`])([^"'\x60]*[/\\][^"'\x60]*)\1/g, '[路径]')
      .replace(/(?:[\w+.-]+:\/\/|[A-Za-z]:[\\/]|~?[\\/])[^\s"'\x60,;)]*/g, '[路径]')
      .replace(/\b[^\s"'\x60,;():]+[/\\][^\s"'\x60,;)]+/g, '[路径]')
      .split(/\r?\n/, 1)[0]
      ?.replace(/(["'`])(?:(?!\1)[^\r\n])*\1/g, '[内容]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || '未知模块错误'
  );
}

export const VERIFIED_HOST_RANGE = Object.freeze({ min: '2.35.0', max: '2.43.x' });
export type HostCompatibilityStatus =
  'verified' | 'unverified-newer' | 'unsupported-older' | 'unknown';

export interface HostVersionInfo {
  version: string | null;
  source: 'plist' | 'cdp' | 'unknown';
  compatibility: HostCompatibilityStatus;
  verifiedRange: { min: string; max: string };
}

export const UNKNOWN_HOST_VERSION: HostVersionInfo = Object.freeze({
  version: null,
  source: 'unknown',
  compatibility: 'unknown',
  verifiedRange: VERIFIED_HOST_RANGE,
});

export function parseHostVersion(version: unknown) {
  if (typeof version !== 'string' || version.length > 120) return null;
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+([\w-]+(?:\.[\w-]+)*))?$/.exec(
      version,
    );
  if (!match || match[0] !== version || version.includes('_')) return null;
  const [, major, minor, patch, prerelease] = match;
  if (!major || !minor || !patch || prerelease?.split('.').some((part) => /^0\d+$/.test(part)))
    return null;
  return { major: BigInt(major), minor: BigInt(minor), patch: BigInt(patch), prerelease };
}

export function evaluateHostCompatibility(version: unknown): HostCompatibilityStatus {
  const parsed = parseHostVersion(version);
  if (!parsed) return 'unknown';
  const { major, minor, patch, prerelease } = parsed;
  if (
    major < 2n ||
    (major === 2n && (minor < 35n || (minor === 35n && patch === 0n && prerelease)))
  )
    return 'unsupported-older';
  if (major > 2n || minor > 43n) return 'unverified-newer';
  return 'verified';
}
