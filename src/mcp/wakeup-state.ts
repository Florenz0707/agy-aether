import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWrite, createIfMissing, hasCode } from '../core/atomic-fs.ts';
import type { resolvePaths } from '../core/paths.ts';
import type { WorkerStatus } from '../shared/subagents.ts';
import { isConversationId } from '../shared/telemetry.ts';

export type WakePaths = Pick<ReturnType<typeof resolvePaths>, 'wakeupDir'>;

export const isWakeupId = isConversationId;
const OWNER_CLAIM_TTL_MS = 30_000;
const SOLE_CLAIM_WINDOW_MS = 5_000;
const MAX_CLAIMS = 64;
const MAX_BATCH_MEMBERS = 1024;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

type WakeTool = 'aether_worker_run' | 'aether_wait_workers';
type WaitUntil = 'all' | 'any';
export interface Member {
  sessionId: string;
  runId: string;
}

export interface WakeStateOptions {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

export function record(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>;
  return null;
}

export function readJson(file: string): unknown {
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 1024 * 1024) return null;
    return JSON.parse(readFileSync(fd, 'utf8')) as unknown;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function writeJson(file: string, value: unknown) {
  atomicWrite(file, JSON.stringify(value) + '\n', 0o600);
}

export function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !hasCode(error, 'ESRCH');
  }
}

function reapDeadLock(path: string) {
  const owner = record(readJson(path));
  if (
    typeof owner?.pid !== 'number' ||
    !Number.isSafeInteger(owner.pid) ||
    owner.pid < 1 ||
    !isWakeupId(owner.id) ||
    processAlive(owner.pid)
  )
    return;
  // Serialize reapers so a reader of the dead owner cannot unlink a replacement.
  const reaper = path + '.reap-' + owner.id;
  if (!createIfMissing(reaper, '')) return;
  try {
    if (record(readJson(path))?.id === owner.id) rmSync(path, { force: true });
  } finally {
    rmSync(reaper, { force: true });
  }
}

export async function withLock<T>(file: string, action: () => T): Promise<T> {
  const path = file + '.lock';
  const owner = JSON.stringify({ pid: process.pid, id: randomUUID() });
  const deadline = performance.now() + 800;
  while (!createIfMissing(path, owner)) {
    reapDeadLock(path);
    if (performance.now() >= deadline) throw new Error('Wakeup state busy');
    await delay(15);
  }
  try {
    return action();
  } finally {
    rmSync(path, { force: true });
  }
}

export interface OwnerClaimInput {
  tool: WakeTool;
  batchId?: string;
  sessionId?: string;
  sessionIds?: readonly string[];
  prompt?: string;
  cwd?: string;
  role?: string;
}

interface ClaimKey {
  tool: WakeTool;
  batchId?: string;
  sessionId?: string;
  memberSessionIds?: string[];
  promptHash?: string;
  scopeHash?: string;
}
interface OwnerClaim extends ClaimKey {
  conversationId: string;
  claimedAt: number;
}

function hash(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function claimKey(input: OwnerClaimInput): ClaimKey {
  const key: ClaimKey = { tool: input.tool };
  if (isWakeupId(input.batchId)) key.batchId = input.batchId;
  if (isWakeupId(input.sessionId)) key.sessionId = input.sessionId;
  if (
    input.sessionIds?.length &&
    input.sessionIds.length <= 256 &&
    input.sessionIds.every(isWakeupId)
  )
    key.memberSessionIds = [...new Set(input.sessionIds)].sort();
  if (typeof input.prompt === 'string' && input.prompt) {
    key.promptHash = hash(input.prompt);
    key.scopeHash = hash(JSON.stringify([input.cwd ?? '', input.role ?? '']));
  }
  return key;
}

function isClaim(value: unknown): value is OwnerClaim {
  const r = record(value);
  return (
    r !== null &&
    isConversationId(r.conversationId) &&
    typeof r.claimedAt === 'number' &&
    Number.isFinite(r.claimedAt) &&
    (r.tool === 'aether_worker_run' || r.tool === 'aether_wait_workers') &&
    (r.batchId === undefined || isWakeupId(r.batchId)) &&
    (r.sessionId === undefined || isWakeupId(r.sessionId)) &&
    (r.memberSessionIds === undefined ||
      (Array.isArray(r.memberSessionIds) && r.memberSessionIds.every(isWakeupId))) &&
    (r.promptHash === undefined || isToken(r.promptHash)) &&
    (r.scopeHash === undefined || isToken(r.scopeHash))
  );
}

function readClaims(file: string, now: number) {
  const raw = readJson(file);
  return Array.isArray(raw)
    ? raw
        .filter(isClaim)
        .filter((entry) => entry.claimedAt <= now && now - entry.claimedAt < OWNER_CLAIM_TTL_MS)
    : [];
}

export async function recordOwnerClaim(
  paths: WakePaths,
  input: OwnerClaimInput & { conversationId: string },
  options: WakeStateOptions = {},
) {
  if (!isConversationId(input.conversationId)) return false;
  const file = join(paths.wakeupDir, 'owner-claims.json');
  await withLock(file, () => {
    const claimedAt = (options.now ?? Date.now)();
    const claims = readClaims(file, claimedAt);
    claims.push({ ...claimKey(input), conversationId: input.conversationId, claimedAt });
    writeJson(file, claims.slice(-MAX_CLAIMS));
  });
  return true;
}

function matchClaims(key: ClaimKey, claim: OwnerClaim) {
  if (!compatibleSoleClaim(key, claim)) return false;
  const members = key.memberSessionIds;
  const claimMembers = claim.memberSessionIds;
  const sameBatch = !!key.batchId && key.batchId === claim.batchId;
  const sameSession = !!key.sessionId && key.sessionId === claim.sessionId;
  const sameMembers =
    !!members &&
    !!claimMembers &&
    members.length === claimMembers.length &&
    members.every((id, i) => id === claimMembers[i]);
  const samePrompt =
    !!key.promptHash && key.promptHash === claim.promptHash && key.scopeHash === claim.scopeHash;
  return sameBatch || sameSession || sameMembers || samePrompt;
}

function compatibleSoleClaim(key: ClaimKey, claim: OwnerClaim) {
  return (
    key.tool === claim.tool &&
    (!key.batchId || !claim.batchId || key.batchId === claim.batchId) &&
    (!key.sessionId || !claim.sessionId || key.sessionId === claim.sessionId) &&
    (!key.memberSessionIds ||
      !claim.memberSessionIds ||
      key.memberSessionIds.join(',') === claim.memberSessionIds.join(',')) &&
    (!key.promptHash ||
      !claim.promptHash ||
      (key.promptHash === claim.promptHash && key.scopeHash === claim.scopeHash))
  );
}

export async function resolveVerifiedWakeOwner(
  paths: WakePaths,
  input: OwnerClaimInput,
  options: WakeStateOptions = {},
): Promise<string | null> {
  const file = join(paths.wakeupDir, 'owner-claims.json');
  const envOwner = (options.env ?? process.env).ANTIGRAVITY_CONVERSATION_ID;
  const key = claimKey(input);
  try {
    return await withLock(file, () => {
      const now = (options.now ?? Date.now)();
      const claims = readClaims(file, now);
      const matches = claims.filter((claim) => matchClaims(key, claim));
      const recent = claims.filter((claim) => now - claim.claimedAt < SOLE_CLAIM_WINDOW_MS);
      const sole =
        recent.length === 1 && recent[0] && compatibleSoleClaim(key, recent[0])
          ? recent[0]
          : undefined;
      const candidates = matches.length ? matches : sole ? [sole] : [];
      const selected = candidates.at(-1);
      if (selected && candidates.some((claim) => claim.conversationId !== selected.conversationId))
        return null;
      if (selected)
        writeJson(
          file,
          claims.filter((claim) => claim !== selected),
        );
      else if (readJson(file) !== null) writeJson(file, claims.slice(-MAX_CLAIMS));
      return selected?.conversationId ?? (isConversationId(envOwner) ? envOwner : null);
    });
  } catch {
    return isConversationId(envOwner) ? envOwner : null;
  }
}

export interface ReadyWorker extends Member {
  status: Exclude<WorkerStatus, 'queued' | 'running'>;
  role: string | null;
}
export interface WakeRequest {
  batchId: string;
  generation: number;
  wakeToken: string;
}
export interface WakeBatch extends WakeRequest {
  ownerId: string;
  ownerVerified: true;
  until: WaitUntil;
  members: Member[];
  phase: 'armed' | 'ready' | 'sending' | 'sent' | 'acked' | 'suppressed';
  ready: ReadyWorker[];
  pendingCount: number;
}

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && TOKEN_PATTERN.test(value);
}

function isMember(value: unknown): value is Member {
  const entry = record(value);
  return isWakeupId(entry?.sessionId) && isWakeupId(entry?.runId);
}

export function isTerminal(value: unknown): value is ReadyWorker['status'] {
  return value === 'completed' || value === 'failed' || value === 'aborted' || value === 'timeout';
}

function isReadyWorker(value: unknown): value is ReadyWorker {
  const entry = record(value);
  return (
    isMember(entry) &&
    isTerminal(entry?.status) &&
    (entry?.role === null || typeof entry?.role === 'string')
  );
}

export function isWakeRequest(value: unknown): value is WakeRequest {
  const entry = record(value);
  return (
    isWakeupId(entry?.batchId) &&
    isToken(entry?.wakeToken) &&
    typeof entry?.generation === 'number' &&
    Number.isSafeInteger(entry.generation) &&
    entry.generation > 0
  );
}

export function batchPath(paths: WakePaths, batchId: string) {
  return join(paths.wakeupDir, 'batches', batchId + '.json');
}

export function readBatch(file: string, batchId: string): WakeBatch | null {
  const value = readJson(file);
  const r = record(value);
  if (
    !r ||
    !isWakeRequest(value) ||
    value.batchId !== batchId ||
    !isConversationId(r.ownerId) ||
    r.ownerVerified !== true ||
    (r.until !== 'all' && r.until !== 'any') ||
    !Array.isArray(r.members) ||
    !r.members.every(isMember) ||
    (r.phase !== 'armed' &&
      r.phase !== 'ready' &&
      r.phase !== 'sending' &&
      r.phase !== 'sent' &&
      r.phase !== 'acked' &&
      r.phase !== 'suppressed') ||
    !Array.isArray(r.ready) ||
    !r.ready.every(isReadyWorker) ||
    typeof r.pendingCount !== 'number' ||
    !Number.isSafeInteger(r.pendingCount) ||
    r.pendingCount < 0
  )
    return null;
  return {
    batchId: value.batchId,
    generation: value.generation,
    wakeToken: value.wakeToken,
    ownerId: r.ownerId,
    ownerVerified: r.ownerVerified,
    until: r.until,
    members: r.members,
    phase: r.phase,
    ready: r.ready,
    pendingCount: r.pendingCount,
  };
}

export function findArmedBatchesForSession(paths: WakePaths, sessionId: string, runId?: string) {
  if (!isWakeupId(sessionId)) return [];
  try {
    const active: string[] = [];
    for (const name of readdirSync(join(paths.wakeupDir, 'batches'))) {
      if (!name.endsWith('.json')) continue;
      const batchId = name.slice(0, -5);
      if (!isWakeupId(batchId)) continue;
      const batch = readBatch(batchPath(paths, batchId), batchId);
      if (
        (batch?.phase === 'armed' || batch?.phase === 'ready') &&
        batch.members.some(
          (member) =>
            member.sessionId === sessionId && (runId === undefined || member.runId === runId),
        )
      )
        active.push(batchId);
    }
    return active;
  } catch {
    return [];
  }
}

interface ArmBatchInput {
  batchId: string;
  ownerId: string;
  until?: WaitUntil;
  members: readonly Member[];
}

export function newToken() {
  return randomBytes(32).toString('hex');
}

export async function armBatchWake(
  paths: WakePaths,
  { batchId, ownerId, until: requestedUntil, members }: ArmBatchInput,
): Promise<boolean> {
  if (
    !isWakeupId(batchId) ||
    !isConversationId(ownerId) ||
    !members.length ||
    members.length > MAX_BATCH_MEMBERS ||
    !members.every(isMember)
  )
    return false;
  const file = batchPath(paths, batchId);
  return withLock(file, () => {
    const previous = readBatch(file, batchId);
    if (previous && previous.ownerId !== ownerId) return false;
    const previousMembers = new Map(previous?.members.map((entry) => [entry.sessionId, entry]));
    const additions = members.filter(
      (entry) => previousMembers.get(entry.sessionId)?.runId !== entry.runId,
    );
    const open = previous?.phase === 'armed' || previous?.phase === 'ready';
    const until = requestedUntil ?? (open ? previous.until : 'all');
    if (previous?.phase === 'sending' || (previous && !open && !additions.length)) return false;
    if (open && !additions.length && previous.until === until) return true;
    const nextMembers = open ? previousMembers : new Map<string, Member>();
    for (const { sessionId, runId } of members) nextMembers.set(sessionId, { sessionId, runId });
    if (nextMembers.size > MAX_BATCH_MEMBERS) return false;
    const generation = (previous?.generation ?? 0) + 1;
    if (!Number.isSafeInteger(generation)) return false;
    const batch: WakeBatch = {
      batchId,
      generation,
      wakeToken: newToken(),
      ownerId,
      ownerVerified: true,
      until,
      members: [...nextMembers.values()],
      phase: 'armed',
      ready: [],
      pendingCount: nextMembers.size,
    };
    writeJson(file, batch);
    return true;
  });
}

async function closeBatch(
  paths: WakePaths,
  batchId: string,
  phase: 'acked' | 'suppressed',
  ownerId?: string,
) {
  if (!isWakeupId(batchId)) return;
  const file = batchPath(paths, batchId);
  await withLock(file, () => {
    const batch = readBatch(file, batchId);
    if (
      batch &&
      (ownerId === undefined || batch.ownerId === ownerId) &&
      (batch.phase === 'armed' || batch.phase === 'ready')
    )
      writeJson(file, { ...batch, phase, ready: [] });
  });
}

export function markBatchAcked(paths: WakePaths, batchId: string, ownerId?: string) {
  return closeBatch(paths, batchId, 'acked', ownerId);
}

export async function suppressBatches(paths: WakePaths, batchIds: Iterable<string>) {
  const results = await Promise.allSettled(
    [...new Set(batchIds)].map((batchId) => closeBatch(paths, batchId, 'suppressed')),
  );
  if (results.some((result) => result.status === 'rejected'))
    throw new Error('Could not suppress pending wakeups');
}
