import { DRAFTS_CLEAR_EVENT } from './draft-writer.ts';
import { UNKNOWN_HOST_VERSION, type HostVersionInfo } from '../shared/compat.ts';
import { REASONING_EFFORTS, SUBAGENT_PERMISSIONS } from '../shared/subagents.ts';
import { createSubagentSettings } from './subagent-settings.ts';
import type { AetherConfig, MascotId } from '../shared/config.ts';
import type { MascotPackManifest, MascotPacksSnapshot } from '../shared/mascot-pack.ts';
import { MASCOT_LABELS } from '../shared/mascot-sprites.ts';
import {
  VERSION,
  type Asset,
  type ConfigPatch,
  type LauncherStatus,
  type RuntimeStatus,
  type UpdaterStatus,
} from '../shared/protocol.ts';
import {
  DEFAULT_QUOTA_COLORS,
  DEFAULT_QUOTA_THRESHOLDS,
  formatPercent,
  normalizeHexColor,
  type QuotaColors,
  type QuotaSnapshot,
  type QuotaThresholds,
} from '../shared/telemetry.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';
import { createSettingsMascotPreview } from './settings-mascot-preview.ts';
import { resetMascotPositions } from './mascot-position.ts';
import { collectUiDiagnostics } from './file-context-menu.ts';
import { createSettingsPreviews } from './settings-previews.ts';
import { USER_BUBBLE_PRESETS } from './style-engine.ts';
import { quotaThemeColors } from './telemetry-ui.ts';
import { findTitlebar, findTitlebarActions, visibleTitlebarButtons } from './selectors.ts';

import {
  attachTooltip,
  createAetherCrestSvg,
  createButton,
  createCheckbox,
  createCombobox,
  createFieldError,
  createInput,
  createPopConfirm,
  createProgressBar,
  createSegmented,
  createSelect,
  createSlider,
  createSwitch,
  createToastManager,
  ensureUiKitStyle,
  type ButtonOptions,
  type NoticeTone,
  type PopConfirmOptions,
  type UiOption,
} from './ui-kit.ts';

const pages = {
  general: [
    '常规与汉化',
    '管理全局开关、界面语言与本地词典。',
    'M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  ],
  fonts: [
    '字体与排版',
    '分别设置中英文字体与代码字体，调整聊天和侧栏密度。',
    'M4 7V4h16v3M9 20h6M12 4v16',
  ],
  css: ['自定义样式', '使用本地 custom.css 调整界面样式。', 'm16 18 5-6-5-6M8 6l-5 6 5 6'],
  telemetry: [
    '遥测与仪表盘',
    '选择聊天栏直显指标，查看配额状态。',
    'M3 3h7v9H3ZM14 3h7v5h-7ZM14 12h7v9h-7ZM3 16h7v5H3Z',
  ],
  workflow: [
    '工作流与分组',
    '管理项目分组、分支会话和原位消息编辑。',
    'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  ],
  effects: [
    '光影与波纹',
    '调整背景微光、字符波纹与工作状态流光。',
    'm11 3 2 5 5 2-5 2-2 5-2-5-5-2 5-2ZM18 16v5m-2.5-2.5h5',
  ],
  mascot: [
    '像素桌宠',
    '预览桌宠并设置输入框上方的互动方式。',
    'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0',
  ],
  subagents: [
    '外部子智能体',
    '配置 Codex CLI、Claude CLI 与 Direct-API 供应商。',
    'M7 7h10v10H7ZM10 10h4v4h-4ZM9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4',
  ],
  system: [
    '系统与启动',
    '查看运行状态，管理 macOS 启动器和默认设置。',
    'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 21h8m-4-3v3M7 9l2 2-2 2m5 0h4',
  ],
} as const;
type Page = keyof typeof pages;

const pageGroups = [
  { title: '界面与外观', pages: ['general', 'fonts', 'css'] },
  { title: '数据与工作流', pages: ['telemetry', 'workflow'] },
  { title: '动效与桌宠', pages: ['effects', 'mascot'] },
  { title: '扩展与系统', pages: ['subagents', 'system'] },
] as const satisfies readonly { title: string; pages: readonly Page[] }[];

function outlineIcon(doc: Document, pathData: string) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('data-aether-ui', '');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('data-aether-ui', '');
  path.setAttribute('d', pathData);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

const assetStatus: Record<Asset<unknown>['status'], string> = {
  ready: '已读取',
  missing: '文件尚未创建',
  invalid: '文件格式无效',
  tooLarge: '文件过大',
  unreadable: '无法读取',
  symlink: '符号链接，已禁止读取',
};

const dialogCss = `
.aether-settings-dialog {
  color-scheme: inherit;
  position: fixed;
  inset: 0;
  width: min(780px, 92vw);
  height: min(560px, 86vh);
  max-width: none;
  max-height: none;
  margin: auto;
  padding: 0;
  overflow: visible;
  border: 1px solid var(--aether-ui-border);
  border-radius: 18px;
  box-shadow: 0 24px 76px #0005;
  background: var(--aether-ui-bg);
  color: var(--aether-ui-fg);
  font: 400 13px/1.45 system-ui, sans-serif;
}
.aether-settings-layout {
  display: grid; grid-template-columns: 184px minmax(0, 1fr);
  height: 100%; overflow: hidden; border-radius: inherit;
}
.aether-settings-scrim { position: fixed; inset: 0; z-index: 10000; background: #10162066; }
.aether-settings-dialog :is(h1, h2, h3, p) { margin: 0; }
.aether-settings-dialog [hidden] { display: none; }
.aether-settings-rail {
  display: grid; grid-template-rows: auto minmax(0, 1fr); min-height: 0; padding: 12px 10px;
  border-inline-end: 1px solid var(--aether-ui-border);
  background: color-mix(in srgb, var(--aether-ui-bg) 92%, var(--aether-ui-muted));
  backdrop-filter: blur(16px);
}
.aether-settings-brand {
  display: flex; align-items: center; gap: 9px; padding: 3px 8px 12px; margin-bottom: 8px;
  border-bottom: 1px solid var(--aether-ui-border); font-weight: 650;
}
.aether-settings-brand-mark {
  display: grid; place-items: center; width: 30px; height: 30px; flex: none; border-radius: 8px;
  background: var(--aether-ui-card); border: 1px solid var(--aether-ui-border);
}
.aether-settings-version {
  display: block; color: var(--aether-ui-muted); font: 11px/1.35 ui-monospace, monospace;
}
.aether-settings-nav { overflow: auto; padding: 2px 3px 3px; }
.aether-settings-nav-group + .aether-settings-nav-group { margin-top: 8px; }
.aether-settings-nav .aether-settings-nav-title {
  padding: 3px 8px; font-size: 11px; font-weight: 600; color: var(--aether-ui-muted);
}
.aether-settings-nav .aether-button {
  display: flex; justify-content: flex-start; width: 100%; margin-block: 2px;
  text-align: start; color: var(--aether-ui-muted);
}
.aether-settings-nav svg { flex: none; }
.aether-settings-nav .aether-button[aria-current] {
  color: var(--aether-ui-fg);
  background: color-mix(in srgb, var(--aether-ui-fg) 7%, transparent); font-weight: 650;
}
.aether-settings-main { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-width: 0; min-height: 0; }
.aether-settings-header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 14px 20px 12px; border-bottom: 1px solid var(--aether-ui-border);
}
.aether-settings-header h1 { font-size: 16px; font-weight: 650; }
.aether-settings-header p { margin-top: 2px; font-size: 12px; }
.aether-settings-panels { min-height: 0; overflow: auto; padding: 16px 20px; }
.aether-settings-page, .aether-settings-provider-list { display: grid; gap: 12px; }
.aether-settings-group, .aether-settings-details {
  min-width: 0; border: 1px solid var(--aether-ui-border); border-radius: 12px;
  background: var(--aether-ui-card);
  box-shadow: 0 2px 6px light-dark(#16223e0a, #0002);
}
.aether-settings-details { display: grid; gap: 8px; padding: 12px 14px; }
.aether-settings-details[hidden] { display: none; }
.aether-settings-details .aether-settings-details {
  background: color-mix(in srgb, var(--aether-ui-card) 60%, var(--aether-ui-bg));
}
[data-aether-ui="update-notes"] { white-space: pre-wrap; overflow-wrap: anywhere; max-block-size: 9em; overflow: auto; }
[data-aether-ui="update-release-link"] { justify-self: start; color: var(--aether-ui-accent); }
.aether-settings-details h3 { font-size: 13px; font-weight: 650; overflow-wrap: anywhere; }
.aether-settings-inline { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.aether-settings-inline > :is(h3, .aether-button) { flex: none; white-space: nowrap; }
.aether-settings-inline > h3 + .aether-settings-meta { text-align: end; }
.aether-settings-mascot-format summary { cursor: pointer; font-weight: 650; }
.aether-settings-mascot-format pre {
  padding: 8px; overflow: auto; border-radius: 6px; background: var(--aether-ui-bg);
}
.aether-settings-caret-heading, .aether-settings-group-heading {
  padding: 10px 14px 0; font-size: 13px; font-weight: 650;
}
.aether-settings-row {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
  gap: 8px 14px; min-width: 0; padding: 10px 14px;
}
.aether-settings-row + .aether-settings-row { border-top: 1px solid var(--aether-ui-border); }
.aether-settings-details .aether-settings-row { padding-inline: 0; }
.aether-settings-row-info { flex: 1 0 125px; }
.aether-settings-row-info p { margin-top: 2px; font-size: 11.5px; }
.aether-settings-meta { color: var(--aether-ui-muted); overflow-wrap: anywhere; }
[data-aether-ui="subagent-worker-owner"][data-orphan] {
  color: var(--aether-ui-fg); font-weight: 650;
}
.aether-settings-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.aether-settings-actions > :is(.aether-input, .aether-combobox) { width: min(210px, 100%); }
.aether-settings-actions > .aether-select { width: min(190px, 100%); }
.aether-settings-actions > .aether-button { justify-self: start; }
.aether-settings-row .aether-segmented { flex-wrap: wrap; }
.aether-settings-color-swatch {
  inline-size: 16px; block-size: 16px; border-radius: 4px;
  border: 1px solid var(--aether-ui-border); background: var(--aether-ui-card);
}
.aether-settings-bubble-palette, .aether-settings-bubble-custom-controls {
  position: relative; display: flex; align-items: center; gap: 4px;
}
.aether-settings-bubble-custom-controls { gap: 8px; }
.aether-settings-bubble-custom-controls .aether-input { width: 108px; font-family: monospace; }
.aether-settings-bubble-palette input[type='color'] {
  position: absolute; inset-inline-end: 0; inset-block-end: 0;
  inline-size: 1px; block-size: 1px; opacity: 0; pointer-events: none;
}
.aether-settings-bubble-color.aether-button[data-size='icon'] {
  inline-size: 28px; block-size: 28px; min-height: 0; border-radius: 999px;
}
.aether-settings-bubble-color .aether-button-label { display: flex; }
.aether-settings-bubble-swatch {
  display: block; inline-size: 18px; block-size: 18px; border-radius: 50%;
  border: 1px solid var(--aether-ui-border);
}
.aether-settings-bubble-custom-controls .aether-settings-bubble-color,
.aether-settings-bubble-custom-controls .aether-settings-bubble-swatch { border-radius: 6px; }
.aether-settings-bubble-color.aether-button[aria-pressed='true'] {
  border-color: var(--aether-ui-accent);
  box-shadow: 0 0 0 1px var(--aether-ui-accent);
}
.aether-settings-bubble-color.aether-button:focus-visible { outline-offset: 3px; }
@media (forced-colors: active) {
  .aether-settings-bubble-swatch { forced-color-adjust: none; border-color: ButtonText; }
  .aether-settings-bubble-color.aether-button[aria-pressed='true'] { border: 2px solid Highlight; }
  .aether-settings-bubble-color.aether-button:focus-visible { outline-color: Highlight; }
}
.aether-settings-quota-color { position: relative; }
.aether-settings-quota-color input[type='color'] {
  position: absolute; inset-inline-start: 0; inset-block-end: 0;
  inline-size: 1px; block-size: 1px; opacity: 0; pointer-events: none;
}
[data-aether-ui='quota-palette-preview'] {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 8px;
  padding: 8px; border: 1px solid var(--aether-ui-border); border-radius: 8px;
  font: 11px/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
[data-aether-ui='quota-palette-preview'] > div { display: grid; gap: 4px; }
[data-aether-ui='quota-palette-preview'] strong { font-weight: 600; color: var(--quota-fill); }
[data-aether-ui='quota-palette-preview'] .aether-progress-fill { background: var(--quota-fill); }
[data-aether-ui='default-target-error'] { flex-basis: 100%; }
.aether-settings-status {
  min-height: 34px; padding: 8px 20px; border-top: 1px solid var(--aether-ui-border);
  background: color-mix(in srgb, var(--aether-ui-bg) 95%, var(--aether-ui-muted));
  color: var(--aether-ui-muted); font-size: 11.5px; overflow-wrap: anywhere;
}
.aether-settings-status[data-tone="error"] { color: var(--aether-ui-danger); }
.aether-settings-status[data-tone="warning"] { color: var(--aether-ui-warning); }
@media (max-width: 560px) {
  .aether-settings-layout { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
  .aether-settings-rail { grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto;
    border-inline-end: 0; border-bottom: 1px solid var(--aether-ui-border); padding: 6px; }
  .aether-settings-brand { margin: 0; padding: 4px; border: 0; }
  .aether-settings-brand-mark { display: none; }
  .aether-settings-nav { display: flex; align-items: center; gap: 8px; white-space: nowrap; }
  .aether-settings-nav-group { display: flex; align-items: center; }
  .aether-settings-nav-group + .aether-settings-nav-group { margin-top: 0; }
  .aether-settings-nav .aether-settings-nav-title { display: none; }
  .aether-settings-header, .aether-settings-panels, .aether-settings-status { padding-inline: 12px; }
}
`;

const triggerCss = `
[data-aether-ui="settings-trigger"].aether-button {
  --crest-fg: var(--foreground, CanvasText);
  --crest-accent: light-dark(#6482f6, #9ab7ff);
  box-sizing: border-box; display: inline-grid; place-items: center; position: relative;
  width: 30px; height: 28px; min-block-size: 28px;
  padding: 0; border: 1px solid transparent; border-radius: 8px; line-height: 1;
  background: transparent; color: var(--crest-fg); box-shadow: none; cursor: pointer;
  -webkit-app-region: no-drag;
  transition: color 160ms ease, background 160ms ease, box-shadow 160ms ease, transform 140ms ease;
}
[data-aether-ui="settings-trigger"][data-update-available]::after {
  content: ''; position: absolute; inset-block-start: 2px; inset-inline-end: 3px;
  width: 6px; height: 6px; border-radius: 50%; pointer-events: none;
  background: light-dark(#cc3d50, #f58a96);
}
@media (forced-colors: active) {
  [data-aether-ui="settings-trigger"][data-update-available]::after {
    forced-color-adjust: none; background: Highlight;
  }
}
[data-aether-ui="settings-trigger"] .aether-button-label { display: flex; }
[data-aether-ui="settings-trigger"] .aether-spinner[hidden] { display: none; }
[data-aether-ui="settings-trigger"] .aether-crest-core {
  transform-box: fill-box; transform-origin: center; transition: transform 200ms ease;
}
[data-aether-ui="settings-trigger"].aether-button:enabled:hover {
  background: color-mix(in srgb, var(--crest-fg) 8%, transparent);
}
[data-aether-ui="settings-trigger"]:enabled:hover .aether-crest-core { transform: translateY(-1px); }
[data-aether-ui="settings-trigger"]:enabled:active { transform: scale(.94); }
[data-aether-ui="settings-trigger"].aether-button[aria-expanded="true"]:enabled {
  background: color-mix(in srgb, var(--crest-fg) 9%, transparent);
  border-color: color-mix(in srgb, var(--crest-fg) 16%, transparent);
  box-shadow: none;
}
[data-aether-ui="settings-trigger"]:focus-visible { outline: 2px solid var(--crest-accent); outline-offset: 2px; }
[data-aether-ui="settings-trigger"]:disabled { opacity: .48; cursor: not-allowed; }
@media (prefers-reduced-motion: reduce) {
  [data-aether-ui="settings-trigger"].aether-button, [data-aether-ui="settings-trigger"] .aether-crest-core {
    transition: none;
  }
  [data-aether-ui="settings-trigger"]:enabled:active,
  [data-aether-ui="settings-trigger"]:enabled:hover .aether-crest-core { transform: none; }
}
`;

export function createSettingsModal(doc: Document): RendererModule {
  let state: RendererState;
  let mountEvents: AbortController | undefined;
  let observer: MutationObserver | undefined;
  let trigger: HTMLButtonElement | undefined;
  let triggerTooltip: ReturnType<typeof attachTooltip> | undefined;
  let triggerStyle: HTMLStyleElement | undefined;
  let anchor: { element: Element; priority: number } | undefined;
  let view: ReturnType<typeof openDialog> | undefined;
  let updaterStatus: UpdaterStatus | undefined;
  let updaterRevision = 0;

  function updateUpdater(next: UpdaterStatus, showCheckResult = true) {
    updaterStatus = next;
    updaterRevision++;
    const available = next.available !== null && next.phase !== 'restarting';
    if (trigger && trigger.hasAttribute('data-update-available') !== available) {
      if (available) trigger.setAttribute('data-update-available', '');
      else trigger.removeAttribute('data-update-available');
      trigger.setAttribute('aria-label', available ? 'Aether 设置，有新版本' : 'Aether 设置');
    }
    view?.renderUpdater(showCheckResult);
  }

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
    const node = doc.createElement(tag);
    node.setAttribute('data-aether-ui', '');
    if (text) node.textContent = text;
    if (className) node.className = className;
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
      anchor?.element !== candidate ||
      anchor.priority !== priority ||
      trigger.parentNode !== candidate
    ) {
      if (trigger.parentNode !== candidate) {
        if (priority === 2) candidate.prepend(trigger);
        else candidate.appendChild(trigger);
      }
      trigger.style.cssText =
        priority === 0
          ? 'position:fixed;inset-block-start:8px;z-index:9999;'
          : priority === 2
            ? 'flex:none;'
            : 'margin-inline-start:auto;flex:none;';
      anchor = { element: candidate, priority };
    }

    if (priority === 0) {
      const viewportWidth = doc.defaultView?.innerWidth ?? 0;
      let inset = 12;
      for (const { rect } of visibleTitlebarButtons(
        doc,
        (rect, width) =>
          rect.top < 56 && rect.bottom > 0 && rect.right > width - 360 && rect.width > 0,
      )) {
        inset = Math.max(inset, Math.ceil(viewportWidth - rect.left + 8));
      }
      trigger.style.insetInlineEnd = `${inset}px`;
    }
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
    ensureUiKitStyle(doc, shadow);
    const previews = createSettingsPreviews(doc, root, state.config, signal);
    const style = element('style', dialogCss);
    style.setAttribute('data-aether-ui', 'settings-dialog-style');
    const dialog = element('dialog', '', 'aether-ui aether-settings-dialog');
    const layout = element('div', '', 'aether-settings-layout');
    const wrap = element('div', '', 'aether-settings-scrim');
    const toasts = createToastManager(doc);
    let confirmation: ReturnType<typeof createPopConfirm> | undefined;
    const savedHint = '更改会自动保存';
    const status = element('p', savedHint, 'aether-settings-status');
    status.setAttribute('role', 'status');
    const header = element('header', '', 'aether-settings-header');
    const heading = element('h1');
    const description = element('p', '', 'aether-settings-meta');
    heading.id = 'aether-settings-heading';
    description.id = 'aether-settings-description';
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.setAttribute('aria-describedby', description.id);
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('role', 'dialog');

    function confirmAction(options: Omit<PopConfirmOptions, 'container'>) {
      if (signal.aborted) return;
      confirmation?.close();
      confirmation = createPopConfirm(doc, { ...options, container: dialog });
      return confirmation;
    }

    function action(
      label: string,
      onClick: () => void,
      variant: ButtonOptions['variant'] = 'secondary',
    ) {
      return createButton(doc, { label, onClick, variant, signal });
    }

    function asyncAction(
      label: string,
      run: () => Promise<void>,
      variant?: ButtonOptions['variant'],
    ) {
      const button = action(
        label,
        async () => {
          button.setLoading(true);
          try {
            await run();
          } finally {
            button.setLoading(false);
          }
        },
        variant,
      );
      return button.element;
    }

    function report(message: string, tone?: NoticeTone) {
      if (signal.aborted) return;
      status.setAttribute('role', tone === 'error' ? 'alert' : 'status');
      if (tone) status.setAttribute('data-tone', tone);
      else status.removeAttribute('data-tone');
      status.textContent = message || savedHint;
      if (tone === 'success' || tone === 'info') toasts.show({ message, tone, key: message });
    }

    const closeButton = createButton(doc, {
      ariaLabel: '关闭设置',
      variant: 'ghost',
      size: 'icon',
      icon: outlineIcon(doc, 'M18 6 6 18M6 6l12 12'),
      onClick: closeDialog,
      signal,
    }).element;
    const title = element('div');
    title.append(heading, description);
    header.append(title, closeButton);

    const rail = element('aside', '', 'aether-settings-rail');
    const brand = element('div', '', 'aether-settings-brand');
    const brandMark = element('span', '', 'aether-settings-brand-mark');
    brandMark.append(createAetherCrestSvg(doc, { size: 19, gradient: true }));
    const brandName = element('div', 'Aether');
    brandName.append(element('span', `v${VERSION}`, 'aether-settings-version'));
    brand.append(brandMark, brandName);
    const nav = element('nav', '', 'aether-settings-nav');
    nav.setAttribute('aria-label', '设置分类');
    rail.append(brand, nav);

    const panels = element('div', '', 'aether-settings-panels');
    const main = element('div', '', 'aether-settings-main');
    main.append(header, panels, status);

    const sections = new Map<Page, { panel: HTMLElement; tab: HTMLButtonElement }>();
    const updateConfig: ((config: AetherConfig) => void)[] = [];
    const fontControls: ReturnType<typeof createCombobox>[] = [];
    let fontsLoaded = false;
    let systemLoaded = false;
    let quotaLoaded = false;
    let quotaRequest = 0;
    let activePage: Page = 'general';

    function selectPage(page: Page) {
      confirmation?.close();
      activePage = page;
      const [title, subtitle] = pages[page];
      heading.textContent = title;
      description.textContent = subtitle;
      panels.scrollTop = 0;
      if (page !== 'subagents') subagentSettings.clearSecret();
      for (const [name, { panel, tab }] of sections) {
        panel.hidden = name !== page;
        if (name === page) tab.setAttribute('aria-current', 'true');
        else tab.removeAttribute('aria-current');
      }
      previews.setEffectsVisible(page === 'effects');
      if (page === 'fonts' && !fontsLoaded) {
        fontsLoaded = true;
        void listFonts()
          .then((fonts) => {
            if (signal.aborted) return;
            const options = fonts.map(({ family, label }) => ({ value: family, label }));
            for (const control of fontControls) control.setOptions(options);
          })
          .catch(() => {
            fontsLoaded = false;
            report('无法读取系统字体，可直接输入字体名称。', 'warning');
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
      if (page === 'subagents') subagentSettings.load();
      renderMascotPreview();
      if (page === 'system') {
        renderCompatibility();
        renderUpdater();
      }
      if (page === 'system' && !systemLoaded) {
        systemLoaded = true;
        void bridge
          .call('runtime:status')
          .then(renderRuntime)
          .catch(() => {
            if (!signal.aborted) {
              runtimeText.textContent = '无法读取运行状态';
              systemLoaded = false;
            }
          });
        void bridge
          .call('launcher:status')
          .then(renderLauncher)
          .catch(() => {
            if (!signal.aborted) launcherText.textContent = '无法读取启动器状态';
          });
      }
    }

    for (const group of pageGroups) {
      const groupNode = element('div', '', 'aether-settings-nav-group');
      groupNode.append(element('h2', group.title, 'aether-settings-nav-title'));
      for (const name of group.pages) {
        const [title, , path] = pages[name];
        const panel = element('section', '', 'aether-settings-page');
        panel.id = `aether-settings-${name}`;
        const { element: tab } = createButton(doc, {
          label: title,
          icon: outlineIcon(doc, path),
          variant: 'ghost',
          size: 'sm',
          signal,
          onClick: () => selectPage(name),
        });
        tab.setAttribute('aria-controls', panel.id);
        panels.append(panel);
        groupNode.append(tab);
        sections.set(name, { panel, tab });
      }
      nav.append(groupNode);
    }

    function group(...children: HTMLElement[]) {
      const card = element('div', '', 'aether-settings-group');
      card.append(...children);
      return card;
    }

    function row(
      label: string,
      control: HTMLElement,
      options?: { leading?: HTMLElement; trailing?: HTMLElement; hint?: string },
    ) {
      const info = element('div', '', 'aether-settings-row-info');
      info.append(element('span', label));
      if (options?.hint) info.append(element('p', options.hint, 'aether-settings-meta'));
      const line = element('div', '', 'aether-settings-row');
      const controls = element('div', '', 'aether-settings-actions');
      if (options?.leading) controls.append(options.leading);
      controls.append(control);
      if (options?.trailing) controls.append(options.trailing);
      line.append(info, controls);
      return line;
    }

    function bind<T>(
      readConfig: (config: AetherConfig) => T,
      readInput: () => T | undefined,
      writeInput: (value: T) => void,
      patch: (value: T) => ConfigPatch,
      reportError = (message: string) => report(message, 'error'),
    ) {
      let rendered = readConfig(state.config);
      let request = 0;
      function render(value: T) {
        writeInput(value);
        previews.update(patch(value));
      }
      render(rendered);
      updateConfig.push((config) => {
        const value = readConfig(config);
        if (rendered !== value) {
          rendered = value;
          render(value);
        }
      });

      function save(value: T) {
        const id = ++request;
        const before = state.config;
        report('');
        const change = patch(value);
        previews.update(change);
        void bridge
          .call('config:patch', change)
          .then((config) => {
            if (
              !signal.aborted &&
              id === request &&
              state.config === before &&
              readInput() === value
            ) {
              rendered = readConfig(config);
              render(rendered);
            }
          })
          .catch(() => {
            if (!signal.aborted && id === request) {
              if (readInput() === value) render(readConfig(state.config));
              reportError('无法保存设置。');
            }
          });
      }

      return save;
    }

    function setting<T>(
      label: string,
      read: (config: AetherConfig) => T,
      patch: (value: T) => ConfigPatch,
      create: (options: {
        ariaLabel: string;
        signal: AbortSignal;
        value: T;
        onChange: (value: T) => void;
      }) => { element: HTMLElement; getValue: () => T | undefined; setValue: (value: T) => void },
      rowOptions?: Parameters<typeof row>[2],
    ) {
      const control = create({
        ariaLabel: label,
        signal,
        value: read(state.config),
        onChange(value) {
          save(value);
        },
      });
      const save = bind(read, control.getValue, control.setValue, patch);
      return row(label, control.element, rowOptions);
    }

    function toggle(
      label: string,
      read: (config: AetherConfig) => boolean,
      patch: (value: boolean) => ConfigPatch,
      rowOptions?: Parameters<typeof row>[2],
    ) {
      return setting(label, read, patch, (options) => createSwitch(doc, options), rowOptions);
    }

    function segmented<T extends string>(
      label: string,
      read: (config: AetherConfig) => T,
      patch: (value: T) => ConfigPatch,
      choices: readonly UiOption<T>[],
      hint?: string,
    ) {
      return setting(
        label,
        read,
        patch,
        (options) => createSegmented(doc, { ...options, options: choices }),
        hint ? { hint } : undefined,
      );
    }

    function select<T extends string>(
      label: string,
      read: (config: AetherConfig) => T,
      patch: (value: T) => ConfigPatch,
      choices: readonly UiOption<T>[],
    ) {
      return setting(label, read, patch, (options) =>
        createSelect(doc, { ...options, options: choices }),
      );
    }

    function range(
      label: string,
      read: (config: AetherConfig) => number,
      patch: (value: number) => ConfigPatch,
      min: number,
      max: number,
      step: number,
      format: (value: number) => string,
      onInput?: (value: number) => void,
    ) {
      const control = createSlider(doc, {
        min,
        max,
        step,
        formatValue: format,
        ...(onInput ? { onChange: onInput } : {}),
        ariaLabel: label,
        signal,
      });
      const save = bind(read, control.getValue, control.setValue, patch);
      const input = control.element.querySelector('input');
      input?.addEventListener(
        'change',
        () => {
          control.setValue(Number(input.value));
          save(control.getValue());
        },
        { signal },
      );
      return row(label, control.element);
    }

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
          asyncAction(
            label,
            async () => {
              report('');
              try {
                await bridge.call('assets:open', { target, action: kind });
                if (!signal.aborted) await refreshAssets();
              } catch {
                report(kind === 'open' ? '无法打开文件。' : '无法在 Finder 中显示文件。', 'error');
              }
            },
            kind === 'reveal' ? 'ghost' : 'secondary',
          ),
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
      group(
        toggle(
          '启用 Aether',
          (config) => config.enabled,
          (enabled) => ({ enabled }),
        ),
        segmented(
          '界面语言',
          (config) => config.locale,
          (locale) => ({ locale }),
          [
            { value: 'zh-CN', label: '简体中文' },
            { value: 'native', label: '宿主原生' },
          ],
        ),
        toggle(
          '热重载本地词典',
          (config) => config.customI18nHotReload,
          (customI18nHotReload) => ({ customI18nHotReload }),
        ),
      ),
      dictionary.group,
    );

    function bubbleColorRows() {
      type Preset = AetherConfig['userBubblePreset'];
      const label = '自定义气泡颜色';
      const palette = element('div', '', 'aether-settings-bubble-palette');
      palette.setAttribute('data-aether-ui', 'bubble-color-palette');
      palette.setAttribute('role', 'group');
      palette.setAttribute('aria-label', '用户气泡配色');
      const picker = element('input');
      picker.setAttribute('data-aether-ui', 'bubble-color-picker');
      picker.setAttribute('type', 'color');
      picker.setAttribute('aria-label', '自定义取色');
      picker.tabIndex = -1;

      function colorButton(label: string, background: string, onClick: () => void) {
        const swatch = element('span', '', 'aether-settings-bubble-swatch');
        swatch.style.background = background;
        swatch.setAttribute('aria-hidden', 'true');
        const { element: button } = createButton(doc, {
          ariaLabel: label,
          icon: swatch,
          variant: 'ghost',
          size: 'icon',
          onClick,
          signal,
        });
        button.className += ' aether-settings-bubble-color';
        const tooltip = attachTooltip(doc, button, { text: label, container: dialog });
        signal.addEventListener('abort', () => tooltip.destroy(), { once: true });
        return { button, swatch };
      }

      const error = createFieldError(doc);
      error.element.id = `${heading.id}-bubble-color-error`;
      error.element.setAttribute('data-aether-ui', 'bubble-color-error');
      const { button: swatchButton, swatch } = colorButton('选择自定义气泡颜色', '', () =>
        picker.click(),
      );
      swatch.setAttribute('data-aether-ui', 'bubble-color-preview');
      const input = createInput(doc, {
        ariaLabel: label,
        placeholder: '#RRGGBB',
        signal,
        onChange(value) {
          const color = normalizeHexColor(value);
          showError(!color);
          if (color) {
            syncSwatch(color);
            saveColor(color);
          }
        },
      });
      input.element.setAttribute('aria-describedby', error.element.id);

      function showError(invalid: boolean) {
        error.setMessage(invalid ? '请输入 #RRGGBB 格式的颜色。' : '');
        if (invalid) input.element.setAttribute('aria-invalid', 'true');
        else input.element.removeAttribute('aria-invalid');
      }

      function syncSwatch(color: string) {
        picker.value = color;
        swatch.style.background = color;
      }

      function renderColor(color: string) {
        input.setValue(color);
        syncSwatch(color);
        showError(false);
      }

      const saveColor = bind(
        (config) => config.userBubbleColor,
        () => normalizeHexColor(input.getValue()),
        renderColor,
        (userBubbleColor) => ({ userBubbleColor }),
      );
      picker.addEventListener(
        'input',
        () => {
          renderColor(picker.value);
          previews.update({ userBubbleColor: picker.value });
        },
        { signal },
      );
      picker.addEventListener(
        'change',
        () => {
          renderColor(picker.value);
          saveColor(picker.value);
        },
        { signal },
      );

      const customControls = element('div', '', 'aether-settings-bubble-custom-controls');
      customControls.append(swatchButton, input.element);
      const custom = row(label, customControls);
      custom.firstElementChild?.append(error.element);
      custom.setAttribute('data-aether-ui', 'bubble-custom-color');

      const options = [
        ['accent', '主题强调色'],
        ['slate', '石板灰'],
        ['ocean', '蔚蓝'],
        ['sage', '鼠尾草'],
        ['sand', '暖沙'],
        ['plum', '梅紫'],
        ['custom', '自定义取色'],
      ] as const;
      const buttons = options.map(([preset, label]) => {
        const background =
          preset === 'custom'
            ? 'conic-gradient(#e67b92, #d6af64, #75b88c, #6ca7d1, #a789ce, #e67b92)'
            : USER_BUBBLE_PRESETS[preset];
        const { button } = colorButton(label, background, () => {
          if (selected !== preset) {
            renderPreset(preset);
            savePreset(preset);
          }
          if (preset === 'custom') picker.click();
        });
        palette.append(button);
        return { preset, button };
      });
      palette.append(picker);

      let selected: Preset;
      function renderPreset(preset: Preset) {
        selected = preset;
        for (const { button, preset: option } of buttons)
          button.setAttribute('aria-pressed', String(preset === option));
        custom.hidden = preset !== 'custom';
        input.setDisabled(custom.hidden);
      }

      const savePreset = bind(
        (config) => config.userBubblePreset,
        () => selected,
        renderPreset,
        (userBubblePreset) => ({ userBubblePreset }),
      );
      return [row('用户气泡配色', palette), custom];
    }

    const fontPanel = sections.get('fonts')?.panel;
    const fontRows = [
      ['latin', '英文字体'],
      ['cjk', '中文字体'],
      ['code', '代码字体'],
    ] as const;
    fontPanel?.append(
      group(
        ...fontRows.map(([key, label]) => {
          let edit = 0;
          const control = createCombobox(doc, {
            ariaLabel: label,
            clearLabel: `清除${label}`,
            placeholder: '搜索或输入字体名称',
            options: [],
            signal,
            onChange(value) {
              const revision = ++edit;
              // Native input events filter suggestions immediately. Choices and clear commit directly.
              setTimeout(() => {
                if (!signal.aborted && revision === edit) save(value.trim());
              }, 0);
            },
          });
          const input = control.element.querySelector('input');
          const save = bind(
            (config) => config.fonts[key],
            () => (input?.value ?? control.getValue()).trim(),
            control.setValue,
            (value) => ({ fonts: { [key]: value } }),
          );
          input?.addEventListener(
            'input',
            () => {
              ++edit;
            },
            { signal },
          );
          input?.addEventListener(
            'change',
            () => {
              ++edit;
              const value = input.value.trim();
              control.setValue(value);
              save(value);
            },
            { signal },
          );
          fontControls.push(control);
          return row(label, control.element);
        }),
        toggle(
          '代码字体连字',
          (config) => config.fonts.codeLigatures,
          (codeLigatures) => ({ fonts: { codeLigatures } }),
        ),
      ),
      group(
        toggle(
          '紧凑聊天排版',
          (config) => config.compactChat,
          (compactChat) => ({ compactChat }),
        ),
        toggle(
          '紧凑左侧边栏',
          (config) => config.compactSidebar,
          (compactSidebar) => ({ compactSidebar }),
        ),
        toggle(
          '用户消息气泡着色',
          (config) => config.userBubbleTint,
          (userBubbleTint) => ({ userBubbleTint }),
        ),
        ...bubbleColorRows(),
        range(
          '气泡着色强度',
          (config) => config.userBubbleStrength,
          (userBubbleStrength) => ({ userBubbleStrength }),
          10,
          60,
          1,
          (value) => `${value}%`,
          (userBubbleStrength) => previews.update({ userBubbleStrength }),
        ),
        previews.bubble,
      ),
      group(
        element('h3', '对话阅读体验', 'aether-settings-group-heading'),
        toggle(
          '长代码块吸顶折叠',
          (config) => config.reading.codeBlockCollapse,
          (codeBlockCollapse) => ({ reading: { codeBlockCollapse } }),
        ),
        range(
          '代码块折叠阈值',
          (config) => config.reading.codeBlockCollapseLines,
          (codeBlockCollapseLines) => ({ reading: { codeBlockCollapseLines } }),
          15,
          80,
          1,
          (value) => `${value} 行`,
        ),
        toggle(
          '行内 Diff 视觉降噪',
          (config) => config.reading.inlineDiffDenoise,
          (inlineDiffDenoise) => ({ reading: { inlineDiffDenoise } }),
        ),
        toggle(
          '多行用户消息展开',
          (config) => config.reading.userMessageExpand,
          (userMessageExpand) => ({ reading: { userMessageExpand } }),
        ),
        range(
          '用户消息预览行数',
          (config) => config.reading.userMessagePreviewLines,
          (userMessagePreviewLines) => ({ reading: { userMessagePreviewLines } }),
          6,
          24,
          1,
          (value) => `${value} 行`,
        ),
      ),
    );

    const css = fileDetails('custom.css', 'customCss');
    sections.get('css')?.panel.append(
      group(
        toggle(
          '启用自定义样式',
          (config) => config.customCssEnabled,
          (customCssEnabled) => ({ customCssEnabled }),
        ),
      ),
      css.group,
    );

    const telemetryPanel = sections.get('telemetry')?.panel;
    const telemetryToggle = (
      key:
        | 'enabled'
        | 'showTurnFooter'
        | 'showTurnAnomalyBadges'
        | 'showTurnTiming'
        | 'showQuota5h'
        | 'showQuotaWeekly'
        | 'showSpeed'
        | 'showCacheHit'
        | 'showContext',
      label: string,
    ) =>
      toggle(
        label,
        (config) => config.telemetry[key],
        (value) => ({ telemetry: { [key]: value } }),
      );
    telemetryPanel?.append(
      group(
        telemetryToggle('enabled', '启用遥测'),
        telemetryToggle('showTurnFooter', '显示每轮回复指标'),
        telemetryToggle('showTurnAnomalyBadges', '掉缓存与压缩标记'),
        telemetryToggle('showTurnTiming', '回复顶部工具明细'),
      ),
      group(
        telemetryToggle('showQuota5h', '5 小时配额'),
        telemetryToggle('showQuotaWeekly', '一周配额'),
        telemetryToggle('showSpeed', 'Token 速率'),
        telemetryToggle('showCacheHit', '缓存命中率'),
        telemetryToggle('showContext', '上下文窗口占用'),
      ),
      group(
        segmented(
          'Token 计数单位',
          (config) => config.telemetry.tokenUnit,
          (tokenUnit) => ({ telemetry: { tokenUnit } }),
          [
            { value: 'compact', label: 'K / M / B' },
            { value: 'zh', label: '万 / 亿' },
          ],
        ),
        segmented(
          '聊天栏指标配色',
          (config) => config.telemetry.indicatorTone,
          (indicatorTone) => ({ telemetry: { indicatorTone } }),
          [
            { value: 'semantic', label: '语义彩色' },
            { value: 'muted', label: '静谧灰' },
          ],
        ),
      ),
    );

    const footerFields = element('div', '', 'aether-settings-details');
    footerFields.setAttribute('data-aether-ui', 'telemetry-footer-options');
    const footerChips = element('div', '', 'aether-settings-actions');
    footerChips.setAttribute('role', 'group');
    footerChips.setAttribute('aria-label', '每轮底栏展示字段');
    footerFields.append(element('h3', '每轮底栏展示字段'), footerChips);
    for (const [key, label] of [
      ['tokens', 'Token 总量'],
      ['cacheHit', '缓存命中率'],
      ['duration', '耗时'],
      ['model', '实际模型'],
      ['subagent', '子智能体消耗'],
    ] as const) {
      const read = (config: AetherConfig) => config.telemetry.turnFooterFields[key];
      const chip = createCheckbox(doc, {
        ariaLabel: label,
        label,
        signal,
        variant: 'chip',
        onChange: (value) => save(value),
      });
      const save = bind(read, chip.getValue, chip.setValue, (value) => ({
        telemetry: { turnFooterFields: { [key]: value } },
      }));
      footerChips.append(chip.element);
    }
    telemetryPanel?.append(footerFields, quotaAppearanceCard());

    function quotaAppearanceCard() {
      const card = element('div', '', 'aether-settings-details');
      card.setAttribute('data-aether-ui', 'telemetry-quota-appearance');
      const error = createFieldError(doc);
      error.element.id = `${dialog.id}-quota-appearance-error`;
      const heading = element('h3', '剩余额度阈值与色阶');
      const actions = element('div', '', 'aether-settings-actions');
      let rendered = state.config.telemetry;
      let saving = false;
      const thresholds = [
        ['healthy', '健康'],
        ['warning', '预警'],
        ['critical', '告急'],
      ] as const;
      const colors = [
        ['healthy', '健康'],
        ['normal', '正常'],
        ['warning', '预警'],
        ['critical', '告急'],
      ] as const;
      const preview = element('div');
      preview.setAttribute('data-aether-ui', 'quota-palette-preview');
      preview.setAttribute('role', 'group');
      preview.setAttribute('aria-label', '配额色阶预览');
      const limits = thresholds.map(([key, label]) => {
        const input = createInput(doc, {
          ariaLabel: `${label}阈值（%）`,
          value: String(rendered.quotaThresholds[key]),
          signal,
          onChange: () => renderPreview(),
        });
        input.element.setAttribute('inputmode', 'numeric');
        input.element.setAttribute('aria-describedby', error.element.id);
        card.append(row(`${label}阈值（%）`, input.element));
        return { key, label, input };
      });
      const palette = colors.map(([key, label]) => {
        const controls = element('div', '', 'aether-settings-actions aether-settings-quota-color');
        const swatch = element('span', '', 'aether-settings-color-swatch');
        swatch.setAttribute('data-aether-ui', 'quota-color-preview');
        swatch.setAttribute('aria-hidden', 'true');
        const picker = element('input');
        picker.type = 'color';
        picker.tabIndex = -1;
        picker.setAttribute('aria-hidden', 'true');
        picker.setAttribute('data-aether-ui', 'quota-color-picker');
        const themeLabel = element('span', '默认主题色', 'aether-settings-meta');
        const input = createInput(doc, {
          ariaLabel: `${label}颜色`,
          placeholder: '跟随主题',
          value: rendered.quotaColors[key],
          signal,
          onChange: () => renderPreview(),
        });
        const choose = createButton(doc, {
          ariaLabel: `选择${label}颜色`,
          icon: swatch,
          variant: 'ghost',
          size: 'icon',
          signal,
          onClick() {
            if (picker.showPicker) picker.showPicker();
            else picker.click();
          },
        });
        const clear = createButton(doc, {
          ariaLabel: `清空${label}颜色，恢复默认主题色`,
          label: '×',
          variant: 'ghost',
          size: 'icon',
          signal,
          onClick: () => setColor(''),
        });
        function setColor(value: string) {
          input.setValue(value);
          renderPreview();
        }
        picker.addEventListener('input', () => setColor(picker.value), { signal });
        picker.addEventListener('change', () => setColor(picker.value), { signal });
        input.element.setAttribute('aria-describedby', error.element.id);
        controls.append(choose.element, picker, clear.element, themeLabel);
        card.append(row(`${label}颜色`, input.element, { trailing: controls }));

        const sample = element('div');
        sample.setAttribute('data-tone', key);
        const range = element('span');
        const number = element('strong');
        const bar = createProgressBar(doc, { ariaLabel: `${label}剩余配额示例` });
        sample.append(range, number, bar.element);
        preview.append(sample);
        return {
          key,
          label,
          input,
          swatch,
          picker,
          choose,
          clear,
          themeLabel,
          sample,
          range,
          number,
          bar,
        };
      });
      card.prepend(heading);
      card.append(preview);

      function renderPreview() {
        const draft = { ...rendered.quotaThresholds };
        for (const { key, input } of limits) {
          const value = input.getValue().trim();
          draft[key] = /^\d{1,3}$/.test(value) ? Number(value) : NaN;
        }
        const { critical, warning, healthy } = draft;
        const valid = critical >= 0 && critical < warning && warning < healthy && healthy <= 100;
        const ranges = {
          healthy: [healthy, 100],
          normal: [warning, healthy - 1],
          warning: [critical + 1, warning - 1],
          critical: [0, critical],
        } as const;
        for (const {
          key,
          label,
          input,
          swatch,
          picker,
          clear,
          themeLabel,
          sample,
          range,
          number,
          bar,
        } of palette) {
          const value = input.getValue().trim();
          const color = normalizeHexColor(value);
          const fill = color || quotaThemeColors[key];
          swatch.style.background = fill;
          if (color) picker.value = color;
          else {
            const rgb = doc.defaultView
              ?.getComputedStyle?.(swatch)
              .backgroundColor?.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
            if (rgb)
              picker.value =
                '#' +
                rgb
                  .slice(1)
                  .map((part) => Number(part).toString(16).padStart(2, '0'))
                  .join('');
          }
          themeLabel.hidden = value !== '';
          clear.element.hidden = value === '';
          sample.style.setProperty('--quota-fill', fill);
          const [min, max] = ranges[key];
          const hasRange = valid && min <= max;
          const bounds = !valid
            ? '—'
            : !hasRange
              ? '无整数档位'
              : key === 'healthy'
                ? `≥${min}%`
                : key === 'critical'
                  ? `≤${max}%`
                  : min === max
                    ? `${min}%`
                    : `${min}–${max}%`;
          range.textContent = `${label} ${bounds}`;
          number.textContent = hasRange
            ? formatPercent((key === 'healthy' ? min : max) / 100)
            : '—';
          bar.setValue(hasRange ? (key === 'healthy' ? min : max) : 0);
          bar.element.hidden = !hasRange;
        }
      }
      renderPreview();

      function sync(next: AetherConfig['telemetry'], force = false) {
        for (const { key, input } of limits) {
          if (force || input.getValue() === String(rendered.quotaThresholds[key]))
            input.setValue(String(next.quotaThresholds[key]));
        }
        for (const { key, input } of palette) {
          if (force || input.getValue() === rendered.quotaColors[key])
            input.setValue(next.quotaColors[key]);
        }
        rendered = next;
        renderPreview();
      }
      updateConfig.push((config) => sync(config.telemetry));

      async function save(patch: NonNullable<ConfigPatch['telemetry']>) {
        if (saving) return;
        saving = true;
        const before = rendered;
        error.setMessage();
        apply.setLoading(true);
        reset.setDisabled(true);
        for (const { input } of [...limits, ...palette]) input.setDisabled(true);
        for (const { choose, clear, picker } of palette) {
          choose.setDisabled(true);
          clear.setDisabled(true);
          picker.disabled = true;
        }
        try {
          const config = await bridge.call('config:patch', { telemetry: patch });
          if (!signal.aborted) sync(rendered === before ? config.telemetry : rendered, true);
        } catch {
          if (!signal.aborted) error.setMessage('无法保存配额阈值与色阶。');
        } finally {
          saving = false;
          apply.setLoading(false);
          reset.setDisabled(false);
          for (const { input } of [...limits, ...palette]) input.setDisabled(false);
          for (const { choose, clear, picker } of palette) {
            choose.setDisabled(false);
            clear.setDisabled(false);
            picker.disabled = false;
          }
        }
      }

      const apply = action(
        '保存阈值与色阶',
        () => {
          const quotaThresholds: QuotaThresholds = { ...rendered.quotaThresholds };
          const quotaColors: Partial<QuotaColors> = {};
          for (const { key, label, input } of limits) {
            const value = input.getValue().trim();
            if (!/^\d{1,3}$/.test(value) || Number(value) > 100) {
              error.setMessage(`${label}阈值须为 0 到 100 的整数。`);
              input.element.focus();
              return;
            }
            quotaThresholds[key] = Number(value);
          }
          const { critical, warning, healthy } = quotaThresholds;
          if (!(critical < warning && warning < healthy)) {
            error.setMessage('阈值必须满足告急 < 预警 < 健康。');
            return;
          }
          for (const { key, label, input } of palette) {
            const value = input.getValue().trim();
            const color = normalizeHexColor(value);
            if (value && !color) {
              error.setMessage(`${label}颜色须填写 #RRGGBB，也可留空以跟随主题。`);
              input.element.focus();
              return;
            }
            if (color !== rendered.quotaColors[key]) quotaColors[key] = color;
          }
          void save({ quotaThresholds, quotaColors });
        },
        'primary',
      );
      const reset = action('恢复默认配色与阈值', () => {
        confirmAction({
          anchor: reset.element,
          title: '恢复默认配额阈值与颜色？',
          confirmLabel: '恢复默认',
          onConfirm: () =>
            save({
              quotaThresholds: DEFAULT_QUOTA_THRESHOLDS,
              quotaColors: DEFAULT_QUOTA_COLORS,
            }),
        });
      });
      actions.append(apply.element, reset.element);
      card.append(error.element, actions);
      return card;
    }

    const quotaCard = element('div', '', 'aether-settings-details');
    const quotaStatus = element('p', '正在读取配额状态', 'aether-settings-meta');
    quotaStatus.setAttribute('role', 'status');
    const quotaGroups = element('ul', '', 'aether-settings-meta');
    quotaGroups.hidden = true;
    const quotaActions = element('div', '', 'aether-settings-actions');
    const quotaRefresh = asyncAction(
      '刷新配额',
      async () => {
        ++quotaRequest;
        report('');
        try {
          renderQuota(await refreshQuota(true));
        } catch {
          report('无法刷新配额。', 'error');
          if (!signal.aborted && !quotaReady) {
            quotaLoaded = false;
            quotaStatus.textContent = '无法读取配额状态';
          }
        }
      },
      'primary',
    );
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

    const clearDrafts = createButton(doc, {
      label: '清空已保存草稿',
      variant: 'secondary',
      size: 'sm',
      signal,
      onClick() {
        confirmAction({
          anchor: clearDrafts.element,
          title: '清空已保存草稿？',
          confirmLabel: '确认清空',
          tone: 'warning',
          async onConfirm() {
            doc.defaultView?.dispatchEvent(new Event(DRAFTS_CLEAR_EVENT));
            try {
              const { cleared } = await bridge.call('drafts:clear');
              report(`已清理 ${cleared} 条草稿。`);
            } catch {
              report('无法清空已保存草稿。', 'error');
            }
          },
        });
      },
    });
    sections.get('workflow')?.panel.append(
      group(
        toggle(
          '启用项目分组',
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
        toggle(
          '草稿跨刷新 / 重启防丢',
          (config) => config.workflow.draftPersistence,
          (draftPersistence) => ({ workflow: { draftPersistence } }),
          { leading: clearDrafts.element },
        ),
        select(
          '项目默认展示会话数',
          (config) => String(config.workflow.sidebarProjectLimit),
          (value) => ({ workflow: { sidebarProjectLimit: Number(value) } }),
          [
            { value: '0', label: '宿主默认' },
            ...Array.from({ length: 10 }, (_, index) => ({
              value: String(index + 1),
              label: `${index + 1} 条`,
            })),
            { value: '-1', label: '全部展开' },
          ],
        ),
        ...(
          [
            ['modelPickerEnhanced', '增强模型选择器（2D 分组卡片 + 思考强度滑块）'],
            ['turnOutline', '左侧常驻轮次目录'],
            ['composerGitBar', '输入框 Git 分支栏'],
            ['taskbarUnreadBadge', '窗口标题未读数提醒'],
            ['fileContextMenu', '文件右键菜单与导出 Markdown'],
          ] as const
        ).map(([key, label]) =>
          toggle(
            label,
            (config) => config.workflow[key],
            (value) => ({ workflow: { [key]: value } }),
          ),
        ),
      ),
    );

    const updateCard = element('div', '', 'aether-settings-details');
    updateCard.setAttribute('data-aether-ui', 'version-updates');
    const current = element('p', '', 'aether-settings-meta');
    const updateDetails = element('p', '', 'aether-settings-meta');
    const updateNotes = element('p', '', 'aether-settings-meta');
    updateNotes.setAttribute('data-aether-ui', 'update-notes');
    const releaseLink = element('a', '查看发行页面');
    releaseLink.setAttribute('data-aether-ui', 'update-release-link');
    releaseLink.setAttribute('target', '_blank');
    releaseLink.setAttribute('rel', 'noopener noreferrer');
    releaseLink.setAttribute('aria-label', '在新窗口查看发行页面');
    const rollback = element('p', '', 'aether-settings-meta');
    rollback.setAttribute('role', 'status');
    const updateMessage = element('p', '', 'aether-settings-meta');
    updateMessage.setAttribute('role', 'status');
    const updateError = createFieldError(doc);
    const updateProgress = createProgressBar(doc, { ariaLabel: '更新下载进度' });
    let updateMethod: 'check' | 'install' = 'check';
    let pendingAction: 'check' | 'install' | undefined;
    let noUpdateTimer: ReturnType<typeof setTimeout> | undefined;
    let actionError = '';
    let restartAnnounced = false;
    const updateButton = action('检查更新', () => void runUpdateAction(updateMethod));
    const versionRow = element('div', '', 'aether-settings-inline');
    versionRow.append(current, updateButton.element);
    updateCard.append(
      element('h3', '版本与更新'),
      versionRow,
      toggle(
        '自动检查更新',
        (config) => config.runtime.autoCheckUpdates,
        (autoCheckUpdates) => ({ runtime: { autoCheckUpdates } }),
      ),
      updateDetails,
      updateNotes,
      releaseLink,
      updateProgress.element,
      updateMessage,
      updateError.element,
      rollback,
    );

    function clearNoUpdateTimer() {
      clearTimeout(noUpdateTimer);
      noUpdateTimer = undefined;
    }
    signal.addEventListener('abort', clearNoUpdateTimer, { once: true });

    function renderUpdater(showCheckResult = false) {
      const snapshot = updaterStatus;
      const release = snapshot?.available;
      const dev = snapshot?.mode === 'dev';
      const phase = snapshot?.phase;
      const progress = snapshot?.progress;
      const applying =
        phase === 'downloading' ||
        phase === 'verifying' ||
        phase === 'extracting' ||
        phase === 'installing' ||
        phase === 'restarting';
      const checking = phase === 'checking' || pendingAction === 'check';
      const installing = !dev && (applying || pendingAction === 'install');
      const canInstall = !dev && phase !== 'idle' && phase !== 'error' && !actionError && release;
      updateMethod = !checking && (installing || canInstall) ? 'install' : 'check';
      if (phase !== 'up-to-date' || actionError) clearNoUpdateTimer();
      else if (showCheckResult && noUpdateTimer === undefined) {
        noUpdateTimer = setTimeout(() => {
          noUpdateTimer = undefined;
          renderUpdater();
        }, 15_000);
      }
      updateButton.setLabel(
        updateMethod === 'install'
          ? '立即更新'
          : !checking && noUpdateTimer !== undefined
            ? '暂无更新'
            : '检查更新',
      );
      updateButton.setVariant(updateMethod === 'install' ? 'primary' : 'secondary');
      updateButton.setLoading(checking || installing);
      current.textContent = `当前版本 ${snapshot?.currentVersion ?? VERSION}`;
      updateDetails.textContent = release
        ? `新版本 ${release.tag}${release.publishedAt ? ' · ' + new Date(release.publishedAt).toLocaleDateString('zh-CN') : ''}`
        : '';
      updateDetails.hidden = !release;
      updateNotes.textContent = release?.notes.trim().slice(0, 1200) ?? '';
      updateNotes.hidden = !updateNotes.textContent;
      releaseLink.hidden = !dev || !release;
      if (dev && release) releaseLink.setAttribute('href', release.releaseUrl);
      else releaseLink.removeAttribute('href');
      updateProgress.element.hidden = !progress;
      updateProgress.setValue(progress?.percent ?? 0);
      if (progress?.percent == null) updateProgress.element.removeAttribute('aria-valuenow');
      const bytes =
        progress?.phase === 'downloading'
          ? ` 已下载 ${progress.downloadedBytes.toLocaleString('zh-CN')} 字节`
          : '';
      updateMessage.textContent = progress
        ? progress.message + bytes
        : dev
          ? '开发软链模式仅检查版本，可前往发行页面获取更新。'
          : '';
      updateMessage.hidden = !updateMessage.textContent;
      updateError.setMessage(actionError || snapshot?.error || '');
      rollback.textContent = snapshot?.rollbackNotice ?? '';
      rollback.hidden = !rollback.textContent;
      if (phase === 'restarting' && activePage === 'system' && !restartAnnounced) {
        restartAnnounced = true;
        report('更新已安装，后台服务正在重启。', 'success');
      }
    }

    async function runUpdateAction(method: 'check' | 'install') {
      const tag = updaterStatus?.available?.tag;
      if (pendingAction || (method === 'install' && !tag)) return;
      clearNoUpdateTimer();
      pendingAction = method;
      actionError = '';
      const revision = updaterRevision;
      renderUpdater();
      try {
        const result =
          method === 'check'
            ? await bridge.call('updater:check', { force: true })
            : await bridge.call('updater:install', tag ? { tag } : {});
        if (!signal.aborted && revision === updaterRevision) updateUpdater(result);
      } catch {
        if (!signal.aborted)
          actionError =
            method === 'check' ? '无法检查更新，请稍后重试。' : '无法安装更新，请稍后重试。';
      } finally {
        pendingAction = undefined;
        if (!signal.aborted) renderUpdater();
      }
    }

    const runtimeText = element('p', '正在读取运行状态', 'aether-settings-meta');
    const runtime = element('div', '', 'aether-settings-details aether-settings-inline');
    runtime.append(element('h3', '运行状态'), runtimeText);
    let hostVersion: HostVersionInfo | undefined;
    const compatibility = element('div', '', 'aether-settings-details');
    compatibility.hidden = true;
    const hostText = element('p', '', 'aether-settings-meta');
    const healthDetails = element('ul', '', 'aether-settings-meta');
    compatibility.append(element('h3', '兼容性与模块健康'), hostText, healthDetails);
    function renderCompatibility() {
      const labels = {
        'unverified-newer': '未验证新版（继续运行）',
        'unsupported-older': '低于建议版本',
        unknown: '未知',
      };
      let host = '';
      if (hostVersion && hostVersion.compatibility !== 'verified') {
        const { version, compatibility: status, verifiedRange } = hostVersion;
        host = `Antigravity ${version ?? '版本未知'} · ${labels[status]} · 已验证范围 ${verifiedRange.min} – ${verifiedRange.max}`;
      }
      if (hostText.textContent !== host) hostText.textContent = host;
      hostText.hidden = !host;
      const details = context
        .getModuleHealth()
        .filter(({ status }) => status === 'degraded')
        .map(({ id, degradedReason }) => `${id} · ${degradedReason ?? '未知模块错误'}`);
      if (
        details.length !== healthDetails.children.length ||
        details.some((detail, index) => healthDetails.children[index]?.textContent !== detail)
      )
        healthDetails.replaceChildren(...details.map((detail) => element('li', detail)));
      healthDetails.hidden = !details.length;
      compatibility.hidden = !host && !details.length;
    }
    const maintenance = element('div', '', 'aether-settings-details');
    const maintenanceTitle = element('h3');
    const maintenanceText = element('p', '', 'aether-settings-meta');
    const maintenanceActions = element('div', '', 'aether-settings-actions');
    for (const node of [maintenance, maintenanceTitle, maintenanceText, maintenanceActions])
      node.setAttribute('data-aether-ui', 'runtime-maintenance');

    function renderMaintenance(devStatus?: RuntimeStatus) {
      const dev = devStatus !== undefined;
      maintenanceTitle.textContent = dev ? '热重载与维护' : '故障恢复与诊断';
      maintenanceText.hidden = !dev;
      maintenanceText.textContent = dev
        ? `开发软链模式 · Bundle ${devStatus.bundleHash.slice(0, 8)}`
        : '';
      const actions: HTMLButtonElement[] = [];
      if (dev) {
        actions.push(
          asyncAction('重新加载前端注入', async () => {
            report('');
            try {
              const { reloaded } = await bridge.call('runtime:reloadRenderer');
              if (reloaded === 0) report('当前没有可重新加载的窗口。', 'info');
              else report(`已请求重新加载 ${reloaded} 个窗口的前端注入。`, 'success');
            } catch {
              report('无法重新加载前端注入。', 'error');
            }
          }),
        );
      }
      const restartLabel = dev ? '重启 Sidecar 服务' : '重启后台服务';
      actions.push(
        asyncAction(restartLabel, async () => {
          report('');
          try {
            const { restarting } = await bridge.call('runtime:restartSidecar');
            if (restarting) report(dev ? 'Sidecar 正在重启。' : '后台服务正在重启。', 'info');
            else report(`无法${restartLabel}。`, 'error');
          } catch {
            report(`无法${restartLabel}。`, 'error');
          }
        }),
        asyncAction(
          dev ? '复制界面诊断' : '复制诊断摘要',
          async () => {
            report('');
            const description = dev ? '界面诊断摘要' : '诊断摘要';
            try {
              const clipboard = doc.defaultView?.navigator.clipboard;
              if (!clipboard) throw new Error('剪贴板不可用');
              const summary = collectUiDiagnostics(doc, state.config, inertSiblings, {
                hostVersion: hostVersion ?? UNKNOWN_HOST_VERSION,
                moduleHealth: context.getModuleHealth(),
              });
              await clipboard.writeText(JSON.stringify(summary, null, 2));
              report(`已复制${description}（不含聊天内容与路径）。`, 'success');
            } catch {
              report(`无法复制${description}。`, 'error');
            }
          },
          'ghost',
        ),
      );
      for (const button of actions) button.setAttribute('data-aether-ui', 'runtime-maintenance');
      maintenanceActions.replaceChildren(...actions);
    }

    renderMaintenance();
    maintenance.append(maintenanceTitle, maintenanceText, maintenanceActions);
    const launcher = element('div', '', 'aether-settings-details');
    const launcherText = element('p', '正在读取启动器状态', 'aether-settings-meta');
    const launcherPath = element('p', '', 'aether-settings-meta');
    const launcherActions = element('div', '', 'aether-settings-actions');
    let launcherStatus: LauncherStatus | undefined;
    const create = asyncAction('创建启动器', () => changeLauncher('launcher:create'), 'primary');
    const remove = asyncAction('移除启动器', () => changeLauncher('launcher:remove'), 'danger');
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
      hostVersion = value.hostVersion;
      renderCompatibility();
      const connected = value.connected ? 'CDP 已连接' : 'CDP 未连接';
      const circuit = value.circuitOpen ? '自动重启已熔断' : '自动重启未熔断';
      runtimeText.textContent = `${connected} · ${circuit}`;
      if (value.mode === 'dev') renderMaintenance(value);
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

    async function changeLauncher(method: 'launcher:create' | 'launcher:remove') {
      create.disabled = remove.disabled = true;
      report('');
      try {
        renderLauncher(await bridge.call(method));
      } catch {
        if (launcherStatus) renderLauncher(launcherStatus);
        report('无法更新启动器。', 'error');
      }
    }

    const resetGroup = element('div', '', 'aether-settings-details');
    const resetActions = element('div', '', 'aether-settings-actions');
    const reset = action(
      '恢复默认设置',
      () => {
        confirmAction({
          anchor: reset.element,
          title: '恢复默认设置？',
          description: '所有外观、遥测与动效开关将重置为默认值。',
          confirmLabel: '确认重置',
          tone: 'warning',
          async onConfirm() {
            reset.setLoading(true);
            report('');
            const before = state.config;
            try {
              const config = await bridge.call('config:reset');
              if (!signal.aborted && state.config === before) {
                for (const sync of updateConfig) sync(config);
              }
              report('已恢复默认设置。', 'success');
            } catch {
              report('无法恢复默认设置。', 'error');
            } finally {
              reset.setLoading(false);
            }
          },
        });
      },
      'danger',
    );
    resetActions.append(reset.element);
    resetGroup.append(element('h3', '默认设置'), resetActions);
    sections.get('system')?.panel.append(
      updateCard,
      runtime,
      compatibility,
      maintenance,
      group(
        toggle(
          '自动携带调试端口重启',
          (config) => config.runtime.autoRelaunchWithDebugPort,
          (autoRelaunchWithDebugPort) => ({ runtime: { autoRelaunchWithDebugPort } }),
        ),
      ),
      launcher,
      resetGroup,
    );

    const subagentSettings = createSubagentSettings({
      doc,
      bridge,
      signal,
      report,
      confirmAction,
      writeTarget: (value) => saveTarget(value),
    });
    const { target, targetError, setTargetError } = subagentSettings;
    targetError.setAttribute('data-aether-ui', 'default-target-error');
    const targetRow = row('默认目标', target.element, { trailing: targetError });
    const saveTarget = bind(
      (config) => (config.subagents.defaultTarget === 'auto' ? '' : config.subagents.defaultTarget),
      () => target.getValue(),
      (value) => {
        target.setValue(value);
        setTargetError();
      },
      (defaultTarget) => ({ subagents: { defaultTarget } }),
      setTargetError,
    );
    const effortRow = select(
      '默认推理强度',
      (config) => config.subagents.defaultEffort,
      (defaultEffort) => ({ subagents: { defaultEffort } }),
      REASONING_EFFORTS.map((value) => ({ value, label: value || '自动' })),
    );
    const permissionRow = select(
      '权限上限',
      (config) => config.subagents.permissionCeiling,
      (permissionCeiling) => ({ subagents: { permissionCeiling } }),
      SUBAGENT_PERMISSIONS.map((value) => ({ value, label: value })),
    );
    const subagentToggles = [
      ['enabled', '启用外部子智能体'],
      ['enableCodexCli', '启用 Codex CLI'],
      ['enableClaudeCli', '启用 Claude CLI'],
      ['enableDirectApi', '启用 Direct-API'],
      ['lockDefaultTarget', '锁定默认目标与推理强度'],
      ['nativeWakeup', '原生响应式唤醒'],
    ] as const;
    const subagentToggleRows = subagentToggles.map(([key, label]) =>
      toggle(
        label,
        (config) => config.subagents[key],
        (value) => ({ subagents: { [key]: value } }),
      ),
    );
    sections
      .get('subagents')
      ?.panel.append(
        subagentSettings.workersCard,
        group(...subagentToggleRows.slice(0, 4)),
        group(targetRow, effortRow, permissionRow, ...subagentToggleRows.slice(4)),
        subagentSettings.cliCard,
        subagentSettings.providerCard,
      );

    function effectToggle(
      key:
        | 'homeGlow'
        | 'convGlow'
        | 'homeRipple'
        | 'composerGlow'
        | 'sidebarGlow'
        | 'smoothCaret'
        | 'smoothCaretTrail',
      label: string,
    ) {
      return toggle(
        label,
        (config) => config.effects[key],
        (value) => ({ effects: { [key]: value } }),
      );
    }

    function effectRange(
      key:
        | 'ambientIntensity'
        | 'composerGlowSpeed'
        | 'composerGlowThickness'
        | 'sidebarGlowSpeed'
        | 'smoothCaretWidth'
        | 'smoothCaretDamping',
      label: string,
      min: number,
      max: number,
      step: number,
      format: (value: number) => string,
    ) {
      return range(
        label,
        (config) => config.effects[key],
        (value) => ({ effects: { [key]: value } }),
        min,
        max,
        step,
        format,
        (value) => previews.update({ effects: { [key]: value } }),
      );
    }

    function caretColorRow() {
      const label = '自定义光标颜色';
      const error = createFieldError(doc);
      error.element.id = `${dialog.id}-caret-color-error`;
      error.element.setAttribute('data-aether-ui', 'caret-color-error');
      const swatch = element('span', '', 'aether-settings-color-swatch');
      swatch.setAttribute('data-aether-ui', 'caret-color-swatch');
      swatch.setAttribute('aria-hidden', 'true');
      const input = createInput(doc, {
        ariaLabel: label,
        signal,
        placeholder: '#RRGGBB',
        onChange() {
          const color = readColor();
          showError(color === undefined);
          if (color !== undefined) {
            swatch.style.background = color || 'var(--aether-ui-accent)';
            saveColor(color);
          }
        },
      });
      input.element.setAttribute('aria-describedby', error.element.id);

      function readColor() {
        const value = input.getValue().trim();
        return value ? normalizeHexColor(value) || undefined : '';
      }

      function showError(invalid: boolean) {
        error.setMessage(invalid ? '请输入 #RRGGBB 格式的颜色，或留空。' : '');
        if (invalid) input.element.setAttribute('aria-invalid', 'true');
        else input.element.removeAttribute('aria-invalid');
      }

      const saveColor = bind(
        (config) => config.effects.smoothCaretColor,
        readColor,
        (color) => {
          input.setValue(color);
          swatch.style.background = color || 'var(--aether-ui-accent)';
          showError(false);
        },
        (smoothCaretColor) => ({ effects: { smoothCaretColor } }),
      );
      const colorRow = row(label, input.element, {
        trailing: swatch,
        hint: '留空跟随主题强调色。',
      });
      colorRow.firstElementChild?.append(error.element);
      return colorRow;
    }

    const glowColors: readonly UiOption<AetherConfig['effects']['composerGlowStyle']>[] = [
      { value: 'aurora', label: '极光' },
      { value: 'cobalt', label: '钴蓝' },
      { value: 'emerald', label: '翡翠' },
      { value: 'amber', label: '琥珀' },
      { value: 'rose', label: '玫瑰' },
      { value: 'mono', label: '单色' },
    ];

    sections.get('effects')?.panel.append(
      group(
        effectToggle('homeGlow', '主页背景微光'),
        effectToggle('convGlow', '对话页背景微光'),
        effectRange('ambientIntensity', '背景微光强度', 0, 100, 1, (value) => String(value)),
        effectToggle('homeRipple', '主页字符波纹'),
        segmented(
          '波纹触发模式',
          (config) => config.effects.rippleTrigger,
          (rippleTrigger) => ({ effects: { rippleTrigger } }),
          [
            { value: 'click-only', label: '仅点击显示' },
            { value: 'click-and-move', label: '点击和移动显示' },
          ],
          '移动触发需位移至少 32 px，触发后冷却 180 ms。',
        ),
        segmented(
          '对话页字符波纹',
          (config) => config.effects.convRipple,
          (convRipple) => ({ effects: { convRipple } }),
          [
            { value: 'off', label: '关闭' },
            { value: 'subtle', label: '轻微' },
            { value: 'medium', label: '适中' },
          ],
        ),
        previews.ambient,
      ),
      group(
        effectToggle('composerGlow', '工作输入框流光'),
        select(
          '流光配色',
          (config) => config.effects.composerGlowStyle,
          (composerGlowStyle) => ({ effects: { composerGlowStyle } }),
          glowColors,
        ),
        effectRange(
          'composerGlowSpeed',
          '流光速度',
          0.25,
          2,
          0.05,
          (value) => `${value.toFixed(2)}x`,
        ),
        effectRange(
          'composerGlowThickness',
          '流光边框粗细',
          1,
          3,
          0.5,
          (value) => `${value.toFixed(1)} px`,
        ),
        previews.composer,
      ),
      group(
        effectToggle('sidebarGlow', '侧栏进行中流光'),
        segmented(
          '侧栏流光样式',
          (config) => config.effects.sidebarGlowStyle,
          (sidebarGlowStyle) => ({ effects: { sidebarGlowStyle } }),
          [
            { value: 'sweep', label: '底部扫光' },
            { value: 'inner-pulse', label: '内发光脉冲' },
            { value: 'outer-pulse', label: '外光晕脉冲' },
          ],
        ),
        select(
          '侧栏流光配色',
          (config) => config.effects.sidebarGlowColor,
          (sidebarGlowColor) => ({ effects: { sidebarGlowColor } }),
          [{ value: 'sync', label: '跟随输入框流光' }, ...glowColors],
        ),
        effectRange(
          'sidebarGlowSpeed',
          '侧栏流光速度',
          0.25,
          2,
          0.05,
          (value) => `${value.toFixed(2)}x`,
        ),
        toggle(
          '流光时隐藏宿主原生转圈',
          (config) => config.effects.sidebarHideNativeSpinner,
          (sidebarHideNativeSpinner) => ({ effects: { sidebarHideNativeSpinner } }),
        ),
        toggle(
          '美化侧栏状态图标',
          (config) => config.effects.sidebarStatusIcons,
          (sidebarStatusIcons) => ({ effects: { sidebarStatusIcons } }),
          {
            hint: '为进行中、等待审批或提问、子智能体、未读与出错状态显示轻量图标，空闲会话保留原生时间。',
          },
        ),
        previews.sidebar,
      ),
      group(
        element('h3', '平滑光标', 'aether-settings-caret-heading'),
        effectToggle('smoothCaret', '阻尼弹簧平滑光标'),
        effectRange(
          'smoothCaretWidth',
          '光标宽度',
          1.5,
          4,
          0.5,
          (value) => `${value.toFixed(1)} px`,
        ),
        effectRange(
          'smoothCaretDamping',
          '阻尼手感倍率',
          0.5,
          2,
          0.05,
          (value) => `${value.toFixed(2)}x`,
        ),
        effectToggle('smoothCaretTrail', '微光拖尾'),
        caretColorRow(),
        previews.caret,
      ),
    );

    let mascotPacks = state.mascots;
    const builtinMascots: UiOption<MascotId>[] = Object.entries(MASCOT_LABELS).map(
      ([value, label]) => ({ value: value as MascotId, label }),
    );
    function mascotChoices(selected?: MascotId) {
      const options = [
        ...builtinMascots,
        ...(mascotPacks?.packs.map(({ id, manifest }): UiOption<MascotId> => ({
          value: `custom:${id}`,
          label: `自定义 · ${manifest.name}`,
        })) ?? []),
      ];
      if (selected?.startsWith('custom:') && !options.some(({ value }) => value === selected)) {
        options.push({ value: selected, label: `自定义 · ${selected.slice(7)}（未加载）` });
      }
      return options;
    }
    const mode = createSegmented<AetherConfig['mascot']['mode']>(doc, {
      ariaLabel: '桌宠显示模式',
      signal,
      value: state.config.mascot.mode,
      options: [
        { value: 'off', label: '关闭' },
        { value: 'single', label: '单宠' },
        { value: 'dual', label: '双宠' },
      ],
      onChange(value) {
        saveMode(value);
      },
    });
    const primary = createSelect(doc, {
      ariaLabel: '主桌宠',
      signal,
      options: mascotChoices(),
      onChange(value) {
        savePrimary(value);
      },
    });
    const secondary = createSelect(doc, {
      ariaLabel: '副桌宠',
      signal,
      options: mascotChoices(),
      onChange(value) {
        saveSecondary(value);
      },
    });
    const scale = createSegmented<AetherConfig['mascot']['scale']>(doc, {
      ariaLabel: '桌宠尺寸',
      signal,
      value: state.config.mascot.scale,
      options: [
        { value: 'auto', label: '自动' },
        { value: 'compact', label: '紧凑' },
        { value: 'normal', label: '标准' },
      ],
      onChange(value) {
        saveScale(value);
      },
    });
    const mascotPreview = element('div', '', 'aether-settings-actions');
    mascotPreview.setAttribute('data-aether-ui', 'mascot-preview');
    const preview = createSettingsMascotPreview(mascotPreview, signal);

    function renderMascotPreview() {
      const display = mode.getValue();
      secondary.setDisabled(display !== 'dual');
      if (activePage !== 'mascot' || display === 'off') {
        preview.clear();
        return;
      }
      const selected =
        display === 'dual' ? [primary.getValue(), secondary.getValue()] : [primary.getValue()];
      preview.show(
        selected.filter((id) => id !== undefined),
        mascotPacks,
        scale.getValue(),
      );
    }

    function bindMascot<K extends keyof AetherConfig['mascot']>(
      key: K,
      control: {
        getValue: () => AetherConfig['mascot'][K] | undefined;
        setValue: (value: AetherConfig['mascot'][K]) => void;
      },
    ) {
      const save = bind(
        (config) => config.mascot[key],
        control.getValue,
        (value) => {
          control.setValue(value);
          renderMascotPreview();
        },
        (value) => ({ mascot: { [key]: value } }),
      );
      return (value: AetherConfig['mascot'][K]) => {
        renderMascotPreview();
        save(value);
      };
    }

    function syncChoices(control: typeof primary, selected = control.getValue()) {
      control.setOptions(mascotChoices(selected));
      control.setValue(selected);
    }
    const saveMode = bindMascot('mode', mode);
    const saveScale = bindMascot('scale', scale);
    const savePrimary = bindMascot('primary', {
      getValue: primary.getValue,
      setValue: (value) => syncChoices(primary, value),
    });
    const saveSecondary = bindMascot('secondary', {
      getValue: secondary.getValue,
      setValue: (value) => syncChoices(secondary, value),
    });
    const packStatus = element('p', '', 'aether-settings-meta');
    packStatus.setAttribute('data-aether-ui', 'mascot-pack-status');
    packStatus.setAttribute('role', 'status');
    const packErrors = element('ul', '', 'aether-settings-meta');
    packErrors.setAttribute('data-aether-ui', 'mascot-pack-errors');
    function renderPackStatus() {
      packStatus.textContent = mascotPacks
        ? `已加载 ${mascotPacks.packs.length} 个自定义精灵包`
        : '正在读取自定义精灵包';
      packErrors.replaceChildren(
        ...(mascotPacks?.errors.map((message) => {
          const item = element('li', message);
          item.setAttribute('data-aether-ui', 'mascot-pack-error');
          return item;
        }) ?? []),
      );
      packErrors.hidden = packErrors.children.length === 0;
    }
    function updateMascotPacks(next: MascotPacksSnapshot | undefined) {
      if (mascotPacks === next) return;
      mascotPacks = next;
      syncChoices(primary);
      syncChoices(secondary);
      renderPackStatus();
      renderMascotPreview();
    }
    renderPackStatus();

    const format = element('details', '', 'aether-settings-details aether-settings-mascot-format');
    format.setAttribute('data-aether-ui', 'mascot-pack-format');
    const summary = element('summary', '自定义精灵包格式说明');
    summary.setAttribute('data-aether-ui', 'mascot-pack-format-toggle');
    const instructions = element(
      'p',
      '每个精灵包使用一个子目录，内含 manifest.json 和图片。子目录名使用 1–48 位小写字母、数字、下划线或连字符，并以字母或数字开头。单个包限 2 MiB，未指定的状态使用 idle。PNG 精灵表的行号从 0 开始，GIF 模式支持 GIF 和 WebP。',
      'aether-settings-meta',
    );
    instructions.setAttribute('data-aether-ui', 'mascot-pack-instructions');
    format.append(summary, instructions);
    for (const [label, manifest] of [
      [
        'Sprite Sheet · manifest.json',
        {
          name: '星星',
          kind: 'spritesheet',
          image: 'stars.png',
          frameWidth: 16,
          frameHeight: 16,
          states: { idle: { row: 0, frames: 4, frameMs: 300 }, walk: { row: 1, frames: 4 } },
        },
      ],
      [
        'GIF · manifest.json',
        { name: '云朵', kind: 'gif', states: { idle: 'idle.gif', walk: 'walk.webp' } },
      ],
    ] satisfies [string, MascotPackManifest][]) {
      const title = element('h3', label);
      title.setAttribute('data-aether-ui', 'mascot-pack-example-title');
      const example = element('pre', JSON.stringify(manifest, null, 2));
      example.setAttribute('data-aether-ui', 'mascot-pack-example');
      format.append(title, example);
    }

    const mascotDock = element('div', '', 'aether-settings-row');
    mascotDock.append(
      mascotPreview,
      action('重置停靠位置', () => resetMascotPositions(doc), 'ghost').element,
    );
    const packFeedback = element('div', '', 'aether-settings-row-info aether-settings-row');
    packFeedback.setAttribute('data-aether-ui', 'mascot-pack-feedback');
    packFeedback.append(packStatus, packErrors);
    sections.get('mascot')?.panel.append(
      group(
        row('桌宠显示模式', mode.element),
        row('主桌宠', primary.element),
        row('副桌宠', secondary.element),
        row('桌宠尺寸', scale.element),
        toggle(
          '点击互动与水平拖拽',
          (config) => config.mascot.interactive,
          (interactive) => ({ mascot: { interactive } }),
        ),
        toggle(
          '自主巡逻漫步',
          (config) => config.mascot.patrol,
          (patrol) => ({ mascot: { patrol } }),
        ),
        mascotDock,
      ),
      group(
        row(
          '本地自定义精灵包',
          asyncAction('打开桌宠目录', async () => {
            report('');
            try {
              await bridge.call('assets:open', { target: 'mascotsDir', action: 'open' });
            } catch {
              report('无法打开桌宠目录。', 'error');
            }
          }),
        ),
        packFeedback,
      ),
      format,
    );

    layout.append(rail, main);
    dialog.append(layout);
    dialog.addEventListener(
      'cancel',
      (event) => {
        event.preventDefault();
        closeDialog();
      },
      { signal },
    );
    dialog.addEventListener('close', closeDialog, { signal });
    wrap.append(dialog);
    root.append(style, wrap);
    selectPage('general');
    const hostParent = doc.body ?? doc.documentElement;
    const inertSiblings = new Set<Element>();
    function updateInertSiblings() {
      for (const sibling of hostParent.children) {
        if (
          sibling === host ||
          sibling.matches(
            '[data-aether-ui="toast-stack"], [data-aether-ui="ambient-glow"], [data-aether-ui="ambient-ripple"]',
          ) ||
          sibling.hasAttribute('inert')
        )
          continue;
        sibling.setAttribute('inert', '');
        sibling.setAttribute('data-aether-modal-inert', '');
        inertSiblings.add(sibling);
      }
    }
    const Observer = doc.defaultView?.MutationObserver;
    const siblingsObserver = Observer ? new Observer(updateInertSiblings) : undefined;
    hostParent.appendChild(host);
    // Keep settings and the document's toast stack in the same stacking context.
    dialog.setAttribute('open', '');
    updateInertSiblings();
    siblingsObserver?.observe(hostParent, { childList: true });
    closeButton.focus();

    return {
      renderUpdater,
      update({ config, assets, quota, mascots, workers }: RendererState) {
        if (activePage === 'system')
          queueMicrotask(() => {
            if (!signal.aborted && activePage === 'system') renderCompatibility();
          });
        updateMascotPacks(mascots);
        subagentSettings.setWorkers(workers ?? []);
        for (const sync of updateConfig) sync(config);
        dictionary.update(assets.customI18n);
        css.update(assets.customCss);
        if (quota && quota !== observedQuota) {
          observedQuota = quota;
          renderQuota(quota);
        }
      },
      hasOpenOverlay() {
        const current = shadow?.activeElement ?? doc.activeElement;
        return (
          confirmation?.element.isConnected ||
          (dialog.contains(current) && current?.matches('[role="combobox"][aria-expanded="true"]'))
        );
      },
      trapTab(event: KeyboardEvent) {
        const controls = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), a[href], summary',
          ),
        ).filter((control) => control.tabIndex !== -1 && !control.closest('[hidden]'));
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
        confirmation?.close();
        toasts.destroy();
        siblingsObserver?.disconnect();
        for (const sibling of inertSiblings) {
          sibling.removeAttribute('inert');
          sibling.removeAttribute('data-aether-modal-inert');
        }
        dialog.removeAttribute('open');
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
    triggerTooltip?.hide();
    trigger?.setAttribute('aria-expanded', 'false');
  }

  return {
    mount(initial, context) {
      state = initial;
      if (mountEvents || !doc.documentElement || typeof doc.addEventListener !== 'function') return;
      mountEvents = new AbortController();
      const { signal } = mountEvents;
      const isMac = /Mac/i.test(doc.defaultView?.navigator.platform ?? '');
      trigger = createButton(doc, {
        ariaLabel: 'Aether 设置',
        variant: 'ghost',
        size: 'icon',
        icon: createAetherCrestSvg(doc, { size: 19 }),
        signal,
        onClick: toggleDialog,
      }).element;
      trigger.setAttribute('data-aether-ui', 'settings-trigger');
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', 'false');
      triggerTooltip = attachTooltip(doc, trigger, {
        text: 'Aether 设置',
        shortcut: isMac ? '⌘⇧,' : 'Ctrl+Shift+,',
        placement: 'bottom',
      });
      signal.addEventListener('abort', triggerTooltip.destroy, { once: true });
      triggerStyle = element('style', triggerCss);
      triggerStyle.setAttribute('data-aether-ui', 'settings-trigger-style');
      ensureUiKitStyle(doc);
      (doc.head ?? doc.documentElement).appendChild(triggerStyle);

      function toggleDialog() {
        triggerTooltip?.hide();
        if (view) closeDialog();
        else {
          view = openDialog(context);
          view.update(state);
          view.renderUpdater();
          trigger?.setAttribute('aria-expanded', 'true');
        }
      }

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
          if (
            shortcut ||
            (view &&
              event.key === 'Escape' &&
              !event.defaultPrevented &&
              !event.isComposing &&
              !view.hasOpenOverlay())
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') closeDialog();
            else if (!event.repeat) toggleDialog();
          } else if (event.key === 'Tab') view?.trapTab(event);
        },
        { capture: true, signal },
      );

      const bridge = context.bridge;
      const unsubscribe = bridge.subscribe((event) => {
        if (event.event === 'updater:progress') updateUpdater(event.data);
      });
      signal.addEventListener('abort', unsubscribe, { once: true });
      const revision = updaterRevision;
      void bridge
        .call('updater:status')
        .then((status) => {
          if (!signal.aborted && revision === updaterRevision) updateUpdater(status, false);
        })
        .catch(() => {});
      placeTrigger();
      doc.defaultView?.addEventListener('resize', placeTrigger, { signal });
      const Observer = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
      if (Observer) {
        observer = new Observer(placeTrigger);
        observer.observe(doc, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-testid', 'class', 'role', 'aria-label', 'hidden', 'aria-hidden'],
        });
      }
    },
    update(next) {
      state = next;
      view?.update(next);
    },
    unmount() {
      if (!mountEvents) return;
      mountEvents.abort();
      mountEvents = undefined;
      updaterStatus = undefined;
      observer?.disconnect();
      observer = undefined;
      view?.close(false);
      view = undefined;
      trigger?.remove();
      trigger = undefined;
      triggerTooltip = undefined;
      triggerStyle?.remove();
      triggerStyle = undefined;
      if (
        !doc.querySelector(
          'style[data-aether-ui="telemetry-styles"], style[data-aether-ui="session-actions-style"], style[data-aether-ui="partition-styles"], .aether-toast-stack',
        )
      ) {
        doc.querySelector('style[data-aether-ui="ui-kit-style"]')?.remove();
      }
      anchor = undefined;
    },
  };
}
