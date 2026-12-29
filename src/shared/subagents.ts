export const DIRECT_API_PROTOCOLS = ['openai', 'openai-responses', 'anthropic', 'gemini'] as const;
export const SUBAGENT_PERMISSIONS = ['read-only', 'workspace-write', 'full-access'] as const;
export const REASONING_EFFORTS = [
  '',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;

export type DirectApiProtocol = (typeof DIRECT_API_PROTOCOLS)[number];
export type SubagentPermission = (typeof SUBAGENT_PERMISSIONS)[number];
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export type SubagentBackendKind = 'codex' | 'claude' | 'direct-api';

export interface DirectApiProvider {
  id: string;
  name: string;
  protocol: DirectApiProtocol;
  baseUrl: string;
  models: string[];
  defaultModel: string;
  enabled: boolean;
  hasApiKey: boolean;
}

export type ProviderMetadata = Omit<DirectApiProvider, 'hasApiKey'>;
export type SaveDirectApiProviderInput = ProviderMetadata & {
  apiKey?: string;
  clearApiKey?: boolean;
};

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string;
}

export interface CliBackendStatus {
  kind: 'codex' | 'claude';
  available: boolean;
  command: string | null;
  version: string | null;
  defaultModel: string | null;
  models: string[];
}
export interface SubagentBackendsSnapshot {
  codex: CliBackendStatus;
  claude: CliBackendStatus;
}
export type WorkerStatus = 'queued' | 'running' | 'completed' | 'failed' | 'aborted' | 'timeout';
export interface SubagentUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
}

export function isSubagentUsage(value: unknown): value is SubagentUsage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const usage = value as Record<string, unknown>;
  const keys = ['inputTokens', 'outputTokens', 'cachedInputTokens', 'totalTokens'];
  return (
    Object.keys(usage).length === keys.length &&
    keys.every((key) => {
      const count = usage[key];
      return (
        Object.hasOwn(usage, key) &&
        typeof count === 'number' &&
        Number.isInteger(count) &&
        count >= 0
      );
    })
  );
}

export const MAX_WORKER_SUMMARIES = 120;
export const WORKER_PROGRESS_KINDS = [
  'phase',
  'thinking',
  'read',
  'edit',
  'command',
  'tool',
  'output',
  'error',
] as const;
export type WorkerProgressKind = (typeof WORKER_PROGRESS_KINDS)[number];

export interface WorkerProgressEvent {
  at: number;
  kind: WorkerProgressKind;
  summary: string;
}

export const MAX_WORKER_PROGRESS_EVENTS = 20;
export const MAX_WORKER_PROGRESS_SUMMARY = 120;
export const WORKER_HEARTBEAT_INTERVAL_MS = 5_000;
export const MAX_WORKER_PHASE = 32;

export type WorkerProgressUpdate = Omit<WorkerProgressEvent, 'at'> & {
  phase?: string;
  at?: number;
};

export function isWorkerProgressText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLength &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
  );
}

export function isWorkerProgressEvent(
  value: unknown,
  maxLength = MAX_WORKER_PROGRESS_SUMMARY,
): value is WorkerProgressEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { at, kind, summary } = value as Record<keyof WorkerProgressEvent, unknown>;
  return (
    typeof at === 'number' &&
    Number.isSafeInteger(at) &&
    at >= 0 &&
    WORKER_PROGRESS_KINDS.some((entry) => entry === kind) &&
    isWorkerProgressText(summary, maxLength)
  );
}

export interface WorkerSummary {
  id: string;
  runId?: string;
  batchId?: string;
  role?: string;
  kind: SubagentBackendKind;
  target: string;
  status: WorkerStatus;
  permission: SubagentPermission;
  createdAt: number;
  finishedAt: number | null;
  heartbeatAt?: number;
  lastActivity?: string;
  conversationId?: string;
  currentPhase?: string;
  progressEvents?: WorkerProgressEvent[];
  timeoutMs?: number;
  elapsedMs?: number;
  alive?: boolean;
  reasoningEffort?: ReasoningEffort;
  usage?: SubagentUsage;
}
export interface WorkerRunRecord extends WorkerSummary {
  cwd: string;
  sessionId: string | null;
  output: string;
  error: string | null;
  touchedFiles: string[];
  usage: SubagentUsage;
  durationMs: number;
}
export interface WakeupCapability {
  wakeArmed: boolean;
  wakeMode: 'native' | 'push' | 'schedule_fallback';
  wakeFallbackReason?: string;
}
export interface WakeupStatus {
  enabled: boolean;
  nativePushAvailable: boolean;
  via: 'sidecar' | 'local-agentapi' | 'none';
  sidecarAvailable: boolean;
  preToolHookConfigured: boolean;
}
export interface BatchWaitResult extends WakeupCapability {
  workers: WorkerSummary[];
  pendingIds: string[];
}

export type ParsedTarget =
  | { kind: 'auto' }
  | { kind: 'codex' | 'claude'; model: string }
  | { kind: 'direct-api'; providerId: string; model: string };

const controlCharacters = /[\p{Cc}\p{Cf}]/u;

export function isSafeProviderId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) &&
    id !== 'codex' &&
    id !== 'claude'
  );
}

export function isSafeModel(model: unknown): model is string {
  return (
    typeof model === 'string' &&
    model.length <= 256 &&
    /^[\p{L}\p{N}@][\p{L}\p{N}._/:@+[\]-]*$/u.test(model) &&
    !model.includes('::')
  );
}

export function parseTarget(target: string): ParsedTarget | null {
  if (!target || target === 'auto') return { kind: 'auto' };
  const [backend, model, extra] = target.split('::');
  if (extra !== undefined || model === undefined) return null;
  if (backend === 'codex' || backend === 'claude')
    return model === '' || isSafeModel(model) ? { kind: backend, model } : null;
  return isSafeProviderId(backend) && (model === '' || isSafeModel(model))
    ? { kind: 'direct-api', providerId: backend, model }
    : null;
}

export function clampPermission(
  requested: SubagentPermission | undefined,
  ceiling: SubagentPermission,
  kind: SubagentBackendKind,
): SubagentPermission {
  if (kind === 'direct-api' && requested === 'full-access') {
    throw new Error('Direct-API does not support full-access');
  }
  // Full access always requires an explicit request, even under a full-access ceiling.
  const desired = requested ?? 'workspace-write';
  const maximum = SUBAGENT_PERMISSIONS.indexOf(ceiling);
  const rank = SUBAGENT_PERMISSIONS.indexOf(desired);
  return SUBAGENT_PERMISSIONS[Math.min(rank, maximum)] ?? 'read-only';
}

export function isSafeHttpUrl(url: unknown): url is string {
  if (
    typeof url !== 'string' ||
    url.length > 2048 ||
    /[\s\\?#]/u.test(url) ||
    controlCharacters.test(url) ||
    !/^https?:\/\/[^/]/i.test(url)
  )
    return false;
  try {
    const parsed = new URL(url);
    return (
      !parsed.username &&
      !parsed.password &&
      (parsed.protocol === 'https:' || parsed.protocol === 'http:')
    );
  } catch {
    return false;
  }
}

export function redactSensitiveText(text: string, secrets: readonly string[] = []): string {
  for (const secret of [...new Set(secrets)].sort((a, b) => b.length - a.length)) {
    if (!secret) continue;
    for (const form of new Set([
      secret,
      JSON.stringify(secret).slice(1, -1),
      encodeURIComponent(secret),
    ]))
      text = text.replaceAll(form, '[redacted]');
  }
  return text
    .replace(/(\bBearer[ \t]+)[^\s"',;}]+/gi, '$1[redacted]')
    .replace(/\b(?:sk-[\w-]+|AIza[\w-]+)/g, '[redacted]')
    .replace(
      /(\b(?:api[-_ ]?)?key["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;}]+)/gi,
      '$1[redacted]',
    );
}

function truncateWorkerText(text: string, limit: number, atLimit = false): string {
  if (text.length < limit || (text.length === limit && (!atLimit || text.endsWith('...'))))
    return text;
  const budget = limit - 3;
  const prefix = text.slice(0, budget + 1);
  const boundary = prefix
    .split('')
    .findLastIndex((character) => /[\s,，;；、。.：:|/]/.test(character));
  const trim = (end: number) =>
    prefix.slice(0, end).replace(/[\s,，;；、。.：:|/\uD800-\uDBFF]+$/u, '');
  return (trim(boundary < 0 ? budget : boundary) || trim(budget)) + '...';
}

function sanitizeWorkerText(text: string, limit: number, secrets: readonly string[]): string {
  const clean = redactSensitiveText(text, secrets)
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ')
    .trim();
  return truncateWorkerText(clean, limit);
}

export function sanitizeWorkerActivity(text: string, secrets: readonly string[] = []): string {
  return sanitizeWorkerText(text, 160, secrets);
}

export function sanitizeWorkerProgressSummary(
  text: string,
  secrets: readonly string[] = [],
): string {
  return sanitizeWorkerText(text, MAX_WORKER_PROGRESS_SUMMARY, secrets);
}

export function displayWorkerProgressSummary(text: string): string {
  // Older writers hard-cut summaries at the limit without marking the truncation.
  return truncateWorkerText(text, MAX_WORKER_PROGRESS_SUMMARY, true);
}

export function sanitizeWorkerPhase(text: string, secrets: readonly string[] = []): string {
  return sanitizeWorkerText(text, MAX_WORKER_PHASE, secrets);
}

export function isApiKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && /^[\x20-\x7e]*$/.test(value);
}

export function isProviderMetadata(value: unknown): value is ProviderMetadata {
  if (!value || typeof value !== 'object') return false;
  const { id, name, protocol, baseUrl, models, defaultModel, enabled } = value as Record<
    keyof ProviderMetadata,
    unknown
  >;
  return (
    isSafeProviderId(id) &&
    typeof name === 'string' &&
    name === name.trim() &&
    name.length > 0 &&
    name.length <= 128 &&
    !controlCharacters.test(name) &&
    DIRECT_API_PROTOCOLS.some((option) => option === protocol) &&
    isSafeHttpUrl(baseUrl) &&
    Array.isArray(models) &&
    models.length > 0 &&
    models.length <= 128 &&
    models.every(isSafeModel) &&
    new Set(models).size === models.length &&
    typeof defaultModel === 'string' &&
    models.includes(defaultModel) &&
    typeof enabled === 'boolean'
  );
}
