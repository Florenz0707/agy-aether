import { isRecord } from '../../shared/protocol.ts';
import {
  clampPermission,
  isApiKey,
  isProviderMetadata,
  isSafeModel,
  redactSensitiveText,
  sanitizeWorkerProgressSummary,
  type WorkerProgressUpdate,
  type ProviderMetadata,
  type ProviderTestResult,
  type ReasoningEffort,
  type SubagentPermission,
  type SubagentUsage,
} from '../../shared/subagents.ts';
import { createWorkspaceTools } from './workspace-tools.ts';

type Wire = Record<string, unknown>;
type Tool = ReturnType<typeof createWorkspaceTools>['definitions'][number];

export interface DirectApiOptions {
  provider: ProviderMetadata;
  apiKey?: string | null;
  model?: string;
  prompt: string;
  effort?: ReasoningEffort;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

export interface DirectApiToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface DirectApiAnswer {
  text: string;
  toolCalls: DirectApiToolCall[];
  usage: SubagentUsage;
  model: string;
  durationMs: number;
}

export interface DirectApiWorkerOptions extends DirectApiOptions {
  cwd: string;
  permission?: SubagentPermission;
  permissionCeiling?: SubagentPermission;
  maxSteps?: number;
  commandTimeoutMs?: number;
  onProgress?: (event: WorkerProgressUpdate) => void;
  onUsage?: (usage: SubagentUsage) => void;
}

export interface DirectApiWorkerResult extends DirectApiAnswer {
  steps: number;
  touchedFiles: string[];
  permission: Exclude<SubagentPermission, 'full-access'>;
  finishReason: 'completed' | 'step-limit';
}

type TestOptions = Omit<DirectApiOptions, 'prompt' | 'effort'>;

interface DecodedTurn {
  text: string;
  toolCalls: DirectApiToolCall[];
  continuation: Wire[];
  usage: SubagentUsage;
}

const emptyUsage = (): SubagentUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
  totalTokens: 0,
});

function record(value: unknown): Wire {
  return isRecord(value) ? value : {};
}

function records(value: unknown): Wire[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function string(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function usage(input: unknown, output: unknown, cached: unknown, total?: unknown): SubagentUsage {
  const inputTokens = count(input);
  const outputTokens = count(output);
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: count(cached),
    totalTokens: count(total) || inputTokens + outputTokens,
  };
}

function argumentsFromJson(value: unknown): unknown {
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function toCall(id: unknown, name: unknown, args: unknown): DirectApiToolCall | null {
  return typeof id === 'string' && id && typeof name === 'string' && name
    ? { id, name, arguments: args }
    : null;
}

function present<T>(value: T | null): value is T {
  return value !== null;
}

function textParts(parts: Wire[], type?: string) {
  return parts
    .filter((part) => type === undefined || part.type === type)
    .map((part) => string(part.text))
    .filter(Boolean)
    .join('\n');
}

function decodeTurn(protocol: ProviderMetadata['protocol'], raw: Wire): DecodedTurn {
  const tokens = record(raw.usage);
  switch (protocol) {
    case 'openai': {
      const message = record(records(raw.choices)[0]?.message);
      if (!Object.keys(message).length) throw new Error('Provider returned no completion');
      return {
        text:
          typeof message.content === 'string'
            ? message.content
            : textParts(records(message.content)),
        toolCalls: records(message.tool_calls)
          .map((call) => {
            const fn = record(call.function);
            return toCall(call.id, fn.name, argumentsFromJson(fn.arguments));
          })
          .filter(present),
        continuation: [message],
        usage: usage(
          tokens.prompt_tokens,
          tokens.completion_tokens,
          record(tokens.prompt_tokens_details).cached_tokens,
          tokens.total_tokens,
        ),
      };
    }
    case 'openai-responses': {
      if (!Array.isArray(raw.output) || raw.status === 'failed' || raw.status === 'cancelled')
        throw new Error('Provider returned no response');
      const output = records(raw.output);
      return {
        text: output
          .filter((item) => item.type === 'message')
          .map((item) => textParts(records(item.content), 'output_text'))
          .filter(Boolean)
          .join('\n'),
        toolCalls: output
          .filter((item) => item.type === 'function_call')
          .map((call) => toCall(call.call_id, call.name, argumentsFromJson(call.arguments)))
          .filter(present),
        continuation: output,
        usage: usage(
          tokens.input_tokens,
          tokens.output_tokens,
          record(tokens.input_tokens_details).cached_tokens,
          tokens.total_tokens,
        ),
      };
    }
    case 'anthropic': {
      if (!Array.isArray(raw.content)) throw new Error('Provider returned no message');
      const content = records(raw.content);
      return {
        text: textParts(content, 'text'),
        toolCalls: content
          .filter((item) => item.type === 'tool_use')
          .map((call) => toCall(call.id, call.name, call.input))
          .filter(present),
        continuation: [{ role: 'assistant', content }],
        usage: usage(
          count(tokens.input_tokens) +
            count(tokens.cache_read_input_tokens) +
            count(tokens.cache_creation_input_tokens),
          tokens.output_tokens,
          tokens.cache_read_input_tokens,
        ),
      };
    }
    case 'gemini': {
      const content = record(records(raw.candidates)[0]?.content);
      if (!Array.isArray(content.parts)) throw new Error('Provider returned no candidate');
      const parts = records(content.parts);
      const meta = record(raw.usageMetadata);
      return {
        text: textParts(parts.filter((part) => part.thought !== true)),
        toolCalls: parts
          .map((part, index) => {
            const call = record(part.functionCall);
            return toCall(call.id ?? 'part-' + index, call.name, call.args ?? {});
          })
          .filter(present),
        continuation: [content],
        usage: usage(
          meta.promptTokenCount,
          count(meta.candidatesTokenCount) + count(meta.thoughtsTokenCount),
          meta.cachedContentTokenCount,
          meta.totalTokenCount,
        ),
      };
    }
  }
}

function requestBody(
  options: DirectApiOptions,
  model: string,
  history: Wire[],
  tools: Tool[],
  test: boolean,
) {
  const addTools = tools.length > 0;
  const limit = test ? 32 : 4096;
  const effort = options.effort;
  switch (options.provider.protocol) {
    case 'openai':
      return {
        model,
        messages: history,
        max_completion_tokens: limit,
        ...(effort ? { reasoning_effort: effort } : {}),
        ...(addTools ? { tools: tools.map((fn) => ({ type: 'function', function: fn })) } : {}),
      };
    case 'openai-responses':
      return {
        model,
        input: history,
        max_output_tokens: limit,
        store: false,
        ...(effort ? { reasoning: { effort } } : {}),
        ...(addTools
          ? {
              include: ['reasoning.encrypted_content'],
              tools: tools.map((fn) => ({ type: 'function', ...fn })),
            }
          : {}),
      };
    case 'anthropic':
      return {
        model,
        messages: history,
        max_tokens: limit,
        ...(effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)
          ? { output_config: { effort } }
          : {}),
        ...(addTools
          ? {
              tools: tools.map(({ name, description, parameters }) => ({
                name,
                description,
                input_schema: parameters,
              })),
            }
          : {}),
      };
    case 'gemini':
      return {
        contents: history,
        generationConfig: { maxOutputTokens: limit },
        ...(addTools
          ? {
              tools: [
                {
                  functionDeclarations: tools.map(({ name, description, parameters }) => ({
                    name,
                    description,
                    parameters: {
                      type: parameters.type,
                      properties: parameters.properties,
                      required: parameters.required,
                    },
                  })),
                },
              ],
            }
          : {}),
      };
  }
}

function endpoint(provider: ProviderMetadata, model: string) {
  const path = {
    openai: '/chat/completions',
    'openai-responses': '/responses',
    anthropic: '/messages',
    gemini: '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':generateContent',
  }[provider.protocol];
  return provider.baseUrl.replace(/\/+$/, '') + path;
}

function initialHistory(protocol: ProviderMetadata['protocol'], prompt: string): Wire[] {
  return protocol === 'gemini'
    ? [{ role: 'user', parts: [{ text: prompt }] }]
    : [{ role: 'user', content: prompt }];
}

interface ToolOutcome extends DirectApiToolCall {
  ok: boolean;
  output: string;
}

function followup(
  protocol: ProviderMetadata['protocol'],
  turn: DecodedTurn,
  results: ToolOutcome[],
): Wire[] {
  const answers: Wire[] = results.map(({ id, name, ok, output }, index) => {
    switch (protocol) {
      case 'openai':
        return { role: 'tool', tool_call_id: id, content: output };
      case 'openai-responses':
        return { type: 'function_call_output', call_id: id, output };
      case 'anthropic':
        return {
          type: 'tool_result',
          tool_use_id: id,
          content: output,
          ...(ok ? {} : { is_error: true }),
        };
      case 'gemini': {
        const content = records(turn.continuation[0]?.parts).filter((part) =>
          isRecord(part.functionCall),
        )[index];
        const nativeId = record(content?.functionCall).id;
        return {
          functionResponse: {
            name,
            ...(typeof nativeId === 'string' ? { id: nativeId } : {}),
            response: ok ? { output } : { error: output },
          },
        };
      }
    }
  });
  if (protocol === 'anthropic') return [...turn.continuation, { role: 'user', content: answers }];
  if (protocol === 'gemini') return [...turn.continuation, { role: 'user', parts: answers }];
  return [...turn.continuation, ...answers];
}

function resolveModel(options: TestOptions) {
  if (
    !isProviderMetadata(options.provider) ||
    (options.apiKey != null && !isApiKey(options.apiKey))
  )
    throw new Error('Invalid Direct-API provider configuration');
  const model = options.model ?? options.provider.defaultModel;
  if (!isSafeModel(model) || !options.provider.models.includes(model))
    throw new Error('Model is missing from the provider configuration');
  if (redactSensitiveText(model, [options.apiKey ?? '']) !== model)
    throw new Error('Invalid model configuration');
  return model;
}

function apiHeaders(options: DirectApiOptions) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const apiKey = options.apiKey;
  switch (options.provider.protocol) {
    case 'anthropic':
      headers['anthropic-version'] = '2023-06-01';
      if (apiKey) headers['x-api-key'] = apiKey;
      break;
    case 'gemini':
      if (apiKey) headers['x-goog-api-key'] = apiKey;
      break;
    default:
      if (apiKey) headers.authorization = 'Bearer ' + apiKey;
  }
  return headers;
}

async function readJson(response: Response): Promise<Wire> {
  if (!response.body) throw new Error('Provider returned an empty response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let data = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('Provider response exceeded the size limit');
      }
      data += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  const value: unknown = JSON.parse(data + decoder.decode());
  if (!isRecord(value)) throw new Error('Invalid provider response');
  return value;
}

async function request(
  options: DirectApiOptions,
  model: string,
  history: Wire[],
  tools: Tool[],
  signal: AbortSignal,
  test = false,
) {
  const safe = (text: string) => redactSensitiveText(text, [options.apiKey ?? '']);
  try {
    const body = JSON.stringify(requestBody(options, model, history, tools, test));
    if (Buffer.byteLength(body) > 4 * 1024 * 1024)
      throw new Error('Provider request exceeded the size limit');
    const response = await (options.fetch ?? globalThis.fetch)(endpoint(options.provider, model), {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: apiHeaders(options),
      body,
    });
    const decodeError = () => new Error('Provider returned invalid JSON');
    if (!response.ok) {
      const details = await readJson(response).catch((): Wire => ({}));
      const message = string(record(details.error).message) || string(details.message);
      throw new Error(
        'Provider HTTP ' + response.status + (message ? ': ' + safe(message).slice(0, 400) : ''),
      );
    }
    const raw = await readJson(response).catch(() => {
      throw decodeError();
    });
    if (raw.error)
      throw new Error(
        'Provider returned an error' +
          (isRecord(raw.error) && typeof raw.error.message === 'string'
            ? ': ' + safe(raw.error.message).slice(0, 400)
            : ''),
      );
    return decodeTurn(options.provider.protocol, raw);
  } catch (error) {
    if (signal.aborted) throw new Error('Direct-API request cancelled or timed out');
    throw new Error(safe(error instanceof Error ? error.message : 'Direct-API request failed'));
  }
}

function deadline(options: TestOptions, fallback: number) {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? fallback);
  return options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
}

function safeCalls(calls: DirectApiToolCall[], apiKey: string) {
  const safe = (text: string) => redactSensitiveText(text, [apiKey]);
  function scrub(value: unknown): unknown {
    if (typeof value === 'string') return safe(value);
    if (Array.isArray(value)) return value.map(scrub);
    if (isRecord(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [safe(key), scrub(entry)]),
      );
    return value ?? null;
  }
  return calls.map((call) => ({
    id: safe(call.id),
    name: safe(call.name),
    arguments: scrub(call.arguments),
  }));
}

export async function askDirectApi(options: DirectApiOptions): Promise<DirectApiAnswer> {
  const start = Date.now();
  const model = resolveModel(options);
  if (!options.provider.enabled) throw new Error('Direct-API provider is disabled');
  const turn = await request(
    options,
    model,
    initialHistory(options.provider.protocol, options.prompt),
    [],
    deadline(options, 60_000),
  );
  return {
    model,
    durationMs: Date.now() - start,
    usage: turn.usage,
    text: redactSensitiveText(turn.text, [options.apiKey ?? '']),
    toolCalls: safeCalls(turn.toolCalls, options.apiKey ?? ''),
  };
}

function toolProgress(call: DirectApiToolCall): WorkerProgressUpdate {
  const args = isRecord(call.arguments) ? call.arguments : {};
  const label = (description: string, target: unknown) =>
    typeof target === 'string' && target ? description + ': ' + target : description;
  switch (call.name) {
    case 'read_file':
    case 'list_dir':
    case 'search_text':
    case 'search_files':
    case 'glob_files':
      return {
        kind: 'read',
        phase: '读文件',
        summary: label('读取工作区', args.path ?? args.pattern),
      };
    case 'write_file':
    case 'edit_file':
      return { kind: 'edit', phase: '改文件', summary: label('修改文件', args.path) };
    case 'run_command':
      return { kind: 'command', phase: '执行命令', summary: label('执行命令', args.command) };
    default:
      return { kind: 'tool', phase: '调用工具', summary: label('调用工具', call.name) };
  }
}

export async function runDirectApiWorker(
  options: DirectApiWorkerOptions,
): Promise<DirectApiWorkerResult> {
  const start = Date.now();
  const permission = clampPermission(
    options.permission,
    options.permissionCeiling ?? 'workspace-write',
    'direct-api',
  );
  if (permission === 'full-access') throw new Error('Direct-API does not support full-access');
  const model = resolveModel(options);
  if (!options.provider.enabled) throw new Error('Direct-API provider is disabled');
  const maxSteps = options.maxSteps ?? 12;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 50)
    throw new Error('Invalid Direct-API step limit');
  const signal = deadline(options, 300_000);
  const tools = createWorkspaceTools({
    cwd: options.cwd,
    permission,
    commandTimeoutMs: options.commandTimeoutMs,
    signal,
  });
  const history = initialHistory(options.provider.protocol, options.prompt);
  const totals = emptyUsage();
  const messages: string[] = [];
  const safe = (text: string) => redactSensitiveText(text, [options.apiKey ?? '']);
  let calls: DirectApiToolCall[] = [];
  let steps = 0;
  let finishReason: DirectApiWorkerResult['finishReason'] = 'step-limit';
  function report(event: WorkerProgressUpdate) {
    if (options.onProgress && !signal.aborted)
      options.onProgress({
        ...event,
        summary: sanitizeWorkerProgressSummary(event.summary, [options.apiKey ?? '']),
      });
  }
  while (steps < maxSteps) {
    report({ kind: 'thinking', phase: '思考中', summary: `第 ${steps + 1} 轮推理中` });
    const turn = await request(options, model, history, tools.definitions, signal);
    steps++;
    const { inputTokens, outputTokens, cachedInputTokens, totalTokens } = turn.usage;
    totals.inputTokens += inputTokens;
    totals.outputTokens += outputTokens;
    totals.cachedInputTokens += cachedInputTokens;
    totals.totalTokens += totalTokens;
    if (totalTokens > 0 && !signal.aborted) options.onUsage?.({ ...totals });
    if (turn.text) {
      messages.push(safe(turn.text));
      report({ kind: 'output', phase: '生成结果', summary: '正在生成任务结果' });
    }
    calls = turn.toolCalls;
    if (!calls.length) {
      finishReason = 'completed';
      break;
    }
    if (steps === maxSteps) break;
    if (calls.length > 32) throw new Error('Provider returned too many tool calls');
    const outcomes: ToolOutcome[] = [];
    for (const call of calls) {
      if (signal.aborted) throw new Error('Direct-API worker cancelled or timed out');
      if (options.onProgress) report(toolProgress(call));
      const result = await tools.execute(call.name, call.arguments);
      outcomes.push({ ...call, ...result, output: safe(result.output) });
    }
    history.push(...followup(options.provider.protocol, turn, outcomes));
  }
  return {
    text: messages.join('\n'),
    model,
    permission,
    steps,
    finishReason,
    usage: totals,
    toolCalls: safeCalls(calls, options.apiKey ?? ''),
    touchedFiles: tools.touchedFiles().map(safe),
    durationMs: Date.now() - start,
  };
}

export async function testDirectApiProvider(options: TestOptions): Promise<ProviderTestResult> {
  const start = Date.now();
  let model = '';
  try {
    model = resolveModel(options);
    await request(
      { ...options, prompt: 'Reply OK.' },
      model,
      initialHistory(options.provider.protocol, 'Reply OK.'),
      [],
      deadline(options, 10_000),
      true,
    );
    return { ok: true, model, latencyMs: Date.now() - start, message: '连接成功' };
  } catch (error) {
    const message = redactSensitiveText(error instanceof Error ? error.message : '连接失败', [
      options.apiKey ?? '',
    ]);
    return { ok: false, model, latencyMs: Date.now() - start, message };
  }
}
