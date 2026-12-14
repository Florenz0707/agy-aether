import { isRecord } from '../shared/protocol.ts';
import { normalizeQuotaSnapshot, type QuotaSnapshot } from '../shared/telemetry.ts';
import { chat, field, reactFiber } from './selectors.ts';

const HOST_TIMEOUT_MS = 2500;
const MAX_FIBERS = 6000;
const MAX_DOM_NODES = 256;

function quotaProviders(doc: Document) {
  const services = new Map<unknown, (force: boolean) => unknown>();
  const stores = new Map<unknown, () => unknown>();

  function service(owner: unknown, cloud: boolean) {
    const retrieve = field(owner, 'retrieveUserQuotaSummary');
    if (typeof retrieve === 'function' && !services.has(owner)) {
      services.set(owner, (force) =>
        retrieve.call(owner, cloud ? force : force ? { forceRefresh: true } : {}),
      );
    }
  }

  function store(owner: unknown) {
    const getState = field(owner, 'getState');
    if (typeof getState === 'function' && !stores.has(owner)) {
      stores.set(owner, () => getState.call(owner));
    }
  }

  function inspect(fiber: Record<string, unknown>) {
    const props = fiber.memoizedProps;
    const value = field(props, 'value');
    service(field(value, 'conversationService'), false);
    service(field(field(value, 'core'), 'cloudCodeService'), true);
    service(field(value, 'cloudCodeService'), true);
    service(value, false);
    store(field(value, 'store'));
    store(value);
    store(field(props, 'store'));
  }

  const root = doc.querySelector('#root');
  const composer = doc.querySelector(`${chat.composer}, [aria-label="Message input"]`);
  const ancestors = new Set<unknown>();
  const roots = new Set<unknown>();

  function inspectElement(element: Element | null) {
    const container = reactFiber(element, '__reactContainer$');
    if (container) roots.add(container);
    for (
      let fiber = reactFiber(element, '__reactFiber$');
      isRecord(fiber) && !ancestors.has(fiber) && ancestors.size < MAX_FIBERS;
      fiber = fiber.return
    ) {
      ancestors.add(fiber);
      inspect(fiber);
      if (!fiber.return) roots.add(fiber);
    }
  }

  const visited = new Set<unknown>();
  function inspectTrees() {
    const pending = [...roots].map((fiber) => field(field(fiber, 'stateNode'), 'current') ?? fiber);
    while (pending.length && visited.size < MAX_FIBERS) {
      const fiber = pending.pop();
      if (!isRecord(fiber) || visited.has(fiber)) continue;
      visited.add(fiber);
      if (!ancestors.has(fiber)) inspect(fiber);
      if (fiber.sibling) pending.push(fiber.sibling);
      if (fiber.child) pending.push(fiber.child);
    }
  }

  inspectElement(composer);
  inspectElement(root?.firstElementChild ?? doc.body?.firstElementChild ?? null);
  inspectElement(root);
  inspectElement(doc.body);
  if (!services.size) inspectTrees();
  if (!services.size && !stores.size && doc.body) {
    const walker = doc.createTreeWalker(doc.body, 1); // SHOW_ELEMENT
    for (let i = 0; i < MAX_DOM_NODES && !services.size; i++) {
      const next = walker.nextNode();
      if (!next) break;
      inspectElement(next as Element);
    }
    if (!services.size) inspectTrees();
  }
  return { services, stores };
}

function normalizeHostQuota(raw: unknown, updatedAt: number | null) {
  if (field(raw, 'readFailed') === true || field(field(raw, 'response'), 'readFailed') === true)
    return null;
  const payload = Array.isArray(field(raw, 'groups')) ? { response: raw } : raw;
  return normalizeQuotaSnapshot(payload, updatedAt);
}

export async function readHostQuota(
  doc: Document,
  { forceRefresh = false, signal }: { forceRefresh?: boolean; signal?: AbortSignal } = {},
): Promise<QuotaSnapshot | null> {
  if (signal?.aborted) return null;
  const { services, stores } = quotaProviders(doc);
  if (services.size) {
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expire = () => {};
    const limit = new Promise<null>((resolve) => {
      expire = () => {
        expired = true;
        clearTimeout(timer);
        resolve(null);
      };
      timer = setTimeout(expire, HOST_TIMEOUT_MS);
    });
    signal?.addEventListener('abort', expire, { once: true });
    async function readLive() {
      for (const retrieve of services.values()) {
        if (expired) break;
        try {
          const snapshot = normalizeHostQuota(await retrieve(forceRefresh), Date.now());
          if (snapshot) return snapshot;
        } catch {
          // A service can be unavailable while the renderer is starting up.
        }
      }
      return null;
    }
    try {
      const live = await Promise.race([readLive(), limit]);
      if (live && !signal?.aborted) return live;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', expire);
    }
  }
  if (signal?.aborted) return null;

  let cached: QuotaSnapshot | null = null;
  for (const getState of stores.values()) {
    try {
      const quota = field(getState(), 'modelQuotaApi');
      const entry = field(field(quota, 'queries'), 'all');
      if (
        field(entry, 'status') === 'rejected' ||
        field(entry, 'error') ||
        field(entry, 'readFailed') === true
      )
        continue;
      const fulfilledAt = field(entry, 'fulfilledTimeStamp');
      const timestamp =
        typeof fulfilledAt === 'number' && Number.isSafeInteger(fulfilledAt) && fulfilledAt > 0
          ? fulfilledAt
          : null;
      const snapshot = normalizeHostQuota(field(entry, 'data'), timestamp);
      if (snapshot && (!cached || (snapshot.updatedAt ?? 0) > (cached.updatedAt ?? 0))) {
        cached = { ...snapshot, stale: true };
      }
    } catch {
      // A separate provider may still have a usable cache.
    }
  }
  return cached;
}
