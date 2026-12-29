import { isDraftKey } from '../shared/protocol.ts';
import {
  composerRootSelector,
  composerSendSelector,
  composerValue,
  normalizeComposerText,
  readComposer,
  readOnlyComposer,
  unavailableComposer,
  writeComposer,
} from './composer.ts';
import { createDraftWriter, DRAFTS_CLEAR_EVENT } from './draft-writer.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  findActiveConversationId,
  isConversationStreaming,
  sessionAnchorAttributes,
  sessionAnchorSelector,
} from './selectors.ts';
import { createToastManager, type ToastManager } from './ui-kit.ts';

const ownUi = '[data-aether-ui]';
const draftAnchorSelector = `${composerRootSelector}, ${sessionAnchorSelector}`;
const composerAttributes = [
  ...new Set([...sessionAnchorAttributes, 'inert', 'readonly', 'disabled', 'data-lexical-editor']),
];

function workspaceKey(href: string) {
  const url = URL.parse(href);
  if (!url) return 'default';
  const [hashRoute, hashQuery] = url.hash.slice(1).split('?');
  const project = url.searchParams.get('project') || new URLSearchParams(hashQuery).get('project');
  if (project && project.length <= 128 && isDraftKey(`composer:new:${project}`)) return project;
  const route = hashRoute || url.pathname;
  const value = project || (['/', '/home', 'home'].includes(route) ? '' : route);
  if (!value) return 'default';
  // Some hosts use absolute workspace paths as identifiers.
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `${project ? 'project' : 'route'}-${(hash >>> 0).toString(36)}`;
}

function isHostMutation(mutation: MutationRecord) {
  const target =
    mutation.target.nodeType === 1 ? (mutation.target as Element) : mutation.target.parentElement;
  if (!target || target.closest(ownUi)) return false;
  if (mutation.type === 'attributes') return true;
  return [...mutation.addedNodes, ...mutation.removedNodes].some(
    (node) => node.nodeType !== 1 || !(node as Element).closest(ownUi),
  );
}

interface Scope {
  key: string;
  input: HTMLElement;
  edited: boolean;
  requested: boolean;
  composing: boolean;
  restored?: { text: string; until: number };
}

export function createDraftGuard(doc: Document): RendererModule {
  const view = doc.defaultView;
  let context: RendererContext | undefined;
  let lifecycle: AbortController | undefined;
  let observer: MutationObserver | undefined;
  let writer: ReturnType<typeof createDraftWriter> | undefined;
  let toasts: ToastManager | undefined;
  let toastKey: string | undefined;
  let composer: ReturnType<typeof readComposer>;
  let scope: Scope | undefined;
  let submission: { scope: Scope; streaming: boolean; text: string } | undefined;
  let writing = false;
  let href = '';
  const notified = new Map<string, number>();

  function clearDraft(current: Scope) {
    current.edited = true;
    delete current.restored;
    writer?.remove(current.key);
    if (submission?.scope === current) submission = undefined;
    if (scope === current) toasts?.clear();
  }

  function confirmSend() {
    const sent = submission;
    if (
      sent &&
      (!composerValue(sent.scope.input).trim() || (!sent.streaming && isConversationStreaming(doc)))
    )
      clearDraft(sent.scope);
  }

  function currentKey() {
    const id = findActiveConversationId(doc);
    return id ? `composer:${id}` : `composer:new:${workspaceKey(view?.location.href ?? '')}`;
  }

  function applyText(input: HTMLElement, text: string) {
    writing = true;
    try {
      writeComposer(input, text, false);
    } catch {
      // Host editing may fail while the composer is being replaced.
    } finally {
      writing = false;
    }
  }

  function restore(current: Scope) {
    const signal = lifecycle?.signal;
    if (current.edited || current.requested || current.input.matches(readOnlyComposer)) return;
    current.requested = true;
    if (composerValue(current.input).trim()) return;
    void context?.bridge
      .call('drafts:get', { key: current.key })
      .then(async (draft) => {
        if (
          !draft ||
          draft.key !== current.key ||
          !draft.text.trim() ||
          signal?.aborted ||
          scope !== current ||
          current.edited ||
          current.composing ||
          currentKey() !== current.key ||
          readComposer(doc)?.input !== current.input ||
          current.input.matches(readOnlyComposer) ||
          composerValue(current.input).trim()
        )
          return;
        current.restored = { text: draft.text, until: Date.now() + 600 };
        applyText(current.input, draft.text);
        if (!composerValue(current.input).trim()) {
          await Promise.resolve();
          if (!composerValue(current.input).trim())
            await new Promise((resolve) => setTimeout(resolve, 32));
        }
        if (
          signal?.aborted ||
          scope !== current ||
          current.edited ||
          currentKey() !== current.key ||
          readComposer(doc)?.input !== current.input ||
          !composerValue(current.input).trim() ||
          notified.get(draft.key) === draft.updatedAt
        )
          return;
        notified.set(draft.key, draft.updatedAt);
        toastKey = draft.key;
        toasts ??= createToastManager(doc);
        toasts.show({
          message: '已恢复上次未发送草稿',
          tone: 'info',
          key: draft.key,
          action: {
            label: '清空',
            onClick() {
              const live = scope;
              if (
                live?.key !== draft.key ||
                currentKey() !== live.key ||
                readComposer(doc)?.input !== live.input
              )
                return;
              applyText(live.input, '');
              clearDraft(live);
            },
          },
        });
      })
      .catch(() => {});
  }

  function sync() {
    if (!lifecycle) return;
    confirmSend();
    const key = currentKey();
    href = view?.location.href ?? '';
    composer = readComposer(doc);
    if (scope?.key === key && scope.input === composer?.input) {
      restore(scope);
      return;
    }
    writer?.flush();
    const previous = scope?.key === key ? scope : undefined;
    if (toastKey !== key) toasts?.clear();
    scope =
      composer && isDraftKey(key)
        ? {
            key,
            input: composer.input,
            edited: false,
            composing: false,
            requested: false,
            ...(previous?.restored ? { restored: previous.restored } : {}),
          }
        : undefined;
    if (scope) restore(scope);
  }

  function onInput(event: Event) {
    if (writing || !lifecycle) return;
    if (
      submission &&
      event.target === submission.scope.input &&
      !composerValue(submission.scope.input).trim()
    ) {
      confirmSend();
      return;
    }
    const target = event.target as Element | null;
    if (!target?.closest?.(composerRootSelector) || target.closest(unavailableComposer)) return;
    if (target !== scope?.input || currentKey() !== scope.key) sync();
    const current = scope;
    if (!current || target !== current.input) return;
    const text = composerValue(current.input);
    if (
      current.restored &&
      event.type === 'input' &&
      !current.composing &&
      !(event as InputEvent).isComposing &&
      Date.now() <= current.restored.until &&
      normalizeComposerText(text).trim() === normalizeComposerText(current.restored.text).trim()
    )
      return;
    delete current.restored;
    if (submission?.scope === current && text !== submission.text) submission = undefined;
    current.edited = true;
    toasts?.clear();
    if (event.type === 'compositionstart') {
      current.composing = true;
      writer?.cancel();
      return;
    }
    const ended = event.type === 'compositionend';
    if (ended) current.composing = false;
    if (!current.composing && !(event as InputEvent).isComposing)
      writer?.capture(current.key, text, ended);
  }

  function onSend(event: Event) {
    if (!lifecycle) return;
    if (event.type === 'keydown') {
      const { key, shiftKey, isComposing, keyCode } = event as KeyboardEvent;
      if (key !== 'Enter' || shiftKey || isComposing || keyCode === 229) return;
    }
    const node = event.target as Node | null;
    const target = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
    if (
      !target ||
      target.closest(ownUi) ||
      (event.type === 'click' && !target.closest(composerSendSelector)) ||
      (event.type === 'keydown' && !target.closest(composerRootSelector))
    )
      return;
    sync();
    if (!scope || !composer || scope.composing) return;
    const text = composerValue(scope.input);
    if (!text.trim()) return;
    if (
      (event.type === 'click' &&
        (!composer.send ||
          !target ||
          !composer.send.contains(target) ||
          composer.send.closest(unavailableComposer) ||
          composer.send.matches(":disabled, [aria-disabled='true']"))) ||
      (event.type === 'submit' && target !== scope.input.closest('form')) ||
      (event.type === 'keydown' && target !== scope.input)
    )
      return;
    submission = { scope, streaming: isConversationStreaming(doc), text };
    queueMicrotask(sync);
  }

  function stop() {
    lifecycle?.abort();
    lifecycle = undefined;
    observer?.disconnect();
    observer = undefined;
    writer?.cancel();
    writer = undefined;
    toasts?.destroy();
    toasts = undefined;
    toastKey = undefined;
    scope = composer = submission = undefined;
    notified.clear();
  }

  function update({ config }: RendererState) {
    if (!config.enabled || !config.workflow.draftPersistence) {
      stop();
      return;
    }
    if (lifecycle || !context || !view) return;
    lifecycle = new AbortController();
    const { signal } = lifecycle;
    const capture = { signal, capture: true };
    writer = createDraftWriter(context.bridge);
    for (const type of ['input', 'compositionstart', 'compositionend'])
      doc.addEventListener(type, onInput, capture);
    for (const type of ['click', 'keydown', 'submit']) doc.addEventListener(type, onSend, capture);
    for (const type of ['popstate', 'hashchange']) view.addEventListener(type, sync, { signal });
    for (const type of ['beforeunload', 'pagehide'])
      view.addEventListener(type, () => writer?.flush(), { signal });
    view.addEventListener(
      DRAFTS_CLEAR_EVENT,
      () => {
        writer?.cancel();
        if (scope) {
          scope.edited = true;
          delete scope.restored;
        }
        toasts?.clear();
      },
      { signal },
    );
    const Observer = view.MutationObserver;
    if (Observer) {
      observer = new Observer((mutations) => {
        if (
          mutations.some((mutation) => {
            if (!isHostMutation(mutation)) return false;
            if (submission || href !== view.location.href || mutation.type === 'attributes')
              return true;
            return (
              !scope?.input.isConnected ||
              [...mutation.addedNodes, ...mutation.removedNodes].some((node) => {
                if (node.nodeType !== 1 || (node as Element).closest(ownUi)) return false;
                const element = node as Element;
                return (
                  element.matches(draftAnchorSelector) ||
                  !!element.querySelector(draftAnchorSelector)
                );
              })
            );
          })
        )
          sync();
      });
      observer.observe(doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: composerAttributes,
      });
    }
    sync();
  }

  return {
    mount(state, ctx) {
      context = ctx;
      update(state);
    },
    update,
    unmount() {
      stop();
      context = undefined;
    },
  };
}
