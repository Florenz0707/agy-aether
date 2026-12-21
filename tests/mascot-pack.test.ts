import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createBallToss,
  MASCOT_TRACK_MAX,
  MASCOT_TRACK_MIN,
  stepBallToss,
  stepMascotPatrol,
  validateMascotManifest,
  type MascotPatrol,
} from '../src/shared/mascot-pack.ts';

function sequence(...values: number[]) {
  let index = 0;
  return () => values[index++] ?? 0;
}

test('patrol eases in and out at a nearby waypoint and glances exactly once during its rest', () => {
  const random = () => 0.2;
  let state: MascotPatrol = { pets: [{ x: 0.4, direction: 1, restMs: 0 }], greetMs: 0 };
  const velocities: number[] = [];
  for (let i = 0; i < 320; i++) {
    state = stepMascotPatrol(state, 16, random, 0);
    const pet = state.pets[0]!;
    if (pet.restMs > 0) break;
    assert.ok(Math.abs(pet.targetX! - 0.52) < 1e-9);
    velocities.push(pet.velocity!);
  }
  const resting = state.pets[0]!;
  assert.ok(Math.abs(resting.x - 0.52) < 1e-9);
  assert.ok(resting.restMs >= 900 && resting.restMs <= 3_200);
  assert.ok(velocities[0]! < Math.max(...velocities));
  assert.ok(velocities.at(-1)! < Math.max(...velocities));
  assert.equal(resting.velocity, 0);

  const glance = stepMascotPatrol(state, resting.glanceMs!, random, 0);
  assert.equal(glance.pets[0]?.direction, -1);
  assert.equal(glance.pets[0]?.x, resting.x);
  assert.equal(glance.pets[0]?.glanceMs, 0);
  const wake = stepMascotPatrol(glance, glance.pets[0]!.restMs, random, 0);
  assert.equal(wake.pets[0]?.x, resting.x);
  assert.equal(wake.pets[0]?.direction, -1);
  assert.ok(stepMascotPatrol(wake, 16, random, 0).pets[0]!.x < resting.x);
});

test('patrol random source chooses a distance, direction and pace without mutating the input', () => {
  const initial: MascotPatrol = { pets: [{ x: 0.5, direction: 1, restMs: 0 }], greetMs: 0 };
  const slow = stepMascotPatrol(initial, 16, sequence(0, 0, 0, 0), 0);
  const fast = stepMascotPatrol(initial, 16, sequence(0.9, 0.65, 0.9, 0.95), 0);
  assert.ok(slow.pets[0]!.targetX! > 0.5);
  assert.ok(fast.pets[0]!.targetX! < 0.2);
  assert.ok(fast.pets[0]!.speed! > slow.pets[0]!.speed!);
  assert.deepEqual(initial.pets[0], { x: 0.5, direction: 1, restMs: 0 });
  assert.deepEqual(
    stepMascotPatrol(initial, 0, () => assert.fail('RNG called'), 0).pets,
    initial.pets,
  );
});

test('dual patrol stops facing each other, respects separation and then walks apart', () => {
  const gap = 0.12;
  const random = () => 0.2;
  let state: MascotPatrol = {
    pets: [
      { x: 0.32, targetX: 0.7, direction: 1, restMs: 0 },
      { x: 0.68, targetX: 0.3, direction: -1, restMs: 0 },
    ],
    greetMs: 0,
  };
  let greeted = false;
  for (let i = 0; i < 200; i++) {
    const next = stepMascotPatrol(state, 16, random, gap);
    state = next;
    assert.ok(state.pets[1]!.x - state.pets[0]!.x >= gap - 1e-9);
    if (next.greeted) {
      greeted = true;
      break;
    }
  }
  assert.ok(greeted);
  assert.deepEqual(
    state.pets.map((pet) => pet.direction),
    [1, -1],
  );
  assert.deepEqual(
    state.pets.map((pet) => pet.velocity),
    [0, 0],
  );
  const afterRest = stepMascotPatrol(state, state.pets[0]!.restMs, random, gap);
  const moving = stepMascotPatrol(afterRest, 100, random, gap);
  assert.deepEqual(
    moving.pets.map((pet) => pet.direction),
    [-1, 1],
  );
  assert.ok(moving.pets[1]!.x - moving.pets[0]!.x > state.pets[1]!.x - state.pets[0]!.x);
  assert.ok(!moving.greeted && moving.greetMs > 0);
});

test('toss direction and arc vary with random rolls and available track', () => {
  const short = createBallToss(0.5, 1, sequence(0, 0, 0, 0));
  const high = createBallToss(0.5, 1, sequence(0.9, 0.98, 0.98, 0));
  assert.equal(short.direction, -1);
  assert.equal(high.direction, 1);
  assert.ok(high.landingX - high.originX > short.originX - short.landingX);
  assert.ok(high.height > short.height && high.flightMs > short.flightMs);
  assert.equal(createBallToss(MASCOT_TRACK_MIN, -1, () => 0).direction, 1);
  assert.equal(createBallToss(MASCOT_TRACK_MAX, 1, () => 0.99).direction, -1);
});

test('a reachable catch kicks the ball back and finishes without rerolling', () => {
  const toss = createBallToss(0.3, 1, () => 0.5);
  const caught = stepBallToss(toss, toss.flightMs, toss.landingX, () => 0.67);
  assert.ok(caught.landed && caught.returned && !caught.done);
  const midway = stepBallToss(caught, 345, 0, () => assert.fail('catch rerolled'));
  assert.ok(midway.y > caught.y && midway.x < caught.x);
  const done = stepBallToss(midway, 345, 0, () => assert.fail('catch rerolled'));
  assert.equal(done.y, 0);
  assert.ok(Math.abs(done.x - toss.returnX) < 1e-9);
  assert.ok(done.done && done.elapsedMs >= 1_200 && done.elapsedMs <= 2_200);
});

test('a missed toss bounces twice at decreasing heights and rolls to a stop', () => {
  const toss = createBallToss(0.3, 1, () => 0.5);
  const at = (offset: number) =>
    stepBallToss(toss, toss.flightMs + offset, toss.landingX, () => 0.7);
  const missed = at(0);
  assert.ok(missed.landed && !missed.returned);
  const firstPeak = at(60 + 170);
  const secondPeak = at(60 + 340 + 115);
  const rolling = at(60 + 575);
  const done = at(840);
  assert.equal(at(60).y, 0);
  assert.ok(firstPeak.y > secondPeak.y && secondPeak.y > 0);
  assert.equal(at(60 + 340).y, 0);
  assert.equal(rolling.y, 0);
  assert.ok(done.x > rolling.x && rolling.x > missed.x);
  assert.ok(done.done && done.elapsedMs >= 1_200 && done.elapsedMs <= 2_200);
  const far = stepBallToss(toss, toss.flightMs, toss.originX, () => assert.fail('out of range'));
  assert.ok(far.landed && !far.returned);
});

test('mascot manifests accept optional typing and resting states including legacy packs', () => {
  const legacy = { name: 'Blink', kind: 'gif', states: { idle: 'idle.gif' } };
  assert.deepEqual(validateMascotManifest(legacy), legacy);
  const animated = {
    ...legacy,
    states: { ...legacy.states, typing: 'typing.gif', resting: 'resting.gif' },
  };
  assert.deepEqual(validateMascotManifest(animated), animated);
});
