import type { ActivityPhase } from './effects.ts';

export const MAX_MASCOT_PACK_BYTES = 2 * 1024 * 1024;
export const MASCOT_TRACK_MIN = 0.06;
export const MASCOT_TRACK_MAX = 0.94;

export type MascotAnimationState = ActivityPhase | 'walk';

interface SheetAnimation {
  row: number;
  frames: number;
  frameMs?: number;
}

type States<T> = Partial<Record<MascotAnimationState, T>> & { idle: T };

export type MascotPackManifest = { id?: string; name: string } & (
  | {
      kind: 'spritesheet';
      image: string;
      frameWidth: number;
      frameHeight: number;
      states: States<SheetAnimation>;
    }
  | { kind: 'gif'; states: States<string> }
);

export interface LoadedMascotPack {
  id: string;
  manifest: MascotPackManifest;
  assets: Record<string, string>;
}

export interface MascotPacksSnapshot {
  dir: string;
  packs: LoadedMascotPack[];
  errors: string[];
}

const stateNames: ReadonlySet<string> = new Set([
  'idle',
  'typing',
  'thinking',
  'tool_running',
  'waiting_approval',
  'streaming',
  'completed',
  'resting',
  'error',
  'sleeping',
  'walk',
] satisfies MascotAnimationState[]);

export function isSafeMascotPackId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/u.test(value);
}

export function isSafeMascotAssetPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 240) return false;
  return (
    /\.(png|gif|webp)$/iu.test(value) &&
    value.split('/').every((part) => /^[a-z0-9_][a-z0-9_.-]*$/iu.test(part))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function validStates<T>(value: unknown, check: (entry: unknown) => entry is T): value is States<T> {
  return (
    isRecord(value) &&
    Object.hasOwn(value, 'idle') &&
    Object.entries(value).every(([name, entry]) => stateNames.has(name) && check(entry))
  );
}

function isSheetAnimation(value: unknown): value is SheetAnimation {
  return (
    isRecord(value) &&
    onlyKeys(value, ['row', 'frames', 'frameMs']) &&
    integer(value.row, 0, 255) &&
    integer(value.frames, 1, 256) &&
    (!Object.hasOwn(value, 'frameMs') || integer(value.frameMs, 16, 10_000))
  );
}

function isAnimatedImage(value: unknown): value is string {
  return isSafeMascotAssetPath(value) && /\.(gif|webp)$/iu.test(value);
}

export function validateMascotManifest(value: unknown): MascotPackManifest | undefined {
  if (!isRecord(value)) return undefined;
  const { id, name, states, kind, image, frameWidth, frameHeight } = value;
  if (Object.hasOwn(value, 'id') && !isSafeMascotPackId(id)) return undefined;
  if (typeof name !== 'string' || !name.trim() || name.length > 80) return undefined;
  if (
    Array.from(name).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || (code >= 127 && code <= 159);
    })
  )
    return undefined;

  const identity = { name, ...(typeof id === 'string' ? { id } : {}) };
  const commonKeys = ['id', 'name', 'kind', 'states'];
  if (kind === 'gif' && onlyKeys(value, commonKeys) && validStates(states, isAnimatedImage)) {
    return { ...identity, kind, states };
  }
  if (
    kind === 'spritesheet' &&
    onlyKeys(value, [...commonKeys, 'image', 'frameWidth', 'frameHeight']) &&
    isSafeMascotAssetPath(image) &&
    /\.png$/iu.test(image) &&
    integer(frameWidth, 1, 512) &&
    integer(frameHeight, 1, 512) &&
    validStates(states, isSheetAnimation)
  ) {
    return { ...identity, kind, image, frameWidth, frameHeight, states };
  }
  return undefined;
}

function base64Bytes(encoded: string): number {
  if (!encoded || encoded.length % 4 !== 0) return Infinity;
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  if (/[^A-Za-z0-9+/]/u.test(encoded.slice(0, encoded.length - padding))) return Infinity;
  return (encoded.length / 4) * 3 - padding;
}

function isLoadedPack(value: unknown): value is LoadedMascotPack {
  if (!isRecord(value) || !onlyKeys(value, ['id', 'manifest', 'assets'])) return false;
  const { id, assets } = value;
  if (!isSafeMascotPackId(id) || !isRecord(assets)) return false;
  const manifest = validateMascotManifest(value.manifest);
  if (!manifest || (manifest.id !== undefined && manifest.id !== id)) return false;
  const paths = new Set(
    manifest.kind === 'spritesheet' ? [manifest.image] : Object.values(manifest.states),
  );
  if (Object.keys(assets).length !== paths.size) return false;
  let totalBytes = 0;
  for (const path of paths) {
    if (!path || !Object.hasOwn(assets, path)) return false;
    const url = assets[path];
    const mime = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    const prefix = `data:image/${mime};base64,`;
    if (typeof url !== 'string' || !url.startsWith(prefix)) return false;
    totalBytes += base64Bytes(url.slice(prefix.length));
    if (totalBytes > MAX_MASCOT_PACK_BYTES) return false;
  }
  return true;
}

export function isMascotPacksSnapshot(value: unknown): value is MascotPacksSnapshot {
  if (
    !isRecord(value) ||
    !onlyKeys(value, ['dir', 'packs', 'errors']) ||
    typeof value.dir !== 'string' ||
    !Array.isArray(value.packs) ||
    !Array.isArray(value.errors)
  )
    return false;
  const ids = new Set<string>();
  return (
    value.errors.every((error) => typeof error === 'string') &&
    value.packs.every((pack) => {
      if (!isLoadedPack(pack) || ids.has(pack.id)) return false;
      ids.add(pack.id);
      return true;
    })
  );
}

export interface PatrolPet {
  x: number;
  direction: 1 | -1;
  restMs: number;
  targetX?: number;
  velocity?: number;
  speed?: number;
  glanceMs?: number;
}

export interface MascotPatrol {
  pets: PatrolPet[];
  greetMs: number;
}

const PATROL_ACCELERATION = 0.0000008;
const trackX = (x: number) => Math.max(MASCOT_TRACK_MIN, Math.min(MASCOT_TRACK_MAX, x));
const opposite = (direction: 1 | -1) => (direction === 1 ? -1 : 1);

function chooseWaypoint(x: number, direction: 1 | -1, random: () => number) {
  const distance = random() < 0.82 ? 0.08 + random() * 0.2 : 0.25 + random() * 0.21;
  const preferred = random() < 0.5 ? direction : opposite(direction);
  const next = x + preferred * distance;
  return next < MASCOT_TRACK_MIN || next > MASCOT_TRACK_MAX
    ? trackX(x - preferred * distance)
    : next;
}

function restAt(x: number, direction: 1 | -1, random: () => number): PatrolPet {
  const restMs = 900 + random() * 2_300;
  const glanceMs = random() < 0.45 ? restMs * (0.3 + random() * 0.25) : 0;
  return { x, direction, restMs, velocity: 0, glanceMs };
}

function walkPet(
  pet: PatrolPet,
  ms: number,
  random: () => number,
  pace: number,
  minX: number,
  maxX: number,
): PatrolPet {
  if (ms === 0) return { ...pet };
  if (pet.restMs > 0) {
    const glanceMs = pet.glanceMs ?? 0;
    return {
      ...pet,
      direction: glanceMs > 0 && glanceMs <= ms ? opposite(pet.direction) : pet.direction,
      restMs: Math.max(0, pet.restMs - ms),
      glanceMs: Math.max(0, glanceMs - ms),
    };
  }

  const targetX = pet.targetX ?? chooseWaypoint(pet.x, pet.direction, random);
  const speedRoll = pet.speed === undefined ? random() : 0;
  const speed = pet.speed ?? (speedRoll < 0.3 ? 0.000085 : speedRoll < 0.88 ? 0.000145 : 0.00023);
  const reachableX = Math.max(minX, Math.min(maxX, targetX));
  const distance = Math.abs(reachableX - pet.x);
  const direction = targetX === pet.x ? pet.direction : targetX > pet.x ? 1 : -1;
  if (distance <= 0.0005) {
    // Preserve an obstructed waypoint so the pair can greet before choosing routes apart.
    return reachableX === targetX
      ? restAt(reachableX, direction, random)
      : { ...pet, targetX, speed, direction, velocity: 0 };
  }

  const heading = reachableX > pet.x ? 1 : -1;
  const velocity = Math.abs(pet.velocity ?? 0);
  const desired = Math.min(speed * pace, Math.sqrt(2 * PATROL_ACCELERATION * distance));
  const maxChange = PATROL_ACCELERATION * ms;
  const nextVelocity = Math.max(velocity - maxChange, Math.min(velocity + maxChange, desired));
  const movement = ((velocity + nextVelocity) / 2) * ms;
  if (movement >= distance && reachableX === targetX) {
    return restAt(reachableX, heading, random);
  }
  return {
    x: pet.x + heading * Math.min(distance, movement),
    direction: heading,
    restMs: 0,
    targetX,
    speed,
    velocity: movement >= distance ? 0 : heading * nextVelocity,
  };
}

function leaveEncounter(pet: PatrolPet, direction: 1 | -1, greeted: boolean, random: () => number) {
  const targetX = trackX(pet.x + direction * (0.1 + random() * 0.18));
  pet.targetX = targetX;
  delete pet.speed;
  pet.velocity = 0;
  pet.direction = greeted ? opposite(direction) : direction;
  pet.restMs = greeted ? 720 : 120;
  pet.glanceMs = 0;
}

export function stepMascotPatrol(
  state: MascotPatrol,
  elapsedMs: number,
  random: () => number,
  minGap: number,
  pace = 1,
): MascotPatrol & { greeted: boolean } {
  const ms = Math.max(0, elapsedMs);
  let greetMs = Math.max(0, state.greetMs - ms);
  const gap = Math.max(0, Math.min(minGap, MASCOT_TRACK_MAX - MASCOT_TRACK_MIN));
  const pets = state.pets.map((pet) => ({ ...pet, x: trackX(pet.x) }));
  const [first, second] = pets;
  if (!first || !second) {
    return {
      pets: pets.map((pet) => walkPet(pet, ms, random, pace, MASCOT_TRACK_MIN, MASCOT_TRACK_MAX)),
      greetMs,
      greeted: false,
    };
  }

  const firstOnLeft = first.x <= second.x;
  const [left, right] = firstOnLeft ? [first, second] : [second, first];
  if (right.x - left.x < gap) {
    left.x = Math.max(
      MASCOT_TRACK_MIN,
      Math.min(MASCOT_TRACK_MAX - gap, (left.x + right.x - gap) / 2),
    );
    right.x = left.x + gap;
  }

  const converging =
    left.restMs === 0 &&
    right.restMs === 0 &&
    (left.targetX ?? left.x) > left.x &&
    (right.targetX ?? right.x) < right.x;
  const midpoint = (left.x + right.x) / 2;
  const leftLimit = converging ? midpoint - gap / 2 : right.x - gap;
  const rightLimit = converging ? midpoint + gap / 2 : left.x + gap;
  const nextLeft = walkPet(left, ms, random, pace, MASCOT_TRACK_MIN, leftLimit);
  const nextRight = walkPet(right, ms, random, pace, rightLimit, MASCOT_TRACK_MAX);
  const leftApproaching = (nextLeft.targetX ?? nextLeft.x) > nextLeft.x;
  const rightApproaching = (nextRight.targetX ?? nextRight.x) < nextRight.x;
  const separation = nextRight.x - nextLeft.x;
  if (separation < gap) {
    nextLeft.x = Math.max(
      MASCOT_TRACK_MIN,
      Math.min(MASCOT_TRACK_MAX - gap, (nextLeft.x + nextRight.x - gap) / 2),
    );
    nextRight.x = nextLeft.x + gap;
  }

  const encounter =
    ms > 0 &&
    (((leftApproaching || rightApproaching) && separation <= gap + 0.004) ||
      separation < gap - 1e-9);
  const greeted = encounter && greetMs === 0;
  if (encounter) {
    leaveEncounter(nextLeft, -1, greeted, random);
    leaveEncounter(nextRight, 1, greeted, random);
    if (greeted) greetMs = 6_000;
  }
  const nextPets = firstOnLeft ? [nextLeft, nextRight] : [nextRight, nextLeft];
  nextPets.forEach((pet, index) => {
    const previous = state.pets[index];
    if (previous && pet.x !== previous.x) pet.direction = pet.x > previous.x ? 1 : -1;
  });
  return { pets: nextPets, greetMs, greeted };
}

export interface BallToss {
  x: number;
  y: number;
  targetX: number;
  originX: number;
  landingX: number;
  returnX: number;
  elapsedMs: number;
  direction: 1 | -1;
  flightMs: number;
  height: number;
  landed: boolean;
  returned: boolean;
  done: boolean;
}

export function createBallToss(x: number, direction: 1 | -1, random: () => number): BallToss {
  const originX = trackX(x);
  const leftRoom = originX - MASCOT_TRACK_MIN;
  const rightRoom = MASCOT_TRACK_MAX - originX;
  const leftWeight = leftRoom >= 0.14 ? leftRoom * (direction === -1 ? 1.25 : 1) : 0;
  const rightWeight = rightRoom >= 0.14 ? rightRoom * (direction === 1 ? 1.25 : 1) : 0;
  const heading = random() * (leftWeight + rightWeight) < leftWeight ? -1 : 1;
  const room = heading === 1 ? rightRoom : leftRoom;
  const distance = 0.14 + random() * (Math.min(0.58, room) - 0.14);
  const landingX = trackX(originX + heading * distance);
  const height = 20 + random() * 22;
  return {
    x: originX,
    y: 0,
    targetX: landingX,
    originX,
    landingX,
    returnX: trackX(landingX - heading * (0.1 + random() * 0.2)),
    elapsedMs: 0,
    direction: heading,
    flightMs: 530 + ((height - 20) / 22) * 390,
    height,
    landed: false,
    returned: false,
    done: false,
  };
}

const arc = (progress: number) => 4 * progress * (1 - progress);

export function stepBallToss(
  ball: BallToss,
  elapsedMs: number,
  petX: number,
  random: () => number,
): BallToss {
  if (ball.done) return ball;
  const age = ball.elapsedMs + Math.max(0, elapsedMs);
  if (age < ball.flightMs) {
    const progress = age / ball.flightMs;
    return {
      ...ball,
      x: ball.originX + (ball.landingX - ball.originX) * progress,
      y: ball.height * arc(progress) + 7 * progress,
      elapsedMs: age,
    };
  }

  const returned = ball.landed
    ? ball.returned
    : Math.abs(petX - ball.landingX) <= 0.045 && random() < 0.68;
  const afterLanding = age - ball.flightMs;
  if (returned) {
    const progress = Math.min(1, afterLanding / 690);
    return {
      ...ball,
      x: ball.landingX + (ball.returnX - ball.landingX) * progress,
      y: ball.height * 0.63 * arc(progress) + 7 * (1 - progress),
      elapsedMs: age,
      landed: true,
      returned,
      done: progress === 1,
    };
  }

  // The first two arcs lose energy before the remaining horizontal roll eases to a stop.
  const bounceAge = Math.max(0, afterLanding - 60);
  const y =
    afterLanding < 60
      ? 7 * (1 - afterLanding / 60)
      : bounceAge < 340
        ? 12 * arc(bounceAge / 340)
        : bounceAge < 570
          ? 5 * arc((bounceAge - 340) / 230)
          : 0;
  const progress = Math.min(1, bounceAge / 780);
  return {
    ...ball,
    x: trackX(ball.landingX + ball.direction * 0.13 * (1 - (1 - progress) ** 2)),
    y,
    elapsedMs: age,
    landed: true,
    returned,
    done: progress === 1,
  };
}
