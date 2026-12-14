import { execFile } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { resolvePaths } from '../core/paths.ts';
import { redactSensitiveText, type WakeupStatus, type WorkerStatus } from '../shared/subagents.ts';
import { isConversationId } from '../shared/telemetry.ts';
import { findExecutable } from './providers/process.ts';
import {
  batchPath,
  isTerminal,
  isToken,
  isWakeRequest,
  isWakeupId,
  newToken,
  processAlive,
  readBatch,
  readJson,
  record,
  withLock,
  writeJson,
  type Member,
  type ReadyWorker,
  type WakeBatch,
  type WakePaths,
  type WakeRequest,
  type WakeStateOptions,
} from './wakeup-state.ts';

export {
  armBatchWake,
  findArmedBatchesForSession,
  isWakeupId,
  markBatchAcked,
  recordOwnerClaim,
  resolveVerifiedWakeOwner,
  suppressBatches,
  type OwnerClaimInput,
} from './wakeup-state.ts';

type ProbePaths = WakePaths & Pick<ReturnType<typeof resolvePaths>, 'pluginDir'>;

const MAX_RELAY_BODY = 32 * 1024;
const MAX_WAKE_CONTENT = 1800;
const AGENT_API_TIMEOUT_MS = 15_000;
const HOOK_ID = 'agy-aether/external-wakeup';

export type WakeExecFile = (
  file: string,
  args: string[],
  options: {
    env: NodeJS.ProcessEnv;
    shell: false;
    windowsHide: true;
    timeout: number;
    killSignal: 'SIGKILL';
  },
  callback: (error: Error | null) => void,
) => unknown;

export interface WakeupOptions extends WakeStateOptions {
  fetch?: typeof fetch;
  execFile?: WakeExecFile;
}

export interface WakeWorker extends Member {
  status: WorkerStatus;
  role?: string;
}

function sensitiveEnvironment(env: NodeJS.ProcessEnv) {
  return Object.entries(env)
    .filter(([name]) => /(?:KEY|TOKEN|SECRET|PASSWORD)$/i.test(name))
    .map(([, value]) => value ?? '');
}

function safeRole(value: string | undefined | null, secrets: readonly string[]) {
  if (!value || value.length > 48 || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(value)) return null;
  return redactSensitiveText(value, secrets) === value ? value : null;
}

function buildWakeEnvelope(batch: WakeBatch, env: NodeJS.ProcessEnv) {
  const secrets = sensitiveEnvironment(env);
  function safeId(value: string) {
    return redactSensitiveText(value, secrets) === value ? value : '[redacted]';
  }
  const metadata = {
    batchId: safeId(batch.batchId),
    generation: batch.generation,
    until: batch.until,
    ready: [] as ReadyWorker[],
    pendingCount: batch.pendingCount,
  };
  const message = () =>
    '<SYSTEM_MESSAGE>\n' +
    JSON.stringify(metadata) +
    '\nUse aether_wait_workers to retrieve results. Use aether_worker_run to continue a worker.\n</SYSTEM_MESSAGE>';
  for (const entry of batch.ready) {
    metadata.ready.push({
      sessionId: safeId(entry.sessionId),
      runId: safeId(entry.runId),
      status: entry.status,
      role: safeRole(entry.role, secrets),
    });
    if (message().length <= MAX_WAKE_CONTENT) continue;
    metadata.ready.pop();
    break;
  }
  return message();
}

export async function triggerBatchWakeIfReady(
  paths: WakePaths,
  batchId: string,
  workers: readonly WakeWorker[],
  options: WakeupOptions = {},
): Promise<boolean> {
  if (!isWakeupId(batchId)) return false;
  const file = batchPath(paths, batchId);
  const request = await withLock(file, () => {
    const batch = readBatch(file, batchId);
    if (!batch || (batch.phase !== 'armed' && batch.phase !== 'ready')) return null;
    if (batch.phase === 'armed') {
      const runs = new Map(
        workers.map((worker) => [worker.sessionId + ':' + worker.runId, worker]),
      );
      const ready: ReadyWorker[] = [];
      const secrets = sensitiveEnvironment(options.env ?? process.env);
      for (const member of batch.members) {
        const worker = runs.get(member.sessionId + ':' + member.runId);
        if (!worker || !isTerminal(worker.status)) continue;
        ready.push({ ...member, status: worker.status, role: safeRole(worker.role, secrets) });
      }
      const pendingCount = batch.members.length - ready.length;
      if (!ready.length || (batch.until === 'all' && pendingCount !== 0)) return null;
      writeJson(file, { ...batch, phase: 'ready', ready, pendingCount });
    }
    const { generation, wakeToken } = batch;
    return { batchId, generation, wakeToken };
  });
  if (!request) return false;
  if (await dispatchWake(paths, request, options)) return true;
  // Retry a transient failure once. The persisted dispatch phase prevents duplicate delivery.
  await delay(100);
  return dispatchWake(paths, request, options);
}

function hasAgentApiEnvironment(env: NodeJS.ProcessEnv) {
  return !!env.ANTIGRAVITY_AGENTAPI_EXE?.trim() && !!env.ANTIGRAVITY_LS_ADDRESS?.trim();
}

function agentApiAvailable(options: WakeupOptions) {
  const env = options.env ?? process.env;
  const executable = env.ANTIGRAVITY_AGENTAPI_EXE;
  return (
    hasAgentApiEnvironment(env) &&
    !!executable &&
    (options.execFile !== undefined || findExecutable(executable, env) !== null)
  );
}

export function sendAgentApiWakeMessage(
  recipientId: string,
  safeContent: string,
  options: WakeupOptions = {},
): Promise<boolean> {
  const env = options.env ?? process.env;
  const executable = env.ANTIGRAVITY_AGENTAPI_EXE;
  if (
    !executable ||
    !hasAgentApiEnvironment(env) ||
    !isConversationId(recipientId) ||
    safeContent.length > MAX_WAKE_CONTENT
  )
    return Promise.resolve(false);
  const execute: WakeExecFile = options.execFile ?? execFile;
  return new Promise<boolean>((resolve) => {
    try {
      execute(
        executable,
        ['agentapi', 'send-message', '--title', 'Aether worker update', recipientId, safeContent],
        {
          env,
          shell: false,
          windowsHide: true,
          timeout: AGENT_API_TIMEOUT_MS,
          killSignal: 'SIGKILL',
        },
        (error) => resolve(error === null),
      );
    } catch {
      resolve(false);
    }
  });
}

function equalToken(received: string, expected: string) {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Delivery = 'sent' | 'invalid' | 'busy' | 'failed';

async function deliverWake(
  paths: WakePaths,
  request: WakeRequest,
  options: WakeupOptions,
): Promise<Delivery> {
  const { batchId, generation, wakeToken } = request;
  const file = batchPath(paths, batchId);
  const prepared = await withLock(file, () => {
    const batch = readBatch(file, batchId);
    if (!batch || batch.generation !== generation || !equalToken(wakeToken, batch.wakeToken))
      return 'invalid';
    if (batch.phase === 'sent') return 'sent';
    if (batch.phase === 'sending') return 'busy';
    if (batch.phase !== 'ready') return 'invalid';
    writeJson(file, { ...batch, phase: 'sending' });
    return batch;
  });
  if (typeof prepared === 'string') return prepared;
  const sent = await sendAgentApiWakeMessage(
    prepared.ownerId,
    buildWakeEnvelope(prepared, options.env ?? process.env),
    options,
  );
  await withLock(file, () => {
    const current = readBatch(file, batchId);
    if (
      current?.generation === generation &&
      current.phase === 'sending' &&
      equalToken(wakeToken, current.wakeToken)
    )
      writeJson(file, { ...current, phase: sent ? 'sent' : 'ready' });
  });
  return sent ? 'sent' : 'failed';
}

interface RelayRecord {
  pid: number;
  port: number;
  token: string;
  agentApiAvailable: boolean;
  startedAt: number;
}

function readRelay(file: string): RelayRecord | null {
  const value = record(readJson(file));
  const { pid, port, token, agentApiAvailable, startedAt } = value ?? {};
  if (
    typeof pid !== 'number' ||
    !Number.isSafeInteger(pid) ||
    pid < 1 ||
    typeof port !== 'number' ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !isToken(token) ||
    typeof agentApiAvailable !== 'boolean' ||
    typeof startedAt !== 'number' ||
    !Number.isFinite(startedAt)
  )
    return null;
  return { pid, port, token, agentApiAvailable, startedAt };
}

interface RelayRequest {
  method?: string | undefined;
  path?: string | undefined;
  authorization?: string | undefined;
  body?: string;
}
interface RelayResponse {
  status: number;
  body: { ok: true; id?: 'agy-aether'; agentApiAvailable?: boolean } | { ok: false; error: string };
}

function authorized(authorization: string | undefined, token: string) {
  return !!authorization && equalToken(authorization, 'Bearer ' + token);
}

// No HTTP listener is needed to exercise the same authentication and dispatch path.
export function createWakeupRelayHandler(
  paths: WakePaths,
  token: string,
  options: WakeupOptions = {},
) {
  return async (request: RelayRequest): Promise<RelayResponse> => {
    if (!authorized(request.authorization, token))
      return { status: 403, body: { ok: false, error: 'Forbidden' } };
    if (request.method === 'GET' && request.path === '/health')
      return {
        status: 200,
        body: { ok: true, id: 'agy-aether', agentApiAvailable: agentApiAvailable(options) },
      };
    if (request.method !== 'POST' || request.path !== '/wake')
      return { status: 404, body: { ok: false, error: 'Not found' } };
    if (Buffer.byteLength(request.body ?? '') > MAX_RELAY_BODY)
      return { status: 413, body: { ok: false, error: 'Payload too large' } };
    let input: unknown;
    try {
      input = JSON.parse(request.body ?? '') as unknown;
    } catch {
      return { status: 400, body: { ok: false, error: 'Invalid wake request' } };
    }
    if (!isWakeRequest(input) || Object.keys(input).length !== 3)
      return { status: 400, body: { ok: false, error: 'Invalid wake request' } };
    try {
      const result = await deliverWake(paths, input, options);
      switch (result) {
        case 'sent':
          return { status: 200, body: { ok: true } };
        case 'busy':
          return { status: 409, body: { ok: false, error: 'Delivery in progress' } };
        case 'invalid':
          return { status: 403, body: { ok: false, error: 'Invalid wake authorization' } };
        case 'failed':
          return { status: 502, body: { ok: false, error: 'Agent API delivery failed' } };
      }
    } catch {
      return { status: 503, body: { ok: false, error: 'Wakeup state unavailable' } };
    }
  };
}

async function readRelayBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > MAX_RELAY_BODY) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length).toString('utf8');
}

export async function createWakeupRelayServer(paths: WakePaths, options: WakeupOptions = {}) {
  const token = newToken();
  const handle = createWakeupRelayHandler(paths, token, options);
  const file = join(paths.wakeupDir, 'relay.json');
  const server = createServer(
    { maxHeaderSize: 8192, requestTimeout: 5000, connectionsCheckingInterval: 1000 },
    (request, response) => {
      const authorization = request.headers.authorization;
      function send(result: RelayResponse) {
        response.writeHead(result.status, {
          'content-type': 'application/json',
          connection: 'close',
        });
        response.end(JSON.stringify(result.body));
      }
      void (async () => {
        const input: RelayRequest = { method: request.method, path: request.url, authorization };
        if (
          authorized(authorization, token) &&
          request.method === 'POST' &&
          request.url === '/wake'
        ) {
          const body = await readRelayBody(request);
          if (body === null) {
            send({ status: 413, body: { ok: false, error: 'Payload too large' } });
            return;
          }
          input.body = body;
        } else {
          request.resume();
        }
        send(await handle(input));
      })().catch(() => {
        if (!response.headersSent)
          send({ status: 400, body: { ok: false, error: 'Invalid request' } });
      });
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Wakeup relay unavailable');
    const discovery: RelayRecord = {
      pid: process.pid,
      port: address.port,
      token,
      agentApiAvailable: agentApiAvailable(options),
      startedAt: (options.now ?? Date.now)(),
    };
    await withLock(file, () => writeJson(file, discovery));
    let closed = false;
    return {
      port: address.port,
      async close() {
        if (closed) return;
        closed = true;
        try {
          await withLock(file, () => {
            const current = readRelay(file);
            if (current?.pid === process.pid && equalToken(current.token, token)) rmSync(file);
          });
        } finally {
          await closeServer();
        }
      },
    };
  } catch (error) {
    await closeServer();
    throw error;
  }
}

function relayUrl(discovery: RelayRecord, path: 'health' | 'wake') {
  return 'http://127.0.0.1:' + discovery.port + '/' + path;
}

export async function dispatchWake(
  paths: WakePaths,
  request: WakeRequest,
  options: WakeupOptions = {},
): Promise<boolean> {
  if (!isWakeRequest(request)) return false;
  const relay = readRelay(join(paths.wakeupDir, 'relay.json'));
  if (relay?.agentApiAvailable && processAlive(relay.pid)) {
    try {
      const response = await (options.fetch ?? fetch)(relayUrl(relay, 'wake'), {
        method: 'POST',
        headers: { authorization: 'Bearer ' + relay.token, 'content-type': 'application/json' },
        body: JSON.stringify({
          batchId: request.batchId,
          generation: request.generation,
          wakeToken: request.wakeToken,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(AGENT_API_TIMEOUT_MS + 2000),
      });
      if (response.status === 200 && record(await response.json())?.ok === true) return true;
    } catch {
      // Check the same one-shot batch state before trying agentapi locally.
    }
  }
  if (!hasAgentApiEnvironment(options.env ?? process.env)) return false;
  return (await deliverWake(paths, request, options)) === 'sent';
}

function hookConfigured(paths: ProbePaths) {
  const hooks = record(readJson(join(paths.pluginDir, 'hooks.json')));
  const hook = record(hooks?.[HOOK_ID]);
  return (
    hook?.enabled === true &&
    Array.isArray(hook.PreToolUse) &&
    hook.PreToolUse.some((entry: unknown) => {
      const group = record(entry);
      return (
        Array.isArray(group?.hooks) &&
        group.hooks.some((value: unknown) => {
          const command = record(value);
          return (
            command?.type === 'command' &&
            typeof command.command === 'string' &&
            command.command.includes('wakeup-hook.mjs')
          );
        })
      );
    })
  );
}

export async function probeWakeupCapability(
  paths: ProbePaths,
  enabled: boolean,
  options: WakeupOptions = {},
): Promise<WakeupStatus> {
  const relay = readRelay(join(paths.wakeupDir, 'relay.json'));
  let sidecarAvailable = false;
  let sidecarPush = false;
  if (relay && processAlive(relay.pid)) {
    try {
      const response = await (options.fetch ?? fetch)(relayUrl(relay, 'health'), {
        headers: { authorization: 'Bearer ' + relay.token },
        redirect: 'error',
        signal: AbortSignal.timeout(750),
      });
      if (response.ok) {
        const body = record(await response.json());
        sidecarAvailable =
          body?.ok === true &&
          body.id === 'agy-aether' &&
          typeof body.agentApiAvailable === 'boolean';
        sidecarPush = sidecarAvailable && body?.agentApiAvailable === true;
      }
    } catch {
      // The discovery file can outlive the sidecar process.
    }
  }
  const via = sidecarPush ? 'sidecar' : agentApiAvailable(options) ? 'local-agentapi' : 'none';
  return {
    enabled,
    nativePushAvailable: via !== 'none',
    via,
    sidecarAvailable,
    preToolHookConfigured: hookConfigured(paths),
  };
}
