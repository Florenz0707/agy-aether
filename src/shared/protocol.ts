import { isSemVer, isStableReleaseTag } from './semver.ts';
import { evaluateHostCompatibility, VERIFIED_HOST_RANGE, type HostVersionInfo } from './compat.ts';
import {
  CONVERSATION_QUERY_LIMIT,
  CONVERSATION_SEARCH_AFTER,
  CONVERSATION_SEARCH_ANCHOR,
  CONVERSATION_SEARCH_BEFORE,
  CONVERSATION_SEARCH_LIMIT,
  CONVERSATION_TURN_SUMMARY_LIMIT,
  type ConversationSearchHit,
  type ConversationSearchInput,
} from './conversation-search.ts';
import {
  isApiKey,
  isSubagentUsage,
  isWorkerProgressEvent,
  isWorkerProgressText,
  MAX_WORKER_PHASE,
  MAX_WORKER_PROGRESS_EVENTS,
  MAX_WORKER_SUMMARIES,
  isProviderMetadata,
  isSafeModel,
  isSafeProviderId,
  REASONING_EFFORTS,
  SUBAGENT_PERMISSIONS,
  type CliBackendStatus,
  type DirectApiProvider,
  type ProviderTestResult,
  type SaveDirectApiProviderInput,
  type SubagentBackendsSnapshot,
  type WakeupStatus,
  type WorkerSummary,
} from './subagents.ts';
import { isMascotPacksSnapshot, type MascotPacksSnapshot } from './mascot-pack.ts';
import { sanitizeConfig, type AetherConfig } from './config.ts';
import {
  isConversationId,
  isSafePartitionKey,
  normalizeHexColor,
  type ContextCategory,
  type ProjectPartition,
  type ProjectPartitionsState,
  type QuotaBucket,
  type QuotaGroup,
  type QuotaSnapshot,
  type TelemetrySnapshot,
  type TurnMetrics,
  type TurnAnomalyDetail,
  type TurnToolCall,
} from './telemetry.ts';

export const VERSION = '0.5.0';
export const BINDING = '__aetherBridge';

type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

export type ConfigPatch = DeepPartial<Omit<AetherConfig, 'configVersion'>>;

export interface Asset<T> {
  path: string;
  bytes: number;
  status: 'ready' | 'missing' | 'invalid' | 'tooLarge' | 'unreadable' | 'symlink';
  content: T;
}
export interface Assets {
  dataDir: string;
  customCss: Asset<string>;
  customI18n: Asset<Record<string, string>>;
}
export interface AssetAction {
  target: keyof Assets | 'mascotsDir';
  action: 'open' | 'reveal';
}
export interface LauncherStatus {
  supported: boolean;
  path: string;
  installed: boolean;
}
export interface RuntimeStatus {
  version: string;
  bundleHash: string;
  connected: boolean;
  circuitOpen: boolean;
  mode: 'dev' | 'installed';
  hostVersion: HostVersionInfo;
}

const updaterPhases = [
  'idle',
  'checking',
  'available',
  'up-to-date',
  'downloading',
  'verifying',
  'extracting',
  'installing',
  'restarting',
  'error',
] as const;
export type UpdaterPhase = (typeof updaterPhases)[number];

export interface UpdateReleaseInfo {
  tag: string;
  version: string;
  publishedAt: string | null;
  releaseUrl: string;
  notes: string;
  assetName: string;
  assetUrl: string;
  checksumUrl: string;
  assetSize: number | null;
}

export interface UpdaterProgress {
  phase: UpdaterPhase;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  message: string;
}

export interface UpdaterStatus {
  currentVersion: string;
  mode: 'dev' | 'installed';
  phase: UpdaterPhase;
  lastCheckedAt: number | null;
  available: UpdateReleaseInfo | null;
  progress: UpdaterProgress | null;
  error: string | null;
  rollbackNotice: string | null;
}

export interface BranchTurnInfo {
  turnNumber: number;
  stepIndex: number;
}

export interface BranchStepResolution extends BranchTurnInfo {
  conversationId: string;
  totalTurns: number;
  turns: BranchTurnInfo[];
}

export interface ForkSessionResult {
  conversationId: string;
  projectId: string | null;
  forkedAtStepIndex: number;
  promotedViaSideQuestion: boolean;
  title: string | null;
}

export interface WorkspaceEditor {
  id: 'default' | 'vscode' | 'cursor' | 'zed' | 'antigravity';
  label: string;
  command: string;
  supportsLine: boolean;
}

export interface OpenFileInput {
  path: string;
  editor?: WorkspaceEditor['id'] | 'reveal';
  line?: number;
  column?: number;
}

export interface ExportMarkdownInput {
  conversationId: string;
  title?: string;
  includeTools?: boolean;
}

export interface ExportMarkdownResult {
  path: string;
  bytes: number;
  turns: number;
}

export interface DraftEntry {
  key: string;
  text: string;
  updatedAt: number;
  reverted?: boolean;
}

export interface MentionSuggestion {
  kind: 'slash' | 'mention';
  value: string;
  label: string;
  detail?: string;
  source?: 'workspace' | 'plugin' | 'global' | 'builtin';
}

export interface MentionSuggestInput {
  kind: MentionSuggestion['kind'];
  query: string;
  workspacePath?: string | null;
  conversationId?: string | null;
}

export const DRAFT_MAX_BYTES = 256 * 1024;

export function isDraftKey(key: unknown): key is string {
  if (typeof key !== 'string' || key.length > 256 || key.trim() !== key || key.includes('..'))
    return false;
  const match = /^(?:composer:(?:new:)?([A-Za-z0-9_.-]+)|edit:([A-Za-z0-9_.-]+):(\d+))$/.exec(key);
  return (
    !!match &&
    (match[1] ?? match[2]) !== '.' &&
    (match[3] === undefined || Number.isSafeInteger(Number(match[3])))
  );
}

function isDraftPrefix(prefix: unknown): prefix is string {
  if (isDraftKey(prefix)) return true;
  return (
    typeof prefix === 'string' &&
    (prefix === 'composer:' ||
      prefix === 'composer:new:' ||
      prefix === 'edit:' ||
      (prefix.startsWith('edit:') &&
        isDraftKey(prefix.endsWith(':') ? prefix + '0' : prefix + ':0')))
  );
}

export function isDraftText(text: unknown): text is string {
  if (typeof text !== 'string' || text.length > DRAFT_MAX_BYTES) return false;
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes > DRAFT_MAX_BYTES) return false;
  }
  return true;
}

export interface GitStatusSnapshot {
  repoRoot: string;
  repoName: string;
  branch: string;
  detached: boolean;
  commitShort: string;
  staged: number;
  unstaged: number;
  untracked: number;
  dirtyCount: number;
  added: number;
  modified: number;
  deleted: number;
  ahead: number;
  behind: number;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
  worktreePath: string | null;
  isOtherWorktree: boolean;
  added?: number;
  modified?: number;
  deleted?: number;
  dirtyCount?: number;
}

export interface GitCheckoutResult {
  branch: string;
  status: GitStatusSnapshot;
}

export function isSafeGitBranchName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    value !== 'HEAD' &&
    value !== '@' &&
    !value.startsWith('-') &&
    !/[\p{Cc}\s~^:\\?*[]/u.test(value) &&
    !value.includes('..') &&
    !value.includes('@{') &&
    !value.endsWith('.') &&
    value.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'))
  );
}

export interface RpcResults {
  'mentions:suggest': { items: MentionSuggestion[] };
  'drafts:get': DraftEntry | null;
  'drafts:list': DraftEntry[];
  'drafts:save': DraftEntry | null;
  'drafts:delete': { deleted: boolean };
  'drafts:clear': { cleared: number };
  'config:get': AetherConfig;
  'config:patch': AetherConfig;
  'config:reset': AetherConfig;
  'assets:get': Assets;
  'mascots:get': MascotPacksSnapshot;
  'assets:open': null;
  'fonts:listSystem': string[];
  'launcher:status': LauncherStatus;
  'launcher:create': LauncherStatus;
  'launcher:remove': LauncherStatus;
  'runtime:status': RuntimeStatus;
  'updater:status': UpdaterStatus;
  'updater:check': UpdaterStatus;
  'updater:install': UpdaterStatus;
  'runtime:reloadRenderer': { reloaded: number; bundleHash: string };
  'runtime:restartSidecar': { restarting: boolean };
  'telemetry:get': TelemetrySnapshot | null;
  'telemetry:setActive': TelemetrySnapshot | null;
  'branch:resolveStep': BranchStepResolution | null;
  'git:status': GitStatusSnapshot | null;
  'git:listBranches': { branches: GitBranchInfo[] };
  'git:checkout': GitCheckoutResult;
  'workspace:detectEditors': WorkspaceEditor[];
  'workspace:openFile': { opened: true };
  'conversation:exportMarkdown': ExportMarkdownResult;
  'conversation:search': { hits: ConversationSearchHit[] };
  'conversation:turnSummaries': { summaries: string[] };
  'quota:get': QuotaSnapshot;
  'quota:refresh': QuotaSnapshot;
  'quota:report': QuotaSnapshot;
  'partitions:get': ProjectPartitionsState;
  'partitions:save': ProjectPartitionsState;
  'subagents:listProviders': DirectApiProvider[];
  'subagents:saveProvider': DirectApiProvider;
  'subagents:deleteProvider': DirectApiProvider[];
  'subagents:testProvider': ProviderTestResult;
  'subagents:detectBackends': SubagentBackendsSnapshot;
  'subagents:wakeupStatus': WakeupStatus;
  'subagents:listWorkers': WorkerSummary[];
  'subagents:cancelWorker': WorkerSummary | null;
}

type Params = {
  'mentions:suggest': MentionSuggestInput;
  'drafts:get': { key: string };
  'drafts:list': { prefix?: string };
  'drafts:save': Omit<DraftEntry, 'updatedAt'>;
  'drafts:delete': { key: string };
  'config:patch': ConfigPatch;
  'assets:open': AssetAction;
  'telemetry:setActive': { conversationId: string | null };
  'branch:resolveStep': { conversationId: string; turnNumber?: number };
  'updater:check': { force?: boolean };
  'updater:install': { tag?: string };
  'git:status': { workspacePath: string; force?: boolean };
  'git:listBranches': { workspacePath: string };
  'git:checkout': { workspacePath: string; branch: string };
  'workspace:openFile': OpenFileInput;
  'conversation:exportMarkdown': ExportMarkdownInput;
  'conversation:search': ConversationSearchInput;
  'conversation:turnSummaries': { conversationId: string };
  'quota:report': QuotaSnapshot;
  'partitions:save': ProjectPartitionsState;
  'subagents:saveProvider': SaveDirectApiProviderInput;
  'subagents:deleteProvider': { id: string };
  'subagents:testProvider': { id: string; model?: string };
  'subagents:cancelWorker': { sessionId: string };
};
type Method = keyof RpcResults;
type Id = string | number;
export type RpcRequest = {
  [M in Method]: { id: Id; method: M } & (M extends keyof Params
    ? { params: Params[M] }
    : { params?: never });
}[Method];
export type RpcResponse<M extends Method = Method> = { id: Id } & (
  { ok: true; result: RpcResults[M] } | { ok: false; error: string }
);
export type PushEvent =
  | { event: 'config:updated'; data: AetherConfig }
  | { event: 'assets:cssUpdated'; data: Assets['customCss'] }
  | { event: 'assets:mascotsUpdated'; data: MascotPacksSnapshot }
  | { event: 'assets:i18nUpdated'; data: Assets['customI18n'] }
  | { event: 'telemetry:updated'; data: TelemetrySnapshot | null }
  | { event: 'quota:updated'; data: QuotaSnapshot }
  | { event: 'partitions:updated'; data: ProjectPartitionsState }
  | { event: 'subagents:workersUpdated'; data: WorkerSummary[] }
  | {
      event: 'runtime:notice';
      data: { tone: 'info' | 'warning' | 'error' | 'success'; message: string };
    }
  | { event: 'updater:progress'; data: UpdaterStatus }
  | { event: 'runtime:teardown' };
export type Downstream = RpcResponse | PushEvent;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

type Check = (value: unknown) => boolean;

function fields<T>(value: unknown, validators: { [K in keyof T]: Check }): value is T {
  if (!isRecord(value)) return false;
  const entries = Object.entries<Check>(validators);
  return (
    Object.keys(value).length === entries.length &&
    entries.every(([key, validate]) => Object.hasOwn(value, key) && validate(value[key]))
  );
}

function arrayOf<T>(value: unknown, validate: (entry: unknown) => entry is T): value is T[] {
  if (!Array.isArray(value)) return false;
  for (const entry of value) if (!validate(entry)) return false;
  return true;
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isMentionKind = (value: unknown) => value === 'slash' || value === 'mention';

export function isMentionSuggestInput(value: unknown): value is MentionSuggestInput {
  return (
    isRecord(value) &&
    fields<MentionSuggestInput>(value, {
      kind: isMentionKind,
      query: (query) => isString(query) && query.length <= 256,
      ...(Object.hasOwn(value, 'workspacePath')
        ? {
            workspacePath: (path) =>
              path === null || (isString(path) && path.length <= 4096 && !path.includes('\0')),
          }
        : {}),
      ...(Object.hasOwn(value, 'conversationId')
        ? { conversationId: (id) => id === null || isConversationId(id) }
        : {}),
    })
  );
}

function isMentionSuggestion(value: unknown): value is MentionSuggestion {
  return (
    isRecord(value) &&
    fields<MentionSuggestion>(value, {
      kind: isMentionKind,
      value: (item) =>
        isString(item) && item.length > 0 && item.length <= 4096 && !/[\r\n\0]/.test(item),
      label: (label) => isString(label) && label.length > 0 && label.length <= 4097,
      ...(Object.hasOwn(value, 'detail')
        ? { detail: (detail) => isString(detail) && detail.length <= 4096 }
        : {}),
      ...(Object.hasOwn(value, 'source')
        ? {
            source: (source) =>
              isString(source) && ['workspace', 'plugin', 'global', 'builtin'].includes(source),
          }
        : {}),
    })
  );
}
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isId = (value: unknown): value is Id =>
  (isString(value) && value.length > 0) ||
  (typeof value === 'number' && Number.isSafeInteger(value));
const providerFields = ['id', 'name', 'protocol', 'baseUrl', 'models', 'defaultModel', 'enabled'];
function isProvider(value: unknown): value is DirectApiProvider {
  if (!isRecord(value)) return false;
  const { hasApiKey } = value;
  return (
    typeof hasApiKey === 'boolean' &&
    isProviderMetadata(value) &&
    Object.keys(value).length === providerFields.length + 1 &&
    Object.keys(value).every((key) => key === 'hasApiKey' || providerFields.includes(key))
  );
}

function isProviderInput(value: unknown): value is SaveDirectApiProviderInput {
  if (!isRecord(value)) return false;
  const { apiKey, clearApiKey } = value;
  return (
    isProviderMetadata(value) &&
    Object.keys(value).every(
      (key) =>
        providerFields.includes(key) ||
        (key === 'apiKey' && isApiKey(apiKey)) ||
        (key === 'clearApiKey' && isBoolean(clearApiKey)),
    ) &&
    !(clearApiKey === true && isString(apiKey) && apiKey.trim())
  );
}

function isProviderList(value: unknown): value is DirectApiProvider[] {
  return (
    arrayOf(value, isProvider) &&
    new Set(value.map((provider) => provider.id)).size === value.length
  );
}

function isCli(value: unknown, kind: CliBackendStatus['kind']): value is CliBackendStatus {
  return (
    fields<CliBackendStatus>(value, {
      kind: (entry) => entry === kind,
      available: isBoolean,
      command: (entry) => entry === null || (isString(entry) && entry.length > 0),
      version: (entry) => entry === null || (isString(entry) && entry.length > 0),
      defaultModel: (entry) => entry === null || isSafeModel(entry),
      models: (entry) => arrayOf(entry, isSafeModel),
    }) && (value.available ? !!value.command && !!value.version : value.version === null)
  );
}

const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const count = (value: unknown): value is number =>
  nonnegative(value) && Number.isSafeInteger(value);
const positiveCount = (value: unknown): value is number => count(value) && value > 0;

export function isHttpsUrl(value: unknown): value is string {
  if (!isString(value)) return false;
  const url = URL.parse(value);
  return url?.protocol === 'https:' && url.username === '' && url.password === '';
}

export function isUpdateReleaseInfo(value: unknown): value is UpdateReleaseInfo {
  return (
    fields<UpdateReleaseInfo>(value, {
      tag: isStableReleaseTag,
      version: isSemVer,
      publishedAt: (entry) =>
        entry === null || (isString(entry) && Number.isFinite(Date.parse(entry))),
      releaseUrl: isHttpsUrl,
      notes: isString,
      assetName: isString,
      assetUrl: isHttpsUrl,
      checksumUrl: isHttpsUrl,
      assetSize: (entry) => entry === null || count(entry),
    }) &&
    value.tag === `v${value.version}` &&
    (value.assetName === `agy-aether-${value.tag}.tar.gz` ||
      value.assetName === `agy-aether-${value.tag}.zip`)
  );
}

function isUpdaterPhase(value: unknown) {
  return updaterPhases.some((phase) => phase === value);
}

function isUpdaterStatus(value: unknown): value is UpdaterStatus {
  return (
    fields<UpdaterStatus>(value, {
      currentVersion: isSemVer,
      mode: (entry) => entry === 'dev' || entry === 'installed',
      phase: isUpdaterPhase,
      lastCheckedAt: (entry) => entry === null || count(entry),
      available: (entry) => entry === null || isUpdateReleaseInfo(entry),
      progress: (entry) =>
        entry === null ||
        fields<UpdaterProgress>(entry, {
          phase: isUpdaterPhase,
          downloadedBytes: count,
          totalBytes: (bytes) => bytes === null || count(bytes),
          percent: (percent) => percent === null || (nonnegative(percent) && percent <= 100),
          message: isString,
        }),
      error: (entry) => entry === null || isString(entry),
      rollbackNotice: (entry) => entry === null || isString(entry),
    }) &&
    (value.progress === null || value.progress.phase === value.phase)
  );
}

type WorkerSummaryRequired = Pick<
  WorkerSummary,
  'id' | 'kind' | 'target' | 'status' | 'permission' | 'createdAt' | 'finishedAt'
>;

function isWorkerSummary(value: unknown): value is WorkerSummary {
  if (!isRecord(value)) return false;
  const {
    runId,
    batchId,
    role,
    heartbeatAt,
    lastActivity,
    timeoutMs,
    elapsedMs,
    alive,
    conversationId,
    currentPhase,
    progressEvents,
    reasoningEffort,
    usage,
    ...base
  } = value;
  return (
    fields<WorkerSummaryRequired>(base, {
      id: isConversationId,
      kind: (entry) => entry === 'codex' || entry === 'claude' || entry === 'direct-api',
      target: isString,
      status: (entry) =>
        entry === 'queued' ||
        entry === 'running' ||
        entry === 'completed' ||
        entry === 'failed' ||
        entry === 'aborted' ||
        entry === 'timeout',
      permission: (entry) => SUBAGENT_PERMISSIONS.some((permission) => entry === permission),
      createdAt: count,
      finishedAt: (entry) => entry === null || count(entry),
    }) &&
    (!Object.hasOwn(value, 'runId') || isConversationId(runId)) &&
    (!Object.hasOwn(value, 'batchId') || isConversationId(batchId)) &&
    (!Object.hasOwn(value, 'role') || isString(role)) &&
    (!Object.hasOwn(value, 'heartbeatAt') || count(heartbeatAt)) &&
    (!Object.hasOwn(value, 'lastActivity') ||
      (isString(lastActivity) &&
        lastActivity.length > 0 &&
        lastActivity.length <= 160 &&
        !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(lastActivity))) &&
    (!Object.hasOwn(value, 'timeoutMs') || positiveCount(timeoutMs)) &&
    (!Object.hasOwn(value, 'elapsedMs') || count(elapsedMs)) &&
    (!Object.hasOwn(value, 'alive') || isBoolean(alive)) &&
    (!Object.hasOwn(value, 'conversationId') || isConversationId(conversationId)) &&
    (!Object.hasOwn(value, 'reasoningEffort') ||
      REASONING_EFFORTS.some((effort) => effort === reasoningEffort)) &&
    (!Object.hasOwn(value, 'usage') || isSubagentUsage(usage)) &&
    (!Object.hasOwn(value, 'currentPhase') ||
      isWorkerProgressText(currentPhase, MAX_WORKER_PHASE)) &&
    (!Object.hasOwn(value, 'progressEvents') ||
      (Array.isArray(progressEvents) &&
        progressEvents.length <= MAX_WORKER_PROGRESS_EVENTS &&
        progressEvents.every((event) => isWorkerProgressEvent(event))))
  );
}

function isWorkerList(value: unknown): value is WorkerSummary[] {
  return (
    arrayOf(value, isWorkerSummary) &&
    value.length <= MAX_WORKER_SUMMARIES &&
    new Set(value.map(({ id }) => id)).size === value.length
  );
}

const editorIds = ['default', 'vscode', 'cursor', 'zed', 'antigravity'];
const isEditorId = (value: unknown) => isString(value) && editorIds.includes(value);
const isPath = (value: unknown): value is string =>
  isString(value) && value.length <= 4096 && !!value.trim() && !/\p{Cc}/u.test(value);

export function isOpenFileInput(value: unknown): value is OpenFileInput {
  return (
    isRecord(value) &&
    Object.hasOwn(value, 'path') &&
    Object.entries(value).every(([key, entry]) => {
      switch (key) {
        case 'path':
          return isPath(entry);
        case 'editor':
          return entry === 'reveal' || isEditorId(entry);
        case 'line':
        case 'column':
          return positiveCount(entry);
        default:
          return false;
      }
    })
  );
}

export function isExportMarkdownInput(value: unknown): value is ExportMarkdownInput {
  return (
    isRecord(value) &&
    Object.hasOwn(value, 'conversationId') &&
    isConversationId(value.conversationId) &&
    Object.entries(value).every(
      ([key, entry]) =>
        key === 'conversationId' ||
        (key === 'title' && isString(entry) && !/\p{Cc}/u.test(entry)) ||
        (key === 'includeTools' && isBoolean(entry)),
    )
  );
}

export function isConversationSearchInput(value: unknown): value is ConversationSearchInput {
  return fields<ConversationSearchInput>(value, {
    conversationId: isConversationId,
    query: (entry) =>
      isString(entry) &&
      entry.length <= CONVERSATION_QUERY_LIMIT &&
      !!entry.trim() &&
      !/\0/.test(entry),
    scope: (entry) => entry === 'all' || entry === 'user' || entry === 'assistant',
  });
}

export function isTurnSummariesInput(
  value: unknown,
): value is Params['conversation:turnSummaries'] {
  return fields<Params['conversation:turnSummaries']>(value, { conversationId: isConversationId });
}

function isConversationSearchHit(value: unknown): value is ConversationSearchHit {
  return fields<ConversationSearchHit>(value, {
    turn: positiveCount,
    role: (entry) => entry === '用户' || entry === 'AI',
    before: (entry) => isString(entry) && entry.length <= CONVERSATION_SEARCH_BEFORE + 1,
    match: (entry) => isString(entry) && !!entry.trim() && entry.length <= CONVERSATION_QUERY_LIMIT,
    after: (entry) => isString(entry) && entry.length <= CONVERSATION_SEARCH_AFTER + 1,
    anchorText: (entry) =>
      isString(entry) && !!entry.trim() && entry.length <= CONVERSATION_SEARCH_ANCHOR,
  });
}

function isWorkspaceEditor(value: unknown): value is WorkspaceEditor {
  return fields<WorkspaceEditor>(value, {
    id: isEditorId,
    label: isPath,
    command: isPath,
    supportsLine: isBoolean,
  });
}
const fraction = (value: unknown) => nonnegative(value) && value <= 1;
const timestamp = (value: unknown) => value === null || count(value);
const measurement = (value: unknown) => value === null || nonnegative(value);

function isBranchTurn(value: unknown): value is BranchTurnInfo {
  return fields<BranchTurnInfo>(value, { turnNumber: positiveCount, stepIndex: count });
}

function isBranchResolution(value: unknown): value is BranchStepResolution | null {
  if (value === null) return true;
  if (
    !fields<BranchStepResolution>(value, {
      conversationId: isConversationId,
      turnNumber: positiveCount,
      stepIndex: count,
      totalTurns: positiveCount,
      turns: (entry) => arrayOf(entry, isBranchTurn),
    })
  )
    return false;
  return (
    value.totalTurns === value.turns.length &&
    value.turns[value.turnNumber - 1]?.stepIndex === value.stepIndex &&
    value.turns.every(
      (turn, index) =>
        turn.turnNumber === index + 1 && turn.stepIndex > (value.turns[index - 1]?.stepIndex ?? -1),
    )
  );
}

export function isForkSessionResult(value: unknown): value is ForkSessionResult {
  return fields<ForkSessionResult>(value, {
    conversationId: isConversationId,
    projectId: (entry) => entry === null || (isString(entry) && entry.length > 0),
    forkedAtStepIndex: count,
    promotedViaSideQuestion: isBoolean,
    title: (entry) => entry === null || isString(entry),
  });
}

function isQuotaBucket(value: unknown): value is QuotaBucket {
  return fields<QuotaBucket>(value, {
    window: (entry) => entry === '5h' || entry === 'weekly',
    remainingFraction: fraction,
    resetAt: timestamp,
  });
}

function isQuotaGroup(value: unknown): value is QuotaGroup {
  return (
    fields<QuotaGroup>(value, {
      id: (entry) => isString(entry) && entry.trim().length > 0,
      label: (entry) => isString(entry) && entry.trim().length > 0,
      buckets: (entry) => arrayOf(entry, isQuotaBucket),
    }) &&
    value.buckets.length > 0 &&
    value.buckets.length === new Set(value.buckets.map((bucket) => bucket.window)).size
  );
}

export function isQuotaSnapshot(value: unknown): value is QuotaSnapshot {
  return (
    fields<QuotaSnapshot>(value, {
      groups: (entry) => arrayOf(entry, isQuotaGroup),
      updatedAt: timestamp,
      stale: isBoolean,
      offline: isBoolean,
    }) && value.groups.length === new Set(value.groups.map((group) => group.id)).size
  );
}

function isReportedQuota(value: unknown): value is QuotaSnapshot {
  return isQuotaSnapshot(value) && value.groups.length > 0;
}

function isContextCategory(value: unknown): value is ContextCategory {
  return fields<ContextCategory>(value, {
    kind: (entry) =>
      entry === 'system' || entry === 'tools' || entry === 'history' || entry === 'current',
    tokens: count,
  });
}

const tokenFields = {
  inputTokens: count,
  cacheReadTokens: count,
  outputTokens: count,
  totalTokens: count,
  cacheHitRate: fraction,
};

function isTurnToolCall(value: unknown): value is TurnToolCall {
  return fields<TurnToolCall>(value, {
    name: (entry) => isString(entry) && entry.trim().length > 0,
    status: (entry) => entry === 'done' || entry === 'error' || entry === 'running',
    durationMs: measurement,
    summary: (entry) => entry === null || (isString(entry) && entry.length <= 120),
  });
}

const anomalyDetailFields = {
  prevCacheHitRate: fraction,
  gapMs: nonnegative,
  prevContextTokens: count,
  afterContextTokens: count,
  manualCompaction: isBoolean,
} satisfies Record<keyof TurnAnomalyDetail, Check>;

function isAnomalyDetail(value: unknown) {
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([key, entry]) =>
        Object.hasOwn(anomalyDetailFields, key) &&
        anomalyDetailFields[key as keyof TurnAnomalyDetail](entry),
    )
  );
}

function isTurnMetrics(value: unknown): value is TurnMetrics {
  if (!isRecord(value)) return false;
  const { model, ttftMs, tools, compacted, cacheDropped, anomalyDetail, ...base } = value;
  return (
    (!Object.hasOwn(value, 'model') || model === null || isString(model)) &&
    (!Object.hasOwn(value, 'ttftMs') || measurement(ttftMs)) &&
    (!Object.hasOwn(value, 'tools') || arrayOf(tools, isTurnToolCall)) &&
    (!Object.hasOwn(value, 'compacted') || isBoolean(compacted)) &&
    (!Object.hasOwn(value, 'cacheDropped') || isBoolean(cacheDropped)) &&
    (!Object.hasOwn(value, 'anomalyDetail') || isAnomalyDetail(anomalyDetail)) &&
    fields<
      Omit<
        TurnMetrics,
        'model' | 'ttftMs' | 'tools' | 'compacted' | 'cacheDropped' | 'anomalyDetail'
      >
    >(base, {
      ...tokenFields,
      stepIndex: count,
      durationMs: measurement,
      toolCalls: count,
      subagentTokens: count,
    })
  );
}

function isTelemetry(value: unknown): value is TelemetrySnapshot | null {
  return (
    value === null ||
    fields<TelemetrySnapshot>(value, {
      ...tokenFields,
      conversationId: isConversationId,
      model: (entry) => entry === null || isString(entry),
      contextUsedTokens: count,
      contextMaxTokens: count,
      contextPercent: (entry) => nonnegative(entry) && entry <= 100,
      contextCategories: (entry) => arrayOf(entry, isContextCategory),
      compactions: count,
      speedTokensPerSec: measurement,
      latestTtftMs: measurement,
      turns: (entry) => arrayOf(entry, isTurnMetrics),
    })
  );
}

function isProjectPartition(value: unknown): value is ProjectPartition {
  return fields<ProjectPartition>(value, {
    id: isSafePartitionKey,
    name: (entry) => isSafePartitionKey(entry) && entry.length <= 128,
    collapsed: isBoolean,
  });
}

export function isProjectPartitionsState(value: unknown): value is ProjectPartitionsState {
  if (
    !fields<ProjectPartitionsState>(value, {
      partitions: (entry) => arrayOf(entry, isProjectPartition),
      projectToPartition: (entry) =>
        isRecord(entry) &&
        Object.entries(entry).every(
          ([key, target]) => isSafePartitionKey(key) && isSafePartitionKey(target),
        ),
      expandedProjects: (entry) => arrayOf(entry, isSafePartitionKey),
    })
  )
    return false;
  const ids = new Set(value.partitions.map((partition) => partition.id));
  return (
    ids.size === value.partitions.length &&
    Object.values(value.projectToPartition).every((id) => ids.has(id)) &&
    new Set(value.expandedProjects).size === value.expandedProjects.length
  );
}

function matchesPatch(value: unknown, sanitized: Record<string, unknown>, hex = false): boolean {
  return (
    isRecord(value) &&
    Object.entries(value).every(([key, entry]) => {
      if (key === 'configVersion' || !Object.hasOwn(sanitized, key)) return false;
      const field = sanitized[key];
      if (isRecord(field)) return matchesPatch(entry, field, key === 'quotaColors');
      if (typeof field === 'number') return typeof entry === 'number' && Number.isFinite(entry);
      if (typeof entry === 'string') {
        if (hex) return entry.trim() === '' || normalizeHexColor(entry) !== '';
        if (key === 'userBubbleColor') return /^#[\da-f]{6}$/i.test(entry);
        return entry.trim() === field;
      }
      return entry === field;
    })
  );
}

const isWorkspacePath = (value: unknown): value is string =>
  isPath(value) && /^(?:\/|[a-z]:[/\\])/i.test(value);

function isGitStatus(value: unknown): value is GitStatusSnapshot {
  return (
    fields<GitStatusSnapshot>(value, {
      repoRoot: isWorkspacePath,
      repoName: isPath,
      branch: isPath,
      detached: isBoolean,
      commitShort: (entry) => isString(entry) && /^(?:[a-f0-9]{7,64})?$/.test(entry),
      staged: count,
      unstaged: count,
      untracked: count,
      dirtyCount: count,
      added: count,
      modified: count,
      deleted: count,
      ahead: count,
      behind: count,
    }) && value.added + value.modified + value.deleted === value.dirtyCount
  );
}

function isGitBranch(value: unknown): value is GitBranchInfo {
  if (!isRecord(value)) return false;
  const { added, modified, deleted, dirtyCount, ...branch } = value;
  return (
    fields<GitBranchInfo>(branch, {
      name: isPath,
      current: isBoolean,
      worktreePath: (entry) => entry === null || isWorkspacePath(entry),
      isOtherWorktree: isBoolean,
    }) &&
    (!Object.hasOwn(value, 'added') || count(added)) &&
    (!Object.hasOwn(value, 'modified') || count(modified)) &&
    (!Object.hasOwn(value, 'deleted') || count(deleted)) &&
    (!Object.hasOwn(value, 'dirtyCount') || count(dirtyCount)) &&
    (!(count(added) && count(modified) && count(deleted) && count(dirtyCount)) ||
      added + modified + deleted === dirtyCount)
  );
}

export function decodeRequest(payload: string): RpcRequest | null {
  let request: unknown;
  try {
    request = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isRecord(request)) return null;
  const { id, method, params } = request;
  if (
    !isId(id) ||
    !Object.hasOwn(request, 'id') ||
    !Object.hasOwn(request, 'method') ||
    Object.keys(request).some((key) => key !== 'id' && key !== 'method' && key !== 'params')
  )
    return null;
  switch (method) {
    case 'mentions:suggest':
      return isMentionSuggestInput(params) ? { id, method, params } : null;
    case 'drafts:get':
    case 'drafts:delete':
      return fields<Params['drafts:get']>(params, { key: isDraftKey })
        ? { id, method, params }
        : null;
    case 'drafts:save':
      return fields<Params['drafts:save']>(params, {
        key: isDraftKey,
        text: isDraftText,
        ...draftRevertedField(params),
      })
        ? { id, method, params }
        : null;
    case 'drafts:list':
      if (!isRecord(params)) return null;
      if (Object.keys(params).length === 0) return { id, method, params: {} };
      return fields<{ prefix: string }>(params, { prefix: isDraftPrefix })
        ? { id, method, params }
        : null;
    case 'drafts:clear':
      return params === undefined ? { id, method } : null;
    case 'config:patch':
      if (!matchesPatch(params, { ...sanitizeConfig(params) })) return null;
      return { id, method, params: params as ConfigPatch };
    case 'assets:open': {
      if (!isRecord(params)) return null;
      const { target, action } = params;
      if (
        target !== 'dataDir' &&
        target !== 'customCss' &&
        target !== 'customI18n' &&
        target !== 'mascotsDir'
      )
        return null;
      if (action !== 'open' && action !== 'reveal') return null;
      return { id, method, params: { target, action } };
    }
    case 'telemetry:setActive':
      return fields<Params['telemetry:setActive']>(params, {
        conversationId: (entry) => entry === null || isConversationId(entry),
      })
        ? { id, method, params }
        : null;
    case 'git:status':
      if (isRecord(params) && Object.hasOwn(params, 'force')) {
        return fields<Required<Params['git:status']>>(params, {
          workspacePath: isWorkspacePath,
          force: isBoolean,
        })
          ? { id, method, params }
          : null;
      }
      return fields<Params['git:listBranches']>(params, { workspacePath: isWorkspacePath })
        ? { id, method, params }
        : null;
    case 'git:listBranches':
      return fields<Params['git:listBranches']>(params, { workspacePath: isWorkspacePath })
        ? { id, method, params }
        : null;
    case 'git:checkout':
      return fields<Params['git:checkout']>(params, {
        workspacePath: isWorkspacePath,
        branch: isSafeGitBranchName,
      })
        ? { id, method, params }
        : null;
    case 'workspace:openFile':
      return isOpenFileInput(params) ? { id, method, params } : null;
    case 'conversation:exportMarkdown':
      return isExportMarkdownInput(params) ? { id, method, params } : null;
    case 'conversation:search':
      return isConversationSearchInput(params) ? { id, method, params } : null;
    case 'conversation:turnSummaries':
      return isTurnSummariesInput(params) ? { id, method, params } : null;
    case 'branch:resolveStep': {
      if (!isRecord(params) || !isConversationId(params.conversationId)) return null;
      const { conversationId } = params;
      if (Object.hasOwn(params, 'turnNumber')) {
        return fields<Required<Params['branch:resolveStep']>>(params, {
          conversationId: isConversationId,
          turnNumber: positiveCount,
        })
          ? { id, method, params }
          : null;
      }
      return Object.keys(params).length === 1 ? { id, method, params: { conversationId } } : null;
    }
    case 'partitions:save':
      return isProjectPartitionsState(params) ? { id, method, params } : null;
    case 'quota:report':
      return isReportedQuota(params) ? { id, method, params } : null;
    case 'subagents:saveProvider':
      return isProviderInput(params) ? { id, method, params } : null;
    case 'subagents:deleteProvider':
      return fields<Params['subagents:deleteProvider']>(params, { id: isSafeProviderId })
        ? { id, method, params }
        : null;
    case 'subagents:cancelWorker':
      return fields<Params['subagents:cancelWorker']>(params, { sessionId: isConversationId })
        ? { id, method, params }
        : null;
    case 'subagents:testProvider':
      if (
        fields<Required<Params['subagents:testProvider']>>(params, {
          id: isSafeProviderId,
          model: isSafeModel,
        }) ||
        fields<{ id: string }>(params, { id: isSafeProviderId })
      )
        return { id, method, params };
      return null;
    case 'updater:check':
      if (!isRecord(params)) return null;
      return fields<Params['updater:check']>(
        params,
        Object.hasOwn(params, 'force') ? { force: isBoolean } : {},
      )
        ? { id, method, params }
        : null;
    case 'updater:install':
      if (!isRecord(params)) return null;
      return fields<Params['updater:install']>(
        params,
        Object.hasOwn(params, 'tag') ? { tag: isStableReleaseTag } : {},
      )
        ? { id, method, params }
        : null;
    case 'subagents:listProviders':
    case 'subagents:listWorkers':
    case 'subagents:detectBackends':
    case 'subagents:wakeupStatus':
    case 'config:get':
    case 'config:reset':
    case 'assets:get':
    case 'mascots:get':
    case 'fonts:listSystem':
    case 'launcher:status':
    case 'launcher:create':
    case 'launcher:remove':
    case 'updater:status':
    case 'runtime:status':
    case 'runtime:reloadRenderer':
    case 'runtime:restartSidecar':
    case 'workspace:detectEditors':
    case 'telemetry:get':
    case 'quota:get':
    case 'quota:refresh':
    case 'partitions:get':
      return params === undefined ? { id, method } : null;
    default:
      return null;
  }
}

type WireReply = { id: Id } & ({ ok: true; result: unknown } | { ok: false; error: string });

export function decodeRpcResponse(value: unknown): WireReply | null {
  if (!isRecord(value)) return null;
  if (value.ok === true)
    return fields<WireReply>(value, { id: isId, ok: isBoolean, result: () => true }) ? value : null;
  if (value.ok === false)
    return fields<WireReply>(value, { id: isId, ok: isBoolean, error: isString }) ? value : null;
  return null;
}

function matchesConfig(value: unknown, canonical: unknown): boolean {
  if (!isRecord(canonical)) return value === canonical;
  return (
    isRecord(value) &&
    Object.keys(value).length === Object.keys(canonical).length &&
    Object.entries(canonical).every(
      ([key, entry]) => Object.hasOwn(value, key) && matchesConfig(value[key], entry),
    )
  );
}

const isConfig = (value: unknown): value is AetherConfig =>
  isRecord(value) && matchesConfig(value, sanitizeConfig(value));
const isDictionary = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every(isString);

function isAsset<T>(value: unknown, validateContent: (entry: unknown) => entry is T) {
  return fields<Asset<T>>(value, {
    path: isString,
    bytes: count,
    status: (entry) =>
      entry === 'ready' ||
      entry === 'missing' ||
      entry === 'invalid' ||
      entry === 'tooLarge' ||
      entry === 'unreadable' ||
      entry === 'symlink',
    content: validateContent,
  });
}

const isCss = (value: unknown): value is Assets['customCss'] => isAsset(value, isString);
const isI18n = (value: unknown): value is Assets['customI18n'] => isAsset(value, isDictionary);
export function isHostVersionInfo(value: unknown): value is HostVersionInfo {
  if (
    !fields<HostVersionInfo>(value, {
      version: (entry) => entry === null || isString(entry),
      source: (entry) => entry === 'plist' || entry === 'cdp' || entry === 'unknown',
      compatibility: isString,
      verifiedRange: (entry) =>
        fields<HostVersionInfo['verifiedRange']>(entry, {
          min: (range) => range === VERIFIED_HOST_RANGE.min,
          max: (range) => range === VERIFIED_HOST_RANGE.max,
        }),
    })
  )
    return false;
  const { version, source, compatibility } = value;
  return (
    compatibility === evaluateHostCompatibility(version) &&
    (version === null
      ? source === 'unknown'
      : compatibility !== 'unknown' && (source === 'plist' || source === 'cdp'))
  );
}

const isLauncher = (value: unknown): value is LauncherStatus =>
  fields<LauncherStatus>(value, { supported: isBoolean, path: isString, installed: isBoolean });

function draftRevertedField(value: unknown) {
  return isRecord(value) && Object.hasOwn(value, 'reverted')
    ? {
        reverted: (flag: unknown) =>
          typeof value.key === 'string' && value.key.startsWith('edit:') && isBoolean(flag),
      }
    : {};
}

export function isDraftEntry(value: unknown): value is DraftEntry {
  return fields<DraftEntry>(value, {
    key: isDraftKey,
    text: (text) => isDraftText(text) && !!text.trim(),
    updatedAt: count,
    ...draftRevertedField(value),
  });
}

const resultChecks = {
  'mentions:suggest': (value) =>
    fields<RpcResults['mentions:suggest']>(value, {
      items: (items) => arrayOf(items, isMentionSuggestion) && items.length <= 30,
    }),
  'drafts:get': (value) => value === null || isDraftEntry(value),
  'drafts:list': (value) =>
    arrayOf(value, isDraftEntry) &&
    new Set(value.map(({ key }) => key)).size === value.length &&
    value.every(({ updatedAt }, index) => updatedAt <= (value[index - 1]?.updatedAt ?? Infinity)),
  'drafts:save': (value) => value === null || isDraftEntry(value),
  'drafts:delete': (value) => fields<RpcResults['drafts:delete']>(value, { deleted: isBoolean }),
  'drafts:clear': (value) => fields<RpcResults['drafts:clear']>(value, { cleared: count }),
  'config:get': isConfig,
  'config:patch': isConfig,
  'config:reset': isConfig,
  'assets:get': (value) =>
    fields<Assets>(value, { dataDir: isString, customCss: isCss, customI18n: isI18n }),
  'mascots:get': isMascotPacksSnapshot,
  'assets:open': (value) => value === null,
  'fonts:listSystem': (value) => arrayOf(value, isString),
  'launcher:status': isLauncher,
  'launcher:create': isLauncher,
  'launcher:remove': isLauncher,
  'updater:status': isUpdaterStatus,
  'updater:check': isUpdaterStatus,
  'updater:install': isUpdaterStatus,
  'runtime:status': (value) =>
    fields<RuntimeStatus>(value, {
      version: isString,
      bundleHash: isString,
      connected: isBoolean,
      circuitOpen: isBoolean,
      mode: (entry) => entry === 'dev' || entry === 'installed',
      hostVersion: isHostVersionInfo,
    }),
  'runtime:reloadRenderer': (value) =>
    fields<RpcResults['runtime:reloadRenderer']>(value, {
      reloaded: count,
      bundleHash: isString,
    }),
  'runtime:restartSidecar': (value) =>
    fields<RpcResults['runtime:restartSidecar']>(value, { restarting: isBoolean }),
  'telemetry:get': isTelemetry,
  'telemetry:setActive': isTelemetry,
  'branch:resolveStep': isBranchResolution,
  'git:status': (value) => value === null || isGitStatus(value),
  'git:listBranches': (value) =>
    fields<RpcResults['git:listBranches']>(value, {
      branches: (entry) => arrayOf(entry, isGitBranch),
    }),
  'git:checkout': (value) =>
    fields<GitCheckoutResult>(value, { branch: isSafeGitBranchName, status: isGitStatus }),
  'workspace:detectEditors': (value) =>
    arrayOf(value, isWorkspaceEditor) && new Set(value.map(({ id }) => id)).size === value.length,
  'workspace:openFile': (value) =>
    fields<{ opened: true }>(value, { opened: (entry) => entry === true }),
  'conversation:exportMarkdown': (value) =>
    fields<ExportMarkdownResult>(value, {
      path: isPath,
      bytes: positiveCount,
      turns: positiveCount,
    }),
  'conversation:search': (value) =>
    fields<RpcResults['conversation:search']>(value, {
      hits: (entry) =>
        Array.isArray(entry) &&
        entry.length <= CONVERSATION_SEARCH_LIMIT &&
        arrayOf(entry, isConversationSearchHit),
    }),
  'conversation:turnSummaries': (value) =>
    fields<RpcResults['conversation:turnSummaries']>(value, {
      summaries: (entry) =>
        arrayOf(entry, isString) &&
        entry.every(
          (summary) =>
            summary.length <= 2 * CONVERSATION_TURN_SUMMARY_LIMIT &&
            Array.from(summary).length <= CONVERSATION_TURN_SUMMARY_LIMIT,
        ),
    }),
  'quota:get': isQuotaSnapshot,
  'quota:refresh': isQuotaSnapshot,
  'quota:report': isReportedQuota,
  'partitions:get': isProjectPartitionsState,
  'partitions:save': isProjectPartitionsState,
  'subagents:listProviders': isProviderList,
  'subagents:listWorkers': isWorkerList,
  'subagents:cancelWorker': (value) => value === null || isWorkerSummary(value),
  'subagents:saveProvider': isProvider,
  'subagents:deleteProvider': isProviderList,
  'subagents:testProvider': (value) =>
    fields<ProviderTestResult>(value, {
      ok: isBoolean,
      latencyMs: nonnegative,
      model: (entry) => entry === '' || isSafeModel(entry),
      message: isString,
    }),
  'subagents:detectBackends': (value) =>
    fields<SubagentBackendsSnapshot>(value, {
      codex: (entry) => isCli(entry, 'codex'),
      claude: (entry) => isCli(entry, 'claude'),
    }),
  'subagents:wakeupStatus': (value) =>
    fields<WakeupStatus>(value, {
      enabled: isBoolean,
      nativePushAvailable: isBoolean,
      via: (entry) => entry === 'sidecar' || entry === 'local-agentapi' || entry === 'none',
      sidecarAvailable: isBoolean,
      preToolHookConfigured: isBoolean,
    }),
} satisfies Record<Method, Check>;

export function isRpcResult<M extends Method>(method: M, value: unknown): value is RpcResults[M] {
  return resultChecks[method](value);
}

const eventChecks = {
  'config:updated': isConfig,
  'assets:cssUpdated': isCss,
  'assets:i18nUpdated': isI18n,
  'assets:mascotsUpdated': isMascotPacksSnapshot,
  'telemetry:updated': isTelemetry,
  'quota:updated': isQuotaSnapshot,
  'partitions:updated': isProjectPartitionsState,
  'subagents:workersUpdated': isWorkerList,
  'updater:progress': isUpdaterStatus,
  'runtime:notice': (value) =>
    fields<Extract<PushEvent, { event: 'runtime:notice' }>['data']>(value, {
      tone: (entry) =>
        entry === 'info' || entry === 'warning' || entry === 'error' || entry === 'success',
      message: isString,
    }),
} satisfies Record<Exclude<PushEvent['event'], 'runtime:teardown'>, Check>;

export function decodePushEvent(value: unknown): PushEvent | null {
  if (!isRecord(value) || !Object.hasOwn(value, 'event') || !isString(value.event)) return null;
  if (value.event === 'runtime:teardown')
    return Object.keys(value).length === 1 ? { event: value.event } : null;
  if (!Object.hasOwn(eventChecks, value.event)) return null;
  const event = value.event as keyof typeof eventChecks;
  return fields<PushEvent>(value, { event: isString, data: eventChecks[event] }) ? value : null;
}

export function dispatchExpression(message: Downstream): string {
  return `window.__aether?.dispatch(JSON.parse(${JSON.stringify(JSON.stringify(message))}))`;
}
