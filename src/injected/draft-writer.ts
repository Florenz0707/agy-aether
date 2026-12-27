import { isDraftKey, isDraftText, type DraftEntry } from '../shared/protocol.ts';
import type { RendererContext } from './index.ts';

export const DRAFTS_CLEAR_EVENT = 'aether:drafts-clear';

export function createDraftWriter(bridge: RendererContext['bridge']) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Omit<DraftEntry, 'updatedAt'> | undefined;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  }

  function flush() {
    const draft = pending;
    cancel();
    if (draft) void bridge.call('drafts:save', draft).catch(() => {});
  }

  function remove(key: string) {
    if (pending?.key === key) cancel();
    if (isDraftKey(key)) void bridge.call('drafts:delete', { key }).catch(() => {});
  }

  return {
    cancel,
    flush,
    remove,
    capture(key: string, text: string, immediate = false, reverted?: boolean) {
      if (!isDraftKey(key)) return;
      if (!text.trim()) {
        remove(key);
        return;
      }
      if (!isDraftText(text)) {
        if (pending?.key === key) cancel();
        return;
      }
      if (pending && pending.key !== key) flush();
      pending = { key, text, ...(reverted !== undefined ? { reverted } : {}) };
      if (immediate) flush();
      else timer ??= setTimeout(flush, 400);
    },
  };
}
