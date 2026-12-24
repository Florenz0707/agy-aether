import type { ComposerGlowStyle, SidebarGlowStyle } from './config.ts';

export type ActivityPhase =
  | 'idle'
  | 'typing'
  | 'thinking'
  | 'tool_running'
  | 'waiting_approval'
  | 'streaming'
  | 'completed'
  | 'resting'
  | 'error'
  | 'sleeping';

type Outcome = 'completed' | 'error';

export interface ActivitySignals {
  waitingApproval?: boolean;
  toolRunning?: boolean;
  streaming?: boolean;
  thinking?: boolean;
  completed?: boolean;
  error?: boolean;
  typing?: boolean;
  lastInteractionAt?: number;
}

export interface ActivityState {
  phase: ActivityPhase;
  since: number;
  outcome: Outcome | null;
  pendingOutcome: Outcome | null;
  restUntil?: number;
}

export const ACTIVITY_HOLD_MS = 3_000;
export const ACTIVITY_REST_MS = 12_000;
export const ACTIVITY_TYPING_HOLD_MS = 2_200;
export const ACTIVITY_SLEEP_MS = 45_000;
export const GLOW_FADE_MS = 600;

export function deriveActivityPhase(
  signals: ActivitySignals,
  state: ActivityState | undefined,
  now: number,
): ActivityState {
  const outcome = signals.error ? 'error' : signals.completed ? 'completed' : null;
  const incoming = outcome && outcome !== state?.outcome ? outcome : null;
  const working = signals.waitingApproval
    ? 'waiting_approval'
    : signals.toolRunning
      ? 'tool_running'
      : signals.streaming
        ? 'streaming'
        : signals.thinking
          ? 'thinking'
          : null;
  const pending =
    state?.pendingOutcome === 'error' ? 'error' : (incoming ?? state?.pendingOutcome ?? null);
  if (working) {
    return {
      phase: working,
      since: state?.phase === working ? state.since : now,
      outcome,
      pendingOutcome: pending,
    };
  }
  if (pending) return { phase: pending, since: now, outcome, pendingOutcome: null };

  if (state?.phase === 'completed' || state?.phase === 'error') {
    const end = state.since + ACTIVITY_HOLD_MS;
    if (now < end) return { ...state, outcome };
    state = {
      phase: state.phase === 'completed' ? 'resting' : 'idle',
      since: end,
      outcome,
      pendingOutcome: null,
    };
  }
  const restUntil =
    state?.phase === 'resting' ? state.since + ACTIVITY_REST_MS : (state?.restUntil ?? 0);
  if (signals.typing) {
    return {
      phase: 'typing',
      since: state?.phase === 'typing' ? state.since : now,
      outcome,
      pendingOutcome: null,
      ...(now < restUntil ? { restUntil } : {}),
    };
  }
  if (now < restUntil)
    return { phase: 'resting', since: restUntil - ACTIVITY_REST_MS, outcome, pendingOutcome: null };

  const since =
    state?.phase === 'idle' || state?.phase === 'sleeping'
      ? state.since
      : state?.phase === 'resting'
        ? restUntil
        : now;
  const idleSince = Math.max(since, signals.lastInteractionAt ?? since);
  const phase = now - idleSince >= ACTIVITY_SLEEP_MS ? 'sleeping' : 'idle';
  return { phase, since, outcome, pendingOutcome: null };
}

export interface RippleImpulse {
  x: number;
  y: number;
  startedAt: number;
  strength: number;
  maxRadius?: number;
}

const rippleDurationMs = 1500;
const defaultRippleRadius = 260;

function isActiveRipple(impulse: RippleImpulse, now: number): boolean {
  return impulse.strength > 0 && now - impulse.startedAt < rippleDurationMs;
}

export function stepRipples(ripples: readonly RippleImpulse[], now: number): RippleImpulse[] {
  return ripples.filter((impulse) => isActiveRipple(impulse, now));
}

export function hasActiveRipples(ripples: readonly RippleImpulse[], now: number): boolean {
  return ripples.some((impulse) => isActiveRipple(impulse, now));
}

function crestIntensity(distance: number, radius: number, width: number): number {
  const band = Math.max(0, 1 - Math.abs(distance - radius) / width);
  return band * band;
}

export function createRippleField(ripples: readonly RippleImpulse[], now: number) {
  const waves = ripples.flatMap((impulse) => {
    if (!isActiveRipple(impulse, now)) return [];
    const remaining = 1 - Math.max(0, now - impulse.startedAt) / rippleDurationMs;
    const energy = impulse.strength * remaining ** 1.55;
    const radius = (1 - remaining ** 2.6) * (impulse.maxRadius ?? defaultRippleRadius);
    const trailingRadius = radius - 36;
    const trailingEnergy = 0.52 * Math.min(1, Math.max(0, trailingRadius / 12));
    return [{ x: impulse.x, y: impulse.y, energy, radius, trailingRadius, trailingEnergy }];
  });
  return (x: number, y: number): number => {
    let intensity = 0;
    for (const wave of waves) {
      const dx = Math.abs(x - wave.x);
      const dy = Math.abs(y - wave.y);
      if (dx >= wave.radius + 34 || dy >= wave.radius + 34) continue;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const main = crestIntensity(distance, wave.radius, 34);
      const trailing =
        wave.trailingEnergy > 0
          ? wave.trailingEnergy * crestIntensity(distance, wave.trailingRadius, 26)
          : 0;
      intensity += wave.energy * (main + trailing);
    }
    return Math.min(1, intensity);
  };
}

export function rippleFieldIntensity(
  x: number,
  y: number,
  ripples: readonly RippleImpulse[],
  now: number,
): number {
  return createRippleField(ripples, now)(x, y);
}

export function shouldEmitMoveRipple(
  prevX: number,
  prevY: number,
  nextX: number,
  nextY: number,
  lastMs: number,
  nowMs: number,
  minDistance = 32,
  cooldownMs = 180,
): boolean {
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY) || !Number.isFinite(nowMs)) return false;
  if (lastMs === -Infinity) return true;
  if (!Number.isFinite(prevX) || !Number.isFinite(prevY) || !Number.isFinite(lastMs)) return false;
  return nowMs - lastMs >= cooldownMs && Math.hypot(nextX - prevX, nextY - prevY) >= minDistance;
}

type GlowPalette = readonly [light: string, dark: string];
export const COMPOSER_GLOW_THEMES = {
  aurora: ['#4f46c8 #008d91 #a23eb3', '#a09aff #5fe7d5 #db97f2'],
  cobalt: ['#2555c7 #008bbb #5367ce', '#819dff #54d4ff #b0a2ff'],
  emerald: ['#007c65 #37802f #00928d', '#5ce3a9 #a5e482 #65e4df'],
  amber: ['#a85b09 #bd7c0c #b84c24', '#ffb46c #ffda7a #ff976e'],
  rose: ['#ac376b #bf5053 #963ea4', '#ffa6ce #ff9a9d #eab1ff'],
  mono: ['#485268 #717d92 #343c50', '#bbc7e1 #f3f6ff #aeb9d1'],
} as const satisfies Record<ComposerGlowStyle, GlowPalette>;

export const SUBAGENT_GLOW_PALETTE = ['#007c96', '#57dcf7'] as const satisfies GlowPalette;
export const APPROVAL_GLOW_PALETTE = ['#b46b09', '#ffc164'] as const satisfies GlowPalette;

export const SIDEBAR_GLOW_STYLES = [
  'sweep',
  'inner-pulse',
  'outer-pulse',
] as const satisfies readonly SidebarGlowStyle[];

export function clampMascotRatio(ratio: number): number {
  return Number.isFinite(ratio) ? Math.max(0.05, Math.min(0.95, ratio)) : 0.5;
}

export function resolveDualMascotPositions(
  primary = 0.25,
  secondary = 0.75,
  minimumGap = 0.18,
): [number, number] {
  const first = clampMascotRatio(primary);
  const second = clampMascotRatio(secondary);
  const gap = Number.isFinite(minimumGap) ? Math.max(0, Math.min(0.9, minimumGap)) : 0.18;
  if (Math.abs(first - second) >= gap) return [first, second];
  const left = Math.max(0.05, Math.min(0.95 - gap, (first + second - gap) / 2));
  return first <= second ? [left, left + gap] : [left + gap, left];
}
