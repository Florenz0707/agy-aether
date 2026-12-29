import {
  ACTIVITY_HOLD_MS,
  ACTIVITY_REST_MS,
  ACTIVITY_SLEEP_MS,
  ACTIVITY_TYPING_HOLD_MS,
  deriveActivityPhase,
  type ActivityPhase,
  type ActivityState,
} from '../shared/effects.ts';
import type { TelemetrySnapshot } from '../shared/telemetry.ts';
import {
  chat,
  changesEffectApprovalLabel,
  changesEffectStream,
  effectActivityAttributes,
  findActiveConversationId,
  findEffectComposer,
  findEffectSurface,
  findUserStepAnchors,
  readEffectActivity,
  readSidebarActivity,
  sidebarConversationRows,
} from './selectors.ts';

export interface ActivitySnapshot {
  phase: ActivityPhase;
  isHome: boolean;
  isRenderActive: boolean;
  reducedMotion: boolean;
  sidebarStates: Map<Element, 'running' | 'approval'>;
  surface: Element | null;
  composer: Element | null;
}

type Listener = (snapshot: ActivitySnapshot) => void;

export interface ActivitySignal {
  subscribe(listener: Listener): () => void;
  getSnapshot(): ActivitySnapshot;
  notifyTelemetry(snapshot: TelemetrySnapshot | null, revision: number): void;
  dispose(): void;
}

const mutationDelay = 32;
const streamHold = 1_000;
const injected = '[data-aether-ui]';
const typingEvents = ['input', 'keydown', 'compositionstart', 'compositionupdate'] as const;
const interactionEvents = ['pointerdown', 'focusin', 'wheel', ...typingEvents] as const;
const editable =
  "textarea:not([readonly], :disabled), input:not([readonly], :disabled), [contenteditable]:not([contenteditable='false' i])";

function inInjectedUi(node: Node) {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return !!element?.closest(injected);
}

function isHostMutation(record: MutationRecord) {
  if (inInjectedUi(record.target)) return false;
  if (record.type !== 'childList') return true;
  return [...record.addedNodes, ...record.removedNodes].some((node) => !inInjectedUi(node));
}

function sameRows(a: ActivitySnapshot['sidebarStates'], b: ActivitySnapshot['sidebarStates']) {
  return a.size === b.size && [...a].every(([node, state]) => b.get(node) === state);
}

export function createActivitySignal(doc: Document): ActivitySignal {
  const win = doc.defaultView;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const listeners = new Set<Listener>();
  let focused = doc.hasFocus();
  let state: ActivityState | undefined;
  let conversationId: string | null | undefined;
  let wasHome: boolean | undefined;
  let userStepCount = 0;
  let streamingUntil = 0;
  let streamChanged = false;
  let sidebarRowsChanged = false;
  let lastRevision = -1;
  let lastInteractionAt = Date.now();
  let typingUntil = 0;
  let telemetry: TelemetrySnapshot | null = null;
  let completed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let batch: ReturnType<typeof setTimeout> | undefined;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let disposed = false;
  let snapshot: ActivitySnapshot = {
    phase: 'idle',
    isHome: false,
    isRenderActive: !doc.hidden && focused,
    reducedMotion: motion?.matches ?? false,
    sidebarStates: new Map(),
    surface: null,
    composer: null,
  };

  function publish(next: ActivitySnapshot, viewChanged = false) {
    if (
      !viewChanged &&
      snapshot.phase === next.phase &&
      snapshot.isHome === next.isHome &&
      snapshot.isRenderActive === next.isRenderActive &&
      snapshot.reducedMotion === next.reducedMotion &&
      snapshot.surface === next.surface &&
      snapshot.composer === next.composer &&
      sameRows(snapshot.sidebarStates, next.sidebarStates)
    )
      return;
    snapshot = next;
    for (const listener of listeners) listener(snapshot);
  }

  function refresh() {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    const ignoredInert = new Set(doc.querySelectorAll('[data-aether-modal-inert]'));
    const surface = findEffectSurface(doc, ignoredInert);
    const activeId = surface.isHome ? null : findActiveConversationId(doc);
    const viewChanged = conversationId !== activeId || wasHome !== surface.isHome;
    if (viewChanged) {
      completed = false;
      telemetry = null;
      state = undefined;
      streamingUntil = 0;
      conversationId = activeId;
      wasHome = surface.isHome;
    }
    const signals = readEffectActivity(doc, surface.element);
    if (!viewChanged && streamChanged && signals.thinking) streamingUntil = now + streamHold;
    streamChanged = false;
    state = deriveActivityPhase(
      {
        ...signals,
        streaming: signals.streaming || (!!signals.thinking && now < streamingUntil),
        completed: completed || !!signals.completed,
        typing: now < typingUntil,
        lastInteractionAt,
      },
      state,
      now,
    );
    completed = false;
    const composer = surface.element
      ? (findEffectComposer(surface.element, ignoredInert) ?? findEffectComposer(doc, ignoredInert))
      : null;
    const count = surface.element && !surface.isHome ? findUserStepAnchors(doc).length : 0;
    const turnsChanged = count !== userStepCount;
    userStepCount = count;
    const layoutChanged = sidebarRowsChanged;
    sidebarRowsChanged = false;
    publish(
      {
        phase: state.phase,
        isHome: surface.isHome,
        isRenderActive: !doc.hidden && focused,
        reducedMotion: motion?.matches ?? false,
        sidebarStates: readSidebarActivity(doc, activeId, state.phase),
        surface: surface.element,
        composer,
      },
      viewChanged || turnsChanged || layoutChanged,
    );
    if (disposed) return;

    let deadline = Infinity;
    if (state.phase === 'idle')
      deadline = Math.max(state.since, lastInteractionAt) + ACTIVITY_SLEEP_MS;
    if (state.phase === 'typing') deadline = typingUntil;
    if (state.phase === 'resting') deadline = state.since + ACTIVITY_REST_MS;
    if (state.phase === 'completed' || state.phase === 'error')
      deadline = state.since + ACTIVITY_HOLD_MS;
    if (streamingUntil > now && signals.thinking) deadline = Math.min(deadline, streamingUntil);
    if (Number.isFinite(deadline)) timer = setTimeout(refresh, Math.max(1, deadline - now));
  }

  function interaction(event: Event) {
    if (disposed) return;
    const now = Date.now();
    lastInteractionAt = now;
    const isTypingEvent = typingEvents.some((type) => event.type === type);
    const node = event.target as Node | null;
    const field =
      isTypingEvent && node?.nodeType === 1 ? (node as Element).closest(editable) : null;
    const isTyping =
      field &&
      (field.closest('[data-aether-ui="edit-inline"]') ||
        (!inInjectedUi(field) &&
          (field.closest(chat.composer) || snapshot.composer?.contains(field))));
    if (isTyping) typingUntil = now + ACTIVITY_TYPING_HOLD_MS;
    // Existing deadlines recheck the newest timestamps before publishing a phase change.
    if (
      snapshot.phase === 'sleeping' ||
      (isTyping && (snapshot.phase === 'idle' || snapshot.phase === 'resting'))
    )
      refresh();
  }

  function visibilityChanged() {
    publish({
      ...snapshot,
      isRenderActive: !doc.hidden && focused,
      reducedMotion: motion?.matches ?? false,
    });
  }

  const focus = () => {
    focused = true;
    visibilityChanged();
  };
  const blur = () => {
    focused = false;
    visibilityChanged();
  };
  const visibility = () => {
    focused = doc.hasFocus();
    refresh();
  };

  function consume(records: MutationRecord[]) {
    let changed = false;
    for (const record of records) {
      if (!isHostMutation(record)) continue;
      const streaming = snapshot.surface?.contains(record.target) && changesEffectStream(record);
      if (record.type === 'characterData' && !streaming && !changesEffectApprovalLabel(record))
        continue;
      changed = true;
      streamChanged ||= !!streaming;
      if (!sidebarRowsChanged && record.type !== 'characterData') {
        const hasRows = (node: Node) =>
          node.nodeType === 1 &&
          !!(
            (node as Element).matches(sidebarConversationRows) ||
            (node as Element).querySelector(sidebarConversationRows)
          );
        sidebarRowsChanged =
          (record.target.nodeType === 1 &&
            !!(record.target as Element).closest(sidebarConversationRows)) ||
          (record.type === 'attributes'
            ? hasRows(record.target)
            : [...record.addedNodes, ...record.removedNodes].some(hasRows));
      }
    }
    return changed;
  }
  const observer =
    win &&
    new win.MutationObserver((records) => {
      if (!consume(records) || batch !== undefined) return;
      batch = setTimeout(() => {
        batch = undefined;
        consume(observer?.takeRecords() ?? []);
        refresh();
      }, mutationDelay);
    });
  observer?.observe(doc.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: effectActivityAttributes,
  });
  doc.addEventListener('visibilitychange', visibility, { signal });
  for (const type of interactionEvents)
    doc.addEventListener(type, interaction, { capture: true, passive: true, signal });
  win?.addEventListener('focus', focus, { signal });
  win?.addEventListener('blur', blur, { signal });
  win?.addEventListener('popstate', refresh, { signal });
  win?.addEventListener('hashchange', refresh, { signal });
  const navigation = (win as (Window & { navigation?: EventTarget }) | null)?.navigation;
  navigation?.addEventListener('currententrychange', refresh, { signal });
  let href = win?.location?.href;
  const routeTimer =
    !navigation && win?.location
      ? setInterval(() => {
          if (doc.hidden || win.location.href === href) return;
          href = win.location.href;
          refresh();
        }, 1000)
      : undefined;
  motion?.addEventListener('change', visibilityChanged);
  refresh();

  return {
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    notifyTelemetry(next, revision) {
      if (disposed || revision <= lastRevision) return;
      lastRevision = revision;
      if (next && next.conversationId !== conversationId) return;
      const previous = telemetry;
      telemetry = next;
      if (!next || !previous) return;
      const turn = next.turns.at(-1);
      const lastTurn = previous.turns.at(-1);
      const now = Date.now();
      if (next.outputTokens > previous.outputTokens) streamingUntil = now + streamHold;
      completed ||=
        !!turn &&
        turn.durationMs !== null &&
        (lastTurn?.stepIndex !== turn.stepIndex || lastTurn.durationMs === null);
      refresh();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      observer?.takeRecords();
      observer?.disconnect();
      clearTimeout(timer);
      clearTimeout(batch);
      clearInterval(routeTimer);
      lifecycle.abort();
      motion?.removeEventListener('change', visibilityChanged);
    },
  };
}
