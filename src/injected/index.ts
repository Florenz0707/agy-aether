import {
  RENDERER_MODULE_IDS,
  type ModuleHealthEntry,
  type RendererModuleId,
} from '../shared/compat.ts';
import { createRendererSupervisor } from './renderer-supervisor.ts';
import type { MascotPacksSnapshot } from '../shared/mascot-pack.ts';
import type { AetherConfig } from '../shared/config.ts';
import { VERSION, type Assets, type ForkSessionResult } from '../shared/protocol.ts';
import type { WorkerSummary } from '../shared/subagents.ts';
import {
  EMPTY_QUOTA,
  type ProjectPartitionsState,
  type QuotaSnapshot,
  type TelemetrySnapshot,
} from '../shared/telemetry.ts';
import { createActivitySignal, type ActivitySignal } from './activity-signal.ts';
import { createAmbientBackdrop } from './ambient-backdrop.ts';
import { createMascotRig } from './mascot-rig.ts';
import { createWorkingGlow } from './working-glow.ts';
import { createBridge } from './bridge.ts';
import { createChatReadingUx } from './chat-reading-ux.ts';
import { createFileContextMenu } from './file-context-menu.ts';
import { createGitBranchBar } from './git-branch-bar.ts';
import { createFontEnumerator } from './font-enumerator.ts';
import { readHostQuota } from './host-quota.ts';
import { createI18nEngine } from './i18n-engine.ts';
import { createModelPicker } from './model-picker.ts';
import { createPartitionsUi } from './partitions-ui.ts';
import { createDraftGuard } from './draft-guard.ts';
import { createSessionActions } from './session-actions.ts';
import { findActiveConversationId } from './selectors.ts';
import { createSettingsModal } from './settings-modal.ts';
import { createSidebarEnhancements } from './sidebar-enhancements.ts';
import { createSidebarStatusIcons } from './sidebar-status-icons.ts';
import { createSmoothCaret } from './smooth-caret.ts';
import { createStyleEngine } from './style-engine.ts';
import { createTelemetryUi } from './telemetry-ui.ts';
import { createTurnOutline } from './turn-outline.ts';
import { createToastManager } from './ui-kit.ts';
import { createWorkerProgressUi } from './worker-progress-ui.ts';

const QUOTA_REFRESH_MS = 60_000;
const QUOTA_RETRY_MS = 2000;

export interface RendererState {
  config: AetherConfig;
  assets: Partial<Assets>;
  mascots?: MascotPacksSnapshot;
  telemetry?: TelemetrySnapshot | null;
  telemetryRevision?: number;
  quota?: QuotaSnapshot;
  partitions?: ProjectPartitionsState;
  workers?: WorkerSummary[];
}

export interface RendererContext {
  document: Document;
  bridge: ReturnType<typeof createBridge>;
  listFonts: ReturnType<typeof createFontEnumerator>;
  refreshAssets(): Promise<void>;
  refreshQuota(force?: boolean): Promise<QuotaSnapshot>;
  getModuleHealth(): readonly ModuleHealthEntry[];
}

export interface RendererModule {
  mount(state: RendererState, context: RendererContext): void;
  update(state: RendererState): void;
  unmount(): void;
}

interface RendererRuntime {
  version: string;
  dispatch(message: unknown): void;
  teardown(): void;
  forkSession(conversationId: string, stepIndex: number): Promise<ForkSessionResult>;
}

declare global {
  interface Window {
    __aether?: RendererRuntime;
  }
}

function startRenderer(host: Window) {
  host.__aether?.teardown();

  const bridge = createBridge(host);
  const context: RendererContext = {
    document: host.document,
    bridge,
    listFonts: createFontEnumerator(host, bridge),
    refreshAssets,
    refreshQuota,
    getModuleHealth: () =>
      supervisor?.getModuleHealth() ?? disabledHealth.map((entry) => ({ ...entry })),
  };
  const sessionActions = createSessionActions(context.document);
  const modules: Record<RendererModuleId, (activity: ActivitySignal) => RendererModule> = {
    style: () => createStyleEngine(context.document),
    i18n: () => createI18nEngine(context.document),
    settings: () => createSettingsModal(context.document),
    telemetry: () => createTelemetryUi(context.document, { managedActivation: true }),
    partitions: () => createPartitionsUi(context.document),
    'session-actions': () => sessionActions,
    'chat-reading-ux': () => createChatReadingUx(context.document),
    'draft-guard': () => createDraftGuard(context.document),
    'worker-progress': () => createWorkerProgressUi(context.document),
    'model-picker': () => createModelPicker(context.document),
    'git-branch-bar': () => createGitBranchBar(context.document),
    'turn-outline': () => createTurnOutline(context.document, context.bridge),
    'file-context-menu': () => createFileContextMenu(context.document),
    'smooth-caret': () => createSmoothCaret(context.document),
    'ambient-backdrop': (activity) => createAmbientBackdrop(context.document, activity),
    'working-glow': (activity) => createWorkingGlow(context.document, activity),
    'sidebar-status-icons': (activity) => createSidebarStatusIcons(context.document, activity),
    'mascot-rig': (activity) => createMascotRig(context.document, activity),
    'sidebar-enhancements': (activity) => createSidebarEnhancements(context.document, activity),
  };
  const disabledHealth = RENDERER_MODULE_IDS.map((id): ModuleHealthEntry => ({
    id,
    status: 'disabled',
    errorCount: 0,
  }));
  let supervisor: ReturnType<typeof createRendererSupervisor> | undefined;
  let degradationNotified = false;
  let activity: ActivitySignal | undefined;
  let telemetrySelection: { conversationId: string | null; pending: boolean } | undefined;
  let config: AetherConfig | undefined;
  let assets: Partial<Assets> = {};
  const m2: Pick<
    RendererState,
    'telemetry' | 'telemetryRevision' | 'quota' | 'partitions' | 'mascots' | 'workers'
  > = {};
  let assetRequest = 0;
  let quotaPolling: AbortController | undefined;
  let quotaRequest:
    { force: boolean; promise: Promise<QuotaSnapshot>; controller: AbortController } | undefined;
  let partitionsRequested = false;
  let workersRequested = false;
  let disposed = false;
  let notices: ReturnType<typeof createToastManager> | undefined;

  function unmount() {
    resetTelemetry();
    stopQuotaPolling();
    quotaRequest?.controller.abort();
    supervisor?.disable();
    supervisor = undefined;
    activity?.dispose();
    activity = undefined;
    if (notices) {
      notices.destroy();
      context.document.querySelector('style[data-aether-ui="ui-kit-style"]')?.remove();
      notices = undefined;
    }
  }

  function render() {
    if (disposed || !config) return;
    if (!config.enabled) {
      unmount();
      return;
    }
    if (!activity) {
      const signal = createActivitySignal(context.document);
      activity = signal;
      supervisor = createRendererSupervisor(
        new Map(RENDERER_MODULE_IDS.map((id) => [id, modules[id](signal)])),
        () => {
          if (degradationNotified) return;
          degradationNotified = true;
          notices ??= createToastManager(context.document);
          notices.show({
            message: '部分界面增强模块已自动降级，可在设置中查看状态',
            tone: 'warning',
          });
        },
      );
      signal.subscribe(() => {
        if (syncTelemetry()) render();
      });
    }
    syncTelemetry();
    const state = { config, assets, ...m2 };
    if (state.telemetryRevision !== undefined) {
      activity.notifyTelemetry(state.telemetry ?? null, state.telemetryRevision);
    }
    supervisor?.render(state, context);

    const { telemetry } = config;
    if (!workersRequested) {
      workersRequested = true;
      const initial = m2.workers;
      void bridge
        .call('subagents:listWorkers')
        .then((workers) => {
          if (disposed || initial !== m2.workers) return;
          m2.workers = workers;
          render();
        })
        .catch(() => {});
    }
    if (telemetry.enabled && (telemetry.showQuota5h || telemetry.showQuotaWeekly))
      startQuotaPolling();
    else stopQuotaPolling();
    if (!partitionsRequested && !m2.partitions && config.workflow.projectPartitions) {
      partitionsRequested = true;
      void bridge
        .call('partitions:get')
        .then((snapshot) => {
          if (disposed || m2.partitions) return;
          m2.partitions = snapshot;
          render();
        })
        .catch(() => {
          partitionsRequested = false;
        });
    }
  }

  function telemetryEnabled() {
    const flags = config?.telemetry;
    return Boolean(
      config?.enabled &&
      flags?.enabled &&
      (flags.showQuota5h ||
        flags.showQuotaWeekly ||
        flags.showContext ||
        flags.showSpeed ||
        flags.showCacheHit ||
        flags.showTurnFooter ||
        flags.showTurnTiming),
    );
  }

  function setTelemetry(snapshot: TelemetrySnapshot | null) {
    m2.telemetry = snapshot;
    m2.telemetryRevision = (m2.telemetryRevision ?? 0) + 1;
  }

  function resetTelemetry() {
    telemetrySelection = undefined;
    if (m2.telemetry) setTelemetry(null);
  }

  function activeConversation() {
    return activity?.getSnapshot().isHome ? null : findActiveConversationId(context.document);
  }

  function syncTelemetry() {
    if (disposed || !telemetryEnabled()) {
      resetTelemetry();
      return;
    }
    const conversationId = activeConversation();
    if (telemetrySelection?.conversationId === conversationId) return;
    const selection = { conversationId, pending: true };
    telemetrySelection = selection;
    setTelemetry(null);
    const revision = m2.telemetryRevision;
    void bridge
      .call('telemetry:setActive', { conversationId })
      .then((snapshot) => {
        if (disposed || selection !== telemetrySelection) return;
        selection.pending = false;
        if (conversationId !== activeConversation() || revision !== m2.telemetryRevision) return;
        if (snapshot && conversationId && snapshot.conversationId !== conversationId) return;
        setTelemetry(snapshot);
        render();
      })
      .catch(() => {
        if (selection === telemetrySelection) selection.pending = false;
      });
    return true;
  }

  function refreshQuota(force = false): Promise<QuotaSnapshot> {
    if (quotaRequest && !quotaRequest.controller.signal.aborted) {
      const { promise, force: alreadyForced } = quotaRequest;
      if (!force || alreadyForced) return promise;
      return promise.catch(() => undefined).then(() => refreshQuota(true));
    }
    const controller = new AbortController();
    const { signal } = controller;
    const promise = (async () => {
      if (disposed || !config?.enabled) return m2.quota ?? EMPTY_QUOTA;
      const native = await readHostQuota(context.document, { forceRefresh: force, signal }).catch(
        () => null,
      );
      if (signal.aborted || disposed || !config?.enabled) return m2.quota ?? EMPTY_QUOTA;
      const snapshot = native
        ? await bridge.call('quota:report', native).catch(() => native)
        : await bridge.call('quota:refresh');
      if (!signal.aborted && !disposed && config?.enabled) {
        m2.quota = snapshot;
        render();
      }
      return snapshot;
    })().finally(() => {
      if (quotaRequest?.controller === controller) quotaRequest = undefined;
    });
    quotaRequest = { force, promise, controller };
    return promise;
  }

  function stopQuotaPolling() {
    quotaPolling?.abort();
    quotaPolling = undefined;
  }

  function startQuotaPolling() {
    if (quotaPolling) return;
    const doc = context.document;
    const { signal } = (quotaPolling = new AbortController());
    let initial = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function poll() {
      if (doc.hidden || signal.aborted) return;
      const shouldRetry = initial;
      initial = false;
      void refreshQuota()
        .catch(() => EMPTY_QUOTA)
        .then((snapshot) => {
          if (
            shouldRetry &&
            !signal.aborted &&
            (snapshot.offline || snapshot.stale || !snapshot.groups.length)
          ) {
            retry = setTimeout(poll, QUOTA_RETRY_MS);
          }
        });
    }
    function visible() {
      const quota = m2.quota;
      if (!quota || quota.stale || Date.now() - (quota.updatedAt ?? 0) >= QUOTA_REFRESH_MS) poll();
    }
    doc.addEventListener('visibilitychange', visible, { signal });
    const interval = setInterval(poll, QUOTA_REFRESH_MS);
    signal.addEventListener(
      'abort',
      () => {
        clearInterval(interval);
        clearTimeout(retry);
      },
      { once: true },
    );
    poll();
  }

  async function refreshAssets() {
    const request = ++assetRequest;
    const previous = assets;
    const snapshot = await bridge.call('assets:get').catch(() => undefined);
    if (!snapshot || disposed || request !== assetRequest) return;

    // File pushes received during the read are newer than its snapshot.
    const { customCss, customI18n } = assets;
    assets = {
      ...snapshot,
      customCss: customCss && customCss !== previous.customCss ? customCss : snapshot.customCss,
      customI18n:
        customI18n && customI18n !== previous.customI18n ? customI18n : snapshot.customI18n,
    };
    render();
  }

  const runtime: RendererRuntime = {
    version: VERSION,
    dispatch: bridge.handleDownstream,
    forkSession: sessionActions.forkSession,
    teardown() {
      if (disposed) return;
      disposed = true;
      bridge.dispose();
      unmount();
      if (host.__aether === runtime) delete host.__aether;
    },
  };

  bridge.subscribe((message) => {
    switch (message.event) {
      case 'config:updated': {
        const next = message.data;
        const cssEnabled =
          next.enabled && next.customCssEnabled && !(config?.enabled && config.customCssEnabled);
        const i18nEnabled =
          next.enabled &&
          next.customI18nHotReload &&
          !(config?.enabled && config.customI18nHotReload);
        config = next;
        // The sidecar suppresses asset events while the corresponding watcher is disabled.
        if (cssEnabled) delete assets.customCss;
        if (i18nEnabled) delete assets.customI18n;
        if (cssEnabled || i18nEnabled) void refreshAssets();
        break;
      }
      case 'assets:mascotsUpdated':
        m2.mascots = message.data;
        break;
      case 'assets:cssUpdated':
        assets = { ...assets, customCss: message.data };
        break;
      case 'assets:i18nUpdated':
        assets = { ...assets, customI18n: message.data };
        break;
      case 'telemetry:updated': {
        const selection = telemetrySelection;
        if (!telemetryEnabled() || !selection || selection.conversationId !== activeConversation())
          return;
        if (selection.pending && (!selection.conversationId || !message.data)) return;
        if (
          selection.conversationId &&
          message.data &&
          message.data.conversationId !== selection.conversationId
        )
          return;
        setTelemetry(message.data);
        break;
      }
      case 'quota:updated':
        m2.quota = message.data;
        break;
      case 'partitions:updated':
        m2.partitions = message.data;
        break;
      case 'subagents:workersUpdated':
        m2.workers = message.data;
        break;
      case 'updater:progress':
        // Settings subscribes directly so download progress only updates its own controls.
        return;
      case 'runtime:notice':
        notices ??= createToastManager(context.document);
        notices
          .show({ ...message.data, key: message.data.message })
          ?.setAttribute('data-aether-ui', 'runtime-notice');
        return;
      case 'runtime:teardown':
        runtime.teardown();
        return;
    }
    render();
  });

  host.__aether = runtime;
  void bridge
    .call('config:get')
    .catch(() => undefined)
    .then((snapshot) => {
      if (disposed || config || !snapshot) return;
      config = snapshot;
      render();
    });
  void refreshAssets();
  void bridge
    .call('mascots:get')
    .catch(() => undefined)
    .then((snapshot) => {
      if (disposed || m2.mascots || !snapshot) return;
      m2.mascots = snapshot;
      render();
    });
}

startRenderer(window);
