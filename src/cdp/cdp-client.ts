import { isRecord } from '../shared/protocol.ts';

type Listener = (params: Record<string, unknown>) => void;
export interface Transport {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  on(method: string, callback: Listener): () => void;
  close(): void;
}
export interface Socket extends EventTarget {
  send(message: string): void;
  close(): void;
}

export function connectCdp(
  url: string,
  SocketCtor: new (url: string) => Socket = WebSocket,
  timeout = 5000,
): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const socket = new SocketCtor(url);
    const listeners = new Map<string, Set<Listener>>();
    const pending = new Map<
      number,
      (error: Error | null, result?: Record<string, unknown>) => void
    >();
    let next = 0;
    let closed = false;
    const connecting = setTimeout(close, timeout);
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(connecting);
      const error = new Error('CDP connection closed');
      reject(error);
      for (const fail of pending.values()) fail(error);
      socket.close();
      for (const listener of listeners.get('close') ?? []) listener({});
      listeners.clear();
    }
    socket.addEventListener('error', close);
    socket.addEventListener('close', close);
    socket.addEventListener('message', (event) => {
      if (!('data' in event) || typeof event.data !== 'string') return;
      let message: unknown;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!isRecord(message)) return;
      if (typeof message.id === 'number') {
        const result = message.result;
        const valid = isRecord(result) && !message.error && !result.exceptionDetails;
        pending.get(message.id)?.(
          valid ? null : new Error('CDP command failed'),
          valid ? result : {},
        );
      } else if (typeof message.method === 'string' && isRecord(message.params)) {
        for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      }
    });
    socket.addEventListener(
      'open',
      () => {
        clearTimeout(connecting);
        resolve({
          close,
          on(method, callback) {
            const set = listeners.get(method) ?? new Set();
            set.add(callback);
            listeners.set(method, set);
            return () => set.delete(callback);
          },
          send(method, params = {}) {
            return new Promise((done, fail) => {
              if (closed) return fail(new Error('CDP disconnected'));
              const id = ++next;
              const timer = setTimeout(
                () => pending.get(id)?.(new Error(`CDP timeout: ${method}`)),
                timeout,
              );
              pending.set(id, (error, result) => {
                clearTimeout(timer);
                pending.delete(id);
                if (error) fail(error);
                else done(result ?? {});
              });
              try {
                socket.send(JSON.stringify({ id, method, params }));
              } catch {
                pending.get(id)?.(new Error('CDP send failed'));
              }
            });
          },
        });
      },
      { once: true },
    );
  });
}
