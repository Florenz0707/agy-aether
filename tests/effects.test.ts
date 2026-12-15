import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeConfig } from '../src/shared/config.ts';
import {
  ACTIVITY_HOLD_MS,
  ACTIVITY_SLEEP_MS,
  clampMascotRatio,
  deriveActivityPhase,
  hasActiveRipples,
  resolveDualMascotPositions,
  rippleFieldIntensity,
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
  const idle = 50 + ACTIVITY_HOLD_MS;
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
