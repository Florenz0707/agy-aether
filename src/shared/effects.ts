import type { ComposerGlowStyle, SidebarGlowStyle } from './config.ts';

export type ActivityPhase =
  | 'idle'
  | 'thinking'
  | 'tool_running'
  | 'waiting_approval'
  | 'streaming'
  | 'completed'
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
}

export interface ActivityState {
  phase: ActivityPhase;
  since: number;
  outcome: Outcome | null;
  pendingOutcome: Outcome | null;
}

export const ACTIVITY_HOLD_MS = 3_000;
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
    state = { phase: 'idle', since: end, outcome, pendingOutcome: null };
  }
  const since = state?.phase === 'idle' || state?.phase === 'sleeping' ? state.since : now;
  const phase = now - since >= ACTIVITY_SLEEP_MS ? 'sleeping' : 'idle';
  return { phase, since, outcome, pendingOutcome: null };
}

export interface RippleImpulse {
  x: number;
  y: number;
  startedAt: number;
  strength: number;
}

const rippleFloor = 0.025;

function rippleEnergy(impulse: RippleImpulse, now: number) {
  return impulse.strength * Math.exp(-Math.max(0, now - impulse.startedAt) / 630);
}

export function stepRipples(ripples: readonly RippleImpulse[], now: number): RippleImpulse[] {
  return ripples.filter((impulse) => rippleEnergy(impulse, now) > rippleFloor);
}

export function hasActiveRipples(ripples: readonly RippleImpulse[], now: number): boolean {
  return ripples.some((impulse) => rippleEnergy(impulse, now) > rippleFloor);
}

export function createRippleField(ripples: readonly RippleImpulse[], now: number) {
  const waves = ripples.flatMap((impulse) => {
    const energy = rippleEnergy(impulse, now);
    if (energy <= rippleFloor) return [];
    const radius = Math.max(0, now - impulse.startedAt) * 0.22;
    const reach = radius + 42;
    return [{ x: impulse.x, y: impulse.y, energy, radius, reach }];
  });
  return (x: number, y: number): number => {
    let intensity = 0;
    for (const wave of waves) {
      const dx = Math.abs(x - wave.x);
      const dy = Math.abs(y - wave.y);
      if (dx >= wave.reach || dy >= wave.reach) continue;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const band = Math.max(0, 1 - Math.abs(distance - wave.radius) / 42);
      intensity += wave.energy * band * band;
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

type GlowPalette = readonly [light: string, dark: string];
export const COMPOSER_GLOW_THEMES = {
  aurora: ['#4f46c8 #008d91 #a23eb3', '#a09aff #5fe7d5 #db97f2'],
  cobalt: ['#2555c7 #008bbb #5367ce', '#819dff #54d4ff #b0a2ff'],
  emerald: ['#007c65 #37802f #00928d', '#5ce3a9 #a5e482 #65e4df'],
  amber: ['#a85b09 #bd7c0c #b84c24', '#ffb46c #ffda7a #ff976e'],
  rose: ['#ac376b #bf5053 #963ea4', '#ffa6ce #ff9a9d #eab1ff'],
  mono: ['#485268 #717d92 #343c50', '#bbc7e1 #f3f6ff #aeb9d1'],
} as const satisfies Record<ComposerGlowStyle, GlowPalette>;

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
