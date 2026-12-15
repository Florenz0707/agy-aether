import { isRecord } from '../../shared/protocol.ts';
import {
  checkSessionId,
  cliEvents,
  cliPermission,
  detectCli,
  invokeCli,
  readTokenCount,
  type CliBackendOptions,
  type CliRunOptions,
} from './cli.ts';

export function detectClaudeBackend(options: CliBackendOptions = {}) {
  return detectCli('claude', options, { defaultModel: null, models: [] });
}

function parseOutput(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && typeof value.result === 'string') return parseResult(value);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const events = cliEvents(raw);
  const result = events.findLast((event) => event.type === 'result');
  if (result) return parseResult(result);
  throw new Error('Claude returned no result');
}

function parseResult(result: Record<string, unknown>) {
  if (
    result.is_error === true ||
    (typeof result.subtype === 'string' && result.subtype !== 'success')
  )
    throw new Error('Claude turn failed');
  const parsed = {
    text: typeof result.result === 'string' ? result.result : '',
    sessionId: typeof result.session_id === 'string' ? result.session_id : null,
  };
  if (!isRecord(result.usage)) return parsed;
  const cachedInputTokens = readTokenCount(result.usage.cache_read_input_tokens) ?? 0;
  const inputTokens =
    (readTokenCount(result.usage.input_tokens) ?? 0) +
    cachedInputTokens +
    (readTokenCount(result.usage.cache_creation_input_tokens) ?? 0);
  const outputTokens = readTokenCount(result.usage.output_tokens) ?? 0;
  return {
    ...parsed,
    usage: {
      inputTokens,
      cachedInputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    },
  };
}

function run(options: CliRunOptions, worker: boolean) {
  checkSessionId(options.sessionId);
  const permission = cliPermission('claude', options, worker || options.sessionId !== undefined);
  const args = ['-p', '--output-format', 'stream-json', '--verbose'];
  if (options.sessionId) args.push('--resume', options.sessionId);
  if (options.model) args.push('--model', options.model);
  if (options.effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(options.effort))
    args.push('--effort', options.effort);
  if (permission === 'full-access') {
    args.push('--dangerously-skip-permissions');
  } else {
    const tools =
      permission === 'read-only' ? 'Read,Glob,Grep' : 'Read,Glob,Grep,Edit,Write,MultiEdit';
    args.push(
      '--permission-mode',
      permission === 'read-only' ? 'dontAsk' : 'acceptEdits',
      '--tools',
      tools,
      '--allowedTools',
      tools,
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
    );
  }
  return invokeCli('claude', options, args, permission, parseOutput);
}

export const runClaudeAsk = (options: CliRunOptions) => run(options, false);
export const runClaudeWorker = (options: CliRunOptions) => run(options, true);
