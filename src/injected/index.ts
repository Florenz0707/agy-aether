import { VERSION, type Downstream } from '../shared/protocol.ts';

declare global {
  interface Window {
    __aether?: {
      version: string;
      dispatch(message: Downstream): void;
      teardown(): void;
    };
  }
}

window.__aether?.teardown();
window.__aether = {
  version: VERSION,
  dispatch(message) {
    if ('event' in message && message.event === 'runtime:teardown') this.teardown();
  },
  teardown() {
    if (window.__aether === this) delete window.__aether;
  },
};
