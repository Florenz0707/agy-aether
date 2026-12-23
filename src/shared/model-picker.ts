import type { QuotaBucket, QuotaGroup, QuotaSnapshot } from './telemetry.ts';

export const EFFORT_LEVELS = ['auto', 'off', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const EFFORT_LABELS = {
  auto: '自动',
  off: '关闭',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
} satisfies Record<EffortLevel, string>;
export const EFFORT_BADGES = { ...EFFORT_LABELS, auto: 'Auto', off: 'Off' };

const effortAliases = {
  auto: 'auto',
  自动: 'auto',
  off: 'off',
  'no thinking': 'off',
  关闭: 'off',
  low: 'low',
  低: 'low',
  medium: 'medium',
  中: 'medium',
  high: 'high',
  高: 'high',
  thinking: 'high',
  思考: 'high',
  xhigh: 'xhigh',
  'extra high': 'xhigh',
  极高: 'xhigh',
  max: 'max',
  最高: 'max',
} satisfies Record<string, EffortLevel>;

export function normalizeEffort(value: string): EffortLevel | undefined {
  const key = value
    .trim()
    .replace(/^[(（](.*)[)）]$/, '$1')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return Object.hasOwn(effortAliases, key)
    ? effortAliases[key as keyof typeof effortAliases]
    : undefined;
}

export const FAMILY_LABELS = {
  gemini: 'Gemini',
  claude: 'Claude',
  gpt: 'GPT',
  other: '其他',
} as const;
type Family = keyof typeof FAMILY_LABELS;
const families: Family[] = ['gemini', 'claude', 'gpt', 'other'];

export interface NativeOption {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
  selected?: boolean;
  badges?: readonly string[];
}

export interface ModelCard<T extends NativeOption = NativeOption> {
  baseName: string;
  family: Family;
  capabilities: string[];
  isNew: boolean;
  variants: ReadonlyMap<EffortLevel, T>;
  activeVariant: T;
  selected: boolean;
  disabled: boolean;
}

interface ModelGroup<T extends NativeOption> {
  family: Family;
  cards: ModelCard<T>[];
}

const statusBadge = 'new|beta|preview|alpha|experimental|recommended|最新|新|推荐|实验性';
const trailingBadge = new RegExp(
  `(?:^|[\\s·•]+)(${statusBadge})$|[\\s·•]*[(（]\\s*(${statusBadge})\\s*[)）]$`,
  'i',
);
const standaloneBadge = new RegExp(`^(?:${statusBadge})$`, 'i');
const newBadge = /^(?:new|最新|新)$/i;

export function isModelStatusBadge(text: string) {
  return standaloneBadge.test(text.trim());
}

export function isNonModelAction(label: string): boolean {
  const text = label.trim().replace(/\s+/g, ' ');
  return (
    /\b(?:refresh plan|refresh quota|view usage|manage models|model settings|add model|higher limits|upgrade|google ai pro|ai ultra|ai pro|pricing|billing|learn more|open settings|quota details)\b/i.test(
      text,
    ) || /刷新方案|刷新配额|查看用量|管理模型|模型设置|添加模型|升级|了解更多|计费/.test(text)
  );
}

export function parseModelOption(option: NativeOption) {
  let label = option.label.trim().replace(/\s+/g, ' ');
  let isNew = option.badges?.some((badge) => newBadge.test(badge.trim())) ?? false;
  for (let match = trailingBadge.exec(label); match; match = trailingBadge.exec(label)) {
    isNew ||= newBadge.test(match[1] ?? match[2] ?? '');
    label = label.slice(0, match.index).replace(/[\s·•]+$/, '');
  }
  const suffix =
    label.match(/\s*([(（][^()（）]+[)）])$/)?.[1] ??
    label.match(/\s+(extra high|no thinking|\S+)$/i)?.[1];
  const effort = suffix ? normalizeEffort(suffix) : undefined;
  const baseName = effort && suffix ? label.slice(0, -suffix.length).trim() : label;
  let family: Family = 'other';
  if (/\bgemini\b/i.test(baseName)) family = 'gemini';
  else if (/\bclaude\b/i.test(baseName)) family = 'claude';
  else if (/\bgpt\b|^o[1-9]\b/i.test(baseName)) family = 'gpt';

  const details = [label, option.description, ...(option.badges ?? [])].join(' ');
  const capabilities: string[] = [];
  if (/\b(pro|opus|reasoning)\b|高推理/i.test(details)) capabilities.push('高推理');
  if (/\b(flash|haiku|fast)\b|极速/i.test(details)) capabilities.push('极速');
  if (/long[ -]context|\b\d+m\b|长上下文/i.test(details)) capabilities.push('长上下文');
  if (/thinking|思考|深度思考/i.test(details) || effort === 'xhigh' || effort === 'max')
    capabilities.push('深度思考');
  return { baseName, family, effort, capabilities, isNew };
}

export function groupModelOptions<T extends NativeOption>(options: readonly T[]): ModelGroup<T>[] {
  const bases = new Map<string, { option: T; parsed: ReturnType<typeof parseModelOption> }[]>();
  for (const option of options) {
    if (!option.label.trim() || normalizeEffort(option.label) || isNonModelAction(option.label))
      continue;
    const parsed = parseModelOption(option);
    if (!parsed.baseName || normalizeEffort(parsed.baseName)) continue;
    const key = parsed.baseName.toLowerCase();
    const entry = { option, parsed };
    const base = bases.get(key);
    if (base) base.push(entry);
    else bases.set(key, [entry]);
  }
  const cards: ModelCard<T>[] = [];
  for (const base of bases.values()) {
    const first = base[0];
    if (!first) continue;
    const { baseName, family } = first.parsed;
    const plainEffort = base.some(
      ({ option, parsed }) =>
        parsed.effort === 'high' && /thinking|思考/i.test(option.label.slice(baseName.length)),
    )
      ? 'off'
      : 'auto';
    const candidates = new Map<EffortLevel, T>();
    for (const { option, parsed } of base) {
      const effort = parsed.effort ?? plainEffort;
      const existing = candidates.get(effort);
      if (
        !existing ||
        option.selected ||
        (existing.disabled && !option.disabled && !existing.selected)
      )
        candidates.set(effort, option);
    }
    const variants = new Map<EffortLevel, T>();
    for (const effort of EFFORT_LEVELS) {
      const option = candidates.get(effort);
      if (option) variants.set(effort, option);
    }
    const activeVariant =
      [...variants.values()].find((option) => option.selected) ??
      [...variants.values()].find((option) => !option.disabled) ??
      first.option;
    cards.push({
      baseName,
      family,
      variants,
      activeVariant,
      selected: !!activeVariant.selected,
      disabled: [...variants.values()].every((option) => option.disabled),
      isNew: base.some(({ parsed }) => parsed.isNew),
      capabilities: [...new Set(base.flatMap(({ parsed }) => parsed.capabilities))],
    });
  }
  return families
    .map((family) => ({ family, cards: cards.filter((card) => card.family === family) }))
    .filter(({ cards }) => cards.length > 0);
}

export function resolveEffortForModel<T extends NativeOption>(
  card: ModelCard<T>,
  desired: EffortLevel,
) {
  let best: { effort: EffortLevel; variant: T; mapped: boolean } | undefined;
  let distance = Infinity;
  // Iterating from low to high breaks equal-distance ties toward the lower rank.
  for (const [rank, effort] of EFFORT_LEVELS.entries()) {
    const variant = card.variants.get(effort);
    const candidateDistance = Math.abs(rank - EFFORT_LEVELS.indexOf(desired));
    if (!variant || variant.disabled || candidateDistance >= distance) continue;
    best = { effort, variant, mapped: desired !== effort };
    distance = candidateDistance;
  }
  return best;
}

function tokens(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function subsequence(query: string, value: string) {
  let cursor = 0;
  for (const char of value) if (char === query[cursor]) cursor++;
  return cursor === query.length;
}

export function filterModelGroups<T extends NativeOption>(
  groups: readonly ModelGroup<T>[],
  query: string,
) {
  const term = query.trim().toLowerCase();
  if (!term) return groups;
  const terms = tokens(term);
  function rank(card: ModelCard<T>) {
    const name = card.baseName.toLowerCase();
    const aliases = [
      FAMILY_LABELS[card.family],
      card.family,
      ...[...card.variants.values()].map((v) => v.label),
    ];
    const text = [name, ...aliases].join(' ').toLowerCase();
    if (name.startsWith(term)) return 0;
    const words = tokens(text);
    if (terms.length && terms.every((word) => words.includes(word))) return 1;
    if (text.includes(term)) return 2;
    return [name, ...aliases].some((value) =>
      subsequence(term.replace(/\s+/g, ''), value.toLowerCase()),
    )
      ? 3
      : Infinity;
  }
  return groups
    .map(({ family, cards }) => ({
      family,
      cards: cards
        .map((card) => ({ card, rank: rank(card) }))
        .filter((entry) => Number.isFinite(entry.rank))
        .sort((a, b) => a.rank - b.rank)
        .map(({ card }) => card),
    }))
    .filter(({ cards }) => cards.length);
}

const genericQuotaWords = new Set(['quota', 'models', 'model', 'oss', '配额', '模型']);

function modelQuotaContext(card: ModelCard) {
  const name = tokens(card.baseName);
  const context = new Set([...(card.family === 'other' ? [] : [card.family]), ...name]);
  if (context.has('claude')) context.add('anthropic');
  if (context.has('gpt')) context.add('openai');
  return context;
}

function quotaGroupScore(group: QuotaGroup, context: ReadonlySet<string>) {
  let score = 0;
  for (const value of [group.id, group.label]) {
    for (const clause of value.split(/[/,&+·|]+|\band\b|[与和、]/i)) {
      const words = new Set(tokens(clause).filter((word) => !genericQuotaWords.has(word)));
      if (words.size && [...words].every((word) => context.has(word)))
        score = Math.max(score, words.size);
    }
  }
  return score;
}

export function matchQuotaGroupForModel(card: ModelCard, groups: QuotaSnapshot['groups']) {
  const name = tokens(card.baseName).join(' ');
  const context = modelQuotaContext(card);
  let best: { group: QuotaGroup; fraction: number } | undefined;
  let bestScore = 0;
  for (const group of groups) {
    const fraction =
      group.buckets.find((bucket) => bucket.window === '5h')?.remainingFraction ??
      Math.min(...group.buckets.map((bucket) => bucket.remainingFraction));
    if (!Number.isFinite(fraction)) continue;
    let score = quotaGroupScore(group, context);
    if (score && tokens(group.label).join(' ') === name) score += 0.25;
    if (score <= bestScore) continue;
    best = { group, fraction };
    bestScore = score;
  }
  return best;
}

export function resolveFamilyQuota(cards: readonly ModelCard[], groups: QuotaSnapshot['groups']) {
  const contexts = cards.map(modelQuotaContext);
  const remaining: Partial<Record<QuotaBucket['window'], number>> = {};
  for (const group of groups) {
    if (!contexts.some((context) => quotaGroupScore(group, context) > 0)) continue;
    for (const { window, remainingFraction } of group.buckets) {
      if (!Number.isFinite(remainingFraction)) continue;
      remaining[window] = Math.min(remaining[window] ?? Infinity, remainingFraction);
    }
  }
  return remaining;
}
