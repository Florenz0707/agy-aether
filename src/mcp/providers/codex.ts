import { constants, readFileSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isRecord } from '../../shared/protocol.ts';
import {
  isSafeModel,
  REASONING_EFFORTS,
  redactSensitiveText,
  type SubagentUsage,
  type WorkerProgressUpdate,
} from '../../shared/subagents.ts';
import {
  checkSessionId,
  cliEnvironment,
  cliEvents,
  cliPermission,
  detectCli,
  emptyUsage,
  invokeCli,
  isCliSessionId,
  readTokenCount,
  sensitiveCliEnvironment,
  type CliBackendOptions,
  type CliRunOptions,
  type CliUsageRecoveryContext,
} from './cli.ts';
import { findExecutable, runProcess } from './process.ts';

function readText(path: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function codexModels(options: CliBackendOptions) {
  const env = cliEnvironment('codex', options);
  const home = env.CODEX_HOME ?? join(options.home ?? env.HOME ?? homedir(), '.codex');
  const config = join(home, 'config.toml');
  const settings = new Map<string, string>();
  for (const line of readText(config).split('\n')) {
    if (line.trimStart().startsWith('[')) break;
    const match =
      /^(model|model_catalog_json)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(
        line.trim(),
      );
    if (match?.[1]) settings.set(match[1], match[2] ?? match[3] ?? '');
  }
  const configuredModel = settings.get('model');
  const defaultModel = isSafeModel(configuredModel) ? configuredModel : null;
  const models = new Set(defaultModel ? [defaultModel] : []);
  const catalog = settings.get('model_catalog_json');
  for (const path of [
    catalog ? resolve(dirname(config), catalog) : '',
    join(home, 'models_cache.json'),
  ]) {
    if (!path) continue;
    try {
      const value: unknown = JSON.parse(readText(path));
      if (isRecord(value) && Array.isArray(value.models))
        for (const model of value.models)
          if (isRecord(model) && isSafeModel(model.slug)) models.add(model.slug);
    } catch {
      // Codex may not have populated this catalog yet.
    }
  }
  return { defaultModel, models: [...models] };
}

export function detectCodexBackend(options: CliBackendOptions = {}) {
  return detectCli('codex', options, codexModels(options));
}

function readUsage(raw: Record<string, unknown>) {
  const inputTokens = readTokenCount(raw.input_tokens) ?? 0;
  const outputTokens = readTokenCount(raw.output_tokens) ?? 0;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: readTokenCount(raw.cached_input_tokens) ?? 0,
    totalTokens: readTokenCount(raw.total_tokens) ?? inputTokens + outputTokens,
  };
}

function readSessionId(event: Record<string, unknown>) {
  return event.type === 'thread.started' && typeof event.thread_id === 'string'
    ? event.thread_id
    : null;
}

function addTurnUsage(event: Record<string, unknown>, total: SubagentUsage) {
  if (event.type !== 'turn.completed' || !isRecord(event.usage)) return false;
  const usage = readUsage(event.usage);
  total.inputTokens += usage.inputTokens;
  total.cachedInputTokens += usage.cachedInputTokens;
  total.outputTokens += usage.outputTokens;
  total.totalTokens += usage.totalTokens;
  return usage.totalTokens > 0;
}

function parseOutput(raw: string, mode: 'strict' | 'partial' = 'strict') {
  let sessionId: string | null = null;
  const messages: string[] = [];
  const usage = emptyUsage();
  for (const event of cliEvents(raw)) {
    sessionId = readSessionId(event) ?? sessionId;
    if (mode === 'strict' && (event.type === 'turn.failed' || event.type === 'error'))
      throw new Error('Codex turn failed');
    addTurnUsage(event, usage);
    if (
      event.type === 'item.completed' &&
      isRecord(event.item) &&
      event.item.type === 'agent_message' &&
      typeof event.item.text === 'string'
    )
      messages.push(event.item.text);
  }
  return { text: messages.join('\n'), sessionId, usage };
}

const MAX_ROLLOUT_BYTES = 16 * 1024 * 1024;

function findTotalUsage(event: Record<string, unknown>) {
  const pending: unknown[] = [event];
  while (pending.length) {
    const value = pending.pop();
    if (isRecord(value) && isRecord(value.total_token_usage))
      return readUsage(value.total_token_usage);
    if (Array.isArray(value) || isRecord(value))
      for (const child of Object.values(value))
        if (child !== null && typeof child === 'object') pending.push(child);
  }
  return null;
}

async function readRolloutUsage(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_ROLLOUT_BYTES) return null;
    const buffer = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const lines = buffer.toString('utf8', 0, offset).split('\n');
    for (const line of lines.reverse()) {
      const event = cliEvents(line)[0];
      const usage = event && findTotalUsage(event);
      if (usage) return usage;
    }
    return null;
  } finally {
    await file.close();
  }
}

function localDate(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

async function recoverCodexUsage(
  { sessionId, env, startedAt }: CliUsageRecoveryContext,
  home: string | undefined,
) {
  if (!isCliSessionId(sessionId)) return emptyUsage();
  const sessions = join(
    env.CODEX_HOME ?? join(home ?? env.HOME ?? homedir(), '.codex'),
    'sessions',
  );
  const dates = new Set<string>();
  for (const date of [new Date(startedAt), new Date()]) {
    dates.add(localDate(date));
    dates.add(date.toISOString().slice(0, 10));
  }
  for (const date of [...dates].sort().reverse()) {
    const directory = join(sessions, ...date.split('-'));
    const names = await readdir(directory).catch(() => []);
    for (const name of names.sort().reverse()) {
      if (!name.startsWith('rollout-') || !name.endsWith(`-${sessionId}.jsonl`)) continue;
      const usage = await readRolloutUsage(join(directory, name)).catch(() => null);
      if (usage) return usage;
    }
  }
  return emptyUsage();
}

function parseProgress(event: Record<string, unknown>, cwd: string): WorkerProgressUpdate[] {
  switch (event.type) {
    case 'turn.started':
      return [{ kind: 'phase', phase: '运行中', summary: '处理任务中' }];
    case 'turn.completed':
      return [{ kind: 'phase', phase: '运行中', summary: '任务输出已完成' }];
    case 'turn.failed':
    case 'error':
      return [{ kind: 'error', phase: '遇到错误', summary: 'Codex 执行失败' }];
    case 'item.started':
    case 'item.updated':
    case 'item.completed':
      break;
    default:
      return [];
  }
  const item = event.item;
  if (!isRecord(item)) return [];
  switch (item.type) {
    case 'command_execution':
      return [
        {
          kind: 'command',
          phase: '执行命令',
          summary:
            typeof item.command === 'string' && item.command
              ? '执行命令: ' + item.command
              : '执行命令',
        },
      ];
    case 'file_change': {
      const changes: unknown[] = Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.flatMap((change) => {
        if (!isRecord(change) || typeof change.path !== 'string' || !change.path) return [];
        const path = isAbsolute(change.path) ? relative(cwd, change.path) : change.path;
        return [!path || path === '..' || path.startsWith('../') ? basename(change.path) : path];
      });
      return [
        {
          kind: 'edit',
          phase: '改文件',
          summary: paths.length ? `修改 ${paths.length} 个文件: ${paths.join(', ')}` : '修改文件',
        },
      ];
    }
    case 'mcp_tool_call':
      return [
        {
          kind: 'tool',
          phase: '调用工具',
          summary:
            typeof item.tool === 'string' && item.tool ? '调用工具: ' + item.tool : '调用工具',
        },
      ];
    case 'reasoning':
      return [{ kind: 'thinking', phase: '思考中', summary: '正在推理分析' }];
    case 'agent_message':
      return [
        {
          kind: 'output',
          phase: '生成结果',
          summary:
            typeof item.text === 'string' && item.text.trim()
              ? '任务输出: ' + item.text
              : '正在生成任务结果',
        },
      ];
    default:
      return [{ kind: 'phase', phase: '运行中', summary: '正在处理任务步骤' }];
  }
}

async function disabledMcpOverrides(options: CliRunOptions) {
  const env = cliEnvironment('codex', options);
  const command = findExecutable(options.command ?? 'codex', env);
  if (!command) return [];
  const failure = () => new Error('Codex MCP configuration could not be checked');
  const result = await runProcess(command, ['mcp', 'list', '--json'], {
    cwd: options.cwd,
    env,
    signal: options.signal,
    maxOutputBytes: 256 * 1024,
    timeoutMs: Math.min(options.timeoutMs ?? 5000, 5000),
  });
  if (result.status !== 'exited' || result.code !== 0 || result.truncated) throw failure();
  const servers: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(servers)) throw failure();
  const secrets = sensitiveCliEnvironment(env);
  return servers.flatMap((server: unknown) => {
    if (isRecord(server) && server.enabled === false) return [];
    if (
      !isRecord(server) ||
      server.enabled !== true ||
      typeof server.name !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(server.name) ||
      redactSensitiveText(server.name, secrets) !== server.name ||
      !isRecord(server.transport)
    )
      throw failure();
    // An empty table merges into existing config. Make each listed server's override
    // self-contained so Codex can parse it without carrying across credentials.
    const transport =
      server.transport.type === 'streamable_http'
        ? 'url="http://127.0.0.1:1"'
        : server.transport.type === 'stdio'
          ? 'command="false"'
          : null;
    if (!transport) throw failure();
    return ['-c', `mcp_servers.${server.name}={enabled=false, ${transport}}`];
  });
}

async function run(options: CliRunOptions, worker: boolean) {
  checkSessionId(options.sessionId);
  const permission = cliPermission('codex', options, worker);
  const sandbox = permission === 'full-access' ? 'danger-full-access' : permission;
  const start = Date.now();
  const args = ['exec', '--json'];
  if (options.sessionId) {
    // exec resume accepts the TOML override, while the top-level exec takes -s.
    args.push('resume', '--skip-git-repo-check', '-c', 'sandbox_mode="' + sandbox + '"');
  } else {
    args.push('--skip-git-repo-check', '-s', sandbox);
    if (!worker) args.push('--ephemeral');
  }
  args.push('-c', 'approval_policy="never"', '-c', 'mcp_servers={}');
  let overrides: string[] | undefined;
  try {
    overrides = await disabledMcpOverrides(options);
  } catch {
    // The probe's output and error details can contain credentials.
  }
  if (options.signal?.aborted) throw new Error('codex CLI aborted');
  const timeoutMs =
    options.timeoutMs === undefined ? undefined : options.timeoutMs - (Date.now() - start);
  if (timeoutMs !== undefined && timeoutMs < 1) throw new Error('codex CLI timeout');
  if (!overrides) throw new Error('Codex MCP configuration could not be checked');
  args.push(...overrides);
  if (options.model) args.push('-m', options.model);
  if (options.effort && REASONING_EFFORTS.includes(options.effort))
    args.push('-c', 'model_reasoning_effort="' + options.effort + '"');
  if (options.sessionId) args.push(options.sessionId);
  args.push('-');
  const liveUsage = emptyUsage();
  return invokeCli(
    'codex',
    timeoutMs === undefined ? options : { ...options, timeoutMs },
    args,
    permission,
    parseOutput,
    (event) => parseProgress(event, options.cwd),
    {
      parsePartial: (raw) => parseOutput(raw, 'partial'),
      recoverUsage: (context) => recoverCodexUsage(context, options.home),
      readSessionId,
      readUsage(event) {
        if (addTurnUsage(event, liveUsage)) return { ...liveUsage };
      },
    },
  );
}

export const runCodexAsk = (options: CliRunOptions) => run(options, false);
export const runCodexWorker = (options: CliRunOptions) => run(options, true);
