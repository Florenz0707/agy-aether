import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { isQuotaSnapshot } from '../shared/protocol.ts';
import { EMPTY_QUOTA, normalizeQuotaSnapshot, type QuotaSnapshot } from '../shared/telemetry.ts';
import { atomicWrite } from './atomic-fs.ts';

const RPC_PATH = '/exa.language_server_pb.LanguageServerService/GetUserStatus';
const MAX_CACHE_BYTES = 1024 * 1024;

function endpoint(address: string | undefined) {
  if (!address) return null;
  const url = URL.parse(address.startsWith('http://') ? address : 'http://' + address);
  if (
    !url ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    return null;
  url.pathname = RPC_PATH;
  return url;
}

function readCache(path: string) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.size > MAX_CACHE_BYTES) return null;
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(file, bytes, offset, bytes.length - offset, offset);
      if (!count) return null;
      offset += count;
    }
    const cached: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return isQuotaSnapshot(cached) && cached.groups.length ? cached : null;
  } finally {
    closeSync(file);
  }
}

export function createQuotaClient(options: {
  cacheFile: string;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}) {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let current: QuotaSnapshot = EMPTY_QUOTA;
  let pending: Promise<QuotaSnapshot> | undefined;
  let revision = 0;

  try {
    const cached = readCache(options.cacheFile);
    if (cached) current = { ...cached, stale: true, offline: true };
  } catch {
    // A missing or corrupt cache leaves live refresh available.
  }

  function record(snapshot: QuotaSnapshot) {
    if (!isQuotaSnapshot(snapshot) || !snapshot.groups.length) {
      throw new Error('Invalid quota snapshot');
    }
    if (
      (snapshot.stale && !current.stale) ||
      (snapshot.updatedAt !== null &&
        current.updatedAt !== null &&
        snapshot.updatedAt < current.updatedAt)
    ) {
      return structuredClone(current);
    }
    const serialized = JSON.stringify(snapshot, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > MAX_CACHE_BYTES)
      throw new Error('Quota snapshot too large');
    try {
      atomicWrite(options.cacheFile, serialized);
    } catch {
      // Keep the valid quota in memory if its cache is temporarily unwritable.
    }
    current = structuredClone(snapshot);
    revision++;
    return structuredClone(current);
  }

  async function refresh() {
    const startedAt = revision;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      const url = endpoint(env.ANTIGRAVITY_LS_ADDRESS);
      const token = env.ANTIGRAVITY_CSRF_TOKEN;
      if (!url || !token) throw new Error('Language server unavailable');
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Quota request timed out'));
        }, options.timeoutMs ?? 2500);
      });
      const fetchQuota = async () => {
        const response = await request(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'connect-protocol-version': '1',
            'x-codeium-csrf-token': token,
          },
          body: '{}',
          signal: controller.signal,
          redirect: 'error',
        });
        if (!response.ok) throw new Error('Quota request failed');
        return normalizeQuotaSnapshot(await response.json(), now());
      };
      const next = await Promise.race([fetchQuota(), timeout]);
      if (!next) throw new Error('Invalid quota response');
      if (startedAt === revision) return record(next);
    } catch {
      if (startedAt === revision) current = { ...current, stale: true, offline: true };
    } finally {
      clearTimeout(timer);
    }
    return structuredClone(current);
  }

  return {
    get: () => structuredClone(current),
    record,
    refresh() {
      pending ??= refresh().finally(() => {
        pending = undefined;
      });
      return pending;
    },
  };
}
