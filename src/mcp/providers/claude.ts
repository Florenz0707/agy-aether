import { isRecord } from '../../shared/protocol.ts';
import type { WorkerProgressUpdate } from '../../shared/subagents.ts';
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
  const usage = readResultUsage(result);
  return usage ? { ...parsed, usage } : parsed;
}

function readResultUsage(result: Record<string, unknown>) {
  if (!isRecord(result.usage)) return;
  const cachedInputTokens = readTokenCount(result.usage.cache_read_input_tokens) ?? 0;
  const inputTokens =
    (readTokenCount(result.usage.input_tokens) ?? 0) +
    cachedInputTokens +
    (readTokenCount(result.usage.cache_creation_input_tokens) ?? 0);
  const outputTokens = readTokenCount(result.usage.output_tokens) ?? 0;
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
  };
}

function toolProgress(name: string, rawInput: unknown): WorkerProgressUpdate {
  const input = isRecord(rawInput) ? rawInput : {};
  const detail = (label: string, ...values: unknown[]) => {
    const target = values.filter((value) => typeof value === 'string' && value).join(' ');
    return target ? label + ': ' + target : label;
  };
  switch (name) {
    case 'Read':
    case 'Grep':
    case 'Glob':
      return {
        kind: 'read',
        phase: '读文件',
        summary: detail('读取工作区', input.file_path, input.path, input.pattern),
      };
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit':
      return {
        kind: 'edit',
        phase: '改文件',
        summary: detail('修改文件', input.file_path, input.notebook_path),
      };
    case 'Bash':
      return { kind: 'command', phase: '执行命令', summary: detail('执行命令', input.command) };
    default:
      return { kind: 'tool', phase: '调用工具', summary: detail('调用工具', name) };
  }
}

function parseProgress(event: Record<string, unknown>): WorkerProgressUpdate[] {
  if (event.type === 'assistant' && isRecord(event.message) && Array.isArray(event.message.content))
    return event.message.content.flatMap((block: unknown): WorkerProgressUpdate[] => {
      if (!isRecord(block)) return [];
      switch (block.type) {
        case 'thinking':
          return [{ kind: 'thinking', phase: '思考中', summary: '正在推理分析' }];
        case 'tool_use':
          return typeof block.name === 'string' ? [toolProgress(block.name, block.input)] : [];
        case 'text':
          return [{ kind: 'output', phase: '生成结果', summary: '正在生成任务结果' }];
        default:
          return [];
      }
    });
  if (
    event.type === 'error' ||
    (event.type === 'result' &&
      (event.is_error === true ||
        (typeof event.subtype === 'string' && event.subtype !== 'success')))
  )
    return [{ kind: 'error', phase: '遇到错误', summary: 'Claude 执行失败' }];
  if (event.type === 'result')
    return [{ kind: 'output', phase: '生成结果', summary: '已收到任务结果' }];
  if (event.type === 'system')
    return [{ kind: 'phase', phase: '运行中', summary: 'Claude 会话已启动' }];
  return [];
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
  return invokeCli('claude', options, args, permission, parseOutput, parseProgress, {
    readUsage: (event) => (event.type === 'result' ? readResultUsage(event) : undefined),
  });
}

export const runClaudeAsk = (options: CliRunOptions) => run(options, false);
export const runClaudeWorker = (options: CliRunOptions) => run(options, true);
