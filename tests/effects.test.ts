import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeConfig } from '../src/shared/config.ts';
import {
  ACTIVITY_HOLD_MS,
  ACTIVITY_REST_MS,
  ACTIVITY_SLEEP_MS,
  clampMascotRatio,
  createRippleField,
  deriveActivityPhase,
  hasActiveRipples,
  resolveDualMascotPositions,
  rippleFieldIntensity,
  shouldEmitMoveRipple,
  stepRipples,
  type ActivitySignals,
  type ActivityState,
  type RippleImpulse,
} from '../src/shared/effects.ts';

test('orders concurrent signals and holds terminal phases before counting idle time', () => {
  let state: ActivityState | undefined;
  function phase(signals: ActivitySignals, now: number) {
    state = deriveActivityPhase(signals, state, now);
    return state.phase;
  }

  const completed = { completed: true };
  const thinking = { thinking: true, ...completed };
  const streaming = { streaming: true, ...thinking };
  const tool = { toolRunning: true, ...streaming };
  assert.equal(phase({ ...tool, waitingApproval: true }, 10), 'waiting_approval');
  assert.equal(phase(tool, 20), 'tool_running');
  assert.equal(phase(streaming, 30), 'streaming');
  assert.equal(phase(thinking, 40), 'thinking');
  assert.equal(phase(completed, 50), 'completed');
  assert.equal(phase(completed, 50 + ACTIVITY_HOLD_MS - 1), 'completed');
  const rest = 50 + ACTIVITY_HOLD_MS;
  assert.equal(phase(completed, rest), 'resting');
  assert.equal(phase(completed, rest + ACTIVITY_REST_MS - 1), 'resting');
  const idle = rest + ACTIVITY_REST_MS;
  assert.equal(phase(completed, idle), 'idle');
  assert.equal(phase(completed, idle + ACTIVITY_SLEEP_MS - 1), 'idle');
  assert.equal(phase(completed, idle + ACTIVITY_SLEEP_MS), 'sleeping');

  const now = idle + ACTIVITY_SLEEP_MS + 1;
  assert.equal(phase({ error: true, completed: true }, now), 'error');
  assert.equal(phase({ error: true }, now + 2999), 'error');
  assert.equal(phase({ error: true }, now + 3000), 'idle');
  assert.equal(phase({ thinking: true }, now + 4000), 'thinking');
  assert.equal(phase({}, now + 5000), 'idle');
  assert.equal(phase({}, now + 5000 + ACTIVITY_SLEEP_MS - 1), 'idle');
});

test('typing outranks rest but yields to work and outcome holds', () => {
  const work = deriveActivityPhase({ thinking: true, typing: true }, undefined, 0);
  assert.equal(work.phase, 'thinking');
  const completed = deriveActivityPhase({ completed: true, typing: true }, work, 1);
  assert.equal(completed.phase, 'completed');
  const rest = 1 + ACTIVITY_HOLD_MS;
  assert.equal(deriveActivityPhase({ typing: true }, completed, rest - 1).phase, 'completed');
  const typing = deriveActivityPhase({ typing: true }, completed, rest);
  assert.equal(typing.phase, 'typing');
  assert.equal(deriveActivityPhase({}, typing, rest + 1).phase, 'resting');
  assert.equal(deriveActivityPhase({}, typing, rest + ACTIVITY_REST_MS).phase, 'idle');
});

test('the latest page interaction delays sleep and wakes an already sleeping mascot', () => {
  const idle = deriveActivityPhase({}, undefined, 5);
  assert.equal(
    deriveActivityPhase({ lastInteractionAt: 0 }, idle, ACTIVITY_SLEEP_MS).phase,
    'idle',
  );
  const recent = { lastInteractionAt: 15 };
  assert.equal(deriveActivityPhase(recent, idle, 14 + ACTIVITY_SLEEP_MS).phase, 'idle');
  const sleeping = deriveActivityPhase(recent, idle, 15 + ACTIVITY_SLEEP_MS);
  assert.equal(sleeping.phase, 'sleeping');
  const wake = 16 + ACTIVITY_SLEEP_MS;
  assert.equal(deriveActivityPhase({ lastInteractionAt: wake }, sleeping, wake).phase, 'idle');
  assert.equal(
    deriveActivityPhase({ lastInteractionAt: wake, typing: true }, sleeping, wake).phase,
    'typing',
  );
});

test('ripples expand and decay to zero deterministically without mutating impulses', () => {
  const wave: RippleImpulse = Object.freeze({ x: 20, y: 30, startedAt: 100, strength: 1 });
  const ripples = Object.freeze([wave]);
  assert.equal(hasActiveRipples(ripples, 100), true);
  assert.equal(rippleFieldIntensity(20, 30, ripples, 100), 1);
  const moved = rippleFieldIntensity(64, 30, ripples, 300);
  assert.ok(moved > rippleFieldIntensity(20, 30, ripples, 300));
  assert.ok(moved < 1);
  assert.deepEqual(stepRipples(ripples, 300), [wave]);
  assert.equal(hasActiveRipples(ripples, 3000), false);
  assert.deepEqual(stepRipples(ripples, 3000), []);
  assert.equal(rippleFieldIntensity(600, 30, ripples, 3000), 0);
});

test('the two ripple crests travel outward with ease-out and fade over time', () => {
  const ripple = { x: 0, y: 0, startedAt: 0, strength: 0.8, maxRadius: 200 };
  function sample(now: number) {
    const intensity = createRippleField([ripple], now);
    return Array.from({ length: 240 }, (_, distance) => intensity(distance, 0));
  }
  const early = sample(300);
  const middle = sample(600);
  const late = sample(900);
  const peak = (values: number[]) => values.indexOf(Math.max(...values));
  const peaks = middle.flatMap((value, distance) =>
    value > (middle[distance - 1] ?? 0) && value > (middle[distance + 1] ?? 0) ? [distance] : [],
  );
  assert.equal(peaks.length, 2);
  assert.equal(peaks[1], peak(middle));
  assert.ok((peaks[1] ?? 0) - (peaks[0] ?? 0) >= 30);
  const firstAdvance = peak(middle) - peak(early);
  const secondAdvance = peak(late) - peak(middle);
  assert.ok(firstAdvance > secondAdvance && secondAdvance > 0);
  assert.ok(Math.max(...early) > Math.max(...middle) && Math.max(...middle) > Math.max(...late));
  assert.equal(createRippleField([ripple, ripple], 0)(0, 0), 1);
  assert.equal(createRippleField([ripple], 1500)(200, 0), 0);
  assert.equal(hasActiveRipples([ripple], 1499), true);
  assert.equal(hasActiveRipples([ripple], 1500), false);
});

test('move ripples require both elapsed cooldown and displacement from the last impulse', () => {
  assert.equal(shouldEmitMoveRipple(0, 0, 0, 0, -Infinity, 0), true);
  assert.equal(shouldEmitMoveRipple(0, 0, 100, 0, 10, 189), false);
  assert.equal(shouldEmitMoveRipple(0, 0, 31.9, 0, 10, 190), false);
  assert.equal(shouldEmitMoveRipple(0, 0, -32, 0, 10, 190), true);
  assert.equal(shouldEmitMoveRipple(0, 0, 24, 24, 10, 200), true);
  assert.equal(shouldEmitMoveRipple(2, 3, 5, 7, 10, 59, 5, 50), false);
  assert.equal(shouldEmitMoveRipple(2, 3, 5, 7, 10, 60, 5, 50), true);
  assert.equal(shouldEmitMoveRipple(0, 0, Infinity, 0, -Infinity, 0), false);
  assert.equal(shouldEmitMoveRipple(0, NaN, 32, 0, 0, 180), false);
});

test('effects config and mascot placement honor their lower and upper bounds', () => {
  const low = sanitizeConfig({ effects: { ambientIntensity: -1, composerGlowSpeed: 0 } }).effects;
  const high = sanitizeConfig({ effects: { ambientIntensity: 101, composerGlowSpeed: 5 } }).effects;
  assert.deepEqual([low.ambientIntensity, high.ambientIntensity], [0, 100]);
  assert.deepEqual([low.composerGlowSpeed, high.composerGlowSpeed], [0.25, 2]);
  assert.deepEqual(
    [clampMascotRatio(-1), clampMascotRatio(1), clampMascotRatio(NaN)],
    [0.05, 0.95, 0.5],
  );
  assert.deepEqual(resolveDualMascotPositions(), [0.25, 0.75]);
  const [right, left] = resolveDualMascotPositions(1, 0.9, 0.2);
  assert.equal(right, 0.95);
  assert.ok(left >= 0.05 && right - left >= 0.19);
});
