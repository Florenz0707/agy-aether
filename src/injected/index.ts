import type { AetherConfig } from '../shared/config.ts';
import { VERSION, type Assets, type Downstream } from '../shared/protocol.ts';
import { createBridge } from './bridge.ts';
import { createFontEnumerator } from './font-enumerator.ts';
import { createI18nEngine } from './i18n-engine.ts';
import { createSettingsModal } from './settings-modal.ts';
import { createStyleEngine } from './style-engine.ts';

export interface RendererState {
  config: AetherConfig;
  assets: Partial<Assets>;
}

export interface RendererContext {
  document: Document;
  bridge: ReturnType<typeof createBridge>;
  listFonts: ReturnType<typeof createFontEnumerator>;
  refreshAssets(): Promise<void>;
}

export interface RendererModule {
  mount(state: RendererState, context: RendererContext): void;
  update(state: RendererState): void;
  unmount(): void;
}

interface RendererRuntime {
  version: string;
  dispatch(message: Downstream): void;
  teardown(): void;
}

declare global {
  interface Window {
    __aether?: RendererRuntime;
  }
}

function startRenderer(host: Window) {
  host.__aether?.teardown();

  const bridge = createBridge(host);
  const context = {
    document: host.document,
    bridge,
    listFonts: createFontEnumerator(host, bridge),
    refreshAssets,
  };
  const modules: RendererModule[] = [
    createStyleEngine(context.document),
    createI18nEngine(context.document),
    createSettingsModal(context.document),
  ];

  let config: AetherConfig | undefined;
  let assets: Partial<Assets> = {};
  let assetRequest = 0;
  let mounted = false;
  let disposed = false;

  function unmount() {
    if (!mounted) return;
    mounted = false;
    for (const module of modules) module.unmount();
  }

  function render() {
    if (disposed || !config) return;
    if (!config.enabled) {
      unmount();
      return;
    }
    const state = { config, assets };
    for (const module of modules) {
      if (mounted) module.update(state);
      else module.mount(state, context);
    }
    mounted = true;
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
      case 'assets:cssUpdated':
        assets = { ...assets, customCss: message.data };
        break;
      case 'assets:i18nUpdated':
        assets = { ...assets, customI18n: message.data };
        break;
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
}

startRenderer(window);
