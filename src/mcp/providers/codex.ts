import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isRecord } from '../../shared/protocol.ts';
import { isSafeModel, REASONING_EFFORTS, redactSensitiveText } from '../../shared/subagents.ts';
import {
  checkSessionId,
  cliEnvironment,
  cliEvents,
  cliPermission,
  detectCli,
  emptyUsage,
  invokeCli,
  readTokenCount,
  sensitiveCliEnvironment,
  type CliBackendOptions,
  type CliRunOptions,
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

function parseOutput(raw: string) {
  let sessionId: string | null = null;
  const messages: string[] = [];
  const usage = emptyUsage();
  for (const event of cliEvents(raw)) {
    if (event.type === 'thread.started' && typeof event.thread_id === 'string')
      sessionId = event.thread_id;
    if (event.type === 'turn.failed' || event.type === 'error')
      throw new Error('Codex turn failed');
    if (event.type === 'turn.completed' && isRecord(event.usage)) {
      const inputTokens = readTokenCount(event.usage.input_tokens) ?? 0;
      const outputTokens = readTokenCount(event.usage.output_tokens) ?? 0;
      usage.inputTokens += inputTokens;
      usage.cachedInputTokens += readTokenCount(event.usage.cached_input_tokens) ?? 0;
      usage.outputTokens += outputTokens;
      usage.totalTokens += readTokenCount(event.usage.total_tokens) ?? inputTokens + outputTokens;
    }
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
  return invokeCli(
    'codex',
    timeoutMs === undefined ? options : { ...options, timeoutMs },
    args,
    permission,
    parseOutput,
  );
}

export const runCodexAsk = (options: CliRunOptions) => run(options, false);
export const runCodexWorker = (options: CliRunOptions) => run(options, true);
