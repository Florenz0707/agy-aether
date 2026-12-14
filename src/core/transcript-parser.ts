import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '../shared/protocol.ts';
import {
  isConversationId,
  type ContextCategory,
  type TelemetrySnapshot,
  type TurnMetrics,
} from '../shared/telemetry.ts';
import { createConversationDbReader, type ConversationDb } from './conversation-db.ts';

const CHUNK_BYTES = 64 * 1024;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const ANCHOR_BYTES = 64;
const MAX_OPEN_TRANSCRIPTS = 8;
const LATEST_SCAN_MS = 5_000;
const decoder = new TextDecoder('utf-8', { fatal: true });

type Tokens = Pick<TurnMetrics, 'inputTokens' | 'cacheReadTokens' | 'outputTokens'>;
type Turn = Tokens & {
  stepIndex: number | null;
  startedAt: number | null;
  endedAt: number | null;
  explicitDuration: number | null;
  toolCalls: number;
  subagentTokens: number;
  currentTokens: number;
  toolTokens: number;
};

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

function toolUsage(row: Record<string, unknown>) {
  const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
  let subagentTokens = 0;
  let toolTokens = 0;
  for (const call of calls) {
    if (!isRecord(call)) continue;
    const details = isRecord(call.function) ? call.function : call;
    toolTokens += estimateText(details.arguments ?? call.output);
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
    toolCalls: tokenCount(row.tool_calls) ?? calls.length,
    subagentTokens: tokenCount(row.subagent_tokens ?? row.subagentTokens) ?? subagentTokens,
    toolTokens: tokenCount(row.tool_tokens) ?? toolTokens,
  };
}

function createTurn(startedAt: number | null, currentTokens = 0): Turn {
  return {
    ...zeroTokens,
    stepIndex: null,
    startedAt,
    endedAt: null,
    explicitDuration: null,
    toolCalls: 0,
    subagentTokens: 0,
    currentTokens,
    toolTokens: 0,
  };
}

function turnMetrics(turn: Turn | undefined): TurnMetrics | null {
  if (!turn || turn.stepIndex === null) return null;
  return {
    ...stats(turn),
    stepIndex: turn.stepIndex,
    durationMs: elapsed(turn.startedAt, turn.endedAt) ?? turn.explicitDuration,
    toolCalls: turn.toolCalls,
    subagentTokens: turn.subagentTokens,
  };
}

function aggregate(conversationId: string) {
  const total = { ...zeroTokens };
  const turns: TurnMetrics[] = [];
  let turn: Turn | undefined;
  let model: string | null = null;
  let contextUsedTokens = 0;
  let contextMaxTokens = modelContext(null);
  let categories = contextCategories(0, 0, 0, 0);
  let compactions = 0;
  let speedTokensPerSec: number | null = null;
  let latestTtftMs: number | null = null;
  let previousPlannerAt: number | null = null;

  return {
    add(row: unknown) {
      if (!isRecord(row) || typeof row.type !== 'string') return false;
      const step = amount(row.step_index);
      if (step === null) return false;
      const type = row.type.replace(/^(?:CORTEX_)?STEP_TYPE_/, '');
      const at = timestamp(row.created_at);
      if (type === 'USER_INPUT') {
        const previous = turnMetrics(turn);
        if (previous) turns.push(previous);
        turn = createTurn(
          at,
          tokenCount(row.current_tokens) ?? estimateText(row.user_input ?? row.content ?? row.text),
        );
        previousPlannerAt = null;
        return true;
      }
      if (type === 'CHECKPOINT') {
        compactions++;
        return true;
      }
      if (type !== 'PLANNER_RESPONSE' && type !== 'GENERIC') return false;

      const tools = toolUsage(row);
      turn ??= createTurn(null);
      turn.toolCalls += tools.toolCalls;
      turn.subagentTokens += tools.subagentTokens;
      turn.toolTokens += tools.toolTokens;
      if (at !== null && (turn.endedAt === null || at > turn.endedAt)) turn.endedAt = at;

      const usage = tokenUsage(row);
      const hasContext = usage.inputTokens !== null || usage.cacheReadTokens !== null;
      if (hasContext) {
        contextUsedTokens = (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0);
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
      if (type === 'GENERIC') return true;

      const nextModel = typeof row.model === 'string' ? row.model.trim() : '';
      const explicitLimit = tokenCount(row.context_max_tokens ?? row.context_window);
      if (explicitLimit || (nextModel && nextModel !== model))
        contextMaxTokens = explicitLimit || modelContext(nextModel);
      if (nextModel) model = nextModel;
      const duration = amount(row.duration_ms ?? row.generation_duration_ms);
      const firstAt = timestamp(row.first_token_at);
      const finishedAt = timestamp(row.completed_at) ?? at;
      if (finishedAt !== null && (turn.endedAt === null || finishedAt > turn.endedAt))
        turn.endedAt = finishedAt;
      if (turn.stepIndex === null) {
        latestTtftMs =
          amount(row.ttft_ms ?? row.time_to_first_token_ms) ??
          elapsed(turn.startedAt, firstAt ?? at);
      }
      turn.stepIndex = step;
      turn.explicitDuration = duration;
      const generationMs =
        elapsed(firstAt, finishedAt) ??
        duration ??
        elapsed(previousPlannerAt ?? turn.startedAt, at);
      if (usage.outputTokens !== null && generationMs && generationMs > 0)
        speedTokensPerSec = (usage.outputTokens * 1000) / generationMs;
      previousPlannerAt = finishedAt;
      return true;
    },
    snapshot(): TelemetrySnapshot {
      const last = turnMetrics(turn);
      return {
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
        turns: last ? [...turns, last] : [...turns],
      };
    },
  };
}

function createReader(id: string, dev: number, ino: number) {
  const data = aggregate(id);
  let parts: Buffer[] = [];
  let lineBytes = 0;
  let dropping = false;
  let dirty = false;
  let tailChanged = false;
  return {
    dev,
    ino,
    offset: 0,
    anchor: Buffer.alloc(0),
    mtimeMs: 0,
    size: 0,
    snapshot: null as TelemetrySnapshot | null,
    append(chunk: Buffer) {
      tailChanged = true;
      let start = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
        const segment = chunk.subarray(start, end);
        if (!dropping && lineBytes + segment.length <= MAX_LINE_BYTES) {
          const line = parts.length ? Buffer.concat([...parts, segment]) : segment;
          parse(line);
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
    finish() {
      // JSONL allows the final complete record to omit its newline.
      if (tailChanged && !dropping) {
        const last = parts.findLast((part) => part.some((byte) => byte > 32));
        if (last?.findLast((byte) => byte > 32) === 125 && parse(Buffer.concat(parts))) {
          parts = [];
          lineBytes = 0;
        }
      }
      tailChanged = false;
      if (dirty) {
        this.snapshot = data.snapshot();
        dirty = false;
      }
      return this.snapshot;
    },
  };
  function parse(line: Buffer) {
    try {
      const row: unknown = JSON.parse(decoder.decode(line));
      dirty = data.add(row) || dirty;
      return true;
    } catch {
      return false;
    }
  }
}

const transcriptNames = ['transcript.jsonl', 'transcript_full.jsonl'] as const;

async function transcriptDirectory(root: string, id: string) {
  const path = join(root, id, '.system_generated', 'logs');
  // Verify parent components before opening the final path without following symlinks.
  return (await realpath(path)) === path ? path : null;
}

async function openTranscript(dir: string) {
  for (const name of transcriptNames) {
    try {
      return await open(
        join(dir, name),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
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

function fuseDatabase(
  id: string,
  database: ConversationDb,
  transcript: TelemetrySnapshot | null,
): TelemetrySnapshot | null {
  const { generations, checkpoints, steps } = database;
  if (!generations.length && !checkpoints.length) return transcript;

  const total = { ...zeroTokens };
  const databaseTurns = new Map<number, Turn & { callIds: Set<string> }>();
  for (const generation of generations) {
    accumulate(total, generation);
    let anchor = -1;
    let planner = -1;
    let startedAt: number | null = null;
    let endedAt: number | null = null;
    const callIds = new Set<string>();
    for (const index of generation.stepIndices) {
      anchor = Math.max(anchor, index);
      const step = steps.get(index);
      if (step?.stepType === 15) planner = Math.max(planner, index);
      const start = step?.startedMs ?? step?.createdMs ?? step?.viewableMs;
      const end = step?.completedMs ?? step?.finishedMs;
      if (start != null) startedAt = Math.min(startedAt ?? start, start);
      if (end != null) endedAt = Math.max(endedAt ?? end, end);
      if (step?.toolCallId) callIds.add(step.toolCallId);
    }
    if (planner >= 0) anchor = planner;
    if (anchor < 0) continue;
    const turn = databaseTurns.get(anchor) ?? { ...createTurn(null), callIds: new Set<string>() };
    turn.stepIndex = anchor;
    accumulate(turn, generation);
    if (startedAt !== null) turn.startedAt = Math.min(turn.startedAt ?? startedAt, startedAt);
    if (endedAt !== null) turn.endedAt = Math.max(turn.endedAt ?? endedAt, endedAt);
    const { ttftMs, streamingMs } = generation;
    if (ttftMs !== null || streamingMs !== null)
      turn.explicitDuration = (turn.explicitDuration ?? 0) + (ttftMs ?? 0) + (streamingMs ?? 0);
    for (const call of callIds) turn.callIds.add(call);
    turn.toolCalls = turn.callIds.size;
    databaseTurns.set(anchor, turn);
  }

  const speed = generations.findLast(
    ({ outputTokens, streamingMs }) => outputTokens && streamingMs,
  );
  const ttft = generations.findLast(({ ttftMs }) => ttftMs !== null)?.ttftMs;
  return {
    ...stats(transcript?.totalTokens ? transcript : total),
    conversationId: id,
    ...databaseContext(database, transcript),
    compactions: Math.max(checkpoints.length, transcript?.compactions ?? 0),
    speedTokensPerSec: speed?.streamingMs
      ? (speed.outputTokens * 1000) / speed.streamingMs
      : (transcript?.speedTokensPerSec ?? null),
    latestTtftMs: ttft ?? transcript?.latestTtftMs ?? null,
    turns: transcript?.turns.length
      ? transcript.turns
      : Array.from(databaseTurns.values())
          .map(turnMetrics)
          .filter((turn): turn is TurnMetrics => turn !== null)
          .sort((a, b) => a.stepIndex - b.stepIndex),
  };
}

export function createTranscriptParser(brainDir: string, conversationsDir?: string) {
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
      const file = dir ? await openTranscript(dir) : null;
      if (!file) {
        readers.delete(id);
        return null;
      }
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
        reader ??= createReader(id, stat.dev, stat.ino);
        const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, stat.size - reader.offset));
        while (reader.offset < stat.size) {
          const length = Math.min(buffer.length, stat.size - reader.offset);
          const { bytesRead } = await file.read(buffer, 0, length, reader.offset);
          if (!bytesRead) break;
          reader.append(buffer.subarray(0, bytesRead));
        }
        reader.mtimeMs = stat.mtimeMs;
        reader.size = stat.size;
        readers.set(id, reader);
        const oldest = readers.keys().next().value;
        if (readers.size > MAX_OPEN_TRANSCRIPTS && oldest) readers.delete(oldest);
        return reader.finish();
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
