import { homedir } from 'node:os';
import {
  clampPermission,
  isSafeModel,
  redactSensitiveText,
  sanitizeWorkerActivity,
  sanitizeWorkerPhase,
  sanitizeWorkerProgressSummary,
  type WorkerProgressUpdate,
  type CliBackendStatus,
  type ReasoningEffort,
  type SubagentPermission,
  type SubagentUsage,
} from '../../shared/subagents.ts';
import { allowedEnvironment, findExecutable, runProcess } from './process.ts';

export interface CliBackendOptions {
  command?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
}

export interface CliRunOptions extends CliBackendOptions {
  cwd: string;
  prompt: string;
  model?: string;
  effort?: ReasoningEffort;
  permission?: SubagentPermission;
  permissionCeiling?: SubagentPermission;
  sessionId?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  onSpawn?: (pid: number) => void;
  onActivity?: (summary: string) => void;
  onProgress?: (event: WorkerProgressUpdate) => void;
  onUsage?: (usage: SubagentUsage) => void;
}

export interface CliRunResult {
  text: string;
  sessionId: string | null;
  durationMs: number;
  permission: SubagentPermission;
  usage: SubagentUsage;
}

type CliOutput = { text: string; sessionId: string | null; usage?: SubagentUsage };

export interface CliUsageRecoveryContext {
  sessionId: string | null;
  env: NodeJS.ProcessEnv;
  startedAt: number;
}

interface CliRecoveryOptions {
  parsePartial?: (raw: string) => CliOutput;
  recoverUsage?: (context: CliUsageRecoveryContext) => Promise<SubagentUsage>;
  readSessionId?: (event: Record<string, unknown>) => string | null;
  readUsage?: (event: Record<string, unknown>) => SubagentUsage | undefined;
}

export class CliRunError extends Error {
  readonly usage?: SubagentUsage;
  readonly sessionId?: string | null;

  constructor(
    message: string,
    { usage, sessionId }: Pick<CliRunError, 'usage' | 'sessionId'> = {},
  ) {
    super(message);
    this.name = 'CliRunError';
    if (usage) this.usage = usage;
    if (sessionId !== undefined) this.sessionId = sessionId;
  }
}

export function emptyUsage(): SubagentUsage {
  return { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, totalTokens: 0 };
}

export function readTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

const PROXY_VARS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
] as const;
const NETWORK_VARS = ['SSL_CERT_FILE', ...PROXY_VARS, 'NO_PROXY', 'no_proxy'];

const CLI_VARS = {
  codex: ['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', ...NETWORK_VARS],
  claude: [
    'CLAUDE_CONFIG_DIR',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'CLAUDE_CODE_OAUTH_TOKEN',
    ...NETWORK_VARS,
  ],
};

export function cliEnvironment(kind: CliBackendStatus['kind'], options: CliBackendOptions) {
  const env = allowedEnvironment(options.env, CLI_VARS[kind]);
  if (options.home) {
    env.HOME = options.home;
    env.USERPROFILE = options.home;
  }
  return env;
}

export function sensitiveCliEnvironment(env: NodeJS.ProcessEnv) {
  const secrets = Object.entries(env)
    .filter(([key]) => /(?:KEY|TOKEN|SECRET|PASSWORD)$/i.test(key))
    .map(([, value]) => value ?? '');
  for (const name of PROXY_VARS) {
    const value = env[name];
    if (!value) continue;
    const match = /^(?:[a-z][a-z\d+.-]*:\/\/)?([^/?#]+)@[^/?#]+/i.exec(value);
    const userinfo = match?.[1];
    if (!userinfo) continue;
    secrets.push(value, userinfo);
    const separator = userinfo.indexOf(':');
    if (separator < 0) continue;
    const password = userinfo.slice(separator + 1);
    if (password) {
      secrets.push(password);
      try {
        secrets.push(decodeURIComponent(password));
      } catch {
        // An invalid escape sequence can still be redacted in its original form.
      }
    }
  }
  return secrets;
}

function redactCli(text: string, env: NodeJS.ProcessEnv, activity = false) {
  const secrets = sensitiveCliEnvironment(env);
  return activity ? sanitizeWorkerActivity(text, secrets) : redactSensitiveText(text, secrets);
}

const ACTIVITY_LABELS = new Map([
  ['thread.started', '会话已启动'],
  ['turn.started', '处理任务中'],
  ['item.started', '开始执行步骤'],
  ['item.updated', '正在执行步骤'],
  ['item.completed', '完成一个步骤'],
  ['turn.completed', '任务输出已完成'],
  ['turn.failed', '任务执行失败'],
  ['system', '会话已启动'],
  ['assistant', '生成响应中'],
  ['user', '收到工具结果'],
  ['result', '已收到任务结果'],
  ['error', '后端报告错误'],
]);

type ProgressParser = (event: Record<string, unknown>) => WorkerProgressUpdate[];

function streamActivity(
  env: NodeJS.ProcessEnv,
  { onActivity, onProgress }: CliRunOptions,
  parseProgress: ProgressParser | undefined,
  observeEvent?: (event: Record<string, unknown>) => void,
) {
  const pending: Record<'stdout' | 'stderr', string | null> = { stdout: '', stderr: '' };
  return (chunk: string, stream: 'stdout' | 'stderr') => {
    let newest = '';
    const lines = chunk.split('\n');
    for (const [index, line] of lines.entries()) {
      const previous = pending[stream];
      const complete = index < lines.length - 1;
      const value =
        previous === null || previous.length + line.length > 64 * 1024 ? null : previous + line;
      pending[stream] = complete ? '' : value;
      if (!complete || !value?.trim()) continue;
      const event = cliEvents(value)[0];
      if (event && stream === 'stdout') observeEvent?.(event);
      if (event && onProgress && parseProgress && stream === 'stdout') {
        const updates = parseProgress(event);
        for (const update of updates) {
          const summary = sanitizeWorkerProgressSummary(redactCli(update.summary, env));
          const phase = update.phase && sanitizeWorkerPhase(redactCli(update.phase, env));
          if (summary) onProgress({ kind: update.kind, summary, ...(phase ? { phase } : {}) });
        }
        if (updates.length) {
          newest = '';
          continue;
        }
      }
      if (!onActivity) continue;
      const label = event
        ? (ACTIVITY_LABELS.get(String(event.type)) ?? '收到后端进展')
        : /^[\s]*[{[]/.test(value)
          ? '收到后端输出'
          : value;
      const safe = redactCli(label, env, true);
      if (safe) newest = safe;
    }
    if (newest) onActivity?.(newest);
  };
}

export async function detectCli(
  kind: CliBackendStatus['kind'],
  options: CliBackendOptions,
  modelInfo: { defaultModel: string | null; models: string[] },
): Promise<CliBackendStatus> {
  const env = cliEnvironment(kind, options);
  const command = findExecutable(options.command ?? kind, env);
  let version: string | null = null;
  if (command) {
    const result = await runProcess(command, ['--version'], {
      cwd: options.home ?? env.HOME ?? homedir(),
      env,
      timeoutMs: 3000,
      maxOutputBytes: 4096,
    });
    if (result.status === 'exited' && result.code === 0)
      version =
        redactCli((result.stdout || result.stderr).trim().split('\n')[0] ?? '', env) || null;
  }
  return { kind, command, version, available: version !== null, ...modelInfo };
}

export function cliPermission(
  kind: CliBackendStatus['kind'],
  options: CliRunOptions,
  worker: boolean,
) {
  const ceiling = options.permissionCeiling ?? 'workspace-write';
  return clampPermission(
    options.permission ?? (worker ? 'workspace-write' : 'read-only'),
    ceiling,
    kind,
  );
}

export async function invokeCli(
  kind: CliBackendStatus['kind'],
  options: CliRunOptions,
  args: string[],
  permission: SubagentPermission,
  parse: (raw: string) => CliOutput,
  parseProgress?: ProgressParser,
  recovery?: CliRecoveryOptions,
): Promise<CliRunResult> {
  if (options.model !== undefined && !isSafeModel(options.model))
    throw new Error('Invalid CLI model');
  const start = Date.now();
  const env = cliEnvironment(kind, options);
  const command = findExecutable(options.command ?? kind, env);
  if (!command) throw new Error(kind + ' CLI unavailable');
  let observedSessionId: string | null = null;
  const readSessionId = recovery?.readSessionId;
  const onOutput =
    options.onActivity || options.onProgress || options.onUsage || readSessionId
      ? streamActivity(env, options, parseProgress, (event) => {
          const id = readSessionId?.(event);
          if (isCliSessionId(id)) observedSessionId = id;
          const usage = options.onUsage && recovery?.readUsage?.(event);
          if (usage && usage.totalTokens > 0) options.onUsage?.(usage);
        })
      : undefined;
  const startedAt = Date.now();
  const result = await runProcess(command, args, {
    cwd: options.cwd,
    env,
    input: options.prompt,
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? 300_000,
    idleTimeoutMs: options.idleTimeoutMs ?? 120_000,
    maxOutputBytes: 2 * 1024 * 1024,
    onSpawn: options.onSpawn,
    onOutput,
  });
  onOutput?.('\n', 'stdout');
  onOutput?.('\n', 'stderr');
  if (result.status !== 'exited' || result.code !== 0) {
    const message =
      result.status !== 'exited'
        ? kind + ' CLI ' + result.status
        : kind +
          ' CLI failed' +
          (result.stderr.trim() ? ': ' + redactCli(result.stderr, env).trim().slice(-1024) : '');
    let sessionId: string | null = observedSessionId;
    let usage = emptyUsage();
    try {
      const partial = (recovery?.parsePartial ?? parse)(result.stdout);
      if (isCliSessionId(partial.sessionId)) sessionId = partial.sessionId;
      usage = partial.usage ?? usage;
    } catch {
      // Preserve the process failure if its output cannot be parsed.
    }
    if (usage.totalTokens === 0 && recovery?.recoverUsage) {
      try {
        usage = await recovery.recoverUsage({ sessionId, env, startedAt });
      } catch {
        // Recovery is best-effort and must preserve the original process error.
        usage = emptyUsage();
      }
    }
    throw new CliRunError(message, {
      ...(sessionId ? { sessionId } : {}),
      ...(usage.totalTokens > 0 ? { usage } : {}),
    });
  }
  const parsed = parse(result.stdout);
  return {
    text: redactCli(parsed.text, env),
    sessionId:
      parsed.sessionId && /^[\w-]{1,256}$/.test(parsed.sessionId)
        ? parsed.sessionId
        : (options.sessionId ?? null),
    durationMs: Date.now() - start,
    permission,
    usage: parsed.usage ?? emptyUsage(),
  };
}

export function checkSessionId(id: string | undefined) {
  if (id !== undefined && !isCliSessionId(id)) throw new Error('Invalid CLI session identifier');
}

export function isCliSessionId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9][\w-]{0,255}$/.test(id);
}

export function cliEvents(raw: string): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = [];
  for (const line of raw.trim().split('\n')) {
    try {
      const event: unknown = JSON.parse(line);
      if (event && typeof event === 'object' && !Array.isArray(event))
        events.push(event as Record<string, unknown>);
    } catch {
      // Ignore text outside the CLI's JSON event stream.
    }
  }
  return events;
}
