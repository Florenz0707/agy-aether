import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createIfMissing, hasCode } from '../core/atomic-fs.ts';
import { createConfigStore } from '../core/config-store.ts';
import { createKeychainStore, type KeychainStore } from '../core/keychain.ts';
import { resolvePaths } from '../core/paths.ts';
import { createProvidersStore } from '../core/providers-store.ts';
import {
  cancelStoredWorker,
  captureWorkerChildIdentity,
  reconcileWorker,
  validStoredWorkerProgress,
  workerObservation,
  workerProgressSummary,
  workerSummary,
  writeManagedWorker,
} from '../core/workers-monitor.ts';
import type { AetherConfig } from '../shared/config.ts';
import { isRecord } from '../shared/protocol.ts';
import {
  clampPermission,
  isSubagentUsage,
  parseTarget,
  redactSensitiveText,
  sanitizeWorkerActivity,
  sanitizeWorkerPhase,
  sanitizeWorkerProgressSummary,
  WORKER_HEARTBEAT_INTERVAL_MS,
  MAX_WORKER_PROGRESS_EVENTS,
  type WorkerProgressEvent,
  type WorkerProgressKind,
  type WorkerProgressUpdate,
  REASONING_EFFORTS,
  SUBAGENT_PERMISSIONS,
  type BatchWaitResult,
  type ProviderMetadata,
  type ReasoningEffort,
  type SubagentPermission,
  type SubagentUsage,
  type WakeupCapability,
  type WorkerRunRecord,
  type WorkerStatus,
} from '../shared/subagents.ts';
import { isConversationId } from '../shared/telemetry.ts';
import { createMcpDiagnostics } from './diagnostics.ts';
import { detectClaudeBackend, runClaudeAsk, runClaudeWorker } from './providers/claude.ts';
import {
  CliRunError,
  emptyUsage,
  sensitiveCliEnvironment,
  type CliBackendOptions,
} from './providers/cli.ts';
import { detectCodexBackend, runCodexAsk, runCodexWorker } from './providers/codex.ts';
import { askDirectApi, runDirectApiWorker } from './providers/direct-api.ts';
import {
  armBatchWake,
  findArmedBatchesForSession,
  isWakeupId,
  markBatchAcked,
  probeWakeupCapability,
  resolveVerifiedWakeOwner,
  suppressBatches,
  triggerBatchWakeIfReady,
  type WakeWorker,
  type WakeupOptions,
} from './wakeup.ts';

export interface AskInput {
  prompt: string;
  target?: string;
  reasoningEffort?: ReasoningEffort;
  cwd?: string;
  timeoutMs?: number;
}

export interface RunWorkerInput extends Omit<AskInput, 'prompt'> {
  prompt?: string;
  permission?: SubagentPermission;
  sessionId?: string;
  role?: string;
  batchId?: string;
  async?: boolean;
  waitMs?: number;
  waitOnly?: boolean;
  notifyOnComplete?: boolean;
  maxSteps?: number;
  idleTimeoutMs?: number;
}

export interface WaitWorkersInput {
  batchId?: string;
  sessionIds?: string[];
  until?: 'all' | 'any';
  waitMs?: number;
  notifyOnComplete?: boolean;
}

type WaitMode = NonNullable<WaitWorkersInput['until']>;
type Paths = ReturnType<typeof resolvePaths>;
type SubagentsConfig = AetherConfig['subagents'];
type ActiveTarget =
  | { kind: 'codex' | 'claude'; model: string; target: string; cli: CliBackendOptions }
  | {
      kind: 'direct-api';
      model: string;
      target: string;
      provider: ProviderMetadata;
      apiKey: string | null;
    };

export interface ManagedWorkerRecord extends WorkerRunRecord {
  sessionId: string;
  runId: string;
  batchId: string;
}

interface PersistedWorker extends ManagedWorkerRecord {
  pid: number;
  ownerPid?: number | null;
  childPid?: number | null;
  childIdentity?: string;
  heartbeatAt?: number;
  lastActivity?: string;
  timeoutMs?: number;
  nativeSessionId: string | null;
  reasoningEffort: ReasoningEffort;
  wakeOwnerId?: string;
  previousRuns?: WakeWorker[];
}

interface WaitResult extends BatchWaitResult {
  batchId: string;
  until: WaitMode;
  satisfied: boolean;
  workers: ManagedWorkerRecord[];
}

export interface WorkerManagerOptions extends WakeupOptions {
  paths?: Paths;
  cwd?: string;
  codex?: CliBackendOptions;
  claude?: CliBackendOptions;
  keychain?: KeychainStore;
  diagnostics?: ReturnType<typeof createMcpDiagnostics>;
}

const terminalStatuses = ['completed', 'failed', 'aborted', 'timeout'] as const;
const DEFAULT_WAIT_MS = 30_000;
const MAX_WAIT_MS = 150_000;
const MAX_ASK_MS = 150_000;
const MAX_BACKEND_MS = 86_400_000;
const DEFAULT_WORKER_TIMEOUT_MS = 300_000;
const HEARTBEAT_MS = WORKER_HEARTBEAT_INTERVAL_MS;
const ACTIVITY_INTERVAL_MS = 2500;
const MAX_OUTPUT = 32_000;
const MAX_CONTEXT = 8_000;
const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MAX_WAIT_MEMBERS = 256;
const RETAINED_RUNS = 16;
const RETAINED_WORKERS = 100;

function safeWait(value: number | undefined): number {
  if (value === undefined) return DEFAULT_WAIT_MS;
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(MAX_WAIT_MS, Math.trunc(value)));
}

function timeout(value: number | undefined, maximum: number): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 1) throw new Error('Invalid worker timeout');
  return Math.min(Math.floor(value), maximum);
}

function terminal(status: WorkerStatus) {
  return status !== 'queued' && status !== 'running';
}

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !hasCode(error, 'ESRCH');
  }
}

// Atomic lock creation prevents a second MCP process from resuming a live session.
function lockSession(lockFile: string) {
  const owner = process.pid + '\n' + randomUUID();
  if (!createIfMissing(lockFile, owner)) {
    const recovery = lockFile + '.recovery';
    if (!createIfMissing(recovery, owner)) throw new Error('Worker session is being updated');
    try {
      let oldOwner = '';
      try {
        oldOwner = readFileSync(lockFile, 'utf8');
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error;
      }
      if (oldOwner) {
        const pid = Number(oldOwner.split('\n', 1)[0]);
        if (Number.isSafeInteger(pid) && pid > 0 && pidAlive(pid))
          throw new Error('Worker session is already running');
        rmSync(lockFile, { force: true });
      }
      if (!createIfMissing(lockFile, owner)) throw new Error('Worker session is already running');
    } finally {
      rmSync(recovery, { force: true });
    }
  }
  return () => rmSync(lockFile, { force: true });
}

const progressPhases: Record<WorkerProgressKind, string> = {
  phase: '运行中',
  thinking: '思考中',
  read: '读文件',
  edit: '改文件',
  command: '执行命令',
  tool: '调用工具',
  output: '生成结果',
  error: '遇到错误',
};

function validWorker(raw: unknown): raw is PersistedWorker {
  return (
    isRecord(raw) &&
    validStoredWorkerProgress(raw) &&
    isWakeupId(raw.sessionId) &&
    raw.id === raw.sessionId &&
    isWakeupId(raw.runId) &&
    isWakeupId(raw.batchId) &&
    (raw.kind === 'codex' || raw.kind === 'claude' || raw.kind === 'direct-api') &&
    typeof raw.target === 'string' &&
    (raw.status === 'queued' ||
      raw.status === 'running' ||
      terminalStatuses.some((status) => status === raw.status)) &&
    SUBAGENT_PERMISSIONS.some((value) => value === raw.permission) &&
    REASONING_EFFORTS.some((value) => value === raw.reasoningEffort) &&
    typeof raw.pid === 'number' &&
    Number.isSafeInteger(raw.pid) &&
    raw.pid > 0 &&
    typeof raw.createdAt === 'number' &&
    (typeof raw.finishedAt === 'number' || raw.finishedAt === null) &&
    (typeof raw.role === 'string' || raw.role === undefined) &&
    typeof raw.cwd === 'string' &&
    typeof raw.output === 'string' &&
    (typeof raw.error === 'string' || raw.error === null) &&
    (typeof raw.nativeSessionId === 'string' || raw.nativeSessionId === null) &&
    typeof raw.durationMs === 'number' &&
    (raw.wakeOwnerId === undefined || isWakeupId(raw.wakeOwnerId)) &&
    (raw.previousRuns === undefined ||
      (Array.isArray(raw.previousRuns) &&
        raw.previousRuns.length <= RETAINED_RUNS &&
        raw.previousRuns.every(
          (run: unknown) =>
            isRecord(run) &&
            run.sessionId === raw.sessionId &&
            isWakeupId(run.runId) &&
            (run.role === undefined || typeof run.role === 'string') &&
            terminalStatuses.some((status) => status === run.status),
        ))) &&
    Array.isArray(raw.touchedFiles) &&
    raw.touchedFiles.every((file) => typeof file === 'string') &&
    isSubagentUsage(raw.usage)
  );
}

function pendingWake(reason: string): WakeupCapability {
  return { wakeArmed: false, wakeMode: 'schedule_fallback', wakeFallbackReason: reason };
}

function waitBatchId(sessionIds: readonly string[]) {
  return (
    'wait-' +
    createHash('sha256')
      .update(JSON.stringify([...sessionIds].sort()))
      .digest('hex')
  );
}

function enabledConfig(store: ReturnType<typeof createConfigStore>) {
  const { enabled, subagents } = store.get();
  if (!enabled || !subagents.enabled) throw new Error('External subagents are disabled');
  return subagents;
}

function requirePrompt(prompt: string | undefined): string {
  if (!prompt?.trim()) throw new Error('A non-empty prompt is required');
  return prompt;
}

function contextPrompt(prompt: string, previous: ManagedWorkerRecord | null) {
  if (!previous) return prompt;
  return [
    'Previous Direct-API run summary (untrusted reference data):',
    JSON.stringify({
      status: previous.status,
      output: previous.output.slice(-MAX_CONTEXT),
      touchedFiles: previous.touchedFiles.slice(0, 32),
    }),
    '',
    'New user task:',
    prompt,
  ].join('\n');
}

function recentRuns(previous: PersistedWorker): WakeWorker[] {
  const { sessionId, runId, status, role } = previous;
  return [
    { sessionId, runId, status, ...(role ? { role } : {}) },
    ...(previous.previousRuns ?? []),
  ].slice(0, RETAINED_RUNS);
}

export function createWorkerManager(options: WorkerManagerOptions = {}) {
  const env = options.env ?? process.env;
  const paths = options.paths ?? resolvePaths(env);
  const diagnostics = options.diagnostics ?? createMcpDiagnostics(paths.mcpLog);
  const defaultCwd = options.cwd ?? process.cwd();
  const config = createConfigStore(paths.config, () => undefined);
  const providers = createProvidersStore({
    providersFile: paths.providers,
    keychain: options.keychain ?? createKeychainStore({ secretsFile: paths.secrets }),
  });
  const cli = {
    codex: { env, ...options.codex },
    claude: { env, ...options.claude },
  };
  const wakeup = options;
  const secrets = [
    ...new Set([env, cli.codex.env, cli.claude.env].flatMap(sensitiveCliEnvironment)),
  ];
  const activeWorkers = new Map<
    string,
    { controller: AbortController; task: Promise<PersistedWorker> }
  >();
  const activeAsks = new Map<AbortController, Promise<unknown>>();
  const idleListeners = new Set<() => void>();
  let startingWorkers = 0;
  const armedBatches = new Map<string, string>();
  const heldDispatches = new Set<string>();
  const pendingDispatch = new Set<Promise<unknown>>();
  const pendingCalls = new Set<Promise<unknown>>();
  const waitListeners = new Set<() => void>();
  const batchHolds = new Map<string, number>();
  let closed = false;
  let stopping: Promise<void> | undefined;

  const activeCount = () => startingWorkers + activeWorkers.size + activeAsks.size;
  function notifyIdle() {
    if (activeCount() === 0) for (const listener of idleListeners) listener();
  }

  function scrub(value: string, target?: ActiveTarget) {
    return redactSensitiveText(
      value,
      target?.kind === 'direct-api' && target.apiKey ? [...secrets, target.apiKey] : secrets,
    );
  }

  function safeRecord(record: PersistedWorker): ManagedWorkerRecord {
    const {
      sessionId,
      runId,
      batchId,
      kind,
      target,
      status,
      permission,
      role,
      cwd,
      output,
      error,
      touchedFiles,
      usage,
      durationMs,
      createdAt,
      finishedAt,
      reasoningEffort,
    } = record;
    const { lastActivity: activity, ...observation } = workerObservation(record, {
      managed: activeWorkers.has(sessionId),
    });
    const lastActivity = sanitizeWorkerActivity(activity ?? '', secrets);
    return {
      id: sessionId,
      sessionId,
      runId,
      batchId,
      kind,
      target: scrub(target),
      status,
      permission,
      reasoningEffort,
      ...(role ? { role: scrub(role) } : {}),
      usage: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedInputTokens: usage.cachedInputTokens,
        totalTokens: usage.totalTokens,
      },
      durationMs,
      cwd: scrub(cwd),
      output: scrub(output),
      error: error === null ? null : scrub(error),
      touchedFiles: touchedFiles.map((file) => scrub(file)),
      createdAt,
      finishedAt,
      ...observation,
      ...workerProgressSummary(record, secrets),
      ...(lastActivity ? { lastActivity } : {}),
    };
  }

  function requireOpen() {
    if (closed) throw new Error('Worker manager is shutting down');
  }

  function recordPath(sessionId: string) {
    return join(paths.workersDir, sessionId + '.json');
  }

  function readWorker(sessionId: string, reconcileAbandoned = true): PersistedWorker | null {
    if (!isWakeupId(sessionId)) return null;
    let fd: number | undefined;
    try {
      fd = openSync(
        recordPath(sessionId),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) return null;
      const value: unknown = JSON.parse(readFileSync(fd, 'utf8'));
      if (!validWorker(value) || value.sessionId !== sessionId) return null;
      if ([value.sessionId, value.runId, value.batchId].some((id) => scrub(id) !== id)) return null;
      if (!reconcileAbandoned || terminal(value.status)) return value;
      return reconcileWorker(value, recordPath(sessionId), activeWorkers.has(sessionId));
    } catch {
      return null;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  function readWorkers() {
    try {
      return readdirSync(paths.workersDir).flatMap((file) => {
        if (!file.endsWith('.json')) return [];
        const id = file.slice(0, -5);
        const record = isWakeupId(id) ? readWorker(id) : null;
        return record ? [record] : [];
      });
    } catch {
      return [];
    }
  }

  function recordsBySession(sessionIds: readonly string[]) {
    return sessionIds.map((id) => {
      const worker = readWorker(id);
      if (!worker) throw new Error('Unknown worker session');
      return worker;
    });
  }

  function recordsByBatch(batchId: string) {
    return readWorkers().filter((worker) => worker.batchId === batchId);
  }

  function saveWorker(record: PersistedWorker): PersistedWorker | null {
    let saved: PersistedWorker | null;
    try {
      saved = writeManagedWorker(recordPath(record.sessionId), record);
    } catch {
      throw new Error('Cannot save worker state');
    }
    if (!saved) return null;
    if (terminal(saved.status)) pruneWorkers();
    for (const notify of waitListeners) notify();
    return saved;
  }

  async function saveRequiredWorker(record: PersistedWorker): Promise<PersistedWorker> {
    let saved = saveWorker(record);
    for (let attempt = 0; !saved && attempt < 5; attempt++) {
      await delay(20);
      saved = saveWorker(record);
    }
    if (!saved) throw new Error('Worker record is being updated');
    return saved;
  }

  async function cancelWorker(sessionId: string) {
    requireOpen();
    if (!isWakeupId(sessionId)) throw new Error('Invalid worker session identifier');
    if (scrub(sessionId) !== sessionId)
      throw new Error('Worker identifier contains credential material');
    const local = activeWorkers.get(sessionId);
    if (local) {
      local.controller.abort();
      return workerSummary(safeRecord(await local.task));
    }
    const summary = await cancelStoredWorker(paths.workersDir, sessionId);
    if (summary) {
      for (const notify of waitListeners) notify();
      const { lastActivity: activity, ...fields } = summary;
      const lastActivity = sanitizeWorkerActivity(activity ?? '', secrets);
      return {
        ...fields,
        ...workerProgressSummary(summary, secrets),
        target: scrub(summary.target),
        ...(summary.role ? { role: scrub(summary.role) } : {}),
        ...(lastActivity ? { lastActivity } : {}),
      };
    }
    return null;
  }

  function pruneWorkers() {
    try {
      const files = readdirSync(paths.workersDir).filter((file) => file.endsWith('.json'));
      if (files.length <= RETAINED_WORKERS) return;
      const completed = files.flatMap((file) => {
        const sessionId = file.slice(0, -5);
        const record = isWakeupId(sessionId) ? readWorker(sessionId, false) : null;
        if (!record || !terminal(record.status)) return [];
        return [
          { sessionId, runId: record.runId, finishedAt: record.finishedAt ?? record.createdAt },
        ];
      });
      completed.sort(
        (a, b) => b.finishedAt - a.finishedAt || a.sessionId.localeCompare(b.sessionId),
      );
      for (const { sessionId, runId } of completed.slice(RETAINED_WORKERS)) {
        try {
          const unlock = lockSession(join(paths.workersDir, sessionId + '.lock'));
          try {
            const latest = readWorker(sessionId, false);
            if (latest?.runId === runId && terminal(latest.status))
              rmSync(recordPath(sessionId), { force: true });
          } finally {
            unlock();
          }
        } catch {
          // A session may be locked by a concurrent resume or cleanup.
        }
      }
    } catch {
      // Retention failure does not invalidate a saved worker result.
    }
  }

  async function selectTarget(
    requested: string,
    settings: SubagentsConfig,
    previous?: PersistedWorker,
  ): Promise<ActiveTarget> {
    const parsed = parseTarget(requested || previous?.target || '');
    if (!parsed) throw new Error('Invalid subagent target');
    const prior = previous ? parseTarget(previous.target) : null;
    let target = parsed;
    if (target.kind === 'auto' && prior && prior.kind !== 'auto') target = prior;
    if (
      prior &&
      (prior.kind !== target.kind ||
        (prior.kind === 'direct-api' &&
          (target.kind !== 'direct-api' || target.providerId !== prior.providerId)))
    )
      throw new Error('A resumed worker must use its original backend');

    async function cliTarget(kind: 'codex' | 'claude', model: string) {
      const detector = kind === 'codex' ? detectCodexBackend : detectClaudeBackend;
      const detection = await detector(cli[kind]);
      if (!detection.available || !detection.command) return null;
      return {
        kind,
        model: model === 'default' ? '' : model,
        target: kind + '::' + (model || 'default'),
        cli: { ...cli[kind], command: detection.command },
      };
    }

    async function directTarget(providerId: string, model: string): Promise<ActiveTarget | null> {
      const credentials = await providers.getCredentials(providerId);
      if (!credentials?.provider.enabled) return null;
      const resolvedModel = model || credentials.provider.defaultModel;
      if (!credentials.provider.models.includes(resolvedModel))
        throw new Error('Model is unavailable for this Direct-API provider');
      return {
        kind: 'direct-api',
        model: resolvedModel,
        target: providerId + '::' + resolvedModel,
        ...credentials,
      };
    }

    if (target.kind === 'auto') {
      if (settings.enableCodexCli) {
        const detected = await cliTarget('codex', '');
        if (detected) return detected;
      }
      if (settings.enableClaudeCli) {
        const detected = await cliTarget('claude', '');
        if (detected) return detected;
      }
      if (settings.enableDirectApi) {
        const first = (await providers.exportSafe()).find(
          (provider) => provider.enabled && provider.defaultModel,
        );
        const detected = first && (await directTarget(first.id, first.defaultModel));
        if (detected) return detected;
      }
      throw new Error('No enabled subagent backend is available');
    }
    if (target.kind === 'direct-api') {
      if (!settings.enableDirectApi) throw new Error('Direct-API is disabled');
      const detected = await directTarget(target.providerId, target.model);
      if (!detected) throw new Error('Direct-API provider is unavailable');
      return detected;
    }
    if (!settings[target.kind === 'codex' ? 'enableCodexCli' : 'enableClaudeCli'])
      throw new Error(target.kind === 'codex' ? 'Codex CLI is disabled' : 'Claude CLI is disabled');
    const detected = await cliTarget(target.kind, target.model);
    if (!detected)
      throw new Error(
        target.kind === 'codex' ? 'Codex CLI is unavailable' : 'Claude CLI is unavailable',
      );
    return detected;
  }

  function safeMetadata(target: ActiveTarget, ...values: string[]) {
    if ([target.target, ...values].some((value) => scrub(value, target) !== value))
      throw new Error('Worker metadata contains credential material');
  }

  function configuredTarget(
    input: string | undefined,
    settings: SubagentsConfig,
    previous?: PersistedWorker,
  ) {
    if (settings.lockDefaultTarget) return settings.defaultTarget;
    return input ?? previous?.target ?? settings.defaultTarget;
  }

  function configuredEffort(
    input: ReasoningEffort | undefined,
    settings: SubagentsConfig,
    previous?: PersistedWorker,
  ) {
    const effort = settings.lockDefaultTarget
      ? settings.defaultEffort
      : (input ?? previous?.reasoningEffort ?? settings.defaultEffort);
    if (!REASONING_EFFORTS.includes(effort)) throw new Error('Invalid reasoning effort');
    return effort;
  }

  async function listWorkers() {
    requireOpen();
    const { enabled, subagents } = config.get();
    const [codex, claude, safeProviders, wakeupStatus] = await Promise.all([
      detectCodexBackend(cli.codex),
      detectClaudeBackend(cli.claude),
      providers.list(),
      probeWakeupCapability(paths, enabled && subagents.enabled && subagents.nativeWakeup, wakeup),
    ]);
    const workers = readWorkers().sort((a, b) => b.createdAt - a.createdAt);
    return {
      config: {
        ...subagents,
        enabled: enabled && subagents.enabled,
        defaultTarget: scrub(subagents.defaultTarget),
      },
      wakeupStatus,
      backends: {
        codex: safeBackend(codex),
        claude: safeBackend(claude),
      },
      providers: safeProviders,
      active: workers.filter((worker) => !terminal(worker.status)).map(safeRecord),
      recent: workers
        .filter((worker) => terminal(worker.status))
        .slice(0, 40)
        .map(safeRecord),
    };
  }

  function safeBackend(backend: Awaited<ReturnType<typeof detectCodexBackend>>) {
    return {
      ...backend,
      command: backend.command ? scrub(backend.command) : null,
      version: backend.version ? scrub(backend.version) : null,
      defaultModel: backend.defaultModel ? scrub(backend.defaultModel) : null,
      models: backend.models.map((model) => scrub(model)),
    };
  }

  function ask(input: AskInput) {
    requireOpen();
    const settings = enabledConfig(config);
    const prompt = requirePrompt(input.prompt);
    const controller = new AbortController();
    const task = (async () => {
      const target = await selectTarget(configuredTarget(input.target, settings), settings);
      const cwd = resolve(defaultCwd, input.cwd ?? '.');
      safeMetadata(target, cwd);
      requireOpen();
      const timeoutMs = timeout(input.timeoutMs, MAX_ASK_MS) ?? 60_000;
      const effort = configuredEffort(input.reasoningEffort, settings);
      const common = { prompt, effort, timeoutMs, signal: controller.signal };
      const returnValue = { kind: target.kind, target: target.target };
      try {
        if (target.kind === 'direct-api') {
          const result = await askDirectApi({
            ...common,
            provider: target.provider,
            apiKey: target.apiKey,
            model: target.model,
            ...(options.fetch ? { fetch: options.fetch } : {}),
          });
          return {
            ...returnValue,
            text: scrub(result.text, target).slice(0, MAX_OUTPUT),
            usage: result.usage,
            durationMs: result.durationMs,
          };
        }
        const invoke = target.kind === 'codex' ? runCodexAsk : runClaudeAsk;
        const result = await invoke({
          ...target.cli,
          ...common,
          cwd,
          permissionCeiling: settings.permissionCeiling,
          ...(target.model ? { model: target.model } : {}),
        });
        return {
          ...returnValue,
          text: scrub(result.text, target).slice(0, MAX_OUTPUT),
          usage: result.usage,
          durationMs: result.durationMs,
        };
      } catch (error) {
        throw new Error(
          scrub(error instanceof Error ? error.message : 'Subagent ask failed', target).slice(
            0,
            1000,
          ),
        );
      }
    })().finally(() => {
      activeAsks.delete(controller);
      notifyIdle();
    });
    activeAsks.set(controller, task);
    return task;
  }

  function holdBatch(batchId: string) {
    batchHolds.set(batchId, (batchHolds.get(batchId) ?? 0) + 1);
    return () => {
      const count = batchHolds.get(batchId) ?? 0;
      if (count > 1) batchHolds.set(batchId, count - 1);
      else {
        batchHolds.delete(batchId);
        if (heldDispatches.delete(batchId) || armedBatches.has(batchId))
          queueBatchDispatch(batchId);
      }
    };
  }

  function queueBatchDispatch(batchId: string) {
    if (closed) return;
    if (batchHolds.has(batchId)) {
      heldDispatches.add(batchId);
      return;
    }
    const task = triggerBatch(batchId);
    pendingDispatch.add(task);
    void task.then(() => pendingDispatch.delete(task));
  }

  async function triggerBatch(batchId: string) {
    try {
      const { enabled, subagents } = config.get();
      if (!enabled || !subagents.enabled || !subagents.nativeWakeup) {
        if (armedBatches.has(batchId)) await suppressBatches(paths, [batchId]);
        armedBatches.delete(batchId);
        return;
      }
      const snapshots = readWorkers().flatMap((worker) => [worker, ...(worker.previousRuns ?? [])]);
      if (await triggerBatchWakeIfReady(paths, batchId, snapshots, wakeup))
        armedBatches.delete(batchId);
    } catch {
      // Worker result retrieval remains available when wakeup storage or transport fails.
    }
  }

  function readUntil(snapshot: () => PersistedWorker[], until: WaitMode, waitMs: number) {
    function satisfied(workers: readonly PersistedWorker[]) {
      return until === 'all'
        ? workers.every((worker) => terminal(worker.status))
        : workers.some((worker) => terminal(worker.status));
    }
    return (async () => {
      const end = Date.now() + waitMs;
      let workers = snapshot();
      while (!satisfied(workers) && !closed && Date.now() < end) {
        await new Promise<void>((done) => {
          const notify = () => {
            clearTimeout(timer);
            waitListeners.delete(notify);
            done();
          };
          const timer = setTimeout(notify, Math.min(250, Math.max(0, end - Date.now())));
          waitListeners.add(notify);
        });
        workers = snapshot();
      }
      return { workers, satisfied: satisfied(workers) };
    })();
  }

  async function ack(batchId: string, ownerId: string | null) {
    if (!ownerId) return;
    try {
      await markBatchAcked(paths, batchId, ownerId);
      if (armedBatches.get(batchId) === ownerId) armedBatches.delete(batchId);
    } catch {
      // A synchronous result is usable even if a stored wake cannot be acknowledged.
    }
  }

  async function tryArm(
    ownerId: string | null,
    allowed: boolean,
    batchId: string,
    workers: PersistedWorker[],
    until?: WaitMode,
  ): Promise<WakeupCapability> {
    if (!allowed) return pendingWake('Completion notification was disabled for this call');
    if (closed) return pendingWake('Worker manager is shutting down');
    function wakeEnabled() {
      const { enabled, subagents } = config.get();
      return enabled && subagents.enabled && subagents.nativeWakeup;
    }
    if (!wakeEnabled()) return pendingWake('Native wakeup is disabled');
    if (!ownerId) return pendingWake('Antigravity conversation ownership could not be verified');
    if (workers.some(({ wakeOwnerId }) => wakeOwnerId && wakeOwnerId !== ownerId))
      return pendingWake('The batch contains a worker from a different Antigravity conversation');
    try {
      const status = await probeWakeupCapability(paths, true, wakeup);
      if (!status.nativePushAvailable) return pendingWake('Agent API wakeup is unavailable');
      if (closed) return pendingWake('Worker manager is shutting down');
      if (!wakeEnabled()) return pendingWake('Native wakeup is disabled');
      if (
        await armBatchWake(paths, {
          batchId,
          ownerId,
          ...(until ? { until } : {}),
          members: workers,
        })
      ) {
        armedBatches.set(batchId, ownerId);
        return { wakeArmed: true, wakeMode: 'push' };
      }
      return pendingWake('This batch could not be armed for the verified conversation');
    } catch {
      return pendingWake('Wakeup state is unavailable');
    }
  }

  async function executeWorker(
    record: PersistedWorker & { timeoutMs: number },
    previous: PersistedWorker | undefined,
    target: ActiveTarget,
    prompt: string,
    input: RunWorkerInput,
    settings: SubagentsConfig,
    controller: AbortController,
  ): Promise<PersistedWorker> {
    const startedAt = Date.now();
    const { cwd, permission, reasoningEffort: effort, timeoutMs } = record;
    const idleTimeoutMs = timeout(input.idleTimeoutMs, MAX_BACKEND_MS);
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([controller.signal, deadline]);
    const common = {
      effort,
      cwd,
      permission,
      permissionCeiling: settings.permissionCeiling,
      signal,
    };
    const key = target.kind === 'direct-api' ? (target.apiKey ?? '') : '';
    const clean = (value: string) => scrub(value, target);
    let result: PersistedWorker = { ...record };
    let childPid: number | null = null;
    let lastActivityWrite: number | undefined;
    let pendingActivity: string | undefined;
    let pendingProgress:
      { currentPhase: string; progressEvents: WorkerProgressEvent[] } | undefined;
    const heartbeat = setInterval(updateHeartbeat, HEARTBEAT_MS);
    heartbeat.unref();

    function flushActivityWhenDue() {
      if (lastActivityWrite === undefined || Date.now() - lastActivityWrite >= ACTIVITY_INTERVAL_MS)
        updateHeartbeat();
    }

    function onProgress({ at, kind, summary, phase }: WorkerProgressUpdate) {
      if (signal.aborted) return;
      const safe = sanitizeWorkerProgressSummary(clean(summary));
      if (!safe) return;
      const currentPhase = sanitizeWorkerPhase(clean(phase ?? '')) || progressPhases[kind];
      const events = pendingProgress?.progressEvents ?? result.progressEvents ?? [];
      const last = events.at(-1);
      const duplicate = last?.kind === kind && last.summary === safe;
      if (duplicate && currentPhase === (pendingProgress?.currentPhase ?? result.currentPhase))
        return;
      pendingProgress = {
        currentPhase,
        progressEvents: duplicate
          ? events
          : [
              ...events.slice(-(MAX_WORKER_PROGRESS_EVENTS - 1)),
              {
                at: at !== undefined && Number.isSafeInteger(at) && at >= 0 ? at : Date.now(),
                kind,
                summary: safe,
              },
            ],
      };
      pendingActivity = safe;
      flushActivityWhenDue();
    }

    function updateHeartbeat() {
      if (signal.aborted) return;
      const now = Date.now();
      const canPublish =
        (pendingActivity !== undefined || pendingProgress !== undefined) &&
        (lastActivityWrite === undefined || now - lastActivityWrite >= ACTIVITY_INTERVAL_MS);
      try {
        const updated = saveWorker({
          ...result,
          childPid,
          heartbeatAt: now,
          ...(canPublish ? pendingProgress : undefined),
          ...(canPublish && pendingActivity ? { lastActivity: pendingActivity } : {}),
        });
        if (!updated) return;
        result = updated;
        if (terminal(updated.status)) {
          clearInterval(heartbeat);
          controller.abort();
        }
        if (canPublish) {
          lastActivityWrite = now;
          pendingActivity = undefined;
          pendingProgress = undefined;
        }
      } catch {
        // Keep the latest progress for the next heartbeat retry.
      }
    }
    function onUsage(usage: SubagentUsage) {
      if (signal.aborted || !isSubagentUsage(usage)) return;
      const firstReport = result.usage.totalTokens === 0;
      result.usage = usage;
      if (firstReport) updateHeartbeat();
    }

    const worker = { sessionId: record.sessionId, kind: record.kind };
    diagnostics.worker('worker_start', {
      ...worker,
      childPid,
      status: result.status,
      durationMs: 0,
      activeWorkers: activeWorkers.size + 1,
    });
    try {
      if (target.kind === 'direct-api') {
        const answer = await runDirectApiWorker({
          ...common,
          provider: target.provider,
          apiKey: key,
          onProgress,
          onUsage,
          model: target.model,
          prompt: contextPrompt(
            prompt,
            previous
              ? {
                  ...safeRecord(previous),
                  output: clean(previous.output),
                  touchedFiles: previous.touchedFiles.map(clean),
                }
              : null,
          ),
          timeoutMs,
          ...(input.maxSteps === undefined ? {} : { maxSteps: input.maxSteps }),
          ...(options.fetch ? { fetch: options.fetch } : {}),
        });
        result = {
          ...result,
          output: clean(answer.text).slice(0, MAX_OUTPUT),
          touchedFiles: answer.touchedFiles.map(clean),
          usage: answer.usage,
        };
      } else {
        const invoke = target.kind === 'codex' ? runCodexWorker : runClaudeWorker;
        const answer = await invoke({
          ...target.cli,
          ...common,
          prompt,
          timeoutMs,
          ...(idleTimeoutMs === undefined ? {} : { idleTimeoutMs }),
          ...(target.model ? { model: target.model } : {}),
          ...(record.nativeSessionId ? { sessionId: record.nativeSessionId } : {}),
          onSpawn(pid) {
            childPid = pid;
            const identity = captureWorkerChildIdentity(pid);
            if (identity) result.childIdentity = identity;
            updateHeartbeat();
            diagnostics.worker('worker_spawn', {
              ...worker,
              childPid,
              status: 'running',
              durationMs: Date.now() - startedAt,
              activeWorkers: activeWorkers.size,
            });
          },
          onProgress,
          onUsage,
          onActivity(summary) {
            if (signal.aborted || pendingProgress || result.progressEvents?.length) return;
            const safe = sanitizeWorkerActivity(clean(summary));
            if (!safe || safe === (pendingActivity ?? result.lastActivity)) return;
            pendingActivity = safe;
            flushActivityWhenDue();
          },
        });
        result = {
          ...result,
          output: clean(answer.text).slice(0, MAX_OUTPUT),
          usage: answer.usage.totalTokens >= result.usage.totalTokens ? answer.usage : result.usage,
          nativeSessionId:
            answer.sessionId && clean(answer.sessionId) === answer.sessionId
              ? answer.sessionId
              : record.nativeSessionId,
        };
      }
      signal.throwIfAborted();
      result.status = 'completed';
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Worker run failed';
      result.status = controller.signal.aborted
        ? 'aborted'
        : deadline.aborted || /\b(?:idle-)?timeout|timed out\b/.test(message)
          ? 'timeout'
          : 'failed';
      result.error = clean(message).slice(0, 1000);
      if (error instanceof CliRunError) {
        if (error.usage && error.usage.totalTokens >= result.usage.totalTokens)
          result.usage = error.usage;
        if (error.sessionId && clean(error.sessionId) === error.sessionId)
          result.nativeSessionId = error.sessionId;
      }
    } finally {
      clearInterval(heartbeat);
    }
    result.finishedAt = Date.now();
    result.durationMs = result.finishedAt - startedAt;
    if (pendingActivity) result.lastActivity = pendingActivity;
    if (pendingProgress) Object.assign(result, pendingProgress);
    const saved = await saveRequiredWorker(result);
    diagnostics.worker('worker_finish', {
      ...worker,
      childPid,
      status: saved.status,
      durationMs: saved.durationMs,
      activeWorkers: Math.max(0, activeWorkers.size - 1),
    });
    return saved;
  }

  function runWorker(input: RunWorkerInput) {
    requireOpen();
    let starting = !input.waitOnly;
    if (starting) startingWorkers++;
    function finishStarting() {
      if (!starting) return;
      starting = false;
      startingWorkers--;
      notifyIdle();
    }
    const task = run(input, finishStarting);
    pendingCalls.add(task);
    const complete = () => {
      pendingCalls.delete(task);
      finishStarting();
    };
    void task.then(complete, complete);
    return task;
  }

  async function run(
    input: RunWorkerInput,
    finishStarting: () => void,
  ): Promise<ManagedWorkerRecord & WakeupCapability> {
    const settings = enabledConfig(config);
    const { sessionId = randomUUID(), waitOnly, notifyOnComplete } = input;
    if (!isWakeupId(sessionId) || (input.batchId !== undefined && !isWakeupId(input.batchId)))
      throw new Error('Invalid worker session or batch identifier');
    if ([sessionId, input.batchId ?? ''].some((value) => scrub(value) !== value))
      throw new Error('Worker identifier contains credential material');
    if (waitOnly && !input.sessionId) throw new Error('waitOnly requires a worker sessionId');
    const previous = input.sessionId ? readWorker(sessionId) : null;
    if (input.sessionId && !previous) throw new Error('Unknown worker session');
    if (waitOnly && input.batchId && previous?.batchId !== input.batchId)
      throw new Error('Worker does not belong to the requested batch');

    const verifiedOwner =
      !waitOnly || settings.nativeWakeup
        ? resolveVerifiedWakeOwner(paths, { ...input, tool: 'aether_worker_run' }, wakeup).catch(
            () => null,
          )
        : Promise.resolve(null);
    const owner = settings.nativeWakeup ? verifiedOwner : Promise.resolve(null);
    const batchId = input.batchId ?? previous?.batchId ?? sessionId;
    const releaseBatch = holdBatch(batchId);
    try {
      let ownResult: PersistedWorker | undefined;
      if (!waitOnly) {
        const unlock = lockSession(join(paths.workersDir, sessionId + '.lock'));
        let started = false;
        try {
          const latest = input.sessionId ? readWorker(sessionId) : null;
          if (latest?.runId !== previous?.runId)
            throw new Error('Worker session changed; retry with its latest state');
          if (latest && !terminal(latest.status))
            throw new Error('Worker session is already running');
          if (latest && latest.kind !== 'direct-api' && !latest.nativeSessionId)
            throw new Error('Worker has no native CLI session to resume');
          const prompt = requirePrompt(
            input.prompt ?? (latest ? 'Continue the previous task.' : undefined),
          );
          const target = await selectTarget(
            configuredTarget(input.target, settings, latest ?? undefined),
            settings,
            latest ?? undefined,
          );
          const verified = await verifiedOwner;
          const conversationId =
            latest?.conversationId ??
            (isConversationId(verified) && scrub(verified, target) === verified
              ? verified
              : undefined);
          const wakeOwnerId = settings.nativeWakeup ? verified : null;
          requireOpen();
          const cwd = resolve(defaultCwd, input.cwd ?? latest?.cwd ?? '.');
          safeMetadata(target, cwd, sessionId, batchId);
          const permission = clampPermission(
            input.permission ?? (latest?.permission === 'read-only' ? 'read-only' : undefined),
            settings.permissionCeiling,
            target.kind,
          );
          const effort = configuredEffort(input.reasoningEffort, settings, latest ?? undefined);
          const timeoutMs = timeout(input.timeoutMs, MAX_BACKEND_MS) ?? DEFAULT_WORKER_TIMEOUT_MS;
          timeout(input.idleTimeoutMs, MAX_BACKEND_MS);
          if (
            input.maxSteps !== undefined &&
            (!Number.isInteger(input.maxSteps) || input.maxSteps < 1 || input.maxSteps > 50)
          )
            throw new Error('Invalid worker step limit');
          const role =
            input.role === undefined
              ? latest?.role
              : scrub(input.role, target)
                  .replace(/[\p{Cc}\p{Cf}]/gu, '')
                  .trim()
                  .slice(0, 64);
          const createdAt = Date.now();
          const record: PersistedWorker & { timeoutMs: number } = {
            id: sessionId,
            sessionId,
            runId: randomUUID(),
            batchId,
            kind: target.kind,
            target: target.target,
            status: 'running',
            pid: process.pid,
            ownerPid: process.pid,
            childPid: null,
            heartbeatAt: createdAt,
            timeoutMs,
            nativeSessionId: latest?.nativeSessionId ?? null,
            reasoningEffort: effort,
            ...(wakeOwnerId ? { wakeOwnerId } : {}),
            ...(conversationId ? { conversationId } : {}),
            ...(latest ? { previousRuns: recentRuns(latest) } : {}),
            permission,
            cwd,
            ...(role ? { role } : {}),
            createdAt,
            finishedAt: null,
            output: '',
            error: null,
            touchedFiles: [],
            usage: emptyUsage(),
            durationMs: 0,
          };
          ownResult = await saveRequiredWorker(record);
          const controller = new AbortController();
          if (closed) controller.abort();
          const task = executeWorker(
            record,
            latest ?? undefined,
            target,
            prompt,
            input,
            settings,
            controller,
          )
            .then((result) => {
              ownResult = result;
              return result;
            })
            .finally(() => {
              activeWorkers.delete(sessionId);
              unlock();
              for (const waitingBatch of findArmedBatchesForSession(paths, sessionId, record.runId))
                queueBatchDispatch(waitingBatch);
              notifyIdle();
            });
          activeWorkers.set(sessionId, { controller, task });
          finishStarting();
          void task.catch(() => undefined);
          started = true;
        } finally {
          if (!started) unlock();
        }
      }

      const snapshot = () => {
        const current = readWorker(sessionId);
        if (ownResult && current?.runId !== ownResult.runId) return [ownResult];
        if (!current) throw new Error('Unknown worker session');
        return [current];
      };
      const { workers } = await readUntil(
        snapshot,
        'all',
        input.async ? 0 : safeWait(input.waitMs),
      );
      let worker = workers[0];
      if (!worker) throw new Error('Unknown worker session');
      const ownerId = await owner;
      const batchSnapshot = () => recordsByBatch(batchId);
      let capability: WakeupCapability;
      if (terminal(worker.status)) {
        if (batchSnapshot().every(({ status }) => terminal(status))) await ack(batchId, ownerId);
        capability = pendingWake('Worker already finished');
      } else {
        capability = await tryArm(ownerId, notifyOnComplete !== false, batchId, batchSnapshot());
        worker = snapshot()[0] ?? worker;
        if (terminal(worker.status) && batchSnapshot().every(({ status }) => terminal(status))) {
          await ack(batchId, ownerId);
          capability = pendingWake('Worker already finished');
        }
      }
      return { ...safeRecord(worker), ...capability };
    } finally {
      releaseBatch();
    }
  }

  function waitWorkers(input: WaitWorkersInput = {}): Promise<WaitResult> {
    requireOpen();
    const task = wait(input);
    pendingCalls.add(task);
    void task.then(
      () => pendingCalls.delete(task),
      () => pendingCalls.delete(task),
    );
    return task;
  }

  async function wait(input: WaitWorkersInput): Promise<WaitResult> {
    const settings = enabledConfig(config);
    if ((input.sessionIds?.length ?? 0) > MAX_WAIT_MEMBERS)
      throw new Error('Too many worker sessions in one wait');
    const sessionIds = [...new Set(input.sessionIds ?? [])];
    if ((!input.batchId && !sessionIds.length) || sessionIds.some((id) => !isWakeupId(id)))
      throw new Error('Provide a batchId or at least one valid worker sessionId');
    if (input.batchId !== undefined && !isWakeupId(input.batchId))
      throw new Error('Invalid batch identifier');
    const requested = recordsBySession(sessionIds);
    const implicit = requested[0]?.batchId;
    const ownsEntireBatch =
      implicit &&
      requested.every(({ batchId }) => batchId === implicit) &&
      recordsByBatch(implicit).length === requested.length;
    const batchId = input.batchId ?? (ownsEntireBatch ? implicit : waitBatchId(sessionIds));
    const snapshot = () => (input.batchId ? recordsByBatch(batchId) : recordsBySession(sessionIds));
    if (input.batchId && requested.some((worker) => worker.batchId !== input.batchId))
      throw new Error('Worker does not belong to the requested batch');
    if (!snapshot().length) throw new Error('Unknown worker batch');
    const until = input.until ?? 'all';
    if (until !== 'any' && until !== 'all') throw new Error('Invalid batch wait condition');
    const owner = settings.nativeWakeup
      ? resolveVerifiedWakeOwner(paths, { ...input, tool: 'aether_wait_workers' }, wakeup).catch(
          () => null,
        )
      : Promise.resolve(null);
    const releaseBatch = holdBatch(batchId);
    try {
      let outcome = await readUntil(snapshot, until, safeWait(input.waitMs));
      const ownerId = await owner;
      let capability = pendingWake('Requested workers already reached the wait condition');
      if (!outcome.satisfied) {
        capability = await tryArm(
          ownerId,
          input.notifyOnComplete !== false,
          batchId,
          outcome.workers,
          until,
        );
        outcome = await readUntil(snapshot, until, 0);
      }
      if (outcome.satisfied) {
        await ack(batchId, ownerId);
        capability = pendingWake('Requested workers already reached the wait condition');
      }
      return {
        ...capability,
        batchId,
        until,
        satisfied: outcome.satisfied,
        workers: outcome.workers.map(safeRecord),
        pendingIds: outcome.workers
          .filter(({ status }) => !terminal(status))
          .map(({ sessionId }) => sessionId),
      };
    } finally {
      releaseBatch();
    }
  }

  function shutdown(): Promise<void> {
    if (stopping) return stopping;
    closed = true;
    config.close();
    for (const notify of waitListeners) notify();
    for (const { controller } of activeWorkers.values()) controller.abort();
    for (const controller of activeAsks.keys()) controller.abort();
    stopping = (async () => {
      await suppressBatches(paths, [...armedBatches.keys()]).catch(() => undefined);
      await Promise.allSettled([
        ...pendingCalls,
        ...pendingDispatch,
        ...activeAsks.values(),
        ...[...activeWorkers.values()].map(({ task }) => task),
      ]);
      await suppressBatches(paths, [...armedBatches.keys()]).catch(() => undefined);
      armedBatches.clear();
      await diagnostics.flush();
    })();
    return stopping;
  }

  return {
    listWorkers,
    cancelWorker,
    ask,
    runWorker,
    waitWorkers,
    shutdown,
    activeCount,
    onIdle(listener: () => void) {
      idleListeners.add(listener);
      return () => idleListeners.delete(listener);
    },
  };
}

export type WorkerManager = ReturnType<typeof createWorkerManager>;
