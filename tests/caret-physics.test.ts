import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCaretComet,
  isDualCaretSettled,
  restCaret,
  restDualCaret,
  stepDualCaret,
} from '../src/shared/caret-physics.ts';

const start = { x: 12, y: 90, height: 18 };
const target = { x: 280, y: 24, height: 26 };
const axes = ['x', 'y', 'height'] as const;

test('limits large frame gaps and scales both spring rates by the damping multiplier', () => {
  const spring = restDualCaret(start);
  assert.deepEqual(stepDualCaret(spring, target, 120, 1), stepDualCaret(spring, target, 1 / 30, 1));
  assert.deepEqual(stepDualCaret(spring, target, -1, 1), spring);
  const normal = stepDualCaret(spring, target, 1 / 120, 1);
  const fast = stepDualCaret(spring, target, 1 / 240, 2);
  const slow = stepDualCaret(spring, target, 1 / 60, 0.5);
  for (const key of ['head', 'tail'] as const) {
    assert.deepEqual(fast[key].position, normal[key].position);
    assert.deepEqual(slow[key].position, normal[key].position);
    for (const axis of axes) {
      assert.equal(fast[key].velocity[axis], normal[key].velocity[axis] * 2);
      assert.equal(slow[key].velocity[axis], normal[key].velocity[axis] * 0.5);
    }
  }
  assert.deepEqual(
    stepDualCaret(spring, target, 1 / 60, 0),
    stepDualCaret(spring, target, 1 / 60, 0.5),
  );
  assert.deepEqual(
    stepDualCaret(spring, target, 1 / 60, 3),
    stepDualCaret(spring, target, 1 / 60, 2),
  );
});

test('head leads tail and both springs approach the target without overshoot on any axis', () => {
  let spring = restDualCaret(start);
  let frames = 0;
  for (; frames < 90 && !isDualCaretSettled(spring, target); frames++) {
    const next = stepDualCaret(spring, target, 1 / 60, 1);
    for (const axis of axes) {
      const direction = Math.sign(target[axis] - start[axis]);
      const headGap = (target[axis] - next.head.position[axis]) * direction;
      const tailGap = (target[axis] - next.tail.position[axis]) * direction;
      assert.ok(headGap >= 0 && headGap <= tailGap);
      if (frames === 0) assert.ok(headGap < tailGap);
      for (const key of ['head', 'tail'] as const) {
        assert.ok((next[key].position[axis] - spring[key].position[axis]) * direction >= 0);
      }
    }
    spring = next;
  }
  assert.ok(frames > 1 && frames < 90);
  assert.equal(isDualCaretSettled(spring, target), true);
});

test('a nearby retarget stops carried momentum from crossing the destination', () => {
  const moving = stepDualCaret(restDualCaret(start), target, 1 / 60, 1);
  const nearby = { ...moving.head.position, x: moving.head.position.x + 0.1 };
  const next = stepDualCaret(moving, nearby, 1 / 60, 1);
  assert.deepEqual(next.head, restCaret(nearby));
});

test('convergence requires both springs to satisfy position and velocity thresholds', () => {
  const rest = restDualCaret(target);
  assert.equal(isDualCaretSettled(rest, target), true);
  const displaced = restCaret({ ...target, x: target.x + 0.23 });
  const moving = { ...restCaret(target), velocity: { x: 2.51, y: 0, height: 0 } };
  for (const spring of [displaced, moving]) {
    assert.equal(isDualCaretSettled({ ...rest, head: spring }, target), false);
    assert.equal(isDualCaretSettled({ ...rest, tail: spring }, target), false);
  }
});

test('comet has a consistently wound convex hull for horizontal, vertical and diagonal jumps', () => {
  for (const [x, y] of [
    [42, 0],
    [0, -42],
    [0, 42],
    [35, 48],
    [-35, -48],
  ] as const) {
    const head = { x: 0, y: 0, height: 20 };
    const comet = computeCaretComet(head, { x, y, height: 20 }, 2);
    assert.ok(comet.visible);
    assert.equal(comet.x1, 1);
    assert.equal(comet.y1, 10);
    assert.equal(Math.sign(comet.x2 - comet.x1), Math.sign(x));
    assert.equal(Math.sign(comet.y2 - comet.y1), Math.sign(y));
    const points = comet.points.split(' ').map((point) => point.split(',').map(Number));
    assert.ok(points.length >= 4 && points.length <= 8);
    assert.equal(new Set(comet.points.split(' ')).size, points.length);
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i] ?? [];
      const [bx, by] = points[(i + 1) % points.length] ?? [];
      const [cx, cy] = points[(i + 2) % points.length] ?? [];
      assert.ok(ax !== undefined && ay !== undefined && bx !== undefined && by !== undefined);
      assert.ok(cx !== undefined && cy !== undefined);
      assert.ok((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0);
    }
  }
});

test('comet soft-caps its length and reduces opacity for small character moves', () => {
  const head = { x: 0, y: 0, height: 20 };
  const at = (x: number) => computeCaretComet(head, { ...head, x }, 2);
  assert.deepEqual(at(0.5), { visible: false, dist: 0.5, visDist: 0 });
  assert.equal(at(1).visible, false);
  const tiny = at(3);
  const micro = at(8);
  const jump = at(135);
  const far = at(400);
  assert.ok(tiny.visible && micro.visible && jump.visible && far.visible);
  assert.ok(tiny.opacity < micro.opacity && micro.opacity < jump.opacity);
  assert.equal(jump.opacity, 0.54);
  assert.equal(jump.visDist, 135 * Math.tanh(1));
  assert.ok(jump.visDist < far.visDist && far.visDist < 135);
  assert.ok(Math.abs(far.x2 - far.x1 - far.visDist) < 1e-12);
});
