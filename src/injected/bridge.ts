import {
  BINDING,
  decodePushEvent,
  decodeRpcResponse,
  isRpcResult,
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
  resolve(result: unknown): void;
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

  function call<T extends CallArgs>(...args: T): Promise<RpcResults[T[0]]> {
    const method: T[0] = args[0];
    const params = args[1];
    return new Promise((resolve, reject) => {
      if (disposed) throw new Error('Aether bridge disposed');
      if (typeof host[BINDING] !== 'function') throw new Error('Aether binding unavailable');

      // Old replies can reach a new renderer instance in the same CDP context.
      prefix ??= host.crypto.getRandomValues(new Uint32Array(4)).join('-');
      const id = `${prefix}:${++sequence}`;
      const timeout =
        method === 'updater:install'
          ? 300_000
          : method === 'updater:check'
            ? 12_000
            : method.startsWith('subagents:') || method.startsWith('git:')
              ? 20_000
              : 0;
      const timer = setTimeout(
        () => take(id)?.reject(new Error(`Aether RPC timed out: ${method}`)),
        Math.max(timeoutMs, timeout),
      );
      pending.set(id, {
        timer,
        reject,
        resolve(result) {
          if (isRpcResult<T[0]>(method, result)) resolve(result);
          else reject(new Error(`Invalid Aether RPC result: ${method}`));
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
    handleDownstream(message: unknown) {
      if (disposed) return;
      const event = decodePushEvent(message);
      if (event) {
        for (const listener of listeners) listener(event);
        return;
      }
      const reply = decodeRpcResponse(message);
      if (!reply) return;
      const request = take(reply.id);
      if (reply.ok) request?.resolve(reply.result);
      else request?.reject(new Error(reply.error));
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
