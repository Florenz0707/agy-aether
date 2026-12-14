export interface QuotaBucket {
  window: '5h' | 'weekly';
  remainingFraction: number;
  resetAt: number | null;
}

export interface QuotaGroup {
  id: string;
  label: string;
  buckets: QuotaBucket[];
}

export interface QuotaSnapshot {
  groups: QuotaGroup[];
  updatedAt: number | null;
  stale: boolean;
  offline: boolean;
}

function quotaRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function quotaWindow(value: unknown): QuotaBucket['window'] | undefined {
  if (value === 18_000 || value === '18000' || value === '18000s') return '5h';
  if (value === 604_800 || value === '604800' || value === '604800s') return 'weekly';
  if (typeof value !== 'string') return;
  const name = value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/^quotawindow/, '');
  if (/^(?:5h|5hours?|fivehours?)(?:quota)?$/.test(name)) return '5h';
  if (/^(?:7d|7days|weeks?|weekly)(?:quota)?$/.test(name)) return 'weekly';
}

function resetTime(value: unknown, numericMilliseconds = false): number | null {
  if (quotaRecord(value)) {
    if (value.seconds === undefined && value.nanos === undefined) return null;
    const seconds = timestampComponent(value.seconds ?? 0);
    const nanos = timestampComponent(value.nanos ?? 0);
    if (seconds === null || nanos === null || nanos >= 1_000_000_000) return null;
    return finiteTimestamp(seconds * 1000 + nanos / 1_000_000);
  }
  if (typeof value === 'number') {
    return finiteTimestamp(numericMilliseconds || value >= 1e12 ? value : value * 1000);
  }
  return typeof value === 'string' ? finiteTimestamp(Date.parse(value)) : null;
}

function timestampComponent(value: unknown) {
  const number = typeof value === 'bigint' || typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function finiteTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 8.64e15
    ? Math.floor(value)
    : null;
}

function fraction(value: Record<string, unknown>) {
  if (quotaRecord(value.remaining) && value.remaining.case === 'remainingFraction') {
    const remaining = value.remaining.value;
    if (typeof remaining === 'number') return remaining;
  }
  const direct = value.remainingFraction ?? value.remaining_fraction;
  if (typeof direct === 'number') return direct;
  const percent = value.remainingPercent ?? value.remainingPercentage;
  if (typeof percent === 'number') return percent / 100;
  if (typeof value.remaining === 'number' && typeof value.limit === 'number' && value.limit > 0)
    return value.remaining / value.limit;
}

function bucket(
  value: unknown,
  fallback: QuotaBucket['window'] | undefined,
  renderer: boolean,
): QuotaBucket | null {
  if (!quotaRecord(value) || value.disabled === true) return null;
  const info = quotaRecord(value.quotaInfo) ? value.quotaInfo : value;
  if (info.disabled === true) return null;
  const period =
    value.window ??
    value.period ??
    value.windowSeconds ??
    info.window ??
    info.period ??
    info.windowSeconds;
  const rendererWindow =
    value.window === 'weekly' ||
    (typeof value.bucketId === 'string' && /weekly/i.test(value.bucketId))
      ? 'weekly'
      : '5h';
  const window = renderer
    ? rendererWindow
    : period === undefined
      ? (quotaWindow(value.name) ?? fallback)
      : quotaWindow(period);
  const rawFraction = fraction(info);
  if (!window || rawFraction === undefined || !Number.isFinite(rawFraction)) return null;
  if (!renderer && (rawFraction < 0 || rawFraction > 1)) return null;
  const remainingFraction = renderer ? Math.min(1, Math.max(0, rawFraction)) : rawFraction;
  return {
    window,
    remainingFraction,
    resetAt:
      remainingFraction >= 1 && info.description === ''
        ? null
        : (finiteTimestamp(info.resetTimeMs) ??
          resetTime(info.resetAt, true) ??
          resetTime(info.resetTime, renderer) ??
          resetTime(info.reset_time, renderer)),
  };
}

function quotaBuckets(value: Record<string, unknown>, legacy: boolean, renderer: boolean) {
  const nested = value.buckets ?? value.quotas ?? value.quotaInfo;
  const result = new Map<QuotaBucket['window'], QuotaBucket>();

  function add(raw: unknown, window?: QuotaBucket['window']) {
    const next = bucket(raw, window, renderer);
    if (!next) return;
    const previous = result.get(next.window);
    if (!previous || next.remainingFraction < previous.remainingFraction) {
      result.set(next.window, next);
    }
  }

  if (Array.isArray(nested)) {
    for (const entry of nested) add(entry);
  } else if (quotaRecord(nested)) {
    for (const [key, entry] of Object.entries(nested)) {
      const window = quotaWindow(key);
      if (window) add(entry, window);
    }
  }
  for (const [key, entry] of Object.entries(value)) {
    const window = quotaWindow(key);
    if (window) add(entry, window);
  }
  if (!renderer) add(value, legacy ? '5h' : undefined);
  return [...result.values()].sort((a, b) => a.window.localeCompare(b.window));
}

function label(...values: unknown[]) {
  return values
    .find((value): value is string => typeof value === 'string' && !!value.trim())
    ?.trim();
}

export function normalizeQuotaSnapshot(
  raw: unknown,
  updatedAt: number | null = null,
): QuotaSnapshot | null {
  if (!quotaRecord(raw)) return null;
  if (updatedAt !== null && (!Number.isSafeInteger(updatedAt) || updatedAt < 0)) return null;
  const renderer =
    quotaRecord(raw.response) && Array.isArray(raw.response.groups) ? raw.response : null;
  const status = quotaRecord(raw.userStatus) ? raw.userStatus : raw;
  const config = quotaRecord(status.cascadeModelConfigData) ? status.cascadeModelConfigData : {};
  const grouped =
    renderer?.groups ??
    status.quotaGroups ??
    status.modelQuotaGroups ??
    status.groupedQuotas ??
    raw.quotaGroups ??
    config.quotaGroups ??
    status.groups;
  const groups = new Map<string, QuotaGroup>();

  function collect(entries: unknown, legacy: boolean, fromRenderer: boolean) {
    if (!quotaRecord(entries) && !Array.isArray(entries)) return;
    for (const [key, value] of Object.entries(entries)) {
      if (!quotaRecord(value)) continue;
      const model = quotaRecord(value.modelOrAlias) ? value.modelOrAlias.model : value.modelOrAlias;
      const name = label(
        value.label,
        value.displayName,
        value.name,
        value.groupName,
        typeof value.quotaGroup === 'string' ? value.quotaGroup : undefined,
        value.modelId,
        model,
        Array.isArray(entries) ? undefined : key,
      );
      const id = label(value.id, value.groupId, value.quotaGroup, value.modelId, model, name);
      if (!id) continue;
      const buckets = quotaBuckets(value, legacy, fromRenderer);
      if (!buckets.length) continue;
      const group = groups.get(id);
      if (!group) groups.set(id, { id, label: name ?? id, buckets });
      else {
        for (const next of buckets) {
          const index = group.buckets.findIndex((existing) => existing.window === next.window);
          const previous = group.buckets[index];
          if (!previous) group.buckets.push(next);
          else if (next.remainingFraction < previous.remainingFraction) group.buckets[index] = next;
        }
        group.buckets.sort((a, b) => a.window.localeCompare(b.window));
      }
    }
  }

  collect(grouped, false, renderer !== null);
  collect(config.clientModelConfigs, true, false);
  if (!groups.size) return null;
  return {
    groups: [...groups.values()].sort((a, b) => a.id.localeCompare(b.id)),
    updatedAt,
    stale: false,
    offline: false,
  };
}

export interface ContextCategory {
  kind: 'system' | 'tools' | 'history' | 'current';
  tokens: number;
}

export interface TurnMetrics {
  stepIndex: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  durationMs: number | null;
  cacheHitRate: number;
  toolCalls: number;
  subagentTokens: number;
}

export interface TelemetrySnapshot {
  conversationId: string;
  model: string | null;
  contextUsedTokens: number;
  contextMaxTokens: number;
  contextPercent: number;
  contextCategories: ContextCategory[];
  compactions: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheHitRate: number;
  speedTokensPerSec: number | null;
  latestTtftMs: number | null;
  turns: TurnMetrics[];
}

export interface ProjectPartition {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface ProjectPartitionsState {
  partitions: ProjectPartition[];
  projectToPartition: Record<string, string>;
  expandedProjects: string[];
}

export interface PrismMigrationStatus {
  status: 'available' | 'missing' | 'invalid' | 'unreadable';
  partitionCount: number;
  projectCount: number;
  sourcePath: string | null;
}

export const MAX_PRISM_JSON_BYTES = 1024 * 1024;

export interface PrismMigrationResult {
  state: ProjectPartitionsState;
  importedPartitions: number;
  importedProjects: number;
}

export const EMPTY_QUOTA: QuotaSnapshot = {
  groups: [],
  updatedAt: null,
  stale: true,
  offline: true,
};

export const EMPTY_PARTITIONS: ProjectPartitionsState = {
  partitions: [],
  projectToPartition: {},
  expandedProjects: [],
};

export function isConversationId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim() === value && /^[a-z\d][a-z\d_-]{0,127}$/i.test(value)
  );
}

export function isSafePartitionKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 4096 &&
    value.trim() === value &&
    !['__proto__', 'constructor', 'prototype'].includes(value) &&
    !/\p{Cc}/u.test(value)
  );
}

const numberFormat = new Intl.NumberFormat('zh-CN');
const percentFormat = new Intl.NumberFormat('zh-CN', {
  style: 'percent',
  maximumFractionDigits: 1,
});

export function formatTokens(tokens: number) {
  return numberFormat.format(tokens);
}

export function formatPercent(fraction: number) {
  return percentFormat.format(fraction);
}

export function formatDuration(ms: number | null) {
  if (ms === null) return '—';
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1_000;
  if (seconds < 60) return `${Number(seconds.toFixed(1))} s`;
  return `${Math.floor(seconds / 60)} 分 ${Math.floor(seconds % 60)} 秒`;
}

export function formatResetCountdown(resetAt: number | null, now: number) {
  if (resetAt === null) return '—';
  if (resetAt <= now) return '已到重置时间';
  const minutes = Math.ceil((resetAt - now) / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours < 1) return `${minutes} 分钟`;
  if (hours < 24) return `${hours} 小时 ${minutes % 60} 分钟`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}
