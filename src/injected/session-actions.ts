import type { ForkSessionResult } from '../shared/protocol.ts';
import { isConversationId } from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import {
  chat,
  field,
  findActiveConversationId,
  findAssistantResponseAnchors,
  findComposerTelemetryAnchor,
  findHostSessionServices,
  findUserStepAnchors,
  forkConversationUrl,
  getAssistantStepIndex,
  getResponseTurnIndex,
  getUserMessageContent,
  getUserStepIndex,
  hasUserMessageAttachments,
  isConversationStreaming,
  readUserMessagePayload,
  replaceUserMessageText,
  sessionAnchorAttributes,
  sessionAnchorSelector,
  type UserMessagePayload,
} from './selectors.ts';
import { AETHER_UI_CSS, createButton } from './ui-kit.ts';

const OWN_UI = '[data-aether-ui]';
const uiStyleSelector = 'style[data-aether-ui="ui-kit-style"]';
const EDIT_HIDDEN = 'data-aether-edit-hidden';
const SYNC_DELAY = 25;
const TOAST_DURATION = 3500;
const editNotice = '仅撤回该条及后续对话，不改动磁盘文件';
const styles = `
[${EDIT_HIDDEN}] { display: none !important; }
[data-aether-ui="branch-action"] { display: grid; justify-self: start; margin-block: 4px; }
[data-aether-ui="edit-inline"], [data-aether-ui="edit-draft-banner"] {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  padding: 8px; border: 1px solid var(--aether-ui-border); border-radius: 11px;
  background: var(--aether-ui-card);
}
[data-aether-ui="edit-inline"] textarea {
  min-block-size: 4.5em; resize: vertical; padding-block: 6px; font: inherit;
}
[data-aether-ui="edit-inline"] textarea:focus-visible {
  outline: 2px solid var(--aether-ui-accent); outline-offset: 2px;
}
[data-aether-ui="edit-inline"] small { flex: 1; color: var(--aether-ui-muted); }
[data-aether-ui="session-toast"] {
  position: fixed; z-index: 10000; bottom: 24px; left: 50%; transform: translateX(-50%);
  padding: 8px 12px; border-radius: 6px; max-width: min(36rem, 90vw); overflow-wrap: anywhere;
  background: var(--vscode-notifications-background, Canvas);
  color: var(--vscode-notifications-foreground, CanvasText);
  border: 1px solid var(--vscode-notifications-border, currentColor);
}
`;

type ActionButton = ReturnType<typeof createButton>;
interface AnchorButton {
  control: ActionButton;
  events: AbortController;
}

interface Draft {
  conversationId: string;
  text: string;
  payload: UserMessagePayload;
}

interface Edit {
  conversationId: string;
  box: HTMLDivElement;
  field: HTMLTextAreaElement;
  submit: ActionButton;
  cancel: ActionButton;
  source?: {
    anchor: Element;
    content: HTMLElement;
    stepIndex: number;
    wasHidden: boolean;
    hiddenAttribute: string | null;
    editHiddenAttribute: string | null;
  };
  payload: UserMessagePayload;
  recovery: boolean;
  events: AbortController;
}

function errorMessage(error: unknown) {
  const message = typeof error === 'string' ? error : field(error, 'message');
  return typeof message === 'string' && message ? message : '宿主操作失败';
}

function injected(node: Node) {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return !!element?.closest(OWN_UI);
}

function touchesAnchors(node: Node) {
  if (node.nodeType !== 1 || injected(node)) return false;
  const element = node as Element;
  return element.matches(sessionAnchorSelector) || !!element.querySelector(sessionAnchorSelector);
}

function relevantMutation(mutation: MutationRecord) {
  if (injected(mutation.target)) return false;
  if (mutation.type === 'attributes') return true;
  return [...mutation.addedNodes, ...mutation.removedNodes].some(touchesAnchors);
}

function restoreAttribute(node: Element, name: string, value: string | null) {
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
}

function forkIdentifiers(raw: unknown) {
  const response = field(raw, 'response') ?? raw;
  const conversation = field(response, 'conversation') ?? field(response, 'cascade');
  const conversationId = [
    response,
    field(response, 'conversationId'),
    field(response, 'cascadeId'),
    field(response, 'forkedCascadeId'),
    field(response, 'newCascadeId'),
    field(conversation, 'id'),
    field(conversation, 'cascadeId'),
  ].find(isConversationId);
  const project =
    field(response, 'projectId') ??
    field(response, 'forkedProjectId') ??
    field(response, 'newProjectId') ??
    field(response, 'workspaceId') ??
    field(conversation, 'projectId');
  const nativeStep = field(response, 'forkedAtStepIndex');
  if (!conversationId) throw new Error('宿主未返回有效的新会话 ID。');
  return {
    conversationId,
    projectId: typeof project === 'string' && project ? project : null,
    nativeStep:
      typeof nativeStep === 'number' && nativeStep >= 0 && Number.isSafeInteger(nativeStep)
        ? nativeStep
        : undefined,
  };
}

export function createSessionActions(doc: Document): RendererModule & {
  forkSession(conversationId: string, stepIndex: number): Promise<ForkSessionResult>;
} {
  const branchButtons = new Map<Element, AnchorButton>();
  const editButtons = new Map<Element, AnchorButton>();
  const drafts = new Map<string, Draft>();
  let state: RendererState | undefined;
  let context: RendererContext | undefined;
  let observer: MutationObserver | undefined;
  let style: HTMLStyleElement | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let toastNode: HTMLElement | undefined;
  let toastKind: 'edit' | 'branch' | undefined;
  let banner: HTMLElement | undefined;
  let bannerDraft: Draft | undefined;
  let bannerEvents: AbortController | undefined;
  let editor: Edit | undefined;
  let syncing = false;
  let branching = false;
  let busyBranch: ActionButton | undefined;
  let editing = false;
  let branchVersion = 0;
  let editVersion = 0;

  const branchEnabled = () => !!state?.config.enabled && state.config.workflow.branchSession;
  const editEnabled = () => !!state?.config.enabled && state.config.workflow.messageEdit;

  function clearToast() {
    clearTimeout(toastTimer);
    toastNode?.remove();
    toastNode = undefined;
    toastKind = undefined;
  }

  function toast(message: string, kind: 'edit' | 'branch') {
    clearToast();
    const node = doc.createElement('div');
    node.setAttribute('data-aether-ui', 'session-toast');
    node.setAttribute('role', 'status');
    node.textContent = message;
    doc.body?.append(node);
    toastNode = node;
    toastKind = kind;
    toastTimer = setTimeout(clearToast, TOAST_DURATION);
  }

  function button(
    label: string,
    onClick: () => void,
    signal: AbortSignal,
    variant: 'primary' | 'secondary' | 'ghost' | 'danger' = 'ghost',
  ) {
    return createButton(doc, { label, onClick, signal, variant, size: 'sm' });
  }

  function removeButton({ control, events }: AnchorButton) {
    events.abort();
    control.element.remove();
  }

  function updateActionAvailability() {
    for (const { control } of branchButtons.values()) {
      control.setDisabled(editing || (branching && control !== busyBranch));
    }
    for (const { control } of editButtons.values()) control.setDisabled(editing || branching);
    editor?.submit.setDisabled(branching);
    editor?.cancel.setDisabled(editing);
  }

  function syncButtons(
    buttons: Map<Element, AnchorButton>,
    anchors: Element[],
    marker: string,
    label: string,
    place: (anchor: Element) => Element | null,
    action: (anchor: Element, control: ActionButton) => void,
  ) {
    const live = new Set(anchors);
    for (const [anchor, node] of buttons) {
      if (live.has(anchor)) continue;
      removeButton(node);
      buttons.delete(anchor);
    }
    for (const anchor of anchors) {
      const parent = place(anchor);
      const existing = buttons.get(anchor);
      if (!parent) {
        if (existing) removeButton(existing);
        buttons.delete(anchor);
        continue;
      }
      if (existing) {
        if (existing.control.element.parentNode !== parent) parent.append(existing.control.element);
        continue;
      }
      const events = new AbortController();
      const control = button(label, () => action(anchor, control), events.signal);
      control.element.setAttribute('data-aether-ui', marker);
      buttons.set(anchor, { control, events });
      parent.append(control.element);
    }
  }

  async function navigate(
    conversationId: string,
    projectId: string | null,
    host: ReturnType<typeof findHostSessionServices>,
  ) {
    if (host.navigate) {
      try {
        await host.navigate(conversationId, projectId);
        return;
      } catch {
        // The history route is also available when native navigation fails.
      }
    }
    const win = doc.defaultView;
    if (!win?.location) return;
    const url = forkConversationUrl(win.location.href, conversationId, projectId);
    win.history.pushState(null, '', url);
    const PopState = (win as Window & typeof globalThis).PopStateEvent;
    win.dispatchEvent(PopState ? new PopState('popstate') : new Event('popstate'));
  }

  async function fork(conversationId: string, stepIndex: number): Promise<ForkSessionResult> {
    const host = findHostSessionServices(doc);
    if (!host.forkConversation) throw new Error('当前窗口未提供分支会话服务。');
    const attempt = (sourceCascadeId: string) =>
      host.forkConversation?.({
        sourceCascadeId,
        forkAtStepIndex: stepIndex,
        targetForkWorkspace: 1,
      });
    let originalTitle = findActiveConversationId(doc) === conversationId ? host.title : undefined;
    if (host.getConversationTitle) {
      try {
        const value = await host.getConversationTitle(conversationId);
        if (typeof value === 'string' && value.trim()) originalTitle = value.trim();
      } catch {
        // Forking can proceed when the title cannot be read.
      }
    }

    let raw: unknown;
    let promotedViaSideQuestion = false;
    try {
      raw = await attempt(conversationId);
    } catch (error) {
      if (!/invoked subagents/i.test(errorMessage(error))) throw error;
      const { startCascade, deleteCascadeTrajectory } = host;
      if (!startCascade || !deleteCascadeTrajectory) throw error;
      const sqId = (doc.defaultView?.crypto ?? globalThis.crypto).randomUUID();
      try {
        await startCascade({
          cascadeId: sqId,
          trajectoryType: 22,
          source: 1,
          baseTrajectoryIdentifier: { identifier: { case: 'cascadeId', value: conversationId } },
        });
        raw = await attempt(sqId);
        promotedViaSideQuestion = true;
      } finally {
        try {
          await deleteCascadeTrajectory(sqId);
        } catch {
          // Temporary-session cleanup must not mask the fork result.
        }
      }
    }

    const { conversationId: newId, projectId, nativeStep } = forkIdentifiers(raw);
    if (newId === conversationId) throw new Error('宿主未创建新的分支会话。');
    const returnedTitle = field(field(raw, 'response') ?? raw, 'title');
    let title =
      typeof returnedTitle === 'string' && returnedTitle.trim() ? returnedTitle.trim() : null;
    const base = originalTitle ?? title;
    if (base) {
      const branchTitle = base.endsWith(' (分支)') ? base : `${base} (分支)`;
      if (title !== branchTitle && host.renameConversation) {
        try {
          await host.renameConversation(newId, branchTitle);
          title = branchTitle;
        } catch {
          // Renaming is optional once the branch exists.
        }
      }
    }
    await navigate(newId, projectId, host);
    return {
      conversationId: newId,
      projectId,
      title,
      forkedAtStepIndex: nativeStep ?? stepIndex,
      promotedViaSideQuestion,
    };
  }

  async function branchOperation(
    conversationId: string,
    getStep: () => Promise<number>,
    control?: ActionButton,
  ) {
    if (!branchEnabled()) throw new Error('分支会话功能已关闭。');
    if (!isConversationId(conversationId)) throw new Error('会话 ID 无效。');
    if (branching || editing) throw new Error('正在处理会话操作，请稍候。');
    const version = branchVersion;
    branching = true;
    busyBranch = control;
    control?.setLoading(true);
    updateActionAvailability();
    try {
      const stepIndex = await getStep();
      if (!Number.isSafeInteger(stepIndex) || stepIndex < 0) throw new Error('分支步骤索引无效。');
      if (version !== branchVersion || !branchEnabled()) throw new Error('分支会话功能已关闭。');
      return await fork(conversationId, stepIndex);
    } finally {
      branching = false;
      busyBranch = undefined;
      control?.setLoading(false);
      updateActionAvailability();
    }
  }

  function branchAnchors() {
    const anchors = findAssistantResponseAnchors(doc).filter(
      (node) => !node.closest(OWN_UI) && !node.parentElement?.closest(chat.response),
    );
    const last = anchors.at(-1);
    if (last && isConversationStreaming(doc)) {
      const messages = Array.from(
        (doc.querySelector(chat.conversation) ?? doc).querySelectorAll(
          `${chat.response}, ${chat.userStep}, ${chat.userMessage}, ${chat.userBubble}`,
        ),
      );
      const latestUser = messages.findLastIndex((node) => !node.matches(chat.response));
      if (latestUser < messages.indexOf(last)) anchors.pop();
    }
    return anchors;
  }

  async function resolveAnchor(anchor: Element, conversationId: string) {
    const anchors = branchAnchors();
    const offset = anchors.indexOf(anchor);
    if (offset < 0 || findActiveConversationId(doc) !== conversationId)
      throw new Error('该回复已不在当前会话中。');
    const stepIndex = getAssistantStepIndex(anchor);
    if (stepIndex !== null) return stepIndex;
    const turnIndex = getResponseTurnIndex(anchor);
    const snapshot = state?.telemetry;
    const turns = snapshot?.conversationId === conversationId ? snapshot.turns : [];
    const telemetry =
      turnIndex !== null
        ? turns[turnIndex]
        : turns.length === anchors.length &&
            anchors.every((node, index) => {
              const known = getAssistantStepIndex(node);
              return known === null || known === turns[index]?.stepIndex;
            })
          ? turns[offset]
          : undefined;
    if (telemetry) return telemetry.stepIndex;
    if (!context) throw new Error('无法读取会话轮次。');
    const turnNumber = (turnIndex ?? offset) + 1;
    const resolution = await context.bridge.call('branch:resolveStep', {
      conversationId,
      turnNumber,
    });
    if (findActiveConversationId(doc) !== conversationId || branchAnchors()[offset] !== anchor)
      throw new Error('该回复已不在当前会话中。');
    if (
      !resolution ||
      resolution.conversationId !== conversationId ||
      resolution.turnNumber !== turnNumber ||
      (turnIndex === null && resolution.totalTurns !== anchors.length)
    )
      throw new Error('无法确认该回复对应的分支步骤。');
    return resolution.stepIndex;
  }

  function showBranch(anchor: Element, control: ActionButton) {
    const version = branchVersion;
    const id = findActiveConversationId(doc);
    if (!id) {
      toast('无法识别当前会话。', 'branch');
      return;
    }
    void branchOperation(id, () => resolveAnchor(anchor, id), control).catch((error: unknown) => {
      if (branchEnabled() && version === branchVersion) toast(errorMessage(error), 'branch');
    });
  }

  function closeEditor() {
    if (!editor) return;
    const { source, box, events } = editor;
    editor = undefined;
    events.abort();
    if (source) {
      source.content.hidden = source.wasHidden;
      restoreAttribute(source.content, 'hidden', source.hiddenAttribute);
      restoreAttribute(source.content, EDIT_HIDDEN, source.editHiddenAttribute);
    }
    box.remove();
  }

  function clearBanner() {
    bannerEvents?.abort();
    bannerEvents = undefined;
    bannerDraft = undefined;
    banner?.remove();
    banner = undefined;
  }

  function composerPlacement() {
    const composer = doc.querySelector(chat.composer);
    return composer?.parentElement
      ? { parent: composer.parentElement, before: composer }
      : { parent: findComposerTelemetryAnchor(doc), before: null };
  }

  function showEditor(
    draft: Draft,
    placement: { parent: Element; before: Node | null },
    source?: Edit['source'],
  ) {
    closeEditor();
    const events = new AbortController();
    const { signal } = events;
    const box = doc.createElement('div');
    box.setAttribute('data-aether-ui', 'edit-inline');
    box.className = 'aether-ui';
    const field = doc.createElement('textarea');
    field.className = 'aether-input';
    field.setAttribute('aria-label', '编辑消息');
    field.rows = 3;
    field.value = draft.text;
    const notice = doc.createElement('small');
    notice.textContent = editNotice;
    const submit = button('重发', () => void submitEdit(), signal, 'primary');
    function cancelEditor() {
      if (editing) return;
      closeEditor();
      scheduleSync();
    }
    const cancel = button('取消', cancelEditor, signal);
    field.addEventListener(
      'keydown',
      (event) => {
        if (event.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancelEditor();
        } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          event.stopPropagation();
          void submitEdit();
        }
      },
      { signal },
    );
    box.append(field, notice, submit.element, cancel.element);
    editor = {
      conversationId: draft.conversationId,
      box,
      field,
      submit,
      cancel,
      payload: draft.payload,
      recovery: !source,
      events,
      ...(source ? { source } : {}),
    };
    if (source) {
      source.content.hidden = true;
      source.content.setAttribute(EDIT_HIDDEN, '');
    }
    placement.parent.insertBefore(box, placement.before);
    updateActionAvailability();
    field.focus();
  }

  function openEdit(anchor: Element) {
    if (!editEnabled() || editing || !anchor.isConnected) return;
    if (isConversationStreaming(doc)) {
      toast('会话正在生成回复或运行工具，请稍后编辑。', 'edit');
      return;
    }
    const conversationId = findActiveConversationId(doc);
    const stepIndex = getUserStepIndex(anchor);
    const content = getUserMessageContent(anchor);
    if (!conversationId || stepIndex === null || !content?.parentElement) {
      toast('无法识别该消息的可编辑内容或步骤。', 'edit');
      return;
    }
    if (drafts.has(conversationId)) {
      toast('请先恢复或丢弃此会话中未发送的修改。', 'edit');
      return;
    }
    if (editor?.source?.anchor === anchor) {
      editor.field.focus();
      return;
    }
    const payload = readUserMessagePayload(anchor, content);
    // A host version with unfamiliar attachment props must not discard visible attachments.
    if (
      !hasUserMessageAttachments(payload) &&
      anchor.querySelector(
        "[data-testid='user-message-attachment'], [data-testid='attachment-chip'], [data-testid='user-message-media']",
      )
    ) {
      toast('无法读取该消息的附件，已保留原消息。', 'edit');
      return;
    }
    showEditor(
      { conversationId, text: payload.text, payload },
      { parent: content.parentElement, before: content.nextSibling },
      {
        anchor,
        content,
        stepIndex,
        wasHidden: content.hidden,
        hiddenAttribute: content.getAttribute('hidden'),
        editHiddenAttribute: content.getAttribute(EDIT_HIDDEN),
      },
    );
  }

  async function submitEdit() {
    const current = editor;
    if (!current || !editEnabled() || editing || branching) return;
    const { conversationId, payload, source } = current;
    const text = current.field.value;
    if (!text.trim() && !hasUserMessageAttachments(payload)) {
      toast('请输入消息内容或保留附件。', 'edit');
      return;
    }
    if (isConversationStreaming(doc)) {
      toast('会话正在生成回复或运行工具，请稍后重发。', 'edit');
      return;
    }
    if (
      findActiveConversationId(doc) !== conversationId ||
      (source &&
        (!source.content.isConnected || getUserStepIndex(source.anchor) !== source.stepIndex))
    ) {
      closeEditor();
      toast('该消息已不在当前会话中。', 'edit');
      return;
    }
    const { revertToIndex, sendMessage } = findHostSessionServices(doc);
    if (!sendMessage || (source && !revertToIndex)) {
      toast('当前窗口未提供消息撤回或重发服务。', 'edit');
      return;
    }
    const version = editVersion;
    editing = true;
    current.submit.setLoading(true);
    current.field.readOnly = true;
    updateActionAvailability();
    let reverted = current.recovery;
    const draft = { conversationId, payload, text };
    try {
      if (source) {
        await revertToIndex?.(conversationId, source.stepIndex - 1, { conversationOnly: true });
        reverted = true;
      }
      await sendMessage({
        type: 1,
        cascadeId: conversationId,
        items: replaceUserMessageText(payload.items, text),
        media: payload.media,
        resend: 'edit',
        commentOverrides: payload.commentOverrides,
      });
      drafts.delete(conversationId);
      if (editor === current) closeEditor();
    } catch (error) {
      if (editEnabled() && version === editVersion) {
        if (reverted) {
          drafts.set(conversationId, draft);
          if (editor === current) closeEditor();
        }
        toast(errorMessage(error), 'edit');
      }
    } finally {
      editing = false;
      current.submit.setLoading(false);
      current.field.readOnly = false;
      sync();
    }
  }

  function syncBanner(conversationId: string | null) {
    const draft = conversationId && drafts.get(conversationId);
    const { parent, before } = composerPlacement();
    if (!draft || !parent || editor?.recovery) {
      clearBanner();
      return;
    }
    if (bannerDraft !== draft || !banner) {
      clearBanner();
      bannerEvents = new AbortController();
      const { signal } = bannerEvents;
      banner = doc.createElement('div');
      banner.setAttribute('data-aether-ui', 'edit-draft-banner');
      banner.className = 'aether-ui';
      bannerDraft = draft;
      banner.append(
        button(
          '恢复未发送的修改',
          () => {
            if (editing || !editEnabled() || findActiveConversationId(doc) !== draft.conversationId)
              return;
            if (isConversationStreaming(doc)) {
              toast('会话正在生成回复或运行工具，请稍后恢复。', 'edit');
              return;
            }
            const placement = composerPlacement();
            if (!placement.parent) return;
            clearBanner();
            showEditor(draft, { parent: placement.parent, before: placement.before });
          },
          signal,
          'secondary',
        ).element,
        button(
          '丢弃',
          () => {
            drafts.delete(draft.conversationId);
            clearBanner();
          },
          signal,
          'danger',
        ).element,
      );
    }
    if (banner.parentNode !== parent || banner.nextSibling !== before)
      parent.insertBefore(banner, before);
  }

  function scheduleSync() {
    if (!syncTimer)
      syncTimer = setTimeout(() => {
        syncTimer = undefined;
        sync();
      }, SYNC_DELAY);
  }

  function sync() {
    if (syncing) return;
    syncing = true;
    try {
      const branch = branchEnabled();
      const edit = editEnabled();
      const conversationId = branch || edit ? findActiveConversationId(doc) : null;
      if (
        editor &&
        (editor.conversationId !== conversationId ||
          !editor.box.isConnected ||
          (editor.source &&
            (!editor.source.content.isConnected ||
              !editor.source.anchor.contains(editor.source.content))))
      )
        closeEditor();
      syncButtons(
        branchButtons,
        branch && conversationId ? branchAnchors() : [],
        'branch-action',
        '分支会话',
        (anchor) => anchor,
        showBranch,
      );
      syncButtons(
        editButtons,
        edit && conversationId ? findUserStepAnchors(doc) : [],
        'edit-action',
        '编辑',
        (anchor) =>
          anchor.querySelector(chat.userMessageActions) ??
          anchor.querySelector(chat.revertButton)?.parentElement ??
          anchor,
        openEdit,
      );
      if (edit) syncBanner(conversationId);
      updateActionAvailability();
    } finally {
      observer?.takeRecords();
      syncing = false;
    }
  }

  function configure(next?: RendererState) {
    const hadBranch = branchEnabled();
    const hadEdit = editEnabled();
    state = next;
    if (hadBranch && !branchEnabled()) ++branchVersion;
    if (hadEdit && !editEnabled()) {
      ++editVersion;
      closeEditor();
      drafts.clear();
      clearBanner();
    }
    if ((toastKind === 'branch' && !branchEnabled()) || (toastKind === 'edit' && !editEnabled()))
      clearToast();

    if ((branchEnabled() || editEnabled()) && doc.documentElement) {
      if (!style) {
        style = doc.createElement('style');
        style.setAttribute('data-aether-ui', 'session-actions-style');
        style.textContent = styles;
        const head = doc.head ?? doc.documentElement;
        if (!doc.querySelector(uiStyleSelector)) {
          const shared = doc.createElement('style');
          shared.setAttribute('data-aether-ui', 'ui-kit-style');
          shared.textContent = AETHER_UI_CSS;
          head.append(shared);
        }
        head.append(style);
        const Observer = (doc.defaultView as (Window & typeof globalThis) | null)?.MutationObserver;
        if (Observer) {
          observer = new Observer((mutations) => {
            if (mutations.some(relevantMutation)) scheduleSync();
          });
          observer.observe(doc.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: sessionAnchorAttributes,
          });
        }
        doc.defaultView?.addEventListener('popstate', scheduleSync);
        doc.defaultView?.addEventListener('hashchange', scheduleSync);
      }
    } else {
      observer?.disconnect();
      observer = undefined;
      style?.remove();
      style = undefined;
      if (!doc.querySelector('style[data-aether-ui="telemetry-styles"]'))
        doc.querySelector(uiStyleSelector)?.remove();
      clearTimeout(syncTimer);
      syncTimer = undefined;
      doc.defaultView?.removeEventListener('popstate', scheduleSync);
      doc.defaultView?.removeEventListener('hashchange', scheduleSync);
    }
    sync();
  }

  return {
    mount(next, ctx) {
      context = ctx;
      configure(next);
    },
    update: configure,
    unmount() {
      configure();
      context = undefined;
    },
    forkSession(conversationId, stepIndex) {
      return branchOperation(conversationId, () => Promise.resolve(stepIndex));
    },
  };
}
