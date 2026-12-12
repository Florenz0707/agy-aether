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
import { isEligibleTarget, type Target } from './port-discovery.ts';

export interface Bundle {
  code: string;
  bundleHash: string;
}
export type Handler = (request: RpcRequest) => Promise<RpcResults[keyof RpcResults]>;
type State = 'DISCONNECTED' | 'ATTACHING' | 'INJECTING' | 'ACTIVE';

const cleanup = `${dispatchExpression({ event: 'runtime:teardown' })}; window.__aether?.teardown()`;

export function createTargetFsm(
  target: Target,
  connect: (url: string) => Promise<Transport>,
  handle: Handler,
  report: (error: unknown) => void,
) {
  let state: State = 'DISCONNECTED';
  let client: Transport | undefined;
  let contextId: number | undefined;
  const contexts = new Map<number, string>();
  let desired: Bundle;
  let installed: string | undefined;
  let stopped = false;
  let queue = Promise.resolve();

  function disconnect() {
    state = 'DISCONNECTED';
    client = undefined;
    installed = contextId = undefined;
    contexts.clear();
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
    try {
      response = { id, ok: true, result: await handle(request) };
    } catch (error) {
      report(error);
      response = { id, ok: false, error: 'Request failed' };
    }
    if (client === source && params.executionContextId === contextId) await dispatch(response);
  }

  async function inject(reload = false) {
    const socket = client;
    if (stopped || !socket || (!reload && installed === desired.bundleHash)) return;
    const bundle = desired;
    state = 'INJECTING';
    const { frameTree } = await socket.send('Page.getFrameTree');
    const frame = isRecord(frameTree) && frameTree.frame;
    if (
      !isRecord(frame) ||
      typeof frame.url !== 'string' ||
      new URL(frame.url).origin !== new URL(target.url).origin ||
      !isEligibleTarget({ ...target, url: frame.url })
    )
      throw new Error('Ineligible frame');
    const main = [...contexts].find(([, frameId]) => frameId === frame.id)?.[0];
    if (main === undefined) throw new Error('Missing main context');
    if (installed && main === contextId)
      await socket.send('Runtime.evaluate', { expression: cleanup, contextId: main });
    if (stopped || socket !== client) return;
    contextId = main;
    await socket.send('Runtime.evaluate', { expression: bundle.code, contextId: main });
    if (socket !== client) return;
    installed = bundle.bundleHash;
    state = 'ACTIVE';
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
      socket.on('close', disconnect);
      socket.on('Inspector.detached', () => socket.close());
      socket.on('Runtime.executionContextCreated', ({ context }) => {
        if (!isRecord(context) || typeof context.id !== 'number') return;
        const aux = context.auxData;
        if (isRecord(aux) && aux.isDefault && typeof aux.frameId === 'string')
          contexts.set(context.id, aux.frameId);
      });
      socket.on('Runtime.executionContextDestroyed', ({ executionContextId }) => {
        if (typeof executionContextId === 'number') contexts.delete(executionContextId);
        if (contextId === executionContextId) contextId = undefined;
      });
      socket.on('Runtime.executionContextsCleared', () => {
        contexts.clear();
        contextId = undefined;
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
    update(bundle: Bundle) {
      desired = bundle;
      return enqueue(() => inject());
    },
    push(message: Downstream) {
      if (!stopped && state === 'ACTIVE') return dispatch(message).catch(report);
    },
    teardown() {
      if (stopped) return queue;
      stopped = true;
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
