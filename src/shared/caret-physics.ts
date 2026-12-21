export interface CaretPose {
  x: number;
  y: number;
  height: number;
}

export interface CaretSpring {
  position: CaretPose;
  velocity: CaretPose;
}

export interface DualCaretSpring {
  head: CaretSpring;
  tail: CaretSpring;
}

const HEAD_BASE_RATE = 76;
const TAIL_BASE_RATE = 27;
export const FIRST_FRAME_LEAD_SECONDS = 0.007;
const MAX_STEP_SECONDS = 1 / 30;
const POSITION_EPSILON = 0.22;
const VELOCITY_EPSILON = 2.5;
const MAX_TRAIL_LENGTH = 135;
const TRAIL_OPACITY = 0.54;
const TAIL_TAPER = 0.26;
const MICRO_THRESHOLD = 11;

export function restCaret(position: CaretPose): CaretSpring {
  return { position, velocity: { x: 0, y: 0, height: 0 } };
}

export function restDualCaret(position: CaretPose): DualCaretSpring {
  return { head: restCaret(position), tail: restCaret(position) };
}

function stepSpringCaret(
  state: CaretSpring,
  target: CaretPose,
  dt: number,
  rate: number,
): CaretSpring {
  const decay = Math.exp(-rate * dt);
  const next = restCaret({ ...target });
  for (const axis of ['x', 'y', 'height'] as const) {
    const offset = state.position[axis] - target[axis];
    const velocity = state.velocity[axis];
    const slope = velocity + rate * offset;
    const nextOffset = (offset + slope * dt) * decay;
    // Retargeting can carry enough momentum to cross the new destination.
    if (offset * nextOffset <= 0) continue;
    next.position[axis] += nextOffset;
    next.velocity[axis] = (velocity - rate * slope * dt) * decay;
  }
  return next;
}

export function stepDualCaret(
  state: DualCaretSpring,
  target: CaretPose,
  dtSeconds: number,
  damping: number,
): DualCaretSpring {
  const dt = Math.min(MAX_STEP_SECONDS, Math.max(0, dtSeconds));
  if (dt === 0) return state;
  const multiplier = Math.min(2, Math.max(0.5, damping));
  return {
    head: stepSpringCaret(state.head, target, dt, HEAD_BASE_RATE * multiplier),
    tail: stepSpringCaret(state.tail, target, dt, TAIL_BASE_RATE * multiplier),
  };
}

function isCaretSettled({ position, velocity }: CaretSpring, target: CaretPose): boolean {
  return (
    Math.hypot(position.x - target.x, position.y - target.y, position.height - target.height) <
      POSITION_EPSILON && Math.hypot(velocity.x, velocity.y, velocity.height) < VELOCITY_EPSILON
  );
}

export function isDualCaretSettled(state: DualCaretSpring, target: CaretPose): boolean {
  return isCaretSettled(state.head, target) && isCaretSettled(state.tail, target);
}

type Point = [x: number, y: number];

function rectangle(left: number, top: number, width: number, height: number): Point[] {
  return [
    [left, top],
    [left + width, top],
    [left + width, top + height],
    [left, top + height],
  ];
}

function hullHalf(points: Point[]): Point[] {
  const half: Point[] = [];
  for (const point of points) {
    while (half.length >= 2) {
      const a = half.at(-2);
      const b = half.at(-1);
      if (!a || !b) break;
      const cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
      if (cross > 0) break;
      half.pop();
    }
    half.push(point);
  }
  return half.slice(0, -1);
}

function convexHull(points: Point[]): string {
  points.sort(([ax, ay], [bx, by]) => ax - bx || ay - by);
  const lower = hullHalf(points);
  const upper = hullHalf(points.reverse());
  return [...lower, ...upper].map(([x, y]) => `${x},${y}`).join(' ');
}

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

export function computeCaretComet(head: CaretPose, tail: CaretPose, width: number) {
  const x1 = head.x + width / 2;
  const y1 = head.y + head.height / 2;
  const dx = tail.x + width / 2 - x1;
  const dy = tail.y + tail.height / 2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.85) return { visible: false, dist, visDist: 0 } as const;

  const visDist = MAX_TRAIL_LENGTH * Math.tanh(dist / MAX_TRAIL_LENGTH);
  const fadeOutTiny = smoothstep(0.85, 4.2, dist);
  const microBoost = 0.34 + 0.66 * smoothstep(2, MICRO_THRESHOLD * 2.1, dist);
  const opacity = TRAIL_OPACITY * fadeOutTiny * microBoost;
  if (opacity <= 0.008) return { visible: false, dist, visDist } as const;

  const x2 = x1 + dx * (visDist / dist);
  const y2 = y1 + dy * (visDist / dist);
  const tailH = Math.max(2, head.height * TAIL_TAPER);
  const tailW = Math.max(0.8, width * Math.max(0.42, TAIL_TAPER + 0.28));
  const points = convexHull([
    ...rectangle(head.x, head.y, width, head.height),
    ...rectangle(x2 - tailW / 2, y2 - tailH / 2, tailW, tailH),
  ]);
  return { visible: true, points, x1, y1, x2, y2, opacity, dist, visDist } as const;
}
