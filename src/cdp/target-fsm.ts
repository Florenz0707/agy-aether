import {
  BINDING,
  decodeRequest,
  dispatchExpression,
  isRecord,
  type Downstream,
  type RpcRequest,
  type RpcResults,
} from '../shared/protocol.ts';
import type { Transport } from './cdp-client.ts';
import { installNativeMenuHook } from './native-menu-hook.ts';
import { isEligibleTarget, type Target } from './port-discovery.ts';

export interface Bundle {
  code: string;
  bundleHash: string;
}
export type Handler = (
  request: RpcRequest,
  afterReply: (action: () => void) => void,
) => Promise<RpcResults[keyof RpcResults]>;
type State = 'DISCONNECTED' | 'ATTACHING' | 'INJECTING' | 'ACTIVE';

const cleanup = `${dispatchExpression({ event: 'runtime:teardown' })}; window.__aether?.teardown()`;
const menuRetryMs = 500;
const menuMaxRetries = 8;

interface MenuProbe {
  context: number;
  retry?: ReturnType<typeof setTimeout>;
}

export function createTargetFsm(
  target: Target,
  connect: (url: string) => Promise<Transport>,
  handle: Handler,
  report: (error: unknown) => void,
  onInfo?: (message: string) => void,
  { contextTimeoutMs = 3000 }: { contextTimeoutMs?: number } = {},
) {
  let state: State = 'DISCONNECTED';
  let client: Transport | undefined;
  let contextId: number | undefined;
  let menuHookContext: number | undefined;
  let menuProbe: MenuProbe | undefined;
  const contexts = new Map<number, string>();
  let desired: Bundle;
  let installed: string | undefined;
  let pendingInject:
    { frameId: string; reload: boolean; timer: ReturnType<typeof setTimeout> } | undefined;
  let stopped = false;
  let queue = Promise.resolve();

  function disconnect() {
    clearPendingInject();
    clearMenuProbe();
    state = 'DISCONNECTED';
    client = undefined;
    installed = contextId = menuHookContext = undefined;
    contexts.clear();
  }

  function clearPendingInject() {
    clearTimeout(pendingInject?.timer);
    pendingInject = undefined;
  }

  function waitForContext(frameId: string, reload: boolean) {
    if (pendingInject?.frameId === frameId) {
      pendingInject.reload ||= reload;
      return;
    }
    clearPendingInject();
    const pending = {
      frameId,
      reload,
      timer: setTimeout(() => {
        void enqueue(async () => {
          if (pendingInject === pending) throw new Error('Missing main context');
        });
      }, contextTimeoutMs),
    };
    pendingInject = pending;
  }

  function clearMenuProbe() {
    clearTimeout(menuProbe?.retry);
    menuProbe = undefined;
  }

  function startMenuProbe(socket: Transport, main: number) {
    if (menuHookContext === main || menuProbe?.context === main) return;
    clearMenuProbe();
    const probe: MenuProbe = { context: main };
    menuProbe = probe;
    const isCurrent = () =>
      !stopped && client === socket && contextId === main && menuProbe === probe;
    async function attempt(retries: number) {
      if (!isCurrent()) return;
      const result = await installNativeMenuHook(socket, main);
      if (!isCurrent()) return;
      if (result.reason === 'anchor_missing' && retries < menuMaxRetries) {
        probe.retry = setTimeout(() => {
          delete probe.retry;
          void attempt(retries + 1);
        }, menuRetryMs);
        return;
      }
      if (result.hooked) menuHookContext = main;
      onInfo?.(`Native menu hook: ${result.reason}${result.detail ? ` (${result.detail})` : ''}`);
    }
    void attempt(0);
  }

  function enqueue(task: () => Promise<void>) {
    queue = queue.then(task).catch((error) => {
      report(error);
      client?.close();
      disconnect();
    });
    return queue;
  }

  async function dispatch(message: Downstream) {
    if (client && contextId !== undefined) {
      await client.send('Runtime.evaluate', { expression: dispatchExpression(message), contextId });
    }
  }

  async function binding(params: Record<string, unknown>) {
    if (
      stopped ||
      !client ||
      contextId === undefined ||
      params.executionContextId !== contextId ||
      params.name !== BINDING ||
      typeof params.payload !== 'string'
    )
      return;
    const request = decodeRequest(params.payload);
    if (!request) return;
    const source = client;
    const id = request.id;
    let response: Downstream;
    let afterReply: (() => void) | undefined;
    try {
      const result = await handle(request, (action) => {
        afterReply = action;
      });
      response = { id, ok: true, result };
    } catch (error) {
      report(error);
      response = { id, ok: false, error: 'Request failed' };
    }
    try {
      if (client === source && params.executionContextId === contextId) await dispatch(response);
    } finally {
      if (response.ok && afterReply) setImmediate(afterReply);
    }
  }

  async function inject(reload = false) {
    const socket = client;
    if (stopped || !socket || (!reload && installed === desired.bundleHash)) return;
    const bundle = desired;
    state = 'INJECTING';
    const { frameTree } = await socket.send('Page.getFrameTree');
    if (stopped || socket !== client) return;
    const frame = isRecord(frameTree) && frameTree.frame;
    if (
      !isRecord(frame) ||
      typeof frame.id !== 'string' ||
      typeof frame.url !== 'string' ||
      new URL(frame.url).origin !== new URL(target.url).origin ||
      !isEligibleTarget({ ...target, url: frame.url })
    )
      throw new Error('Ineligible frame');
    const main = [...contexts].find(([, frameId]) => frameId === frame.id)?.[0];
    if (main === undefined) {
      waitForContext(frame.id, reload);
      return;
    }
    clearPendingInject();
    if (installed && main === contextId)
      await socket.send('Runtime.evaluate', { expression: cleanup, contextId: main });
    if (stopped || socket !== client || !contexts.has(main)) return;
    if (main !== contextId) {
      clearMenuProbe();
      menuHookContext = undefined;
    }
    contextId = main;
    await socket.send('Runtime.evaluate', { expression: bundle.code, contextId: main });
    if (stopped || socket !== client || contextId !== main) return;
    installed = bundle.bundleHash;
    state = 'ACTIVE';
    startMenuProbe(socket, main);
  }

  function attach(bundle: Bundle) {
    desired = bundle;
    return enqueue(async () => {
      if (stopped || client) return;
      state = 'ATTACHING';
      const socket = await connect(target.webSocketDebuggerUrl);
      if (stopped) {
        socket.close();
        disconnect();
        return;
      }
      client = socket;
      socket.on('close', () => {
        if (client === socket) disconnect();
      });
      socket.on('Inspector.detached', () => socket.close());
      socket.on('Runtime.executionContextCreated', ({ context }) => {
        if (!isRecord(context) || typeof context.id !== 'number') return;
        const aux = context.auxData;
        if (!isRecord(aux) || aux.isDefault !== true || typeof aux.frameId !== 'string') return;
        contexts.set(context.id, aux.frameId);
        const pending = pendingInject;
        if (pending?.frameId !== aux.frameId) return;
        clearTimeout(pending.timer);
        void enqueue(async () => {
          if (pendingInject !== pending) return;
          clearPendingInject();
          await inject(pending.reload);
        });
      });
      socket.on('Runtime.executionContextDestroyed', ({ executionContextId }) => {
        if (typeof executionContextId === 'number') contexts.delete(executionContextId);
        if (contextId === executionContextId) contextId = undefined;
        if (menuHookContext === executionContextId) menuHookContext = undefined;
        if (menuProbe?.context === executionContextId) clearMenuProbe();
      });
      socket.on('Runtime.executionContextsCleared', () => {
        clearMenuProbe();
        contexts.clear();
        contextId = menuHookContext = undefined;
      });
      socket.on('Page.loadEventFired', () => enqueue(() => inject(true)));
      socket.on('Runtime.bindingCalled', (params) => {
        void binding(params).catch(report);
      });
      await socket.send('Page.enable');
      await socket.send('Runtime.enable');
      await socket.send('Runtime.addBinding', { name: BINDING });
      await inject();
    });
  }

  return {
    get state() {
      return state;
    },
    attach,
    update(bundle: Bundle, force = false) {
      desired = bundle;
      return enqueue(() => inject(force));
    },
    push(message: Downstream) {
      if (!stopped && state === 'ACTIVE') return dispatch(message).catch(report);
    },
    teardown() {
      if (stopped) return queue;
      stopped = true;
      clearPendingInject();
      clearMenuProbe();
      return enqueue(async () => {
        if (client && contextId !== undefined)
          await client.send('Runtime.evaluate', { expression: cleanup, contextId });
        if (client) await client.send('Runtime.removeBinding', { name: BINDING });
        client?.close();
        disconnect();
      });
    },
  };
}
