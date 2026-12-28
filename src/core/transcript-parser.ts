import { constants } from 'node:fs';
import { lstat, open, opendir, realpath, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '../shared/protocol.ts';
import {
  annotateTurnAnomalies,
  isConversationId,
  type TimedTurnMetrics,
  type TurnAnomalyDetail,
  type ContextCategory,
  type TelemetrySnapshot,
  type TurnMetrics,
  type TurnToolCall,
} from '../shared/telemetry.ts';
import { createConversationDbReader, type ConversationDb } from './conversation-db.ts';

const CHUNK_BYTES = 64 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const MAX_FULL_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
const MAX_WORKER_RECORD_BYTES = 8 * 1024 * 1024;
const ANCHOR_BYTES = 64;
const MAX_OPEN_TRANSCRIPTS = 8;
const LATEST_SCAN_MS = 5_000;
const decoder = new TextDecoder('utf-8', { fatal: true });

type Tokens = Pick<TurnMetrics, 'inputTokens' | 'cacheReadTokens' | 'outputTokens'>;
type Compaction = { step: number; detail: TurnAnomalyDetail };
type ToolDetails = Omit<TurnToolCall, 'name' | 'status'> & {
  id: string;
  name: string;
  status: TurnToolCall['status'] | null;
};

type Turn = Tokens & {
  stepIndex: number | null;
  latestStep: number | null;
  userStep?: number;
  startedAt: number | null;
  endedAt: number | null;
  explicitDuration: number | null;
  toolCalls: number;
  model: string | null;
  ttftMs: number | null;
  tools: ToolDetails[];
  toolPositions: Map<string, number>;
  subagentTokens: number;
  pendingSubagentCalls: number;
  currentTokens: number;
  toolTokens: number;
  compaction?: Compaction;
};

const transcriptDetails = new WeakMap<
  TelemetrySnapshot,
  {
    turns: Turn[];
    checkpoints: ReadonlySet<number>;
  }
>();

const zeroTokens = { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };

function amount(value: unknown) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function tokenCount(value: unknown) {
  const count = amount(value);
  return count !== null && count <= 1_000_000_000 ? count : null;
}

function timestamp(value: unknown): number | null {
  if (isRecord(value)) {
    const seconds = amount(value.seconds);
    const nanos = amount(value.nanos) ?? 0;
    return seconds === null ? null : seconds * 1000 + Math.floor(nanos / 1_000_000);
  }
  const numeric = amount(value);
  if (numeric !== null) return numeric < 1e11 ? numeric * 1000 : numeric;
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function elapsed(start: number | null, end: number | null) {
  return start !== null && end !== null && end >= start ? end - start : null;
}

function tokenUsage(row: Record<string, unknown>) {
  const details = isRecord(row.usage) ? row.usage : row;
  return {
    inputTokens: tokenCount(details.input_tokens ?? details.inputTokens),
    cacheReadTokens: tokenCount(
      details.cache_read_tokens ?? details.cache_read_input_tokens ?? details.cacheReadTokens,
    ),
    outputTokens: tokenCount(details.output_tokens ?? details.outputTokens),
  };
}

function accumulate(target: Tokens, usage: ReturnType<typeof tokenUsage>) {
  target.inputTokens += usage.inputTokens ?? 0;
  target.cacheReadTokens += usage.cacheReadTokens ?? 0;
  target.outputTokens += usage.outputTokens ?? 0;
}

function stats({ inputTokens, cacheReadTokens, outputTokens }: Tokens) {
  const input = inputTokens + cacheReadTokens;
  return {
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens: input + outputTokens,
    cacheHitRate: input ? cacheReadTokens / input : 0,
  };
}

function modelContext(model: string | null) {
  const name = model?.toLowerCase().replace(/[_. ]/g, '-') ?? '';
  if (/gemini-1-5-pro/.test(name)) return 2_097_152;
  if (/gemini-(?:1-5|[2-9])/.test(name)) return 1_048_576;
  if (/claude-(?:opus|sonnet)-(?:4-[6-9]|5)|claude-(?:fable|mythos|haiku-5-5)/.test(name))
    return 1_000_000;
  if (name.includes('claude')) return 200_000;
  if (name.includes('gpt-4-1')) return 1_047_576;
  if (/gpt-5-[45](?:\D|$)/.test(name)) return 1_050_000;
  if (name.includes('gpt-5')) return 400_000;
  if (name.includes('gpt-oss')) return 131_072;
  // shortcut: provider defaults are estimates, prefer a context limit recorded by the host.
  return 128_000;
}

function estimateText(value: unknown): number {
  if (typeof value === 'string') return Math.ceil(Buffer.byteLength(value) / 4);
  return isRecord(value) ? estimateText(value.text ?? value.content ?? value.user_response) : 0;
}

function isManualCompaction(input: unknown) {
  if (typeof input !== 'string') return false;
  const opening = '<USER_REQUEST>';
  const start = input.indexOf(opening);
  const end = start < 0 ? -1 : input.indexOf('</USER_REQUEST>', start + opening.length);
  const request = end < 0 ? input : input.slice(start + opening.length, end);
  return /^\/compact(?:\s|$)/i.test(request.trim());
}

function contextCategories(
  used: number,
  system: number,
  tools: number,
  current: number,
): ContextCategory[] {
  current = Math.min(used, current);
  tools = Math.min(used - current, tools);
  system = Math.min(used - current - tools, system);
  return [
    { kind: 'system', tokens: system },
    { kind: 'tools', tokens: tools },
    { kind: 'history', tokens: used - system - tools - current },
    { kind: 'current', tokens: current },
  ];
}

function nonempty(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function measurement(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : amount(value);
}

function toolStatus(value: unknown, error: unknown): ToolDetails['status'] {
  if (error === true || nonempty(error) || isRecord(error)) return 'error';
  const status = nonempty(value)
    .toLowerCase()
    .replace(/^(?:tool_call_|step_)?status_/, '');
  if (/^(?:done|completed?|success|succeeded|finished)$/.test(status)) return 'done';
  if (/^(?:error|failed|failure|cancelled|canceled|timed_out)$/.test(status)) return 'error';
  if (/^(?:pending|queued|waiting|not_started|todo|unstarted)$/.test(status)) return 'pending';
  if (/^(?:running|in_progress|started|executing)$/.test(status)) return 'running';
  return null;
}

const visibleArgumentNames = new Set([
  'path',
  'paths',
  'file',
  'files',
  'file_path',
  'directory',
  'target',
  'command',
  'cmd',
  'args',
  'query',
  'pattern',
  'url',
  'method',
  'limit',
  'offset',
]);

function summarizeArgs(raw: unknown): string | null {
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    if (raw.length > 16_384) return '参数值已隐藏';
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return '参数值已隐藏';
    }
  }
  if (!isRecord(raw)) return raw == null ? null : '参数值已隐藏';
  const keys = Object.keys(raw);
  if (!keys.length) return null;
  // Argument values and arbitrary property names can contain credentials or private content.
  const known = keys.filter((key) => visibleArgumentNames.has(key)).join('、');
  return known ? `参数：${known}（值已隐藏）`.slice(0, 120) : '参数值已隐藏';
}

function mergeTool(primary: ToolDetails, other: ToolDetails): ToolDetails {
  return {
    id: primary.id || other.id,
    name: primary.name || other.name,
    status: primary.status ?? other.status,
    durationMs: primary.durationMs ?? other.durationMs,
    summary:
      primary.summary === '参数值已隐藏' && other.summary
        ? other.summary
        : (primary.summary ?? other.summary),
  };
}

const toolStatusRank: Record<TurnToolCall['status'], number> = {
  pending: 0,
  running: 1,
  done: 2,
  error: 2,
};

function addTool(turn: Turn, tool: ToolDetails) {
  const index = tool.id ? turn.toolPositions.get(tool.id) : undefined;
  const previous = index === undefined ? undefined : turn.tools[index];
  if (index !== undefined && previous) {
    const latest = {
      ...tool,
      status:
        tool.status &&
        previous.status &&
        toolStatusRank[tool.status] < toolStatusRank[previous.status]
          ? previous.status
          : tool.status,
    };
    turn.tools[index] = mergeTool(latest, previous);
  } else {
    if (tool.id) turn.toolPositions.set(tool.id, turn.tools.length);
    turn.tools.push(tool);
  }
}

function publicTools(tools: ToolDetails[]): TurnToolCall[] {
  return tools.map(({ name, status, durationMs, summary }) => ({
    name: name || '工具',
    status: status ?? (durationMs === null ? 'running' : 'done'),
    durationMs,
    summary,
  }));
}

const externalSubagentTool = /(?:^|_)(?:aether|external)_(?:ask|worker_run|wait_workers)$/i;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isExternalSubagentCall(name: string, args: unknown) {
  if (name.toLowerCase() !== 'call_mcp_tool') return externalSubagentTool.test(name);
  const params = typeof args === 'string' ? parseJson(args) : args;
  if (!isRecord(params)) return false;
  const toolName = nonempty(params.ToolName);
  const unquoted = toolName.startsWith('"') ? nonempty(parseJson(toolName)) : toolName;
  return externalSubagentTool.test(unquoted);
}

function firstJsonObject(text: string): unknown {
  // The host places the payload on its own line after the tool timing metadata.
  const lineStart = text.search(/^[^\S\r\n]*\{/m);
  if (lineStart < 0) return null;
  const start = text.indexOf('{', lineStart);
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') index++;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}' && --depth === 0) {
      return parseJson(text.slice(start, index + 1));
    }
  }
  return null;
}

function truncatedWorkers(text: string): unknown[] {
  if (!/\r?\n<truncated \d+ bytes>\r?\n/.test(text)) return [];
  // Match complete worker headers and flat usage objects without entering escaped output strings.
  const field = String.raw`"(?:[^"\\\r\n]|\\.)*"`;
  const scalar = String.raw`(?:${field}|null|true|false|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)`;
  const header = new RegExp(
    String.raw`\{\s*(?:${field}\s*:\s*${scalar}\s*,\s*)*"usage"\s*:\s*\{[^{}]*\}`,
    'g',
  );
  return Array.from(text.matchAll(header), ([fragment]) => parseJson(fragment + '}')).filter(
    (worker) => isRecord(worker) && nonempty(worker.runId),
  );
}

type WorkerReference = { sessionId: string; runId: string };

function workerReference(worker: unknown): WorkerReference[] {
  if (!isRecord(worker) || !isConversationId(worker.sessionId) || !isConversationId(worker.runId))
    return [];
  return [{ sessionId: worker.sessionId, runId: worker.runId }];
}

function wakeupReferences(value: unknown) {
  const response =
    typeof value === 'string' ? firstJsonObject(value.replace(/^\s*<SYSTEM_MESSAGE>/, '')) : value;
  return isRecord(response) && Array.isArray(response.ready)
    ? response.ready.flatMap(workerReference)
    : [];
}

function externalSubagentUsages(value: unknown) {
  const response = typeof value === 'string' ? firstJsonObject(value) : value;
  const workers: unknown[] = isRecord(response)
    ? Array.isArray(response.workers)
      ? response.workers
      : [response]
    : typeof value === 'string'
      ? truncatedWorkers(value)
      : [];
  return workers.flatMap((worker) => {
    if (
      !isRecord(worker) ||
      (worker.kind !== 'codex' && worker.kind !== 'claude' && worker.kind !== 'direct-api') ||
      typeof worker.target !== 'string'
    )
      return [];

    const usage = isRecord(worker.usage) ? worker.usage : {};
    const total = tokenCount(usage.totalTokens);
    const input = tokenCount(usage.inputTokens);
    const output = tokenCount(usage.outputTokens);
    const tokens = total ?? (input !== null && output !== null ? input + output : null);
    const [reference] = workerReference(worker);
    return tokens === null && !reference
      ? []
      : [{ runId: nonempty(worker.runId), tokens: tokens ?? 0, reference }];
  });
}

function toolUsage(row: Record<string, unknown>) {
  const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
  let subagentTokens = 0;
  let pendingSubagentCalls = 0;
  const externalUsages: ReturnType<typeof externalSubagentUsages> = [];
  let toolTokens = 0;
  const tools: ToolDetails[] = [];
  for (const call of calls) {
    if (!isRecord(call)) continue;
    const details = isRecord(call.function) ? call.function : call;
    const args = details.arguments ?? call.args ?? call.tool_args ?? call.parameters;
    toolTokens += estimateText(args ?? call.output);
    const id = nonempty(call.id ?? call.tool_call_id ?? call.toolCallId);
    const name = nonempty(details.name ?? call.tool_name ?? call.toolName);
    const result = isRecord(call.result) ? call.result : undefined;
    const durationMs =
      measurement(call.duration_ms ?? call.durationMs ?? result?.duration_ms) ??
      elapsed(
        timestamp(call.started_at ?? call.created_at),
        timestamp(call.completed_at ?? call.finished_at ?? call.ended_at),
      );
    if (name || id) {
      tools.push({
        id,
        name,
        durationMs,
        status:
          toolStatus(call.status ?? result?.status, call.error ?? result?.error) ??
          (durationMs !== null || call.result != null || call.output != null ? 'done' : null),
        summary: summarizeArgs(args),
      });
    }
    if (isExternalSubagentCall(name, args)) {
      const resultUsages = externalSubagentUsages(call.result);
      const usages = resultUsages.length ? resultUsages : externalSubagentUsages(call.output);
      if (usages.length) {
        for (const usage of usages) externalUsages.push(usage);
        continue;
      }
      pendingSubagentCalls++;
    }
    const explicit = tokenCount(call.subagent_tokens ?? call.subagentTokens);
    if (explicit !== null) {
      subagentTokens += explicit;
    } else if (
      typeof details.name === 'string' &&
      /sub[-_ ]?agent|spawn_agent|run_agent/i.test(details.name)
    ) {
      const result = isRecord(call.result) ? call.result : call;
      const usage = tokenUsage(result);
      subagentTokens +=
        tokenCount(result.total_tokens) ??
        (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.outputTokens ?? 0);
    }
  }
  return {
    toolCalls:
      tokenCount(row.tool_calls ?? row.tool_call_count) ?? Math.max(0, calls.length - tools.length),
    tools,
    subagentTokens: tokenCount(row.subagent_tokens ?? row.subagentTokens) ?? subagentTokens,
    pendingSubagentCalls,
    externalUsages,
    toolTokens: tokenCount(row.tool_tokens) ?? toolTokens,
  };
}

function createTurn(startedAt: number | null, currentTokens = 0): Turn {
  return {
    ...zeroTokens,
    stepIndex: null,
    latestStep: null,
    startedAt,
    endedAt: null,
    explicitDuration: null,
    toolCalls: 0,
    model: null,
    ttftMs: null,
    tools: [],
    toolPositions: new Map(),
    subagentTokens: 0,
    pendingSubagentCalls: 0,
    currentTokens,
    toolTokens: 0,
  };
}

function turnMetrics(turn: Turn | undefined): TimedTurnMetrics | null {
  if (!turn) return null;
  const stepIndex = turn.stepIndex ?? (turn.tools.length ? turn.latestStep : null);
  if (stepIndex === null) return null;
  return {
    ...stats(turn),
    stepIndex,
    durationMs:
      turn.stepIndex === null
        ? null
        : (elapsed(turn.startedAt, turn.endedAt) ?? turn.explicitDuration),
    toolCalls: Math.max(turn.toolCalls, turn.tools.length),
    subagentTokens: turn.subagentTokens,
    model: turn.model,
    ttftMs: turn.ttftMs,
    tools: publicTools(turn.tools),
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    ...(turn.compaction && {
      compacted: true,
      ...(Object.keys(turn.compaction.detail).length && {
        anomalyDetail: { ...turn.compaction.detail },
      }),
    }),
  };
}

type FullUsages = (step: number) => Promise<ReturnType<typeof externalSubagentUsages>>;

function aggregate(conversationId: string, workersDir?: string) {
  const total = { ...zeroTokens };
  const turns: Turn[] = [];
  const seenSubagentRuns = new Map<string, number>();
  const pendingSubagentRuns = new Map<string, { reference: WorkerReference; turn: Turn }>();
  const workerRecords = new Map<string, WorkerUsageRecord>();
  let turn: Turn | undefined;
  let model: string | null = null;
  let contextUsedTokens = 0;
  let hasContextUsage = false;
  let contextMaxTokens = modelContext(null);
  let categories = contextCategories(0, 0, 0, 0);
  const checkpoints = new Set<number>();
  let compactions = 0;
  let pendingCompaction: Compaction | undefined;
  let manualCompactionInput = false;
  let turnInProgress = false;
  let speedTokensPerSec: number | null = null;
  let latestTtftMs: number | null = null;
  let previousPlannerAt: number | null = null;

  function rememberRun(reference: WorkerReference, owner: Turn) {
    if (!workersDir || seenSubagentRuns.has(reference.runId)) return;
    if (!pendingSubagentRuns.has(reference.runId))
      pendingSubagentRuns.set(reference.runId, { reference, turn: owner });
  }

  function addSubagentTokens(runId: string, tokens: number, owner: Turn) {
    if (tokens <= 0) return;
    if (!runId) {
      owner.subagentTokens += tokens;
      return;
    }
    const previous = seenSubagentRuns.get(runId) ?? 0;
    if (tokens <= previous) return;
    seenSubagentRuns.set(runId, tokens);
    pendingSubagentRuns.delete(runId);
    owner.subagentTokens += tokens - previous;
  }

  return {
    async add(row: unknown, fullUsages: FullUsages) {
      if (!isRecord(row) || typeof row.type !== 'string') return false;
      const step = amount(row.step_index);
      if (step === null) return false;
      const type = row.type.replace(/^(?:CORTEX_)?STEP_TYPE_/, '');
      const at = timestamp(row.created_at);
      if (type === 'SYSTEM_MESSAGE') {
        if (workersDir) {
          const references = wakeupReferences(row.content ?? row.system_message ?? row.text ?? row);
          if (references.length) {
            turn ??= createTurn(null);
            for (const reference of references) rememberRun(reference, turn);
          }
        }
        return false;
      }
      if (type === 'USER_INPUT') {
        const input = row.user_input ?? row.content ?? row.text;
        manualCompactionInput = isManualCompaction(input);
        if (turn && (turn.stepIndex !== null || turn.tools.length)) turns.push(turn);
        else if (turn?.compaction && !pendingCompaction?.detail.manualCompaction)
          pendingCompaction = turn.compaction;
        turn = createTurn(at, tokenCount(row.current_tokens) ?? estimateText(input));
        turn.userStep = step;
        turnInProgress = true;
        previousPlannerAt = null;
        return true;
      }
      if (type === 'CHECKPOINT') {
        checkpoints.add(step);
        compactions++;
        const detail: TurnAnomalyDetail = hasContextUsage
          ? { prevContextTokens: contextUsedTokens }
          : {};
        const compaction = { step, detail };
        if (turn?.stepIndex === null && manualCompactionInput) {
          detail.manualCompaction = true;
          const { inputTokens, cacheReadTokens } = tokenUsage(row);
          if (!hasContextUsage && (inputTokens !== null || cacheReadTokens !== null))
            detail.prevContextTokens = (inputTokens ?? 0) + (cacheReadTokens ?? 0);
          pendingCompaction = compaction;
        } else if (
          turn &&
          (turnInProgress || (at !== null && turn.endedAt !== null && at < turn.endedAt))
        ) {
          if (!turn.compaction?.detail.manualCompaction) turn.compaction = compaction;
        } else if (!pendingCompaction?.detail.manualCompaction) pendingCompaction = compaction;
        return true;
      }
      if (type !== 'PLANNER_RESPONSE' && type !== 'GENERIC' && !Array.isArray(row.tool_calls))
        return false;

      const tools = toolUsage(row);
      turn ??= createTurn(null);
      if (pendingCompaction && type === 'PLANNER_RESPONSE') {
        if (
          pendingCompaction.detail.manualCompaction ||
          pendingCompaction.step > (turn.compaction?.step ?? -1)
        )
          turn.compaction = pendingCompaction;
        pendingCompaction = undefined;
      }
      turn.latestStep = Math.max(turn.latestStep ?? step, step);
      turn.toolCalls += tools.toolCalls;
      for (const tool of tools.tools) addTool(turn, tool);
      turn.subagentTokens += tools.subagentTokens;
      if (type === 'GENERIC' && turn.pendingSubagentCalls > 0) {
        let usages = externalSubagentUsages(row.content);
        if (
          !usages.length &&
          Array.isArray(row.truncated_fields) &&
          row.truncated_fields.includes('content')
        ) {
          usages = await fullUsages(step);
        }
        if (usages.length) {
          turn.pendingSubagentCalls--;
          for (const usage of usages) tools.externalUsages.push(usage);
        }
      }
      turn.pendingSubagentCalls += tools.pendingSubagentCalls;
      for (const { runId, tokens, reference } of tools.externalUsages) {
        if (reference && !tokens) rememberRun(reference, turn);
        const pending = pendingSubagentRuns.get(runId);
        const owner =
          pending && pending.reference.sessionId === reference?.sessionId ? pending.turn : turn;
        addSubagentTokens(runId, tokens, owner);
      }
      turn.toolTokens += tools.toolTokens;
      if (at !== null && (turn.endedAt === null || at > turn.endedAt)) turn.endedAt = at;

      const usage = tokenUsage(row);
      const hasContext = usage.inputTokens !== null || usage.cacheReadTokens !== null;
      if (hasContext) {
        hasContextUsage = true;
        contextUsedTokens = (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0);
        if (turn.compaction && type === 'PLANNER_RESPONSE')
          turn.compaction.detail.afterContextTokens ??= contextUsedTokens;
        categories = contextCategories(
          contextUsedTokens,
          tokenCount(row.system_tokens) ?? estimateText(row.system_prompt),
          turn.toolTokens,
          turn.currentTokens,
        );
      }
      if (type === 'PLANNER_RESPONSE' || hasContext || usage.outputTokens !== null) {
        accumulate(total, usage);
        accumulate(turn, usage);
      }
      const nextModel = nonempty(row.model ?? row.model_name ?? row.modelName);
      if (nextModel) turn.model = nextModel;
      if (type !== 'PLANNER_RESPONSE') return true;

      const explicitLimit = tokenCount(row.context_max_tokens ?? row.context_window);
      if (explicitLimit || (nextModel && nextModel !== model))
        contextMaxTokens = explicitLimit || modelContext(nextModel);
      if (nextModel) model = nextModel;
      const duration = measurement(row.duration_ms ?? row.generation_duration_ms);
      const firstAt = timestamp(row.first_token_at);
      const finishedAt = timestamp(row.completed_at) ?? at;
      if (finishedAt !== null && (turn.endedAt === null || finishedAt > turn.endedAt))
        turn.endedAt = finishedAt;
      const explicitTtft = measurement(row.ttft_ms ?? row.time_to_first_token_ms);
      turn.ttftMs ??=
        explicitTtft ?? (turn.stepIndex === null ? elapsed(turn.startedAt, firstAt ?? at) : null);
      latestTtftMs = turn.ttftMs;
      turn.stepIndex = step;
      if (duration !== null) turn.explicitDuration = (turn.explicitDuration ?? 0) + duration;
      const generationMs =
        elapsed(firstAt, finishedAt) ??
        duration ??
        elapsed(previousPlannerAt ?? turn.startedAt, at);
      if (usage.outputTokens !== null && generationMs && generationMs > 0)
        speedTokensPerSec = (usage.outputTokens * 1000) / generationMs;
      previousPlannerAt = finishedAt;
      turnInProgress = tools.toolCalls > 0 || tools.tools.length > 0;
      return true;
    },
    async refreshSubagentUsage() {
      if (!workersDir) return false;
      const records = new Map<string, WorkerUsageRecord | null>();
      let changed = false;
      for (const {
        reference: { sessionId, runId },
        turn: owner,
      } of pendingSubagentRuns.values()) {
        if (!records.has(sessionId)) {
          records.set(
            sessionId,
            await readWorkerUsage(workersDir, sessionId, workerRecords.get(sessionId)),
          );
        }
        const record = records.get(sessionId);
        if (record?.runId !== runId || record.tokens <= 0) continue;
        addSubagentTokens(runId, record.tokens, owner);
        changed = true;
      }
      workerRecords.clear();
      for (const {
        reference: { sessionId },
      } of pendingSubagentRuns.values()) {
        const record = records.get(sessionId);
        if (record) workerRecords.set(sessionId, record);
      }
      return changed;
    },
    snapshot(): TelemetrySnapshot {
      const recordedTurns =
        turn && (turn.stepIndex !== null || turn.tools.length) ? [...turns, turn] : turns;
      const metrics = annotateTurnAnomalies(
        recordedTurns.map(turnMetrics).filter((entry) => entry !== null),
      );
      const snapshot: TelemetrySnapshot = {
        ...stats(total),
        conversationId,
        model,
        contextUsedTokens,
        contextMaxTokens,
        contextPercent: Math.min(100, (contextUsedTokens / contextMaxTokens) * 100),
        contextCategories: categories,
        compactions,
        speedTokensPerSec,
        latestTtftMs,
        turns: metrics,
      };
      transcriptDetails.set(snapshot, {
        turns: recordedTurns
          .filter(
            (entry) =>
              entry.stepIndex !== null || (entry.tools.length && entry.latestStep !== null),
          )
          .map((entry) => ({
            ...entry,
            tools: entry.tools.slice(),
            ...(entry.compaction && {
              compaction: { ...entry.compaction, detail: { ...entry.compaction.detail } },
            }),
          })),
        checkpoints: new Set(checkpoints),
      });
      return snapshot;
    },
  };
}

function createJsonlReader<Context>(
  onRow: (row: unknown, context: Context) => void | Promise<void>,
) {
  let parts: Buffer[] = [];
  let lineBytes = 0;
  let dropping = false;
  let tailChanged = false;
  return {
    offset: 0,
    anchor: Buffer.alloc(0),
    async append(chunk: Buffer, context: Context) {
      tailChanged = true;
      let start = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
        const segment = chunk.subarray(start, end);
        if (!dropping && lineBytes + segment.length <= MAX_LINE_BYTES) {
          const line = parts.length ? Buffer.concat([...parts, segment]) : segment;
          await parse(line, context);
        }
        parts = [];
        lineBytes = 0;
        dropping = false;
        start = end + 1;
      }
      const tail = chunk.subarray(start);
      if (tail.length && !dropping) {
        lineBytes += tail.length;
        if (lineBytes <= MAX_LINE_BYTES) parts.push(Buffer.from(tail));
        else {
          parts = [];
          dropping = true;
        }
      }
      this.offset += chunk.length;
      this.anchor =
        chunk.length >= ANCHOR_BYTES
          ? Buffer.from(chunk.subarray(-ANCHOR_BYTES))
          : Buffer.concat([this.anchor, chunk]).subarray(-ANCHOR_BYTES);
    },
    async finish(context: Context) {
      // JSONL allows the final complete record to omit its newline.
      if (tailChanged && !dropping) {
        const last = parts.findLast((part) => part.some((byte) => byte > 32));
        if (
          last?.findLast((byte) => byte > 32) === 125 &&
          (await parse(Buffer.concat(parts), context))
        ) {
          parts = [];
          lineBytes = 0;
        }
      }
      tailChanged = false;
    },
  };
  async function parse(line: Buffer, context: Context) {
    let row: unknown;
    try {
      row = JSON.parse(decoder.decode(line));
    } catch {
      return false;
    }
    await onRow(row, context);
    return true;
  }
}

function createReader(id: string, dev: number, ino: number, workersDir?: string) {
  const data = aggregate(id, workersDir);
  let dirty = false;
  let snapshot: TelemetrySnapshot | null = null;
  const lines = createJsonlReader(async (row, fullUsages: FullUsages) => {
    dirty = (await data.add(row, fullUsages)) || dirty;
  });
  return {
    ...lines,
    dev,
    ino,
    mtimeMs: 0,
    size: 0,
    unresolvedFullRevision: undefined as string | null | undefined,
    async finish(fullUsages: FullUsages) {
      await lines.finish(fullUsages);
      dirty = (await data.refreshSubagentUsage()) || dirty;
      if (dirty) {
        snapshot = data.snapshot();
        dirty = false;
      }
      return snapshot;
    },
  };
}

async function readJsonl<Context>(
  file: FileHandle,
  size: number,
  reader: Pick<ReturnType<typeof createJsonlReader<Context>>, 'offset' | 'append'>,
  context: Context,
) {
  const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size - reader.offset));
  while (reader.offset < size) {
    const length = Math.min(buffer.length, size - reader.offset);
    const { bytesRead } = await file.read(buffer, 0, length, reader.offset);
    if (!bytesRead) break;
    await reader.append(buffer.subarray(0, bytesRead), context);
  }
}

const transcriptNames = ['transcript.jsonl', 'transcript_full.jsonl'] as const;
const transcriptOpenFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

type WorkerUsageRecord = { revision: string; runId: string | null; tokens: number };

async function readWorkerUsage(
  workersDir: string,
  sessionId: string,
  cached: WorkerUsageRecord | undefined,
): Promise<WorkerUsageRecord | null> {
  const path = join(workersDir, sessionId + '.json');
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > MAX_WORKER_RECORD_BYTES) return null;
    const revision = [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':');
    if (cached?.revision === revision) return cached;
    const file = await open(path, transcriptOpenFlags);
    try {
      const opened = await file.stat();
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) return null;
      const buffer = Buffer.alloc(stat.size);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== buffer.length) return null;
      const record = parseJson(buffer.toString('utf8'));
      if (
        !isRecord(record) ||
        (record.sessionId !== undefined && record.sessionId !== sessionId) ||
        !isConversationId(record.runId) ||
        !isRecord(record.usage)
      )
        return { revision, runId: null, tokens: 0 };
      return { revision, runId: record.runId, tokens: tokenCount(record.usage.totalTokens) ?? 0 };
    } finally {
      await file.close();
    }
  } catch {
    // A worker record may not exist yet or may be replaced during this poll.
    return null;
  }
}

async function fullTranscriptRevision(path: string) {
  const stat = await lstat(path).catch(() => null);
  return stat?.isFile() && stat.size <= MAX_FULL_TRANSCRIPT_BYTES
    ? [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':')
    : null;
}

async function indexFullUsages(path: string) {
  const usages = new Map<number, ReturnType<typeof externalSubagentUsages>>();
  try {
    const file = await open(path, transcriptOpenFlags);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > MAX_FULL_TRANSCRIPT_BYTES) return usages;
      const reader = createJsonlReader((row) => {
        if (!isRecord(row)) return;
        const step = amount(row.step_index);
        if (step === null) return;
        const found = externalSubagentUsages(row.content);
        if (found.length) usages.set(step, found);
      });
      await readJsonl(file, stat.size, reader, undefined);
      await reader.finish(undefined);
    } finally {
      await file.close();
    }
  } catch {
    // The full transcript is optional and may be unavailable during a host write.
  }
  return usages;
}

async function transcriptDirectory(root: string, id: string) {
  const path = join(root, id, '.system_generated', 'logs');
  // Verify parent components before opening the final path without following symlinks.
  return (await realpath(path)) === path ? path : null;
}

async function openTranscript(dir: string) {
  for (const name of transcriptNames) {
    try {
      return { file: await open(join(dir, name), transcriptOpenFlags), name };
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') throw error;
    }
  }
  return null;
}

const categoryKind = new Map<string, ContextCategory['kind']>([
  ['system prompt', 'system'],
  ['skills', 'system'],
  ['rules', 'system'],
  ['plugins', 'system'],
  ['subagents', 'system'],
  ['tools', 'tools'],
  ['system tools', 'tools'],
  ['mcp tools', 'tools'],
  ['messages', 'history'],
  ['chat messages', 'history'],
  ['current', 'current'],
  ['current message', 'current'],
  ['user', 'current'],
  ['user message', 'current'],
]);

function apportionContext(categories: ContextCategory[], used: number): ContextCategory[] {
  const sum = categories.reduce((total, item) => total + item.tokens, 0);
  if (!sum) return contextCategories(used, 0, 0, 0);
  let cumulative = 0;
  return categories.map(({ kind, tokens }) => {
    const before = Math.round((cumulative / sum) * used);
    cumulative += tokens;
    return { kind, tokens: Math.round((cumulative / sum) * used) - before };
  });
}

type GenerationContext = NonNullable<ConversationDb['generations'][number]['context']>;

function databaseContextCategories(categories: GenerationContext['categories']): ContextCategory[] {
  const breakdown = { system: 0, tools: 0, history: 0, current: 0 };
  for (const category of categories) {
    const label = category.label.trim().toLowerCase();
    if (label === 'free space') continue;
    const kind = categoryKind.get(label);
    const childTotal = category.children.reduce((sum, child) => sum + child.tokens, 0);
    const tokens = category.tokens ?? childTotal;
    if (label === 'chat messages' || label === 'messages') {
      const lastInput = category.children.findLast(({ label }) =>
        /^(?:\d+\s*:\s*)?user_input$/i.test(label.trim()),
      );
      const current = Math.min(tokens, lastInput?.tokens ?? 0);
      breakdown.current += current;
      breakdown.history += tokens - current;
    } else if (kind || !childTotal) {
      breakdown[kind ?? 'history'] += tokens;
    } else {
      for (const child of category.children) {
        const childKind = categoryKind.get(child.label.trim().toLowerCase()) ?? 'history';
        breakdown[childKind] += (tokens / childTotal) * child.tokens;
      }
    }
  }
  return [
    { kind: 'system', tokens: breakdown.system },
    { kind: 'tools', tokens: breakdown.tools },
    { kind: 'history', tokens: breakdown.history },
    { kind: 'current', tokens: breakdown.current },
  ];
}

function databaseContext(database: ConversationDb, transcript: TelemetrySnapshot | null) {
  const { generations, checkpoints } = database;
  const landed = generations.findLast(
    ({ providerInputTokens, context, stepIndices }) =>
      (providerInputTokens ?? 0) > 0 || (context !== null && stepIndices.length > 0),
  );
  const active = landed ?? generations.findLast(({ context }) => context !== null);
  const model =
    active?.modelName ??
    generations.findLast(({ index, modelName }) => modelName && (!active || index < active.index))
      ?.modelName ??
    transcript?.model ??
    null;
  const context = active?.context;
  const recordedLimit =
    context?.maxTokens ||
    generations.findLast(
      ({ index, modelName, context }) =>
        active &&
        index < active.index &&
        model !== null &&
        modelName === model &&
        context?.maxTokens,
    )?.context?.maxTokens;
  const contextMaxTokens = recordedLimit || transcript?.contextMaxTokens || modelContext(model);
  const providerInputTokens = active?.providerInputTokens ?? 0;
  const baseUsed =
    providerInputTokens > 0
      ? providerInputTokens
      : (context?.usedTokens ?? transcript?.contextUsedTokens ?? 0);
  const categories = context?.categories.length
    ? databaseContextCategories(context.categories)
    : (transcript?.contextCategories ?? []);
  let contextUsedTokens = baseUsed;
  let breakdown = apportionContext(categories, baseUsed);
  const lastStep = landed?.stepIndices.reduce((max, index) => Math.max(max, index), -1) ?? -1;
  if (baseUsed > 0 && lastStep >= 0 && checkpoints.some((step) => step > lastStep)) {
    const system = breakdown.find(({ kind }) => kind === 'system')?.tokens ?? 0;
    const tools = breakdown.find(({ kind }) => kind === 'tools')?.tokens ?? 0;
    const summary = Math.min(Math.round(baseUsed * 0.12), 12_000);
    contextUsedTokens = Math.min(baseUsed - 1, system + tools + summary);
    breakdown = contextCategories(contextUsedTokens, system, tools, 0);
  }
  return {
    model,
    contextUsedTokens,
    contextMaxTokens,
    contextPercent: Math.min(100, (contextUsedTokens / contextMaxTokens) * 100),
    contextCategories: breakdown,
  };
}

function firstStepAtOrAfter(steps: readonly number[], target: number) {
  let low = 0;
  let high = steps.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (steps[mid]! < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

type DatabaseStep = ConversationDb['steps'] extends Map<number, infer Step> ? Step : never;
const USER_INPUT = 14;
const PLANNER_RESPONSE = 15;

function addDatabaseStep(turn: Turn, step: DatabaseStep) {
  const start = step.startedMs ?? step.createdMs ?? step.viewableMs;
  const end = step.completedMs ?? step.finishedMs;
  if (start !== null) turn.startedAt = Math.min(turn.startedAt ?? start, start);
  if (end !== null) turn.endedAt = Math.max(turn.endedAt ?? end, end);
  if (!step.toolCallId && !step.toolName) return;
  addTool(turn, {
    id: step.toolCallId,
    name: step.toolName,
    status: toolStatus(step.status, step.failed) ?? (end === null ? null : 'done'),
    durationMs: elapsed(start, end),
    summary: summarizeArgs(step.toolArgs),
  });
}

function databaseTurns({ generations, steps }: ConversationDb) {
  const userSteps = [...steps]
    .filter(([, step]) => step.stepType === USER_INPUT)
    .map(([index]) => index)
    .sort((a, b) => a - b);
  const groups = new Map<
    number,
    { turn: Turn; linked: Set<number>; userStep: number | undefined }
  >();
  const userAt = (index: number) => userSteps[firstStepAtOrAfter(userSteps, index + 1) - 1];
  const total = { ...zeroTokens };
  const unlinked = { ...zeroTokens };
  for (const generation of generations) {
    accumulate(total, generation);
    let last = -1;
    let planner = -1;
    for (const index of generation.stepIndices) {
      last = Math.max(last, index);
      if (steps.get(index)?.stepType === PLANNER_RESPONSE) planner = Math.max(planner, index);
    }
    const anchor = planner >= 0 ? planner : last;
    if (anchor < 0) {
      accumulate(unlinked, generation);
      continue;
    }
    const userStep = userAt(anchor);
    const key = userStep ?? anchor;
    const group = groups.get(key) ?? {
      turn: createTurn(null),
      linked: new Set<number>(),
      userStep,
    };
    const { turn, linked } = group;
    turn.stepIndex = Math.max(turn.stepIndex ?? anchor, anchor);
    accumulate(turn, generation);
    turn.model = nonempty(generation.modelName) || turn.model;
    turn.ttftMs ??= generation.ttftMs;
    const { ttftMs, streamingMs } = generation;
    if (ttftMs !== null || streamingMs !== null)
      turn.explicitDuration = (turn.explicitDuration ?? 0) + (ttftMs ?? 0) + (streamingMs ?? 0);
    for (const index of generation.stepIndices) {
      if (userAt(index) === userStep) linked.add(index);
    }
    groups.set(key, group);
  }

  // A persisted user/tool sequence can precede its generation metadata.
  for (const [index, step] of steps) {
    const userStep = userAt(index);
    if (userStep === undefined || (!step.toolCallId && !step.toolName)) continue;
    if (!groups.has(userStep)) {
      groups.set(userStep, { turn: createTurn(null), linked: new Set(), userStep });
    }
    const { turn } = groups.get(userStep)!;
    turn.latestStep = Math.max(turn.latestStep ?? index, index);
  }

  const stepIndex = (turn: Turn) => turn.stepIndex ?? turn.latestStep ?? -1;
  const turns = [...groups.values()].sort((a, b) => stepIndex(a.turn) - stepIndex(b.turn));
  const anchors = turns.map(({ turn }) => stepIndex(turn));
  const linkedSteps = new Set(turns.flatMap(({ linked }) => [...linked]));
  for (const [index, step] of steps) {
    if (linkedSteps.has(index)) continue;
    const user = userAt(index);
    if (user !== undefined) groups.get(user)?.linked.add(index);
    else if (step.toolCallId || step.toolName)
      turns[firstStepAtOrAfter(anchors, index)]?.linked.add(index);
  }
  for (const { turn, linked } of turns) {
    for (const index of [...linked].sort((a, b) => a - b)) {
      const step = steps.get(index);
      if (step) addDatabaseStep(turn, step);
    }
  }
  return { turns, total, unlinked };
}

function mergeDatabaseTurn(target: Turn, source: Turn) {
  accumulate(target, source);
  target.model = source.model ?? target.model;
  target.ttftMs ??= source.ttftMs;
  if (source.compaction) target.compaction ??= source.compaction;
  if (source.startedAt !== null)
    target.startedAt = Math.min(target.startedAt ?? source.startedAt, source.startedAt);
  if (source.endedAt !== null)
    target.endedAt = Math.max(target.endedAt ?? source.endedAt, source.endedAt);
  if (source.explicitDuration !== null)
    target.explicitDuration = (target.explicitDuration ?? 0) + source.explicitDuration;
  for (const tool of source.tools) addTool(target, tool);
}

function fuseTools(database: ToolDetails[], transcript: ToolDetails[]) {
  const merged = [...database];
  const available = new Set(database.keys());
  const byId = new Map(database.flatMap(({ id }, index) => (id ? [[id, index] as const] : [])));
  const unmatched: ToolDetails[] = [];
  for (const tool of transcript) {
    const index = tool.id ? byId.get(tool.id) : undefined;
    if (index === undefined) unmatched.push(tool);
    else {
      const previous = database[index]!;
      merged[index] = mergeTool(previous, tool);
      available.delete(index);
    }
  }
  for (const tool of unmatched) {
    const index = [...available].find((candidate) => {
      const previous = database[candidate]!;
      return (
        (!tool.id || !previous.id) &&
        (!tool.name || !previous.name || tool.name.toLowerCase() === previous.name.toLowerCase())
      );
    });
    if (index === undefined) merged.push(tool);
    else {
      merged[index] = mergeTool(database[index]!, tool);
      available.delete(index);
    }
  }
  return publicTools(merged);
}

function fuseDatabase(
  id: string,
  database: ConversationDb,
  transcript: TelemetrySnapshot | null,
): TelemetrySnapshot | null {
  const { generations, checkpoints } = database;

  const details = transcript ? transcriptDetails.get(transcript) : undefined;
  const loggedDetails = details?.turns ?? [];
  const logged = loggedDetails.map(turnMetrics).filter((entry) => entry !== null);
  const endpoints = logged.map(({ stepIndex }) => stepIndex);
  const { turns: databaseGroups, total: databaseTotal, unlinked } = databaseTurns(database);
  if (!databaseGroups.length && !generations.length && !checkpoints.length) return transcript;
  const loggedByUser = new Map<number, number>();
  for (const [index, { userStep }] of loggedDetails.entries()) {
    if (userStep !== undefined) loggedByUser.set(userStep, index);
  }
  const databaseCompactions = new Map<number, TurnAnomalyDetail>();
  if (checkpoints.length) {
    const contexts = generations
      .flatMap((generation) => {
        const step = generation.stepIndices.reduce((max, index) => Math.max(max, index), -1);
        const tokens = generation.context?.usedTokens ?? generation.providerInputTokens;
        return step >= 0 && tokens !== null ? [{ step, tokens }] : [];
      })
      .sort((a, b) => a.step - b.step);
    const generationSteps = contexts.map(({ step }) => step);
    const databaseEndpoints = databaseGroups.map(
      ({ turn }) => turn.stepIndex ?? turn.latestStep ?? -1,
    );
    for (const step of checkpoints) {
      const turn = databaseGroups[firstStepAtOrAfter(databaseEndpoints, step)]?.turn;
      if (!turn) continue;
      const next = firstStepAtOrAfter(generationSteps, step + 1);
      const before = contexts[next - 1];
      const after = contexts[next];
      const detail = {
        ...(before && { prevContextTokens: before.tokens }),
        ...(after &&
          turn.stepIndex !== null &&
          after.step <= turn.stepIndex && { afterContextTokens: after.tokens }),
      };
      databaseCompactions.set(step, detail);
      if (!details?.checkpoints.has(step)) turn.compaction = { step, detail };
    }
  }
  const dbFirst = databaseGroups[0]?.turn.stepIndex;
  const dbLast = databaseGroups.at(-1)?.turn.stepIndex;
  const first = endpoints[0];
  const last = endpoints.at(-1);
  // A complete set from another step numbering scheme can still align by turn order.
  const ordinalMatch =
    databaseGroups.length === logged.length &&
    logged.length > 0 &&
    first !== undefined &&
    last !== undefined &&
    dbFirst != null &&
    dbLast != null &&
    (dbLast < first ||
      (dbFirst > last && databaseGroups.every(({ userStep }) => userStep === undefined)));
  const aligned = new Map<number, { turn: Turn; userStep: number | undefined; score: number }>();
  const extra: TimedTurnMetrics[] = [];
  for (const [ordinal, { turn, userStep }] of databaseGroups.entries()) {
    const metrics = turnMetrics(turn);
    if (!metrics) continue;
    const userMatch = userStep === undefined ? undefined : loggedByUser.get(userStep);
    const position = firstStepAtOrAfter(endpoints, metrics.stepIndex);
    const earlier = endpoints[position - 1];
    const fallsInEarlierTurn =
      userStep !== undefined &&
      earlier !== undefined &&
      userStep <= earlier &&
      endpoints[position] !== metrics.stepIndex;
    const index =
      userMatch !== undefined
        ? userMatch
        : ordinalMatch
          ? ordinal
          : fallsInEarlierTurn
            ? position - 1
            : position;
    const loggedUser = loggedDetails?.[index]?.userStep;
    if (
      !logged[index] ||
      (!ordinalMatch &&
        loggedUser !== undefined &&
        userStep !== undefined &&
        loggedUser !== userStep)
    ) {
      extra.push(metrics);
      continue;
    }

    const score = userMatch !== undefined ? 2 : endpoints[index] === metrics.stepIndex ? 1 : 0;
    const previous = aligned.get(index);
    // Without user anchors, preserve the existing interval grouping for generation fragments.
    if (previous && userStep === undefined && previous.userStep === undefined) {
      mergeDatabaseTurn(previous.turn, turn);
    } else if (previous && previous.score > score) {
      extra.push(metrics);
    } else {
      const displaced = previous && turnMetrics(previous.turn);
      if (displaced) extra.push(displaced);
      aligned.set(index, {
        turn: { ...turn, tools: turn.tools.slice(), toolPositions: new Map(turn.toolPositions) },
        userStep,
        score,
      });
    }
  }

  const turns = logged
    .map((turn, index): TimedTurnMetrics => {
      const db = aligned.get(index)?.turn;
      if (!db) return turn;
      const dbStats = stats(db);
      const loggedTurn = loggedDetails[index];
      const tools = fuseTools(db.tools, loggedTurn?.tools ?? []);
      const checkpoint = loggedTurn?.compaction?.step;
      const supplement =
        checkpoint === undefined || ordinalMatch ? undefined : databaseCompactions.get(checkpoint);
      const detail = turn.compacted
        ? { ...supplement, ...turn.anomalyDetail }
        : db.compaction?.detail;
      return {
        ...turn,
        ...(dbStats.totalTokens ? dbStats : {}),
        model: db.model ?? turn.model ?? null,
        ttftMs: db.ttftMs ?? turn.ttftMs ?? null,
        startedAt: turn.startedAt ?? db.startedAt,
        endedAt: turn.endedAt ?? db.endedAt,
        ...(db.compaction && { compacted: true }),
        ...(detail && Object.keys(detail).length && { anomalyDetail: detail }),
        durationMs: turn.durationMs ?? elapsed(db.startedAt, db.endedAt) ?? db.explicitDuration,
        tools,
        toolCalls: Math.max(turn.toolCalls, db.tools.length, tools.length),
      };
    })
    .concat(extra)
    .sort((a, b) => a.stepIndex - b.stepIndex);

  let total = stats(databaseTotal);
  if (transcript && (!databaseGroups.length || !logged.length)) {
    if (transcript.totalTokens && (!databaseGroups.length || !total.totalTokens))
      total = stats(transcript);
  } else if (transcript) {
    const combined = { ...unlinked };
    const loggedTotal = { ...zeroTokens };
    for (const turn of logged) accumulate(loggedTotal, turn);
    for (const turn of turns) accumulate(combined, turn);
    accumulate(combined, {
      inputTokens: Math.max(0, transcript.inputTokens - loggedTotal.inputTokens),
      cacheReadTokens: Math.max(0, transcript.cacheReadTokens - loggedTotal.cacheReadTokens),
      outputTokens: Math.max(0, transcript.outputTokens - loggedTotal.outputTokens),
    });
    total = stats(combined);
  }

  const speed = generations.findLast(
    ({ outputTokens, streamingMs }) => outputTokens && streamingMs,
  );
  const latest = turns.at(-1);
  const lastModel = latest?.model ?? generations.findLast(({ modelName }) => modelName)?.modelName;
  return {
    ...total,
    conversationId: id,
    ...databaseContext(database, transcript),
    ...(lastModel ? { model: lastModel } : {}),
    compactions: Math.max(checkpoints.length, transcript?.compactions ?? 0),
    speedTokensPerSec: speed?.streamingMs
      ? (speed.outputTokens * 1000) / speed.streamingMs
      : (transcript?.speedTokensPerSec ?? null),
    latestTtftMs:
      latest?.ttftMs ??
      generations.findLast(({ ttftMs }) => ttftMs !== null)?.ttftMs ??
      transcript?.latestTtftMs ??
      null,
    turns: annotateTurnAnomalies(turns),
  };
}

export function createTranscriptParser(
  brainDir: string,
  conversationsDir?: string,
  workersDir?: string,
) {
  const databases = conversationsDir ? createConversationDbReader(conversationsDir) : undefined;
  const readers = new Map<string, ReturnType<typeof createReader>>();
  const fused = new WeakMap<
    ConversationDb,
    { transcript: TelemetrySnapshot | null; snapshot: TelemetrySnapshot | null }
  >();
  const pending = new Map<string, Promise<TelemetrySnapshot | null>>();
  let mostRecent: string | null = null;
  let lastScan = -Infinity;
  let scanning: Promise<string | null> | undefined;

  async function readFile(id: string) {
    try {
      const root = await realpath(brainDir);
      const dir = await transcriptDirectory(root, id);
      const transcript = dir ? await openTranscript(dir) : null;
      if (!dir || !transcript) {
        readers.delete(id);
        return null;
      }
      const { file, name } = transcript;
      try {
        const stat = await file.stat();
        if (!stat.isFile()) {
          readers.delete(id);
          return null;
        }
        let reader = readers.get(id);
        readers.delete(id);
        if (
          reader &&
          (reader.dev !== stat.dev || reader.ino !== stat.ino || reader.offset > stat.size)
        )
          reader = undefined;
        if (
          reader &&
          reader.offset &&
          (reader.size !== stat.size || reader.mtimeMs !== stat.mtimeMs)
        ) {
          // A truncate-and-refill can grow past the old offset between polls.
          const boundary = Buffer.alloc(reader.anchor.length);
          const { bytesRead } = await file.read(
            boundary,
            0,
            boundary.length,
            reader.offset - boundary.length,
          );
          if (bytesRead !== boundary.length || !boundary.equals(reader.anchor)) reader = undefined;
        }
        const fullPath = join(dir, transcriptNames[1]);
        if (
          reader?.unresolvedFullRevision !== undefined &&
          reader.unresolvedFullRevision !== (await fullTranscriptRevision(fullPath))
        ) {
          // Replay compact rows in order when the host writes the missing full result later.
          reader = undefined;
        }
        const current = reader ?? createReader(id, stat.dev, stat.ino, workersDir);
        let fullIndex: ReturnType<typeof indexFullUsages> | undefined;
        let fullRevision: string | null = null;
        const fullUsages: FullUsages = async (step) => {
          if (name === transcriptNames[1]) return [];
          if (!fullIndex) {
            fullRevision = await fullTranscriptRevision(fullPath);
            fullIndex = indexFullUsages(fullPath);
          }
          const usages = (await fullIndex).get(step);
          if (!usages) current.unresolvedFullRevision = fullRevision;
          return usages ?? [];
        };
        await readJsonl(file, stat.size, current, fullUsages);
        current.mtimeMs = stat.mtimeMs;
        current.size = stat.size;
        readers.set(id, current);
        const oldest = readers.keys().next().value;
        if (readers.size > MAX_OPEN_TRANSCRIPTS && oldest) readers.delete(oldest);
        return await current.finish(fullUsages);
      } finally {
        await file.close();
      }
    } catch {
      readers.delete(id);
      return null;
    }
  }

  async function scan() {
    const databaseLatest = await databases?.latest();
    let latest = databaseLatest?.id ?? null;
    let timestamp = databaseLatest?.mtimeMs ?? -Infinity;
    try {
      const root = await realpath(brainDir);
      const entries = await opendir(root);
      for await (const entry of entries) {
        if (!entry.isDirectory() || !isConversationId(entry.name)) continue;
        try {
          const dir = await transcriptDirectory(root, entry.name);
          if (!dir) continue;
          for (const name of transcriptNames) {
            const stat = await lstat(join(dir, name)).catch(() => null);
            if (
              stat?.isFile() &&
              (stat.mtimeMs > timestamp ||
                (stat.mtimeMs === timestamp && entry.name > (latest ?? '')))
            ) {
              timestamp = stat.mtimeMs;
              latest = entry.name;
            }
          }
        } catch {
          // A conversation directory may disappear between enumeration and stat.
        }
      }
    } catch {
      // A fresh host profile may have no brain directory.
    }
    mostRecent = latest;
    lastScan = Date.now();
    return latest;
  }

  async function read(id: string) {
    const [transcript, database] = await Promise.all([readFile(id), databases?.read(id)]);
    if (!database) return transcript;
    const previous = fused.get(database);
    if (previous && previous.transcript === transcript) return previous.snapshot;
    const snapshot = fuseDatabase(id, database, transcript);
    fused.set(database, { transcript, snapshot });
    return snapshot;
  }

  return {
    read(id: string) {
      if (!isConversationId(id)) return Promise.resolve(null);
      const existing = pending.get(id);
      if (existing) return existing;
      const reading = read(id)
        .then((snapshot) => {
          if (!snapshot && mostRecent === id) lastScan = -Infinity;
          return snapshot;
        })
        .finally(() => pending.delete(id));
      pending.set(id, reading);
      return reading;
    },
    latest() {
      if (Date.now() - lastScan < LATEST_SCAN_MS) return Promise.resolve(mostRecent);
      scanning ??= scan().finally(() => {
        scanning = undefined;
      });
      return scanning;
    },
  };
}
