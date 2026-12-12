import {
  BINDING,
  type Downstream,
  type PushEvent,
  type RpcRequest,
  type RpcResponse,
  type RpcResults,
} from '../shared/protocol.ts';

declare global {
  interface Window {
    [BINDING]?: (payload: string) => void;
  }
}

type Method = keyof RpcResults;
type CallArgs = {
  [R in RpcRequest as R['method']]: R extends { params: infer P }
    ? [method: R['method'], params: P]
    : [method: R['method'], params?: undefined];
}[Method];
type Listener = (event: PushEvent) => void;

interface PendingCall {
  timer: ReturnType<typeof setTimeout>;
  respond(response: RpcResponse): void;
  reject(reason: unknown): void;
}

export function createBridge(host: Pick<Window, typeof BINDING | 'crypto'>, timeoutMs = 5000) {
  const pending = new Map<RpcResponse['id'], PendingCall>();
  const listeners = new Set<Listener>();
  let prefix: string | undefined;
  let sequence = 0;
  let disposed = false;

  function take(id: RpcResponse['id']) {
    const request = pending.get(id);
    if (request) {
      clearTimeout(request.timer);
      pending.delete(id);
    }
    return request;
  }

  function call<T extends CallArgs>(...[method, params]: T): Promise<RpcResults[T[0]]> {
    return new Promise((resolve, reject) => {
      if (disposed) throw new Error('Aether bridge disposed');
      if (typeof host[BINDING] !== 'function') throw new Error('Aether binding unavailable');

      // Old replies can reach a new renderer instance in the same CDP context.
      prefix ??= host.crypto.getRandomValues(new Uint32Array(4)).join('-');
      const id = `${prefix}:${++sequence}`;
      const timer = setTimeout(
        () => take(id)?.reject(new Error(`Aether RPC timed out: ${method}`)),
        timeoutMs,
      );
      pending.set(id, {
        timer,
        reject,
        respond(response) {
          // The wire response carries only the ID; the pending call determines its result type.
          const reply = response as RpcResponse<T[0]>;
          if (reply.ok) resolve(reply.result);
          else reject(new Error(reply.error));
        },
      });
      try {
        host[BINDING](JSON.stringify({ id, method, params }));
      } catch (error) {
        take(id)?.reject(error);
      }
    });
  }

  return {
    call,
    subscribe(listener: Listener) {
      if (!disposed) listeners.add(listener);
      return () => listeners.delete(listener);
    },
    handleDownstream(message: Downstream) {
      if (disposed) return;
      if ('event' in message) {
        for (const listener of listeners) listener(message);
      } else {
        take(message.id)?.respond(message);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      const error = new Error('Aether bridge disposed');
      for (const id of pending.keys()) take(id)?.reject(error);
    },
  };
}
