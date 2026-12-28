import { chat } from './selectors.ts';

export const AETHER_UI_CSS = `
.aether-ui {
  --aether-ui-bg: var(--background, light-dark(#f6f8fc, #171b24));
  --aether-ui-card: var(--card, light-dark(#fff, #2b3244));
  --aether-ui-popover: var(--popover, light-dark(#fcfdff, #1c202b));
  --aether-ui-fg: var(--foreground, light-dark(#151926, #eef1f8));
  --aether-ui-muted: var(--muted-foreground, light-dark(#515b72, #a1abc0));
  --aether-ui-border: var(--border, light-dark(#dfe5ef, #353d4e));
  --aether-ui-accent: light-dark(#6482f6, #9ab7ff);
  --aether-ui-on-accent: light-dark(#ffffff, #141926);
  --aether-ui-info: light-dark(#2a8cd8, #7cc4ff);
  --aether-ui-success: light-dark(#1a9b68, #63d8a3);
  --aether-ui-warning: light-dark(#c57b14, #f0be63);
  --aether-ui-danger: light-dark(#cc3d50, #f58a96);
  --aether-ui-track: color-mix(in srgb, var(--aether-ui-muted) 17%, var(--aether-ui-bg));
  --aether-ui-shadow: 0 10px 28px light-dark(#23355b1a, #0005), 0 2px 6px light-dark(#23355b0d, #0003);
  --aether-ui-ease: cubic-bezier(.2, .7, .24, 1);
  color: var(--aether-ui-fg);
  font: 500 12.5px/1.35 system-ui, sans-serif;
}
.aether-ui, .aether-ui * { box-sizing: border-box; }
.aether-ui :is(button, input), .aether-ui:is(button, input) { font: inherit; }
.aether-ui :is(button, input, [tabindex]):focus-visible,
.aether-ui:is(button, input):focus-visible {
  outline: 2px solid var(--aether-ui-accent);
  outline-offset: 2px;
}
.aether-ui :disabled, .aether-ui:disabled, .aether-ui[aria-disabled="true"]:not([data-loading]) {
  opacity: .48;
  cursor: not-allowed;
}
.aether-button {
  position: relative; display: inline-grid; place-items: center;
  min-block-size: 32px; padding: 0 12px; border: 1px solid var(--aether-ui-border);
  border-radius: 8px; background: var(--aether-ui-card); color: var(--aether-ui-fg);
  box-shadow: 0 1px 2px light-dark(#23355b0d, #0003);
  cursor: pointer; transition: background 150ms ease, transform 130ms var(--aether-ui-ease);
}
.aether-button[data-size="sm"] { min-block-size: 26px; padding-inline: 9px; }
.aether-button[data-size="icon"] { inline-size: 32px; padding: 0; }
.aether-button[data-variant="primary"] {
  background: color-mix(in srgb, var(--aether-ui-fg) 6%, var(--aether-ui-card));
  color: var(--aether-ui-fg);
  border-color: color-mix(in srgb, var(--aether-ui-fg) 22%, var(--aether-ui-border));
  font-weight: 600;
}
.aether-button[data-variant="ghost"] { background: transparent; border-color: transparent; box-shadow: none; }
.aether-button[data-variant="danger"] {
  color: light-dark(#a12d3d, var(--aether-ui-danger));
  background: color-mix(in srgb, var(--aether-ui-danger) 6%, var(--aether-ui-card));
}
.aether-button:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-fg) 6%, var(--aether-ui-card));
}
.aether-button[data-variant="primary"]:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-fg) 10%, var(--aether-ui-card));
  border-color: color-mix(in srgb, var(--aether-ui-fg) 30%, var(--aether-ui-border));
}
.aether-button[data-variant="danger"]:enabled:not([data-loading]):hover {
  background: color-mix(in srgb, var(--aether-ui-danger) 9%, var(--aether-ui-card));
}
.aether-button:enabled:not([data-loading]):active { transform: scale(.96); }
.aether-button-label { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.aether-button:enabled[data-loading="true"] { cursor: wait; }
.aether-button[data-loading="true"] .aether-button-label { opacity: .16; }
.aether-spinner {
  position: absolute; inset: 0; margin: auto; inline-size: 14px; block-size: 14px;
  border-radius: 50%; border: 2px solid color-mix(in srgb, currentColor 28%, transparent);
  border-block-start-color: currentColor; pointer-events: none;
}
.aether-spinner:not([hidden]) { animation: aether-ui-spin 720ms linear infinite; }
@keyframes aether-ui-spin { to { transform: rotate(1turn); } }

.aether-switch, .aether-checkbox {
  display: inline-flex; align-items: center; gap: 8px; padding: 0;
  border: 0; background: transparent; color: var(--aether-ui-fg); cursor: pointer;
}
.aether-switch-track {
  display: inline-flex; align-items: center; flex: none;
  border: 1px solid var(--aether-ui-border); background: var(--aether-ui-track);
  transition: background 160ms ease, border-color 160ms ease;
}
.aether-switch-track { inline-size: 40px; block-size: 23px; border-radius: 999px; padding: 2px; }
.aether-switch-track::after {
  content: ''; inline-size: 17px; block-size: 17px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 4px #0004;
  transition: transform 200ms var(--aether-ui-ease);
}
.aether-switch[aria-checked="true"] .aether-switch-track {
  background: var(--aether-ui-accent); border-color: transparent;
}
.aether-switch[aria-checked="true"] .aether-switch-track::after { transform: translateX(17px); }
.aether-switch[aria-checked="true"]:dir(rtl) .aether-switch-track::after { transform: translateX(-17px); }
.aether-checkbox-mark {
  display: inline-grid; place-items: center; flex: none;
  inline-size: 17px; block-size: 17px; border-radius: 5.5px;
  border: 1px solid color-mix(in srgb, var(--aether-ui-muted) 38%, var(--aether-ui-border));
  background: var(--aether-ui-card); color: var(--aether-ui-on-accent);
  transition: background 160ms ease, border-color 160ms ease, transform 130ms var(--aether-ui-ease);
}
.aether-checkbox[data-variant="chip"] {
  gap: 5px; block-size: 26px; padding-inline: 8px 9px;
  border: 1px solid var(--aether-ui-border); border-radius: 999px;
  background: var(--aether-ui-card); white-space: nowrap;
  transition: background 160ms ease, border-color 160ms ease, transform 130ms var(--aether-ui-ease);
}
.aether-checkbox:where(:enabled:hover) .aether-checkbox-mark,
.aether-checkbox[data-variant="chip"]:where(:enabled:hover) {
  border-color: color-mix(in srgb, var(--aether-ui-accent) 75%, var(--aether-ui-border));
  background: color-mix(in srgb, var(--aether-ui-accent) 8%, var(--aether-ui-card));
}
.aether-checkbox:enabled:active .aether-checkbox-mark,
.aether-checkbox[data-variant="chip"]:enabled:active { transform: scale(0.93); }
.aether-checkbox[aria-checked="true"] .aether-checkbox-mark {
  background: var(--aether-ui-accent); border-color: var(--aether-ui-accent);
  box-shadow: inset 0 1px 0 #ffffff45;
}
.aether-checkbox[data-variant="chip"][aria-checked="true"] {
  background: color-mix(in srgb, var(--aether-ui-accent) 14%, var(--aether-ui-card));
  border-color: var(--aether-ui-accent);
}
.aether-checkbox-check {
  display: block; flex: none; pointer-events: none;
  opacity: 0; transition: opacity 150ms ease;
}
.aether-checkbox[data-variant="chip"] .aether-checkbox-check {
  inline-size: 10px; block-size: 10px;
  color: light-dark(#405dc8, var(--aether-ui-accent));
}
.aether-checkbox[aria-checked="true"] .aether-checkbox-check { opacity: 1; }

.aether-segmented {
  display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--aether-ui-border);
  border-radius: 10px; background: var(--aether-ui-track);
}
.aether-segmented-option {
  min-block-size: 26px; padding: 2px 11px; border: 0; border-radius: 7px;
  background: transparent; color: var(--aether-ui-muted); white-space: nowrap; cursor: pointer;
}
.aether-segmented-option:enabled:hover { color: var(--aether-ui-fg); }
.aether-segmented-option[aria-checked="true"] {
  background: var(--aether-ui-card); color: var(--aether-ui-fg);
  box-shadow: 0 1px 3px light-dark(#23355b15, #0004);
}

.aether-select, .aether-combobox { position: relative; display: inline-block; min-inline-size: 148px; }
.aether-select-trigger, .aether-input {
  inline-size: 100%; min-block-size: 32px; padding: 4px 10px;
  border: 1px solid var(--aether-ui-border); border-radius: 8px;
  background: var(--aether-ui-bg); color: var(--aether-ui-fg);
}
.aether-field-error { color: var(--aether-ui-danger); font-size: 11.5px; margin: 2px 0 0; }
.aether-field-error[hidden] { display: none; }
.aether-input[aria-invalid="true"] { border-color: var(--aether-ui-danger); }
.aether-input[aria-invalid="true"]:focus-visible { outline-color: var(--aether-ui-danger); }
.aether-input::placeholder, .aether-select-trigger[data-placeholder] { color: var(--aether-ui-muted); }
.aether-select-trigger {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  text-align: start; cursor: pointer;
}
.aether-select-chevron {
  flex: none; inline-size: 7px; block-size: 7px; margin-inline-end: 2px;
  border: solid var(--aether-ui-muted); border-width: 0 1.5px 1.5px 0;
  transform: translateY(-2px) rotate(45deg);
}
.aether-select-trigger[aria-expanded="true"] .aether-select-chevron {
  transform: translateY(2px) rotate(225deg);
}
.aether-ui :is(.aether-select-trigger, .aether-input)[aria-expanded="true"] {
  border-color: var(--aether-ui-accent);
}
.aether-listbox {
  position: absolute; z-index: 90; inset-inline: 0; inset-block-start: calc(100% + 5px);
  max-block-size: min(220px, 40vh); overflow: auto; padding: 5px;
  border: 1px solid var(--aether-ui-border); border-radius: 11px;
  background: var(--aether-ui-popover);
  color: var(--popover-foreground, var(--aether-ui-fg));
  box-shadow: var(--aether-ui-shadow);
}
.aether-listbox[hidden], .aether-combobox-clear[hidden], .aether-spinner[hidden] { display: none; }
.aether-listbox-option { padding: 7px 8px; border-radius: 6px; cursor: pointer; overflow-wrap: anywhere; }
.aether-listbox-option[aria-selected="true"] {
  background: color-mix(in srgb, var(--aether-ui-fg) 7%, transparent);
  color: var(--aether-ui-fg); font-weight: 600;
}
.aether-listbox-option:is(:hover, [data-active]) {
  background: var(--aether-ui-track); box-shadow: inset 0 0 0 1px var(--aether-ui-border);
}
.aether-combobox .aether-input { padding-inline-end: 33px; }
.aether-combobox-clear {
  position: absolute; inset-inline-end: 4px; inset-block-start: 4px;
  inline-size: 24px; block-size: 24px; padding: 0; border-radius: 6px;
  border: 0; background: transparent; color: var(--aether-ui-muted); cursor: pointer;
}
.aether-combobox-clear:enabled:hover { background: var(--aether-ui-track); color: var(--aether-ui-fg); }

.aether-slider { display: inline-flex; align-items: center; gap: 10px; min-inline-size: 176px; }
.aether-slider-control { position: relative; flex: 1; min-block-size: 24px; }
.aether-slider-track {
  position: absolute; inset-inline: 8px; inset-block-start: 50%;
  block-size: 5px; transform: translateY(-50%);
  border-radius: 999px; background: var(--aether-ui-track); pointer-events: none;
}
.aether-slider-fill, .aether-progress-fill {
  display: block; block-size: 100%; border-radius: inherit;
  background: linear-gradient(90deg, var(--aether-ui-accent), light-dark(#138da9, #4dd2e8));
}
.aether-slider-thumb {
  position: absolute; inset-block-start: 50%; inline-size: 16px; block-size: 16px;
  border: 2px solid var(--aether-ui-accent); border-radius: 50%; background: #fff;
  box-shadow: 0 2px 6px #0004; transform: translate(-50%, -50%);
}
.aether-slider-thumb:dir(rtl) { transform: translate(50%, -50%); }
.aether-slider-range {
  appearance: none; position: absolute; inset: 0; inline-size: 100%; block-size: 100%;
  margin: 0; padding: 0; border: 0; opacity: 0; cursor: pointer;
}
.aether-slider-range::-webkit-slider-thumb { appearance: none; inline-size: 16px; block-size: 16px; }
.aether-slider-range::-moz-range-thumb { inline-size: 16px; block-size: 16px; border: 0; }
.aether-slider-control:has(:focus-visible) .aether-slider-thumb {
  outline: 2px solid var(--aether-ui-accent); outline-offset: 2px;
}
.aether-slider-value {
  min-inline-size: 44px; padding: 2px 6px; border-radius: 6px;
  border: 1px solid var(--aether-ui-border); background: var(--aether-ui-card);
  color: var(--aether-ui-muted); font: 11.5px ui-monospace, monospace;
  font-variant-numeric: tabular-nums; text-align: center;
}

.aether-progress, .aether-stacked-bar {
  display: block; inline-size: 100%; block-size: 6px; overflow: hidden;
  border-radius: 999px; background: var(--aether-ui-track);
}
.aether-stacked-bar { display: flex; }
.aether-stacked-segment { flex: none; block-size: 100%; }
.aether-crest { flex: none; vertical-align: middle; }

.aether-tooltip, .aether-popconfirm {
  position: fixed; max-inline-size: calc(100vw - 16px);
  border-radius: 10px; overflow-wrap: anywhere; box-shadow: var(--aether-ui-shadow);
}
.aether-tooltip {
  z-index: 10003; display: flex; align-items: center; gap: 6px;
  padding: 5px 9px; pointer-events: none; font-size: 11.5px;
  --aether-tooltip-bg: light-dark(#293249, #343e56);
  background: var(--aether-tooltip-bg); color: #f5f7ff;
  animation: aether-ui-enter 120ms ease-out;
}
.aether-tooltip-kbd {
  flex: none; padding: 1px 5px; border-radius: 4px;
  background: #ffffff26; font: 10px ui-monospace, monospace;
}
.aether-tooltip-arrow, .aether-popconfirm-arrow {
  position: absolute; inline-size: 8px; block-size: 8px; pointer-events: none;
  transform: translate(-50%, -50%) rotate(45deg);
}
.aether-tooltip-arrow { background: var(--aether-tooltip-bg); }
.aether-tooltip[data-side="top"] .aether-tooltip-arrow,
.aether-popconfirm[data-side="top"] .aether-popconfirm-arrow { top: 100%; }
.aether-tooltip[data-side="bottom"] .aether-tooltip-arrow,
.aether-popconfirm[data-side="bottom"] .aether-popconfirm-arrow { top: 0; }
.aether-tooltip[data-side="left"] .aether-tooltip-arrow { left: 100%; }
.aether-tooltip[data-side="right"] .aether-tooltip-arrow { left: 0; }

:is(.aether-toast, .aether-alert, .aether-popconfirm)[data-tone="info"] { --aether-tone: var(--aether-ui-info); }
:is(.aether-toast, .aether-alert, .aether-popconfirm)[data-tone="success"] { --aether-tone: var(--aether-ui-success); }
:is(.aether-toast, .aether-alert, .aether-popconfirm)[data-tone="warning"] { --aether-tone: var(--aether-ui-warning); }
:is(.aether-toast, .aether-alert, .aether-popconfirm)[data-tone="error"],
.aether-popconfirm[data-tone="danger"] { --aether-tone: var(--aether-ui-danger); }
.aether-notice-icon {
  display: grid; place-items: center; align-self: flex-start; flex: none;
  inline-size: 22px; block-size: 22px; border-radius: 50%; color: var(--aether-tone);
  background: color-mix(in srgb, var(--aether-tone) 11%, transparent);
}
.aether-toast-stack {
  position: fixed; z-index: 10002; top: 52px; right: 16px;
  inline-size: min(380px, calc(100vw - 32px));
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px; pointer-events: none;
}
.aether-toast {
  position: relative; display: flex; align-items: center; gap: 9px; overflow: hidden;
  max-inline-size: 100%; padding: 8px 12px; pointer-events: auto; overflow-wrap: anywhere;
  border: 1px solid var(--aether-ui-border); border-radius: 10px;
  background: color-mix(in srgb, var(--aether-ui-popover) 94%, transparent);
  backdrop-filter: blur(14px); box-shadow: var(--aether-ui-shadow);
  animation: aether-ui-enter 160ms var(--aether-ui-ease);
}
.aether-toast > .aether-button { flex: none; margin-inline-start: 2px; }
.aether-toast-progress {
  position: absolute; inset: auto 0 0; block-size: 2px; opacity: .58;
  background: var(--aether-tone); transform-origin: left;
  animation: aether-ui-countdown linear forwards;
}
.aether-toast[data-paused] .aether-toast-progress { animation-play-state: paused; }
@keyframes aether-ui-countdown { to { transform: scaleX(0); } }
@keyframes aether-ui-enter { from { opacity: 0; } }

.aether-alert {
  display: flex; align-items: flex-start; flex-wrap: wrap; gap: 8px;
  padding: 10px 12px; border-radius: 10px; overflow-wrap: anywhere;
  border: 1px solid color-mix(in srgb, var(--aether-tone) 24%, transparent);
  background: color-mix(in srgb, var(--aether-tone) 8%, var(--aether-ui-card));
}
.aether-alert[data-compact] { padding: 6px 9px; align-items: center; }
.aether-alert-body { flex: 1; min-inline-size: 0; }
.aether-alert-title { display: block; }
.aether-alert-message { color: var(--aether-ui-muted); }
.aether-alert-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-inline-start: auto; }

.aether-modal-scrim {
  position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; padding: 16px;
  background: light-dark(#26344f36, #10141e7a); backdrop-filter: blur(6px);
  animation: aether-ui-enter 160ms ease-out;
}
.aether-modal {
  display: flex; flex-direction: column; width: 460px; max-width: 100%; max-height: 100%;
  overflow: hidden; background: var(--aether-ui-popover); border: 1px solid var(--aether-ui-border);
  border-radius: 16px; box-shadow: 0 18px 52px light-dark(#23355b26, #0007);
}
.aether-modal-header {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 14px 16px; border-block-end: 1px solid var(--aether-ui-border);
}
.aether-modal-title { margin: 0; font-size: 15px; font-weight: 650; overflow-wrap: anywhere; }
.aether-modal-subtitle { margin: 3px 0 0; color: var(--aether-ui-muted); overflow-wrap: anywhere; }
.aether-modal-close { flex: none; }
.aether-modal-body { min-block-size: 0; padding: 16px; overflow: auto; }
.aether-modal-footer {
  display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px;
  padding: 11px 16px; border-block-start: 1px solid var(--aether-ui-border);
  background: color-mix(in srgb, var(--aether-ui-bg) 55%, var(--aether-ui-popover));
}

.aether-popconfirm {
  z-index: 10001; inline-size: 268px; border: 1px solid var(--aether-ui-border);
  background: var(--aether-ui-popover); animation: aether-ui-enter 140ms ease-out;
}
.aether-popconfirm-arrow { background: inherit; border: inherit; }
.aether-popconfirm[data-side="bottom"] .aether-popconfirm-arrow { border-right: 0; border-bottom: 0; }
.aether-popconfirm[data-side="top"] .aether-popconfirm-arrow { border-left: 0; border-top: 0; }
.aether-popconfirm-content {
  display: flex; flex-direction: column; gap: 10px; padding: 11px 12px;
  max-block-size: calc(100vh - 18px); overflow: auto;
}
.aether-popconfirm-header { display: flex; align-items: flex-start; gap: 8px; }
.aether-popconfirm-title { margin: 0; font-size: inherit; font-weight: 650; }
.aether-popconfirm-description { margin: 3px 0 0; color: var(--aether-ui-muted); }
.aether-popconfirm-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.aether-alert-title[hidden], .aether-tooltip-kbd[hidden], .aether-toast-progress[hidden],
.aether-modal-subtitle[hidden], .aether-modal-scrim[hidden] { display: none; }

@media (prefers-reduced-motion: reduce) {
  .aether-ui, .aether-ui *, .aether-ui *::after { animation: none !important; transition: none !important; }
  .aether-button:enabled:not([data-loading]):active { transform: none; }
  .aether-checkbox:enabled:active .aether-checkbox-mark,
  .aether-checkbox[data-variant="chip"]:enabled:active { transform: none; }
  .aether-toast-progress { display: none; }
}
@media (forced-colors: active) {
  .aether-switch-track, .aether-checkbox-mark, .aether-slider-track,
  .aether-progress, .aether-stacked-bar { border: 1px solid ButtonText; }
  .aether-checkbox[data-variant="chip"] { border-color: ButtonText; }
  .aether-switch[aria-checked="true"] .aether-switch-track,
  .aether-slider-fill, .aether-progress-fill, .aether-stacked-segment {
    forced-color-adjust: none; background: Highlight !important;
  }
  .aether-checkbox[aria-checked="true"] .aether-checkbox-mark,
  .aether-checkbox[data-variant="chip"][aria-checked="true"] {
    forced-color-adjust: none;
    background: Highlight; border-color: Highlight; color: HighlightText; box-shadow: none;
  }
  .aether-checkbox[data-variant="chip"][aria-checked="true"] .aether-checkbox-check {
    color: HighlightText;
  }
  .aether-ui .aether-checkbox:focus-visible,
  .aether-ui.aether-checkbox:focus-visible { outline-color: Highlight; }
  .aether-segmented-option[aria-checked="true"], .aether-listbox-option:is([aria-selected="true"], [data-active]) {
    outline: 1px solid Highlight; outline-offset: -1px;
  }
}
`;

const svgNamespace = 'http://www.w3.org/2000/svg';
let nextId = 0;

function uiElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  nested = false,
): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  element.className = nested ? className : `aether-ui ${className}`;
  element.setAttribute('data-aether-ui', '');
  return element;
}

export function createFieldError(doc: Document) {
  const element = uiElement(doc, 'p', 'aether-field-error', true);
  element.setAttribute('role', 'alert');
  element.hidden = true;
  return {
    element,
    setMessage(message = '') {
      element.hidden = !message;
      element.textContent = message;
    },
  };
}

interface AccessibleOptions {
  ariaLabel?: string;
}

interface ControlOptions extends AccessibleOptions {
  disabled?: boolean;
  signal?: AbortSignal;
}

interface ValueOptions<T> extends ControlOptions {
  value?: T;
  onChange?: (value: T) => void;
}

export interface UiOption<T extends string = string> {
  value: T;
  label: string;
}

function labelControl(element: Element, options: AccessibleOptions) {
  if (options.ariaLabel !== undefined) element.setAttribute('aria-label', options.ariaLabel);
}

export function createAetherCrestSvg(
  doc: Document,
  options: { size?: number; gradient?: boolean; className?: string } = {},
): SVGSVGElement {
  const size = String(options.size ?? 24);
  const crest = doc.createElementNS(svgNamespace, 'svg');
  crest.setAttribute('data-aether-ui', '');
  crest.setAttribute('viewBox', '0 0 24 24');
  crest.setAttribute('width', size);
  crest.setAttribute('height', size);
  crest.setAttribute('aria-hidden', 'true');
  crest.setAttribute(
    'class',
    options.className ? `aether-crest ${options.className}` : 'aether-crest',
  );

  let paint = 'currentColor';
  if (options.gradient) {
    const id = `aether-crest-gradient-${++nextId}`;
    const defs = doc.createElementNS(svgNamespace, 'defs');
    const gradient = doc.createElementNS(svgNamespace, 'linearGradient');
    defs.setAttribute('data-aether-ui', '');
    gradient.setAttribute('data-aether-ui', '');
    gradient.setAttribute('id', id);
    gradient.setAttribute('x1', '15%');
    gradient.setAttribute('y1', '10%');
    gradient.setAttribute('x2', '85%');
    gradient.setAttribute('y2', '92%');
    for (const [offset, color] of [
      ['0%', '#6482f6'],
      ['100%', '#43d9c8'],
    ] as const) {
      const stop = doc.createElementNS(svgNamespace, 'stop');
      stop.setAttribute('data-aether-ui', '');
      stop.setAttribute('offset', offset);
      stop.setAttribute('stop-color', color);
      gradient.append(stop);
    }
    defs.append(gradient);
    crest.append(defs);
    paint = `url(#${id})`;
  }
  const arch = doc.createElementNS(svgNamespace, 'path');
  arch.setAttribute('data-aether-ui', '');
  arch.setAttribute('d', 'M5.5 19 C7.5 13.2 9.6 8.4 12 4.5 C14.4 8.4 16.5 13.2 18.5 19');
  arch.setAttribute('fill', 'none');
  arch.setAttribute('stroke', paint);
  arch.setAttribute('stroke-width', '2.1');
  arch.setAttribute('stroke-linecap', 'round');
  arch.setAttribute('stroke-linejoin', 'round');
  const core = doc.createElementNS(svgNamespace, 'circle');
  core.setAttribute('data-aether-ui', '');
  core.setAttribute('class', 'aether-crest-core');
  core.setAttribute('cx', '12');
  core.setAttribute('cy', '15.4');
  core.setAttribute('r', '2.3');
  core.setAttribute('fill', options.gradient ? '#a882ff' : 'currentColor');
  crest.append(arch, core);
  return crest;
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonOptions extends ControlOptions {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'icon';
  type?: 'button' | 'submit';
  label?: string;
  icon?: Node;
  onClick?: (event: MouseEvent) => void;
}

export function createButton(doc: Document, options: ButtonOptions = {}) {
  const element = uiElement(doc, 'button', 'aether-button');
  element.type = options.type ?? 'button';
  element.disabled = options.disabled ?? false;
  element.setAttribute('data-variant', options.variant ?? 'secondary');
  element.setAttribute('data-size', options.size ?? 'md');
  labelControl(element, options);
  const content = uiElement(doc, 'span', 'aether-button-label', true);
  if (options.icon) content.append(options.icon);
  let label = options.label === undefined ? undefined : doc.createTextNode(options.label);
  if (label) content.append(label);
  const spinner = uiElement(doc, 'span', 'aether-spinner', true);
  spinner.setAttribute('aria-hidden', 'true');
  spinner.hidden = true;
  element.append(content, spinner);

  element.addEventListener('click', (event) => {
    if (element.disabled || !spinner.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!options.signal?.aborted) options.onClick?.(event);
  });
  return {
    element,
    setLabel(value: string) {
      if (!label) {
        label = doc.createTextNode(value);
        content.append(label);
      } else if (label.data !== value) label.data = value;
    },
    setVariant(variant: ButtonVariant) {
      if (element.getAttribute('data-variant') !== variant)
        element.setAttribute('data-variant', variant);
    },
    setLoading(loading: boolean) {
      spinner.hidden = !loading;
      if (loading) {
        element.setAttribute('data-loading', 'true');
        element.setAttribute('aria-busy', 'true');
        element.setAttribute('aria-disabled', 'true');
      } else {
        element.removeAttribute('data-loading');
        element.removeAttribute('aria-busy');
        element.removeAttribute('aria-disabled');
      }
    },
    setDisabled(disabled: boolean) {
      element.disabled = disabled;
    },
  };
}

export interface ToggleOptions extends ValueOptions<boolean> {
  label?: string;
}

export interface CheckboxOptions extends ToggleOptions {
  variant?: 'box' | 'chip';
}

function createCheckboxCheck(doc: Document) {
  const svg = doc.createElementNS(svgNamespace, 'svg');
  svg.setAttribute('data-aether-ui', '');
  svg.setAttribute('class', 'aether-checkbox-check');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(svgNamespace, 'path');
  path.setAttribute('data-aether-ui', '');
  path.setAttribute('d', 'M2.5 6.2 4.8 8.5 9.5 3.7');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function isActivationKey(event: KeyboardEvent) {
  return event.key === ' ' || event.key === 'Enter';
}

function createToggle(
  doc: Document,
  options: ToggleOptions,
  role: 'switch' | 'checkbox',
  mark: Element,
) {
  const element = uiElement(doc, 'button', `aether-${role}`);
  element.type = 'button';
  element.disabled = options.disabled ?? false;
  element.setAttribute('role', role);
  labelControl(element, options);
  mark.setAttribute('aria-hidden', 'true');
  element.append(mark);
  if (options.label !== undefined) element.append(doc.createTextNode(options.label));

  let value = false;
  function setValue(next: boolean) {
    value = next;
    element.setAttribute('aria-checked', String(value));
  }
  function toggle() {
    if (element.disabled) return;
    setValue(!value);
    options.onChange?.(value);
  }
  element.addEventListener('click', toggle, options);
  element.addEventListener(
    'keydown',
    (event) => {
      if (!isActivationKey(event) || event.defaultPrevented || element.disabled) return;
      event.preventDefault();
      if (!event.repeat) toggle();
    },
    options,
  );
  setValue(options.value ?? false);
  return {
    element,
    getValue: () => value,
    setValue,
    setDisabled(disabled: boolean) {
      element.disabled = disabled;
    },
  };
}

export function createSwitch(doc: Document, options: ToggleOptions = {}) {
  return createToggle(doc, options, 'switch', uiElement(doc, 'span', 'aether-switch-track', true));
}

export function createCheckbox(doc: Document, options: CheckboxOptions = {}) {
  const variant = options.variant ?? 'box';
  const check = createCheckboxCheck(doc);
  const mark = variant === 'box' ? uiElement(doc, 'span', 'aether-checkbox-mark', true) : check;
  if (variant === 'box') mark.append(check);
  const control = createToggle(doc, options, 'checkbox', mark);
  control.element.setAttribute('data-variant', variant);
  return control;
}

export interface SegmentedOptions<T extends string> extends ValueOptions<T> {
  options: readonly UiOption<T>[];
  value: T;
}

export function createSegmented<T extends string>(doc: Document, options: SegmentedOptions<T>) {
  const element = uiElement(doc, 'div', 'aether-segmented');
  element.setAttribute('role', 'radiogroup');
  labelControl(element, options);
  let value = options.value;
  let disabled = options.disabled ?? false;
  const segments = options.options.map((option) => {
    const button = uiElement(doc, 'button', 'aether-segmented-option', true);
    button.type = 'button';
    button.textContent = option.label;
    button.setAttribute('role', 'radio');
    element.append(button);
    return { button, value: option.value };
  });
  function render() {
    element.setAttribute('aria-disabled', String(disabled));
    const checkedIndex = segments.findIndex((segment) => segment.value === value);
    segments.forEach(({ button }, index) => {
      const checked = index === checkedIndex;
      button.setAttribute('aria-checked', String(checked));
      button.disabled = disabled;
      button.tabIndex = !disabled && index === Math.max(0, checkedIndex) ? 0 : -1;
    });
  }
  function setValue(next: T) {
    if (!segments.some((segment) => segment.value === next)) return;
    value = next;
    render();
  }
  function activate(next: T) {
    if (disabled || value === next) return;
    setValue(next);
    options.onChange?.(value);
  }
  segments.forEach(({ button, value }, index) => {
    button.addEventListener('click', () => activate(value), options);
    button.addEventListener(
      'keydown',
      (event) => {
        if (disabled || event.defaultPrevented) return;
        const key = event.key;
        if (isActivationKey(event)) {
          event.preventDefault();
          activate(value);
          return;
        }
        const direction =
          key === 'ArrowRight' || key === 'ArrowDown'
            ? 1
            : key === 'ArrowLeft' || key === 'ArrowUp'
              ? -1
              : 0;
        if (!direction) return;
        event.preventDefault();
        const next = segments[(index + direction + segments.length) % segments.length];
        if (next) {
          next.button.focus();
          activate(next.value);
        }
      },
      options,
    );
  });
  render();
  return {
    element,
    getValue: () => value,
    setValue,
    setDisabled(next: boolean) {
      disabled = next;
      render();
    },
  };
}

interface ListboxControl<T extends string> {
  element: HTMLElement;
  anchor: HTMLButtonElement | HTMLInputElement;
  options: AccessibleOptions & { signal?: AbortSignal };
  onSelect: (value: T) => void;
}

function createListbox<T extends string>(
  doc: Document,
  { element, anchor, options, onSelect }: ListboxControl<T>,
) {
  const list = uiElement(doc, 'div', 'aether-listbox', true);
  const id = `aether-listbox-${++nextId}`;
  list.setAttribute('id', id);
  list.setAttribute('role', 'listbox');
  labelControl(list, options);
  anchor.setAttribute('role', 'combobox');
  anchor.setAttribute('aria-controls', id);
  element.append(list);

  let items: { option: UiOption<T>; node: HTMLElement }[] = [];
  let active = -1;
  function highlight(index: number) {
    active = index;
    items.forEach(({ node }, i) => {
      if (i === index) node.setAttribute('data-active', '');
      else node.removeAttribute('data-active');
    });
    const node = items[index]?.node;
    if (node) {
      anchor.setAttribute('aria-activedescendant', `${id}-${index}`);
      node.scrollIntoView?.({ block: 'nearest' });
    } else anchor.removeAttribute('aria-activedescendant');
  }
  function close() {
    list.hidden = true;
    anchor.setAttribute('aria-expanded', 'false');
    highlight(-1);
  }
  function choose(value: T) {
    if (list.hidden || anchor.disabled) return;
    close();
    onSelect(value);
  }
  function update(entries: readonly UiOption<T>[], selected: string | undefined) {
    close();
    items = entries.map((option, index) => {
      const node = uiElement(doc, 'div', 'aether-listbox-option', true);
      node.setAttribute('id', `${id}-${index}`);
      node.setAttribute('role', 'option');
      node.setAttribute('aria-selected', String(option.value === selected));
      node.textContent = option.label;
      node.addEventListener('mousedown', (event) => {
        if (!options.signal?.aborted) event.preventDefault();
      });
      node.addEventListener('click', () => {
        if (!options.signal?.aborted) choose(option.value);
      });
      return { option, node };
    });
    list.replaceChildren(...items.map(({ node }) => node));
  }
  function open(selected?: string, fromEnd = false) {
    if (anchor.disabled || items.length === 0) return;
    list.hidden = false;
    anchor.setAttribute('aria-expanded', 'true');
    const index = items.findIndex(({ option }) => option.value === selected);
    highlight(index >= 0 ? index : fromEnd ? items.length - 1 : 0);
  }
  function handleKey(event: KeyboardEvent, selected?: string, editable = false) {
    if (event.defaultPrevented || event.isComposing || anchor.disabled) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!items.length) return;
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        if (list.hidden) open(selected, step === -1);
        else highlight((active + step + items.length) % items.length);
        return;
      }
      case 'Home':
      case 'End':
        if (!editable && !list.hidden) {
          event.preventDefault();
          highlight(event.key === 'Home' ? 0 : items.length - 1);
        }
        return;
      case 'Escape':
        if (!list.hidden) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        return;
      case 'Tab':
        close();
        return;
      case ' ':
        if (editable) return;
        break;
      case 'Enter':
        break;
      default:
        return;
    }
    if (list.hidden) {
      if (!editable) {
        event.preventDefault();
        open(selected);
      }
      return;
    }
    event.preventDefault();
    const item = items[active];
    if (item) choose(item.option.value);
  }
  element.addEventListener(
    'focusout',
    (event) => {
      if (!element.contains(event.relatedTarget as Node | null)) close();
    },
    options,
  );
  close();
  return { list, update, open, close, handleKey };
}

export interface SelectOptions<T extends string> extends ValueOptions<T> {
  options: readonly UiOption<T>[];
  placeholder?: string;
}

export function createSelect<T extends string>(doc: Document, options: SelectOptions<T>) {
  const element = uiElement(doc, 'div', 'aether-select');
  const trigger = uiElement(doc, 'button', 'aether-select-trigger', true);
  trigger.type = 'button';
  trigger.disabled = options.disabled ?? false;
  labelControl(trigger, options);
  const label = doc.createElement('span');
  label.setAttribute('data-aether-ui', '');
  const chevron = uiElement(doc, 'span', 'aether-select-chevron', true);
  chevron.setAttribute('aria-hidden', 'true');
  trigger.append(label, chevron);
  element.append(trigger);

  let entries = options.options;
  let value: T | undefined;
  const popup = createListbox<T>(doc, {
    element,
    anchor: trigger,
    options,
    onSelect(next) {
      if (next === value) return;
      setValue(next);
      options.onChange?.(next);
    },
  });
  function setValue(next: T | undefined) {
    const selected = entries.find((option) => option.value === next);
    value = selected?.value;
    label.textContent = selected?.label ?? options.placeholder ?? '';
    if (selected) trigger.removeAttribute('data-placeholder');
    else trigger.setAttribute('data-placeholder', '');
    popup.update(entries, value);
  }
  trigger.addEventListener(
    'click',
    () => {
      if (popup.list.hidden) popup.open(value);
      else popup.close();
    },
    options,
  );
  trigger.addEventListener('keydown', (event) => popup.handleKey(event, value), options);
  setValue(options.value);
  return {
    element,
    getValue: () => value,
    setValue,
    setOptions(next: readonly UiOption<T>[]) {
      entries = next;
      setValue(value);
    },
    setDisabled(disabled: boolean) {
      trigger.disabled = disabled;
      if (disabled) popup.close();
    },
  };
}

export interface InputOptions extends ValueOptions<string> {
  placeholder?: string;
  type?: 'text' | 'search' | 'password' | 'email' | 'url';
}

export function createInput(doc: Document, options: InputOptions = {}) {
  const element = uiElement(doc, 'input', 'aether-input');
  element.type = options.type ?? 'text';
  element.value = options.value ?? '';
  element.disabled = options.disabled ?? false;
  labelControl(element, options);
  if (options.placeholder !== undefined) element.setAttribute('placeholder', options.placeholder);
  element.addEventListener(
    'input',
    () => {
      if (!element.disabled) options.onChange?.(element.value);
    },
    options,
  );
  return {
    element,
    getValue: () => element.value,
    setValue(value: string) {
      element.value = value;
    },
    setDisabled(disabled: boolean) {
      element.disabled = disabled;
    },
  };
}

export interface ComboboxOptions extends ValueOptions<string> {
  options: readonly UiOption[];
  placeholder?: string;
  clearLabel?: string;
  onCommit?: (value: string) => void;
}

export function createCombobox(doc: Document, options: ComboboxOptions) {
  const element = uiElement(doc, 'div', 'aether-combobox');
  const input = uiElement(doc, 'input', 'aether-input', true);
  input.type = 'text';
  input.disabled = options.disabled ?? false;
  if (options.placeholder !== undefined) input.setAttribute('placeholder', options.placeholder);
  input.setAttribute('aria-autocomplete', 'list');
  labelControl(input, options);
  const clear = uiElement(doc, 'button', 'aether-combobox-clear', true);
  clear.type = 'button';
  clear.setAttribute('aria-label', options.clearLabel ?? '清空');
  clear.textContent = '×';
  element.append(input, clear);

  let entries = options.options;
  let value = '';
  let editing = false;
  const popup = createListbox(doc, {
    element,
    anchor: input,
    options,
    onSelect: changeValue,
  });
  function refresh(open = false) {
    clear.hidden = value === '';
    clear.disabled = input.disabled;
    const query = options.onCommit && !editing ? '' : value.trim().toLowerCase();
    popup.update(
      entries.filter(
        ({ label, value: candidate }) =>
          label.toLowerCase().includes(query) || candidate.toLowerCase().includes(query),
      ),
      value,
    );
    if (open) popup.open(value);
  }
  function setValue(next: string) {
    editing = false;
    input.value = next;
    value = input.value;
    refresh();
  }
  function changeValue(next: string) {
    const previous = value;
    setValue(next);
    if (value !== previous) options.onChange?.(value);
    options.onCommit?.(value);
  }
  input.addEventListener(
    'input',
    (event) => {
      if (input.disabled || (event as InputEvent).isComposing) return;
      const previous = value;
      editing = true;
      value = input.value;
      refresh(true);
      if (value !== previous) options.onChange?.(value);
    },
    options,
  );
  input.addEventListener('click', () => popup.open(value), options);
  input.addEventListener(
    'change',
    () => {
      if (editing && options.onCommit) changeValue(input.value);
    },
    options,
  );
  input.addEventListener(
    'keydown',
    (event) => {
      popup.handleKey(event, value, true);
      if (
        event.key === 'Enter' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        editing &&
        options.onCommit
      ) {
        event.preventDefault();
        changeValue(input.value);
      }
    },
    options,
  );
  clear.addEventListener(
    'mousedown',
    (event) => {
      if (options.onCommit) event.preventDefault();
    },
    options,
  );
  clear.addEventListener(
    'click',
    () => {
      if (clear.disabled) return;
      input.focus();
      changeValue('');
      popup.open();
    },
    options,
  );
  setValue(options.value ?? '');
  return {
    element,
    input,
    getValue: () => value,
    setValue,
    setOptions(next: readonly UiOption[]) {
      const open = !popup.list.hidden;
      entries = next;
      refresh(open);
    },
    setDisabled(disabled: boolean) {
      input.disabled = disabled;
      refresh();
    },
  };
}

export interface SliderOptions extends ValueOptions<number> {
  min?: number;
  max?: number;
  step?: number;
  formatValue?: (value: number) => string;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

export function createSlider(doc: Document, options: SliderOptions = {}) {
  const element = uiElement(doc, 'div', 'aether-slider');
  const control = uiElement(doc, 'div', 'aether-slider-control', true);
  const track = uiElement(doc, 'div', 'aether-slider-track', true);
  const fill = uiElement(doc, 'span', 'aether-slider-fill', true);
  const thumb = uiElement(doc, 'span', 'aether-slider-thumb', true);
  const input = uiElement(doc, 'input', 'aether-slider-range', true);
  const output = uiElement(doc, 'span', 'aether-slider-value', true);
  const min = finiteOr(options.min, 0);
  const max = Math.max(min, finiteOr(options.max, 100));
  const proposedStep = finiteOr(options.step, 1);
  const step = proposedStep > 0 ? proposedStep : 1;
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  labelControl(input, options);
  track.setAttribute('aria-hidden', 'true');
  output.setAttribute('aria-hidden', 'true');
  track.append(fill, thumb);
  control.append(track, input);
  element.append(control, output);

  let value = min;
  function setValue(next: number) {
    const bounded = Math.min(max, Math.max(min, finiteOr(next, min)));
    const steps = (bounded - min) / step;
    let snapped = min + Math.round(steps + steps * Number.EPSILON) * step;
    if (snapped > max && snapped - max > Math.abs(max) * Number.EPSILON * 2) snapped -= step;
    input.value = String(Math.min(max, Math.max(min, Number(snapped.toPrecision(15)))));
    value = Number(input.value);
    const percent = `${max === min ? 0 : ((value - min) / (max - min)) * 100}%`;
    fill.style.inlineSize = percent;
    thumb.style.insetInlineStart = percent;
    output.textContent = options.formatValue?.(value) ?? String(value);
    if (options.formatValue) input.setAttribute('aria-valuetext', output.textContent);
  }
  function setDisabled(disabled: boolean) {
    input.disabled = disabled;
    element.setAttribute('aria-disabled', String(disabled));
  }
  input.addEventListener(
    'input',
    () => {
      if (input.disabled) return;
      const previous = value;
      setValue(Number(input.value));
      if (value !== previous) options.onChange?.(value);
    },
    options,
  );
  setValue(options.value ?? min);
  setDisabled(options.disabled ?? false);
  return { element, getValue: () => value, setValue, setDisabled };
}

export interface ProgressBarOptions extends AccessibleOptions {
  value?: number;
  max?: number;
}

export function createProgressBar(doc: Document, options: ProgressBarOptions = {}) {
  const element = uiElement(doc, 'div', 'aether-progress');
  const fill = uiElement(doc, 'span', 'aether-progress-fill', true);
  const proposedMax = finiteOr(options.max, 100);
  const max = proposedMax > 0 ? proposedMax : 100;
  element.setAttribute('role', 'progressbar');
  element.setAttribute('aria-valuemin', '0');
  element.setAttribute('aria-valuemax', String(max));
  labelControl(element, options);
  element.append(fill);

  function setValue(value: number) {
    const bounded = Math.max(0, Math.min(max, finiteOr(value, 0)));
    fill.style.inlineSize = `${(bounded / max) * 100}%`;
    element.setAttribute('aria-valuenow', String(bounded));
  }
  setValue(options.value ?? 0);
  return { element, setValue };
}

export interface StackedBarSegment {
  label: string;
  value: number;
  color: string;
}

export interface StackedBarOptions extends AccessibleOptions {
  segments?: readonly StackedBarSegment[];
}

export function createStackedBar(doc: Document, options: StackedBarOptions = {}) {
  const element = uiElement(doc, 'div', 'aether-stacked-bar');
  element.setAttribute('role', 'img');
  function setSegments(segments: readonly StackedBarSegment[]) {
    const visible = segments.filter(({ value }) => Number.isFinite(value) && value > 0);
    const scale = visible.reduce((largest, { value }) => Math.max(largest, value), 0);
    const total = visible.reduce((sum, { value }) => sum + value / scale, 0);
    const labels = visible.map(({ label, value }) => `${label} ${value}`);
    element.setAttribute('aria-label', [options.ariaLabel, ...labels].filter(Boolean).join(' · '));
    element.replaceChildren(
      ...visible.map(({ color, value, label }) => {
        const node = uiElement(doc, 'span', 'aether-stacked-segment', true);
        node.title = `${label} ${value}`;
        node.style.inlineSize = `${(value / scale / total) * 100}%`;
        node.style.background = color;
        return node;
      }),
    );
  }
  setSegments(options.segments ?? []);
  return { element, setSegments };
}

const transientToastStyles = new WeakMap<HTMLStyleElement, number>();
const uiKitStyleSelector = 'style[data-aether-ui="ui-kit-style"]';

export function ensureUiKitStyle(doc: Document, target?: ParentNode): HTMLStyleElement {
  const scope = target ?? doc;
  const existing = scope.querySelector<HTMLStyleElement>(uiKitStyleSelector);
  if (existing) {
    transientToastStyles.delete(existing);
    if (existing.textContent !== AETHER_UI_CSS) existing.textContent = AETHER_UI_CSS;
    return existing;
  }

  const style = doc.createElement('style');
  style.setAttribute('data-aether-ui', 'ui-kit-style');
  style.textContent = AETHER_UI_CSS;
  const mount = scope === doc ? (doc.head ?? doc.documentElement) : scope;
  mount.append(style);
  return style;
}

function overlayContainer(doc: Document, container?: ParentNode): ParentNode {
  return container ?? doc.body ?? doc.documentElement;
}

function ensureOverlayStyle(doc: Document, container: ParentNode) {
  const root = container.getRootNode?.() ?? container;
  ensureUiKitStyle(doc, root.nodeType === 11 ? (root as DocumentFragment) : undefined);
}

type VerticalPlacement = 'top' | 'bottom';
export type TooltipPlacement = VerticalPlacement | 'left' | 'right';

const oppositePlacement = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
} as const;

function clampOverlayCoordinate(value: number, size: number, margin: number) {
  const inset = Math.min(margin, Math.max(0, size / 2));
  return Math.min(Math.max(value, inset), Math.max(inset, size - inset));
}

function placeOverlay(
  doc: Document,
  anchor: HTMLElement,
  overlay: HTMLElement,
  arrow: HTMLElement,
  preferred: TooltipPlacement,
) {
  const margin = 8;
  const gap = 8;
  const viewportWidth = doc.documentElement.clientWidth || doc.defaultView?.innerWidth || 0;
  const viewportHeight = doc.documentElement.clientHeight || doc.defaultView?.innerHeight || 0;
  const rect = anchor.getBoundingClientRect();
  overlay.style.left = '0px';
  overlay.style.top = '0px';
  const { width, height } = overlay.getBoundingClientRect();
  const vertical = preferred === 'top' || preferred === 'bottom';
  const room = {
    top: rect.top,
    bottom: viewportHeight - rect.bottom,
    left: rect.left,
    right: viewportWidth - rect.right,
  };
  const opposite = oppositePlacement[preferred];
  const side =
    room[preferred] < (vertical ? height : width) + margin + gap && room[opposite] > room[preferred]
      ? opposite
      : preferred;
  const centerX = (rect.left + rect.right) / 2;
  const centerY = (rect.top + rect.bottom) / 2;
  const left = clampOverlayCoordinate(
    side === 'left'
      ? rect.left - width - gap
      : side === 'right'
        ? rect.right + gap
        : centerX - width / 2,
    viewportWidth - width,
    margin,
  );
  const top = clampOverlayCoordinate(
    side === 'top'
      ? rect.top - height - gap
      : side === 'bottom'
        ? rect.bottom + gap
        : centerY - height / 2,
    viewportHeight - height,
    margin,
  );
  overlay.setAttribute('data-side', side);
  overlay.style.left = `${left}px`;
  overlay.style.top = `${top}px`;
  arrow.style.left = vertical ? `${clampOverlayCoordinate(centerX - left, width, 10)}px` : '';
  arrow.style.top = vertical ? '' : `${clampOverlayCoordinate(centerY - top, height, 10)}px`;
}

function watchOverlayPosition(doc: Document, position: () => void, signal: AbortSignal) {
  doc.defaultView?.addEventListener('resize', position, { signal });
  doc.defaultView?.addEventListener('scroll', position, { capture: true, passive: true, signal });
}

function describeTarget(target: HTMLElement, id: string, describe: boolean) {
  const ids = new Set(target.getAttribute('aria-describedby')?.match(/\S+/g));
  if (describe) ids.add(id);
  else ids.delete(id);
  if (ids.size) target.setAttribute('aria-describedby', [...ids].join(' '));
  else target.removeAttribute('aria-describedby');
}

export interface TooltipOptions {
  text: string;
  shortcut?: string | null;
  placement?: TooltipPlacement;
  delayMs?: number;
  container?: ParentNode;
}

export interface Tooltip {
  update(options: Partial<TooltipOptions>): void;
  hide(): void;
  destroy(): void;
}

export function attachTooltip(
  doc: Document,
  target: HTMLElement,
  options: TooltipOptions,
): Tooltip {
  const tooltip = uiElement(doc, 'div', 'aether-tooltip');
  const text = doc.createElement('span');
  text.setAttribute('data-aether-ui', '');
  const shortcut = uiElement(doc, 'kbd', 'aether-tooltip-kbd', true);
  const arrow = uiElement(doc, 'span', 'aether-tooltip-arrow', true);
  const id = `aether-tooltip-${++nextId}`;
  tooltip.setAttribute('id', id);
  tooltip.setAttribute('role', 'tooltip');
  arrow.setAttribute('aria-hidden', 'true');
  tooltip.append(text, shortcut, arrow);

  const listeners = new AbortController();
  let positionListeners: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered = false;
  let focused = false;
  let settings = options;

  function position() {
    placeOverlay(doc, target, tooltip, arrow, settings.placement ?? 'top');
  }

  function mount() {
    const container = overlayContainer(doc, settings.container);
    ensureOverlayStyle(doc, container);
    if (tooltip.parentNode !== container) container.append(tooltip);
    position();
  }

  function hide() {
    clearTimeout(timer);
    timer = undefined;
    positionListeners?.abort();
    if (positionListeners) {
      tooltip.remove();
      describeTarget(target, id, false);
      positionListeners = undefined;
    }
  }

  function show() {
    timer = undefined;
    if (!target.isConnected) return;
    mount();
    describeTarget(target, id, true);
    positionListeners = new AbortController();
    const { signal } = positionListeners;
    watchOverlayPosition(doc, position, signal);
    doc.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
          event.preventDefault();
          hide();
        }
      },
      { signal },
    );
  }

  function schedule() {
    if (timer !== undefined || positionListeners) return;
    const delay = finiteOr(settings.delayMs, 350);
    if (delay <= 0) show();
    else timer = setTimeout(show, delay);
  }

  function update(next: Partial<TooltipOptions>) {
    if (listeners.signal.aborted) return;
    settings = { ...settings, ...next };
    text.textContent = settings.text;
    shortcut.textContent = settings.shortcut ?? '';
    shortcut.hidden = !settings.shortcut;
    if (positionListeners) mount();
  }

  const listenerOptions = { signal: listeners.signal };
  target.addEventListener(
    'mouseenter',
    () => {
      hovered = true;
      schedule();
    },
    listenerOptions,
  );
  target.addEventListener(
    'mouseleave',
    () => {
      hovered = false;
      if (!focused) hide();
    },
    listenerOptions,
  );
  target.addEventListener(
    'focus',
    () => {
      focused = true;
      schedule();
    },
    listenerOptions,
  );
  target.addEventListener(
    'blur',
    () => {
      focused = false;
      if (!hovered) hide();
    },
    listenerOptions,
  );
  target.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (positionListeners) event.preventDefault();
      hide();
    },
    listenerOptions,
  );
  update({});

  return {
    update,
    hide,
    destroy() {
      listeners.abort();
      hide();
    },
  };
}

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

const noticeSymbols: Record<NoticeTone | 'danger', string> = {
  info: 'ℹ',
  success: '✓',
  warning: '!',
  error: '×',
  danger: '!',
};

function setNoticeTone(element: HTMLElement, icon: HTMLElement, tone: NoticeTone | 'danger') {
  element.setAttribute('data-tone', tone);
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = noticeSymbols[tone];
}

function setContent(element: HTMLElement, content?: string | Node) {
  element.replaceChildren();
  element.textContent = typeof content === 'string' ? content : '';
  if (content && typeof content !== 'string') element.append(content);
}

export interface ToastOptions {
  message: string | Node;
  tone?: NoticeTone;
  key?: string;
  durationMs?: number;
  action?: { label: string; onClick: () => void };
}

export interface ToastManager {
  show(options: ToastOptions): HTMLDivElement | undefined;
  clear(): void;
  destroy(): void;
}

function acquireToastStyle(doc: Document, container: ParentNode) {
  const root = container.getRootNode?.();
  const scope = root?.nodeType === 11 ? (root as DocumentFragment) : doc;
  const existing = scope.querySelector<HTMLStyleElement>(uiKitStyleSelector);
  const style = existing ?? ensureUiKitStyle(doc, scope);
  const users = existing ? transientToastStyles.get(style) : 0;
  if (users === undefined) return () => {};
  transientToastStyles.set(style, users + 1);
  return () => {
    const remaining = transientToastStyles.get(style);
    if (remaining === 1) {
      transientToastStyles.delete(style);
      style.remove();
    } else if (remaining !== undefined) transientToastStyles.set(style, remaining - 1);
  };
}

interface SharedStack {
  element: HTMLDivElement;
  references: number;
  update(): void;
  disconnectIfEmpty(): void;
}

const toastStacks = new WeakMap<Document, SharedStack>();

function createToastStack(doc: Document, customContainer?: ParentNode): SharedStack {
  const element = uiElement(doc, 'div', 'aether-toast-stack');
  element.setAttribute('data-aether-ui', 'toast-stack');
  const view = doc.defaultView;
  let listening = false;
  let releaseStyle: (() => void) | undefined;
  let observed: Element | undefined;
  let observer: ResizeObserver | undefined;

  function position() {
    if (!element.childElementCount) return;
    let anchor: Element | undefined;
    let bounds: DOMRect | undefined;
    for (const candidate of doc.querySelectorAll(chat.conversation)) {
      anchor ??= candidate;
      const rect = candidate.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        anchor = candidate;
        bounds = rect;
        break;
      }
    }
    if (anchor !== observed) {
      observer?.disconnect();
      observer = undefined;
      observed = anchor;
      if (anchor && view?.ResizeObserver) {
        observer = new view.ResizeObserver(position);
        observer.observe(anchor);
      }
    }
    const viewportWidth = view?.innerWidth ?? doc.documentElement.clientWidth;
    element.style.top = bounds ? `${Math.max(Math.round(bounds.top) + 12, 52)}px` : '';
    element.style.right = bounds
      ? `${Math.max(16, Math.round(viewportWidth - bounds.right) + 16)}px`
      : '';
    element.style.inlineSize = bounds ? `${Math.min(380, Math.max(220, bounds.width - 32))}px` : '';
  }

  return {
    element,
    references: 0,
    update() {
      const container = overlayContainer(doc, customContainer);
      releaseStyle ??= acquireToastStyle(doc, container);
      if (element.parentNode !== container) container.append(element);
      if (!listening && view) {
        view.addEventListener('resize', position);
        listening = true;
      }
      position();
    },
    disconnectIfEmpty() {
      if (element.childElementCount) return;
      releaseStyle?.();
      releaseStyle = undefined;
      if (listening) view?.removeEventListener('resize', position);
      listening = false;
      observer?.disconnect();
      observer = undefined;
      observed = undefined;
    },
  };
}

export function createToastManager(
  doc: Document,
  options: { container?: ParentNode; defaultDurationMs?: number } = {},
): ToastManager {
  const shared = options.container === undefined;
  const stack =
    (shared ? toastStacks.get(doc) : undefined) ?? createToastStack(doc, options.container);
  if (shared) toastStacks.set(doc, stack);
  ++stack.references;
  const dismissals = new Set<() => void>();
  const keyed = new Map<string, () => void>();
  const defaultDuration = finiteOr(options.defaultDurationMs, 4000);
  let destroyed = false;

  function clear() {
    for (const dismiss of dismissals) dismiss();
  }

  function show({ message, tone = 'info', key, durationMs, action }: ToastOptions) {
    if (destroyed) return;

    const toast = uiElement(doc, 'div', 'aether-toast', true);
    const icon = uiElement(doc, 'span', 'aether-notice-icon', true);
    const content = doc.createElement('span');
    content.setAttribute('data-aether-ui', '');
    const progress = uiElement(doc, 'span', 'aether-toast-progress', true);
    setNoticeTone(toast, icon, tone);
    setContent(content, message);
    toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    progress.setAttribute('aria-hidden', 'true');
    toast.append(icon, content, progress);

    const duration = Math.max(0, Math.min(finiteOr(durationMs, defaultDuration), 2_147_483_647));
    progress.hidden = duration === 0;
    progress.style.animationDuration = `${duration}ms`;
    let remaining = duration;
    let started = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listeners = new AbortController();
    const now = () => (doc.defaultView?.performance ?? performance).now();

    function dismiss() {
      clearTimeout(timer);
      listeners.abort();
      toast.remove();
      dismissals.delete(dismiss);
      if (key !== undefined) keyed.delete(key);
      stack.disconnectIfEmpty();
    }

    if (action) {
      const button = createButton(doc, {
        variant: 'ghost',
        size: 'sm',
        label: action.label,
        ariaLabel: action.label,
        signal: listeners.signal,
        onClick() {
          try {
            action.onClick();
          } finally {
            if (!listeners.signal.aborted) dismiss();
          }
        },
      });
      toast.append(button.element);
    }

    function resume() {
      started = now();
      timer = setTimeout(dismiss, remaining);
    }

    if (duration > 0) {
      toast.addEventListener(
        'mouseenter',
        () => {
          if (timer === undefined) return;
          clearTimeout(timer);
          timer = undefined;
          remaining = Math.max(0, remaining - (now() - started));
          toast.setAttribute('data-paused', '');
        },
        listeners,
      );
      toast.addEventListener(
        'mouseleave',
        () => {
          if (timer !== undefined) return;
          toast.removeAttribute('data-paused');
          resume();
        },
        listeners,
      );
      resume();
    }

    stack.element.append(toast);
    if (key !== undefined) {
      keyed.get(key)?.();
      keyed.set(key, dismiss);
    }
    dismissals.add(dismiss);
    stack.update();
    return toast;
  }

  return {
    show,
    clear,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clear();
      if (--stack.references === 0) {
        stack.element.remove();
        if (shared) toastStacks.delete(doc);
      }
    },
  };
}

export interface AlertOptions {
  message: string | Node;
  title?: string;
  tone?: NoticeTone;
  compact?: boolean;
  actions?: readonly Node[];
}

export interface Alert {
  element: HTMLDivElement;
  setMessage(message: string | Node): void;
  setTitle(title?: string): void;
  setTone(tone: NoticeTone): void;
}

export function createAlert(doc: Document, options: AlertOptions): Alert {
  ensureUiKitStyle(doc);
  const element = uiElement(doc, 'div', 'aether-alert');
  const icon = uiElement(doc, 'span', 'aether-notice-icon', true);
  const body = uiElement(doc, 'div', 'aether-alert-body', true);
  const title = uiElement(doc, 'strong', 'aether-alert-title', true);
  const message = uiElement(doc, 'div', 'aether-alert-message', true);
  body.append(title, message);
  element.append(icon, body);
  if (options.compact) element.setAttribute('data-compact', '');
  if (options.actions?.length) {
    const actions = uiElement(doc, 'div', 'aether-alert-actions', true);
    actions.append(...options.actions);
    element.append(actions);
  }

  function setMessage(content: string | Node) {
    setContent(message, content);
  }
  function setTitle(content?: string) {
    title.textContent = content ?? '';
    title.hidden = !content;
  }
  function setTone(tone: NoticeTone) {
    setNoticeTone(element, icon, tone);
    element.setAttribute('role', tone === 'warning' || tone === 'error' ? 'alert' : 'status');
  }
  setMessage(options.message);
  setTitle(options.title);
  setTone(options.tone ?? 'info');
  return { element, setMessage, setTitle, setTone };
}

function focusedElement(doc: Document, container: ParentNode): Element | null {
  const scope = container.getRootNode?.();
  let active = scope && 'host' in scope ? (scope as ShadowRoot).activeElement : doc.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function restoreFocus(element: Element | null) {
  if (element?.isConnected && 'focus' in element && typeof element.focus === 'function') {
    element.focus({ preventScroll: true });
  }
}

export interface ModalOptions {
  title: string;
  subtitle?: string;
  body?: string | Node;
  footer?: readonly Node[];
  container?: ParentNode;
  closeLabel?: string;
  onClose?: () => void;
}

export interface Modal {
  root: HTMLDivElement;
  dialog: HTMLDivElement;
  open(): void;
  close(): void;
  isOpen(): boolean;
  setTitle(title: string): void;
}

export function createModal(doc: Document, options: ModalOptions): Modal {
  const root = uiElement(doc, 'div', 'aether-modal-scrim');
  const dialog = uiElement(doc, 'div', 'aether-modal', true);
  const header = uiElement(doc, 'div', 'aether-modal-header', true);
  const heading = doc.createElement('div');
  heading.setAttribute('data-aether-ui', '');
  const title = uiElement(doc, 'h2', 'aether-modal-title', true);
  const subtitle = uiElement(doc, 'p', 'aether-modal-subtitle', true);
  const body = uiElement(doc, 'div', 'aether-modal-body', true);
  const id = `aether-modal-${++nextId}`;
  const closeLabel = options.closeLabel ?? '关闭';
  const closeButton = createButton(doc, {
    label: '×',
    variant: 'ghost',
    size: 'icon',
    ariaLabel: closeLabel,
    onClick: close,
  }).element;
  closeButton.className += ' aether-modal-close';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', `${id}-title`);
  dialog.tabIndex = -1;
  title.setAttribute('id', `${id}-title`);
  heading.append(title);
  if (options.subtitle) {
    subtitle.setAttribute('id', `${id}-subtitle`);
    subtitle.textContent = options.subtitle;
    dialog.setAttribute('aria-describedby', `${id}-subtitle`);
    heading.append(subtitle);
  }
  header.append(heading, closeButton);
  setContent(body, options.body);
  dialog.append(header, body);
  if (options.footer?.length) {
    const footer = uiElement(doc, 'div', 'aether-modal-footer', true);
    footer.append(...options.footer);
    dialog.append(footer);
  }
  root.hidden = true;
  root.append(dialog);

  const container = overlayContainer(doc, options.container);
  let listeners: AbortController | undefined;
  let previousFocus: Element | null = null;

  function setTitle(next: string) {
    title.textContent = next;
  }

  function open() {
    if (listeners) return;
    ensureOverlayStyle(doc, container);
    previousFocus = focusedElement(doc, container) ?? doc.activeElement;
    listeners = new AbortController();
    root.hidden = false;
    container.append(root);
    dialog.focus({ preventScroll: true });
    doc.addEventListener('keydown', onKeyDown, listeners);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]',
        ),
      ).filter(
        (item) =>
          item.tabIndex >= 0 &&
          !item.matches(':disabled') &&
          !item.closest('[hidden], [inert]') &&
          (item.getClientRects?.().length ?? 1) > 0,
      );
      const active = focusedElement(doc, container);
      const index = items.findIndex((item) => item === active);
      if (index === -1 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault();
        ((event.shiftKey ? items.at(-1) : items[0]) ?? dialog).focus();
      }
    }
  }

  function close() {
    if (!listeners) return;
    listeners.abort();
    listeners = undefined;
    root.hidden = true;
    root.remove();
    const focus = previousFocus;
    previousFocus = null;
    restoreFocus(focus);
    options.onClose?.();
  }

  root.addEventListener('click', (event) => {
    if (event.target === root) close();
  });
  setTitle(options.title);
  return { root, dialog, open, close, isOpen: () => listeners !== undefined, setTitle };
}

export interface PopConfirmOptions {
  anchor: HTMLElement;
  title: string;
  description?: string | Node;
  tone?: 'warning' | 'danger';
  placement?: VerticalPlacement;
  container?: ParentNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void | Promise<void>;
}

export interface PopConfirm {
  element: HTMLDivElement;
  close(): void;
}

export function createPopConfirm(doc: Document, options: PopConfirmOptions): PopConfirm {
  const element = uiElement(doc, 'div', 'aether-popconfirm');
  const arrow = uiElement(doc, 'span', 'aether-popconfirm-arrow', true);
  const content = uiElement(doc, 'div', 'aether-popconfirm-content', true);
  const header = uiElement(doc, 'div', 'aether-popconfirm-header', true);
  const icon = uiElement(doc, 'span', 'aether-notice-icon', true);
  const heading = doc.createElement('div');
  heading.setAttribute('data-aether-ui', '');
  const title = uiElement(doc, 'h3', 'aether-popconfirm-title', true);
  const actions = uiElement(doc, 'div', 'aether-popconfirm-actions', true);
  const error = createFieldError(doc);
  const tone = options.tone ?? 'warning';
  const { anchor } = options;
  const container = overlayContainer(doc, options.container);
  const listeners = new AbortController();
  const { signal } = listeners;
  const id = `aether-popconfirm-${++nextId}`;

  function close(restoreAnchor = true) {
    if (signal.aborted) return;
    listeners.abort();
    const focusInside = element.contains(focusedElement(doc, container));
    element.remove();
    if (restoreAnchor && focusInside) restoreFocus(anchor);
  }

  const cancel = createButton(doc, {
    label: options.cancelLabel ?? '取消',
    variant: 'ghost',
    size: 'sm',
    signal,
    onClick: () => close(),
  });
  const confirm = createButton(doc, {
    label: options.confirmLabel ?? '确认',
    variant: tone === 'danger' ? 'danger' : 'primary',
    size: 'sm',
    signal,
    onClick: () => void runConfirmation(),
  });

  async function runConfirmation() {
    error.setMessage();
    confirm.setLoading(true);
    try {
      await options.onConfirm();
      close();
    } catch {
      if (!signal.aborted) {
        error.setMessage('操作失败，请重试。');
        position();
      }
    } finally {
      confirm.setLoading(false);
    }
  }

  setNoticeTone(element, icon, tone);
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-labelledby', `${id}-title`);
  title.setAttribute('id', `${id}-title`);
  title.textContent = options.title;
  heading.append(title);
  if (options.description !== undefined) {
    const description = uiElement(doc, 'p', 'aether-popconfirm-description', true);
    description.setAttribute('id', `${id}-description`);
    setContent(description, options.description);
    heading.append(description);
    element.setAttribute('aria-describedby', `${id}-description`);
  }
  arrow.setAttribute('aria-hidden', 'true');
  header.append(icon, heading);
  actions.append(cancel.element, confirm.element);
  content.append(header, error.element, actions);
  element.append(arrow, content);

  function position() {
    if (!anchor.isConnected) close(false);
    else placeOverlay(doc, anchor, element, arrow, options.placement ?? 'bottom');
  }

  function dismissOutside(event: Event) {
    const path = event.composedPath();
    const target = event.target;
    if (path.includes(element) || path.includes(anchor)) return;
    if (
      target &&
      'nodeType' in target &&
      (element.contains(target as Node) || anchor.contains(target as Node))
    ) {
      return;
    }
    close(false);
  }

  ensureOverlayStyle(doc, container);
  container.append(element);
  position();
  cancel.element.focus({ preventScroll: true });
  watchOverlayPosition(doc, position, signal);
  doc.addEventListener('pointerdown', dismissOutside, { capture: true, signal });
  doc.addEventListener('click', dismissOutside, { capture: true, signal });
  doc.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      close();
    },
    { capture: true, signal },
  );
  return { element, close: () => close() };
}
