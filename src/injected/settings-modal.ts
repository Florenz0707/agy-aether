import {
  REASONING_EFFORTS,
  SUBAGENT_PERMISSIONS,
  type ReasoningEffort,
  type SubagentPermission,
} from '../shared/subagents.ts';
import { createSubagentSettings } from './subagent-settings.ts';
import type { AetherConfig, MascotId } from '../shared/config.ts';
import { getMascotSprite, MASCOT_LABELS } from '../shared/mascot-sprites.ts';
import type { Asset, ConfigPatch, LauncherStatus, RuntimeStatus } from '../shared/protocol.ts';
import {
  formatPercent,
  MAX_PRISM_JSON_BYTES,
  type PrismMigrationResult,
  type PrismMigrationStatus,
  type QuotaSnapshot,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import { drawMascotFrame } from './mascot-canvas.ts';
import { resetMascotPositions } from './mascot-position.ts';
import { findTitlebar, findTitlebarActions } from './selectors.ts';

const pages = [
  ['general', '常规与汉化'],
  ['fonts', '字体与排版'],
  ['css', '自定义样式'],
  ['telemetry', '遥测与指标'],
  ['workflow', '工作流与分区'],
  ['system', '系统与启动'],
  ['subagents', '外部子智能体'],
  ['effects', '光影与动效'],
  ['mascot', '像素桌宠'],
] as const;
type Page = (typeof pages)[number][0];

const assetStatus: Record<Asset<unknown>['status'], string> = {
  ready: '已读取',
  missing: '文件尚未创建',
  invalid: '文件格式无效',
  tooLarge: '文件过大',
  unreadable: '无法读取',
};

const prismStatusText: Record<PrismMigrationStatus['status'], string> = {
  available: '可以导入',
  missing: '未找到 Prism 分区文件',
  invalid: 'Prism 分区文件格式无效',
  unreadable: '无法读取 Prism 分区文件',
};

const dialogCss = `
.aether-settings-dialog {
  color-scheme: light dark;
  --aether-bg: var(--background, light-dark(#f6f7fa, #191b21));
  --aether-card: var(--card, light-dark(#fff, #22252c));
  --aether-fg: var(--foreground, light-dark(#20242d, #eef0f5));
  --aether-muted: var(--muted-foreground, light-dark(#596476, #aeb7c7));
  --aether-border: var(--border, light-dark(#d4dae5, #3b424f));
  --aether-accent: var(--primary, light-dark(#2554ad, #a4c4ff));
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  width: min(680px, calc(100% - 24px));
  max-height: calc(100% - 24px);
  margin: auto;
  padding: 0;
  border: 1px solid var(--aether-border);
  border-radius: 12px;
  box-shadow: 0 16px 56px #0004;
  background: var(--aether-bg);
  color: var(--aether-fg);
  font: 400 13px/1.55 system-ui, sans-serif;
}
.aether-settings-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
.aether-settings-dialog::backdrop, .aether-settings-scrim { background: #10162066; }
.aether-settings-scrim { position: fixed; inset: 0; z-index: 2147483647; }
.aether-settings-dialog :is(h1, h2, h3, p) { margin: 0; }
.aether-settings-dialog h1 { font-size: 16px; font-weight: 650; }
.aether-settings-dialog h2 { font-size: 15px; font-weight: 650; margin-bottom: 12px; }
.aether-settings-dialog h3 { font-size: 13px; font-weight: 650; }
.aether-settings-dialog .aether-settings-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 16px; border-bottom: 1px solid var(--aether-border);
}
.aether-settings-dialog .aether-settings-body {
  display: grid; grid-template-columns: 132px minmax(0, 1fr); min-height: 0;
}
.aether-settings-dialog nav { padding: 12px 8px; border-inline-end: 1px solid var(--aether-border); overflow: auto; }
.aether-settings-dialog nav button { display: block; width: 100%; text-align: start; border-color: transparent; background: transparent; }
.aether-settings-dialog nav button[aria-current] {
  background: color-mix(in srgb, var(--aether-bg) 86%, var(--aether-accent));
  box-shadow: inset 2px 0 var(--aether-accent);
  font-weight: 650;
}
.aether-settings-dialog .aether-settings-panels { padding: 16px; overflow: auto; }
.aether-settings-dialog [hidden] { display: none; }
.aether-settings-dialog .aether-settings-row {
  display: flex; align-items: center; justify-content: space-between;
  flex-wrap: wrap; gap: 8px; padding-block: 8px;
  border-bottom: 1px solid var(--aether-border);
}
.aether-settings-dialog :is(button, select, input:not([type=checkbox])) {
  box-sizing: border-box;
  min-height: 30px;
  padding: 3px 8px;
  border: 1px solid var(--aether-border);
  border-radius: 5px;
  background: var(--aether-card);
  color: inherit;
  font: inherit;
}
.aether-settings-dialog input:not([type=checkbox]) { max-width: 100%; width: 180px; }
.aether-settings-dialog input[type=checkbox] { accent-color: var(--aether-accent); width: 16px; height: 16px; }
.aether-settings-dialog button { cursor: pointer; }
.aether-settings-dialog button:not(:disabled):hover { background: color-mix(in srgb, var(--aether-card) 88%, var(--aether-accent)); }
.aether-settings-dialog button:disabled { cursor: default; opacity: .55; }
.aether-settings-dialog :focus-visible { outline: 2px solid var(--aether-accent); outline-offset: 2px; }
.aether-settings-dialog .aether-settings-details {
  display: grid; gap: 6px; margin-block: 12px; padding: 10px;
  background: var(--aether-card); border: 1px solid var(--aether-border); border-radius: 6px;
}
.aether-settings-dialog .aether-settings-meta { color: var(--aether-muted); overflow-wrap: anywhere; }
.aether-settings-dialog .aether-settings-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.aether-settings-dialog .aether-settings-status:not(:empty) {
  padding: 8px 16px; border-top: 1px solid var(--aether-border);
}
@media (max-width: 460px) {
  .aether-settings-dialog .aether-settings-body { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
  .aether-settings-dialog nav {
    display: flex; flex-wrap: wrap; border-inline-end: none; border-bottom: 1px solid var(--aether-border);
  }
  .aether-settings-dialog nav button { width: auto; }
}
`;

const triggerCss =
  'box-sizing:border-box;display:inline-grid;place-items:center;width:28px;height:26px;' +
  'background:var(--background,Canvas);color:var(--foreground,CanvasText);' +
  'border:1px solid var(--border,GrayText);border-radius:5px;cursor:pointer;' +
  'font:16px/1 system-ui,sans-serif;-webkit-app-region:no-drag;';

export function createSettingsModal(doc: Document): RendererModule {
  let state: RendererState;
  let mountEvents: AbortController | undefined;
  let observer: MutationObserver | undefined;
  let trigger: HTMLButtonElement | undefined;
  let anchor: { element: Element; priority: number } | undefined;
  let view: ReturnType<typeof openDialog> | undefined;

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text: string) {
    const node = element('button', text);
    node.type = 'button';
    return node;
  }

  function placeTrigger() {
    if (
      !trigger ||
      (anchor?.priority === 2 &&
        anchor.element.isConnected &&
        trigger.parentNode === anchor.element)
    )
      return;
    const actions = findTitlebarActions(doc);
    const titlebar = actions ?? findTitlebar(doc);
    const candidate = titlebar ?? doc.body ?? doc.documentElement;
    const priority = actions ? 2 : titlebar ? 1 : 0;
    // A translated aria-label can hide a semantic anchor from later selector lookups.
    if (
      anchor?.element.isConnected &&
      trigger.parentNode === anchor.element &&
      anchor.priority > priority
    )
      return;
    if (
      anchor?.element === candidate &&
      anchor.priority === priority &&
      trigger.parentNode === candidate
    )
      return;

    if (trigger.parentNode !== candidate) candidate.appendChild(trigger);
    trigger.style.cssText =
      triggerCss +
      (priority === 0
        ? 'position:fixed;inset-block-start:8px;inset-inline-end:12px;z-index:2147483646;'
        : 'margin-inline-start:auto;flex:none;');
    anchor = { element: candidate, priority };
  }

  function openDialog(context: RendererContext) {
    const { bridge, listFonts, refreshAssets, refreshQuota } = context;
    const events = new AbortController();
    const { signal } = events;
    const focused = doc.activeElement;
    const host = element('div');
    host.setAttribute('data-aether-ui', 'settings-modal');
    const shadow = host.attachShadow?.({ mode: 'open' });
    const root = shadow ?? host;
    const style = element('style', dialogCss);
    const dialog = element('dialog', '', 'aether-settings-dialog');
    const nativeModal = typeof dialog.showModal === 'function';
    const wrap = element('div', '', nativeModal ? '' : 'aether-settings-scrim');
    const status = element('p', '', 'aether-settings-status');
    status.setAttribute('role', 'status');
    const header = element('header', '', 'aether-settings-header');
    const heading = element('h1', 'Aether 设置');
    heading.id = 'aether-settings-heading';
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('role', 'dialog');

    function action(label: string, onClick: () => void) {
      const node = button(label);
      node.addEventListener('click', onClick, { signal });
      return node;
    }

    function report(message: string) {
      if (!signal.aborted) status.textContent = message;
    }

    const closeButton = action('×', closeDialog);
    closeButton.setAttribute('aria-label', '关闭设置');
    header.append(heading, closeButton);
    const body = element('div', '', 'aether-settings-body');
    const nav = element('nav');
    nav.setAttribute('aria-label', '设置分类');
    const panels = element('div', '', 'aether-settings-panels');
    body.append(nav, panels);

    const sections = new Map<Page, { panel: HTMLElement; tab: HTMLButtonElement }>();
    const updateConfig: ((config: AetherConfig) => void)[] = [];
    const options = element('datalist');
    options.id = 'aether-font-families';
    let fontsLoaded = false;
    let systemLoaded = false;
    let quotaLoaded = false;
    let quotaRequest = 0;
    let activePage: Page = 'general';

    function selectPage(page: Page) {
      activePage = page;
      for (const [name, { panel, tab }] of sections) {
        panel.hidden = name !== page;
        if (name === page) tab.setAttribute('aria-current', 'true');
        else tab.removeAttribute('aria-current');
      }
      if (page === 'fonts' && !fontsLoaded) {
        fontsLoaded = true;
        void listFonts()
          .then((fonts) => {
            if (signal.aborted) return;
            for (const { family, label } of fonts) {
              const option = element('option');
              option.value = family;
              option.label = label;
              options.append(option);
            }
          })
          .catch(() => {
            fontsLoaded = false;
            report('无法读取系统字体，可直接输入字体名称。');
          });
      }
      if (page === 'telemetry' && !quotaLoaded && !state.quota) {
        quotaLoaded = true;
        const request = ++quotaRequest;
        void bridge
          .call('quota:get')
          .then((value) => {
            if (request === quotaRequest && !state.quota) renderQuota(value);
          })
          .catch(() => {
            if (request !== quotaRequest) return;
            quotaLoaded = false;
            if (!signal.aborted && !state.quota) quotaStatus.textContent = '无法读取配额状态';
          });
      }
      if (page === 'workflow') readPrismStatus();
      if (page === 'subagents') subagentSettings.load();
      if (page === 'mascot') renderMascotPreview();
      if (page === 'system' && !systemLoaded) {
        systemLoaded = true;
        void bridge
          .call('runtime:status')
          .then(renderRuntime)
          .catch(() => {
            if (!signal.aborted) runtimeText.textContent = '无法读取运行状态';
          });
        void bridge
          .call('launcher:status')
          .then(renderLauncher)
          .catch(() => {
            if (!signal.aborted) launcherText.textContent = '无法读取启动器状态';
          });
      }
    }

    for (const [name, title] of pages) {
      const panel = element('section');
      panel.id = `aether-settings-${name}`;
      const tab = action(title, () => selectPage(name));
      tab.setAttribute('aria-controls', panel.id);
      panel.append(element('h2', title));
      panels.append(panel);
      nav.append(tab);
      sections.set(name, { panel, tab });
    }

    function row(
      label: string,
      control: HTMLInputElement | HTMLSelectElement,
      trailing?: HTMLElement,
    ) {
      control.id = `aether-setting-${updateConfig.length}`;
      const name = element('label', label);
      name.htmlFor = control.id;
      const line = element('div', '', 'aether-settings-row');
      const controls = element('div', '', 'aether-settings-actions');
      controls.append(control);
      if (trailing) controls.append(trailing);
      line.append(name, controls);
      return line;
    }

    function bind<T>(
      control: HTMLInputElement | HTMLSelectElement,
      readConfig: (config: AetherConfig) => T,
      readInput: () => T,
      writeInput: (value: T) => void,
      patch: (value: T) => ConfigPatch,
    ) {
      let rendered = readConfig(state.config);
      let request = 0;
      writeInput(rendered);
      updateConfig.push((config) => {
        const value = readConfig(config);
        if (rendered !== value) {
          rendered = value;
          writeInput(value);
        }
      });

      function save(value: T) {
        const id = ++request;
        const before = state.config;
        report('');
        void bridge
          .call('config:patch', patch(value))
          .then((config) => {
            if (
              !signal.aborted &&
              id === request &&
              state.config === before &&
              readInput() === value
            ) {
              rendered = readConfig(config);
              writeInput(rendered);
            }
          })
          .catch(() => {
            if (!signal.aborted && id === request) {
              if (readInput() === value) writeInput(readConfig(state.config));
              report('无法保存设置。');
            }
          });
      }

      control.addEventListener('change', () => save(readInput()), { signal });
      return save;
    }

    function toggle(
      label: string,
      read: (config: AetherConfig) => boolean,
      patch: (value: boolean) => ConfigPatch,
    ) {
      const input = element('input');
      input.type = 'checkbox';
      const line = row(label, input);
      bind(
        input,
        read,
        () => input.checked,
        (value) => {
          input.checked = value;
        },
        patch,
      );
      return line;
    }

    const locale = element('select');
    for (const [value, label] of [
      ['zh-CN', '简体中文'],
      ['native', '宿主原生'],
    ] as const) {
      const option = element('option', label);
      option.value = value;
      locale.append(option);
    }
    const localeRow = row('界面语言', locale);
    bind(
      locale,
      (config) => config.locale,
      () => (locale.value === 'native' ? 'native' : 'zh-CN'),
      (value) => {
        locale.value = value;
      },
      (value) => ({ locale: value }),
    );

    function fileDetails(name: string, target: 'customCss' | 'customI18n') {
      const group = element('div', '', 'aether-settings-details');
      const detail = element('p', '', 'aether-settings-meta');
      const path = element('p', '', 'aether-settings-meta');
      const actions = element('div', '', 'aether-settings-actions');
      for (const [kind, label] of [
        ['open', '在默认编辑器中打开'],
        ['reveal', '在 Finder 中显示'],
      ] as const) {
        actions.append(
          action(label, () => {
            report('');
            void bridge
              .call('assets:open', { target, action: kind })
              .then(() => {
                if (!signal.aborted) return refreshAssets();
              })
              .catch(() => {
                report(kind === 'open' ? '无法打开文件。' : '无法在 Finder 中显示文件。');
              });
          }),
        );
      }
      group.append(element('h3', name), detail, path, actions);
      return {
        group,
        update(asset: Asset<unknown> | undefined) {
          detail.textContent = asset
            ? `${assetStatus[asset.status]} · ${asset.bytes} 字节`
            : '等待文件状态';
          path.textContent = asset?.path ?? '';
        },
      };
    }

    const dictionary = fileDetails('custom-i18n.json', 'customI18n');
    sections.get('general')?.panel.append(
      toggle(
        '启用 Aether',
        (config) => config.enabled,
        (enabled) => ({ enabled }),
      ),
      localeRow,
      toggle(
        '热重载本地词典',
        (config) => config.customI18nHotReload,
        (customI18nHotReload) => ({ customI18nHotReload }),
      ),
      dictionary.group,
    );

    const fontPanel = sections.get('fonts')?.panel;
    for (const [key, label] of [
      ['latin', '英文字体'],
      ['cjk', '中文字体'],
      ['code', '代码字体'],
    ] as const) {
      const input = element('input');
      input.type = 'text';
      input.placeholder = '搜索或输入字体名称';
      input.setAttribute('list', options.id);
      const clear = action('清除', () => {
        input.value = '';
        save('');
      });
      clear.setAttribute('aria-label', `清除${label}`);
      const line = row(label, input, clear);
      const save = bind(
        input,
        (config) => config.fonts[key],
        () => input.value.trim(),
        (value) => {
          input.value = value;
        },
        (value) => ({ fonts: { [key]: value } }),
      );
      fontPanel?.append(line);
    }
    fontPanel?.append(
      options,
      toggle(
        '代码字体连字',
        (config) => config.fonts.codeLigatures,
        (codeLigatures) => ({ fonts: { codeLigatures } }),
      ),
      toggle(
        '紧凑聊天排版',
        (config) => config.compactChat,
        (compactChat) => ({ compactChat }),
      ),
      toggle(
        '用户消息气泡着色',
        (config) => config.userBubbleTint,
        (userBubbleTint) => ({ userBubbleTint }),
      ),
    );

    const css = fileDetails('custom.css', 'customCss');
    sections.get('css')?.panel.append(
      toggle(
        '启用自定义样式',
        (config) => config.customCssEnabled,
        (customCssEnabled) => ({ customCssEnabled }),
      ),
      css.group,
    );

    const telemetryPanel = sections.get('telemetry')?.panel;
    for (const [key, label] of [
      ['enabled', '启用遥测'],
      ['showQuotaRing', '显示配额双环'],
      ['showContextRing', '显示上下文圆环'],
      ['showSpeedAndCache', '显示速度与缓存命中率'],
      ['showTurnFooter', '显示每轮回复指标'],
    ] as const) {
      telemetryPanel?.append(
        toggle(
          label,
          (config) => config.telemetry[key],
          (value) => ({ telemetry: { [key]: value } }),
        ),
      );
    }

    const quotaCard = element('div', '', 'aether-settings-details');
    const quotaStatus = element('p', '正在读取配额状态', 'aether-settings-meta');
    quotaStatus.setAttribute('role', 'status');
    const quotaGroups = element('ul', '', 'aether-settings-meta');
    quotaGroups.hidden = true;
    const quotaActions = element('div', '', 'aether-settings-actions');
    const quotaRefresh = action('刷新配额', () => {
      ++quotaRequest;
      quotaRefresh.disabled = true;
      report('');
      void refreshQuota(true)
        .then(renderQuota)
        .catch(() => {
          report('无法刷新配额。');
          if (!signal.aborted && !quotaReady) {
            quotaLoaded = false;
            quotaStatus.textContent = '无法读取配额状态';
          }
        })
        .finally(() => {
          if (!signal.aborted) quotaRefresh.disabled = false;
        });
    });
    quotaActions.append(quotaRefresh);
    quotaCard.append(element('h3', '配额状态'), quotaStatus, quotaGroups, quotaActions);
    telemetryPanel?.append(quotaCard);
    let observedQuota: QuotaSnapshot | undefined;
    let quotaReady = false;

    function renderQuota(value: QuotaSnapshot) {
      if (signal.aborted) return;
      quotaReady = quotaLoaded = true;
      const cached = value.groups.length > 0;
      quotaStatus.textContent = value.offline
        ? cached
          ? '离线 · 显示缓存配额'
          : '离线 · 暂无配额缓存'
        : value.stale
          ? '显示宿主缓存配额'
          : '配额已更新';
      quotaGroups.hidden = !cached;
      quotaGroups.replaceChildren(
        ...value.groups.map((group) => {
          const remaining = group.buckets.map(
            ({ window, remainingFraction }) =>
              `${window === 'weekly' ? '每周' : '5 小时'} ${formatPercent(remainingFraction)}`,
          );
          return element('li', `${group.label} · ${remaining.join(' · ')}`);
        }),
      );
    }

    const prismCard = element('div', '', 'aether-settings-details');
    const prismStatus = element('p', '正在检测 Prism 分区文件', 'aether-settings-meta');
    prismStatus.setAttribute('role', 'status');
    const prismSource = element('p', '', 'aether-settings-meta');
    prismSource.hidden = true;
    const prismActions = element('div', '', 'aether-settings-actions');
    let prismDetails: PrismMigrationStatus | undefined;
    let prismBusy = false;
    let prismChecking = false;
    const prismImport = action('导入分区', () =>
      importPrism(() => bridge.call('partitions:migratePrism')),
    );
    const prismFile = element('input');
    prismFile.setAttribute('type', 'file');
    prismFile.setAttribute('accept', '.json,application/json');
    prismFile.hidden = true;
    const prismLocal = action('选择本地 JSON 导入', () => prismFile.click());
    prismFile.addEventListener(
      'change',
      () => {
        const file = prismFile.files?.[0];
        prismFile.value = '';
        if (!file || prismBusy) return;
        if (file.size > MAX_PRISM_JSON_BYTES) {
          report('Prism JSON 文件大小不能超过 1 MiB。');
          return;
        }
        importPrism(async () => {
          const content = await file.text();
          if (!signal.aborted) return bridge.call('partitions:importPrismJson', { content });
        });
      },
      { signal },
    );

    function syncPrismActions() {
      prismImport.disabled = prismBusy || prismChecking || prismDetails?.status !== 'available';
      prismLocal.disabled = prismBusy;
    }

    function importPrism(load: () => Promise<PrismMigrationResult | undefined>) {
      if (prismBusy) return;
      prismBusy = true;
      syncPrismActions();
      report('');
      void load()
        .then((result) => {
          if (!result) return;
          const { importedPartitions, importedProjects } = result;
          report(
            importedPartitions || importedProjects
              ? `已导入 ${importedPartitions} 个分区、${importedProjects} 个项目。`
              : '没有可导入的新分区或项目。',
          );
        })
        .catch(() => report('无法导入 Prism 分区。'))
        .finally(() => {
          prismBusy = false;
          if (!signal.aborted) {
            syncPrismActions();
            readPrismStatus();
          }
        });
    }

    syncPrismActions();
    prismActions.append(prismImport, prismLocal, prismFile);
    prismCard.append(
      element('h3', '从 Obsidian Prism 一键导入分区'),
      prismStatus,
      prismSource,
      prismActions,
    );
    sections.get('workflow')?.panel.append(
      toggle(
        '启用项目分区',
        (config) => config.workflow.projectPartitions,
        (projectPartitions) => ({ workflow: { projectPartitions } }),
      ),
      toggle(
        '启用分支会话',
        (config) => config.workflow.branchSession,
        (branchSession) => ({ workflow: { branchSession } }),
      ),
      toggle(
        '启用消息原位编辑',
        (config) => config.workflow.messageEdit,
        (messageEdit) => ({ workflow: { messageEdit } }),
      ),
      prismCard,
    );

    function readPrismStatus() {
      if (prismBusy || prismChecking) return;
      prismChecking = true;
      syncPrismActions();
      void bridge
        .call('partitions:prismStatus')
        .then((value) => {
          if (signal.aborted) return;
          prismDetails = value;
          prismStatus.textContent =
            value.status === 'available'
              ? `${value.partitionCount} 个分区 · ${value.projectCount} 个项目`
              : prismStatusText[value.status];
          prismSource.textContent = value.sourcePath ?? '';
          prismSource.hidden = value.sourcePath === null;
        })
        .catch(() => {
          if (signal.aborted) return;
          prismDetails = undefined;
          prismStatus.textContent = '无法检测 Prism 分区文件';
          prismSource.textContent = '';
          prismSource.hidden = true;
        })
        .finally(() => {
          prismChecking = false;
          if (!signal.aborted) syncPrismActions();
        });
    }

    const runtimeText = element('p', '正在读取运行状态', 'aether-settings-meta');
    const runtime = element('div', '', 'aether-settings-details');
    runtime.append(element('h3', '运行状态'), runtimeText);
    const launcher = element('div', '', 'aether-settings-details');
    const launcherText = element('p', '正在读取启动器状态', 'aether-settings-meta');
    const launcherPath = element('p', '', 'aether-settings-meta');
    const launcherActions = element('div', '', 'aether-settings-actions');
    let launcherStatus: LauncherStatus | undefined;
    const create = action('创建启动器', () => changeLauncher('launcher:create'));
    const remove = action('移除启动器', () => changeLauncher('launcher:remove'));
    create.disabled = remove.disabled = true;
    launcherActions.append(create, remove);
    launcher.append(
      element('h3', 'Antigravity (Aether).app'),
      launcherText,
      launcherPath,
      launcherActions,
    );

    function renderRuntime(value: RuntimeStatus) {
      if (signal.aborted) return;
      const mode = value.mode === 'dev' ? '开发模式' : '安装模式';
      const connected = value.connected ? 'CDP 已连接' : 'CDP 未连接';
      const circuit = value.circuitOpen ? '自动重启已熔断' : '自动重启未熔断';
      runtimeText.textContent = `版本 ${value.version} · ${mode} · ${connected} · ${circuit}`;
    }

    function renderLauncher(value: LauncherStatus) {
      if (signal.aborted) return;
      launcherStatus = value;
      launcherPath.textContent = value.path;
      launcherText.textContent = !value.supported
        ? '仅支持 macOS'
        : value.installed
          ? '已创建'
          : '尚未创建';
      create.disabled = !value.supported || value.installed;
      remove.disabled = !value.supported || !value.installed;
    }

    function changeLauncher(method: 'launcher:create' | 'launcher:remove') {
      create.disabled = remove.disabled = true;
      report('');
      void bridge
        .call(method)
        .then(renderLauncher)
        .catch(() => {
          if (launcherStatus) renderLauncher(launcherStatus);
          report('无法更新启动器。');
        });
    }

    sections.get('system')?.panel.append(
      runtime,
      toggle(
        '自动携带调试端口重启',
        (config) => config.runtime.autoRelaunchWithDebugPort,
        (autoRelaunchWithDebugPort) => ({ runtime: { autoRelaunchWithDebugPort } }),
      ),
      launcher,
      action('恢复默认设置', () => {
        report('');
        const before = state.config;
        void bridge
          .call('config:reset')
          .then((config) => {
            if (!signal.aborted && state.config === before) {
              for (const sync of updateConfig) sync(config);
            }
            report('已恢复默认设置。');
          })
          .catch(() => report('无法恢复默认设置。'));
      }),
    );

    const targetInput = element('input');
    const subagentSettings = createSubagentSettings({
      doc,
      bridge,
      signal,
      report,
      targetInput,
      writeTarget: (value) => saveTarget(value),
    });
    const targetRow = row('默认目标', targetInput, subagentSettings.selector);
    const saveTarget = bind(
      targetInput,
      (config) => config.subagents.defaultTarget,
      () => targetInput.value.trim(),
      (value) => {
        targetInput.value = value;
        subagentSettings.syncSelector();
      },
      (defaultTarget) => ({ subagents: { defaultTarget } }),
    );
    const effort = element('select');
    for (const value of REASONING_EFFORTS) {
      const option = element('option', value || '自动');
      option.value = value;
      effort.append(option);
    }
    const effortRow = row('默认推理强度', effort);
    bind(
      effort,
      (config) => config.subagents.defaultEffort,
      () => effort.value as ReasoningEffort,
      (value) => {
        effort.value = value;
      },
      (defaultEffort) => ({ subagents: { defaultEffort } }),
    );
    const permission = element('select');
    for (const value of SUBAGENT_PERMISSIONS) {
      const option = element('option', value);
      option.value = value;
      permission.append(option);
    }
    const permissionRow = row('权限上限', permission);
    bind(
      permission,
      (config) => config.subagents.permissionCeiling,
      () => permission.value as SubagentPermission,
      (value) => {
        permission.value = value;
      },
      (permissionCeiling) => ({ subagents: { permissionCeiling } }),
    );
    const subagentToggles = [
      ['enabled', '启用外部子智能体'],
      ['enableCodexCli', '启用 Codex CLI'],
      ['enableClaudeCli', '启用 Claude CLI'],
      ['enableDirectApi', '启用 Direct-API'],
      ['lockDefaultTarget', '锁定默认目标与推理强度'],
      ['nativeWakeup', '原生响应式唤醒'],
    ] as const;
    sections.get('subagents')?.panel.append(
      ...subagentToggles.slice(0, 4).map(([key, label]) =>
        toggle(
          label,
          (config) => config.subagents[key],
          (value) => ({ subagents: { [key]: value } }),
        ),
      ),
      targetRow,
      effortRow,
      permissionRow,
      ...subagentToggles.slice(4).map(([key, label]) =>
        toggle(
          label,
          (config) => config.subagents[key],
          (value) => ({ subagents: { [key]: value } }),
        ),
      ),
      subagentSettings.cliCard,
      subagentSettings.providerCard,
    );

    function effectToggle(
      key: 'homeGlow' | 'homeRipple' | 'composerGlow' | 'sidebarGlow',
      label: string,
    ) {
      return toggle(
        label,
        (config) => config.effects[key],
        (value) => ({ effects: { [key]: value } }),
      );
    }

    function effectRange(
      key: 'ambientIntensity' | 'composerGlowSpeed',
      label: string,
      min: number,
      max: number,
      step: number,
      format: (value: number) => string,
    ) {
      const input = element('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      const output = element('output');
      const line = row(label, input, output);
      output.setAttribute('for', input.id);
      function read() {
        return Number(input.value);
      }
      function updateReadout(value: number) {
        output.textContent = format(value);
        input.setAttribute('aria-valuetext', format(value));
      }
      input.addEventListener('input', () => updateReadout(read()), { signal });
      bind(
        input,
        (config) => config.effects[key],
        read,
        (value) => {
          input.value = String(value);
          updateReadout(value);
        },
        (value) => ({ effects: { [key]: value } }),
      );
      return line;
    }

    function effectSelect<K extends 'convRipple' | 'composerGlowStyle' | 'sidebarGlowStyle'>(
      key: K,
      label: string,
      choices: readonly (readonly [AetherConfig['effects'][K], string])[],
    ) {
      const select = element('select');
      for (const [value, name] of choices) {
        const option = element('option', name);
        option.value = value;
        select.append(option);
      }
      const line = row(label, select);
      bind(
        select,
        (config) => config.effects[key],
        () => choices.find(([value]) => value === select.value)?.[0] ?? state.config.effects[key],
        (value) => {
          select.value = value;
        },
        (value) => ({ effects: { [key]: value } }),
      );
      return line;
    }

    sections.get('effects')?.panel.append(
      effectToggle('homeGlow', '主页背景微光'),
      effectRange('ambientIntensity', '背景微光强度', 0, 100, 1, (value) => String(value)),
      effectToggle('homeRipple', '主页字符波纹'),
      effectSelect('convRipple', '对话页字符波纹', [
        ['off', '关闭'],
        ['subtle', '轻微'],
        ['medium', '适中'],
      ]),
      effectToggle('composerGlow', '工作输入框流光'),
      effectSelect('composerGlowStyle', '流光配色', [
        ['aurora', '极光'],
        ['cobalt', '钴蓝'],
        ['emerald', '翡翠'],
        ['amber', '琥珀'],
        ['rose', '玫瑰'],
        ['mono', '单色'],
      ]),
      effectRange(
        'composerGlowSpeed',
        '流光速度',
        0.25,
        2,
        0.05,
        (value) => `${value.toFixed(2)}x`,
      ),
      effectToggle('sidebarGlow', '侧栏进行中流光'),
      effectSelect('sidebarGlowStyle', '侧栏流光样式', [
        ['sweep', '底部扫光'],
        ['inner-pulse', '内发光脉冲'],
        ['outer-pulse', '外光晕脉冲'],
      ]),
    );

    const mascotChoices = (Object.keys(MASCOT_LABELS) as MascotId[]).map(
      (id) => [id, MASCOT_LABELS[id]] as const,
    );
    const mascotSelects = {
      mode: element('select'),
      primary: element('select'),
      secondary: element('select'),
    };
    const mascotPreview = element('div', '', 'aether-settings-actions');
    mascotPreview.setAttribute('data-aether-ui', 'mascot-preview');

    function renderMascotPreview() {
      const { mode, primary, secondary } = mascotSelects;
      secondary.disabled = mode.value !== 'dual';
      if (activePage !== 'mascot') return;
      const selected =
        mode.value === 'off'
          ? []
          : mode.value === 'dual'
            ? [primary.value, secondary.value]
            : [primary.value];
      const canvases = selected.flatMap((value) => {
        const id = mascotChoices.find(([key]) => key === value)?.[0];
        if (!id) return [];
        const canvas = element('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', MASCOT_LABELS[id]);
        drawMascotFrame(canvas, getMascotSprite(id));
        return [canvas];
      });
      mascotPreview.replaceChildren(...canvases);
    }

    function mascotSelect<K extends keyof typeof mascotSelects>(
      key: K,
      label: string,
      choices: readonly (readonly [AetherConfig['mascot'][K], string])[],
    ) {
      const select = mascotSelects[key];
      for (const [value, name] of choices) {
        const option = element('option', name);
        option.value = value;
        select.append(option);
      }
      const line = row(label, select);
      bind(
        select,
        (config) => config.mascot[key],
        () => choices.find(([value]) => value === select.value)?.[0] ?? state.config.mascot[key],
        (value) => {
          select.value = value;
          renderMascotPreview();
        },
        (value) => ({ mascot: { [key]: value } }),
      );
      select.addEventListener('change', renderMascotPreview, { signal });
      return line;
    }

    const mascotDock = element('div', '', 'aether-settings-row');
    mascotDock.append(
      mascotPreview,
      action('重置停靠位置', () => resetMascotPositions(doc)),
    );
    sections.get('mascot')?.panel.append(
      mascotSelect('mode', '显示模式', [
        ['off', '关闭'],
        ['single', '单宠'],
        ['dual', '双宠'],
      ]),
      mascotSelect('primary', '主桌宠', mascotChoices),
      mascotSelect('secondary', '副桌宠', mascotChoices),
      toggle(
        '点击互动与水平拖拽',
        (config) => config.mascot.interactive,
        (interactive) => ({ mascot: { interactive } }),
      ),
      mascotDock,
    );

    dialog.append(header, body, status);
    dialog.addEventListener(
      'cancel',
      (event) => {
        event.preventDefault();
        closeDialog();
      },
      { signal },
    );
    wrap.append(dialog);
    root.append(style, wrap);
    selectPage('general');
    (doc.body ?? doc.documentElement).appendChild(host);
    if (nativeModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    closeButton.focus();

    return {
      update({ config, assets, quota }: RendererState) {
        for (const sync of updateConfig) sync(config);
        dictionary.update(assets.customI18n);
        css.update(assets.customCss);
        if (quota && quota !== observedQuota) {
          observedQuota = quota;
          renderQuota(quota);
        }
      },
      trapTab(event: KeyboardEvent) {
        if (nativeModal) return;
        const controls = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not(:disabled), select:not(:disabled), input:not(:disabled)',
          ),
        ).filter((control) => !control.closest('[hidden]'));
        const first = controls[0];
        const last = controls.at(-1);
        const current = shadow?.activeElement ?? doc.activeElement;
        const next = event.shiftKey
          ? current === first || !dialog.contains(current)
            ? last
            : undefined
          : current === last || !dialog.contains(current)
            ? first
            : undefined;
        if (next) {
          event.preventDefault();
          next.focus();
        }
      },
      close(restoreFocus: boolean) {
        events.abort();
        if (nativeModal && dialog.open) dialog.close();
        host.remove();
        if (restoreFocus) {
          const target = focused?.isConnected ? (focused as HTMLElement) : trigger;
          target?.focus?.();
        }
      },
    };
  }

  function closeDialog() {
    view?.close(true);
    view = undefined;
    trigger?.setAttribute('aria-expanded', 'false');
  }

  return {
    mount(initial, context) {
      state = initial;
      if (mountEvents || !doc.documentElement || typeof doc.addEventListener !== 'function') return;
      mountEvents = new AbortController();
      const { signal } = mountEvents;
      const isMac = /Mac/i.test(doc.defaultView?.navigator.platform ?? '');
      trigger = button('⚙');
      trigger.setAttribute('data-aether-ui', 'settings-trigger');
      trigger.setAttribute('aria-label', 'Aether 设置');
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.title = isMac ? 'Aether 设置 (⌘⇧,)' : 'Aether 设置 (Ctrl+Shift+,)';

      function toggleDialog() {
        if (view) closeDialog();
        else {
          view = openDialog(context);
          view.update(state);
          trigger?.setAttribute('aria-expanded', 'true');
        }
      }

      trigger.addEventListener('click', toggleDialog, { signal });
      doc.addEventListener(
        'keydown',
        (event) => {
          const modifier = isMac
            ? event.metaKey && !event.ctrlKey
            : event.ctrlKey && !event.metaKey;
          const shortcut =
            modifier &&
            event.shiftKey &&
            !event.altKey &&
            (event.code === 'Comma' || event.key === ',');
          if (shortcut || (view && event.key === 'Escape')) {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') closeDialog();
            else if (!event.repeat) toggleDialog();
          } else if (event.key === 'Tab') view?.trapTab(event);
        },
        { capture: true, signal },
      );

      placeTrigger();
      const Observer = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
      if (Observer) {
        observer = new Observer(placeTrigger);
        observer.observe(doc, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-testid', 'class', 'role', 'aria-label'],
        });
      }
    },
    update(next) {
      state = next;
      view?.update(next);
    },
    unmount() {
      mountEvents?.abort();
      mountEvents = undefined;
      observer?.disconnect();
      observer = undefined;
      view?.close(false);
      view = undefined;
      trigger?.remove();
      trigger = undefined;
      anchor = undefined;
    },
  };
}
