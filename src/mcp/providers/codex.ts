import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isRecord } from '../../shared/protocol.ts';
import { isSafeModel, REASONING_EFFORTS } from '../../shared/subagents.ts';
import {
  checkSessionId,
  cliEnvironment,
  cliEvents,
  cliPermission,
  detectCli,
  emptyUsage,
  invokeCli,
  readTokenCount,
  type CliBackendOptions,
  type CliRunOptions,
} from './cli.ts';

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

function run(options: CliRunOptions, worker: boolean) {
  checkSessionId(options.sessionId);
  const permission = cliPermission('codex', options, worker);
  const sandbox = permission === 'full-access' ? 'danger-full-access' : permission;
  const args = ['exec', '--json'];
  if (options.sessionId) {
    // exec resume accepts the TOML override, while the top-level exec takes -s.
    args.push('resume', '--skip-git-repo-check', '-c', 'sandbox_mode="' + sandbox + '"');
  } else {
    args.push('--skip-git-repo-check', '-s', sandbox);
  }
  args.push('-c', 'approval_policy="never"');
  if (options.model) args.push('-m', options.model);
  if (options.effort && REASONING_EFFORTS.includes(options.effort))
    args.push('-c', 'model_reasoning_effort="' + options.effort + '"');
  if (options.sessionId) args.push(options.sessionId);
  args.push('-');
  return invokeCli('codex', options, args, permission, parseOutput);
}

export const runCodexAsk = (options: CliRunOptions) => run(options, false);
export const runCodexWorker = (options: CliRunOptions) => run(options, true);
