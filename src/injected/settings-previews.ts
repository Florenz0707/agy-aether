import type { AetherConfig } from '../shared/config.ts';
import type { ConfigPatch } from '../shared/protocol.ts';
import { AMBIENT_GLOW_CSS, appendAuroraOrbs, createCharacterRipple } from './ambient-backdrop.ts';
import { createSmoothCaretController } from './smooth-caret.ts';
import { buildUserBubbleDeclaration } from './style-engine.ts';
import { createSegmented, type UiOption } from './ui-kit.ts';
import {
  buildGlowCss,
  GLOW_ANGLE_PROPERTY_CSS,
  composerAttr,
  sidebarAttr,
  sidebarStyleAttr,
  stateAttr,
} from './working-glow.ts';

const previewCss = `
.aether-settings-preview {
  display: grid; gap: 10px; padding: 10px 14px 14px;
  border-top: 1px solid var(--aether-ui-border);
}
.aether-preview-controls {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px; color: var(--aether-ui-muted);
}
.aether-preview-controls .aether-segmented { flex-wrap: wrap; }
[data-aether-ui="settings-caret-preview"] { position: relative; }
[data-aether-smooth-caret-preview].aether-input {
  box-sizing: border-box; width: 100%; resize: vertical; font: inherit; line-height: 1.5;
}
.aether-preview-surface {
  border: 1px solid var(--aether-ui-border); border-radius: 10px;
  background: var(--background, var(--aether-ui-bg));
}
[data-aether-ui="bubble-preview"] {
  padding: 12px; display: flex; flex-direction: column; align-items: flex-end; gap: 5px;
}
.aether-preview-bubble-message {
  padding: 7px 12px; border: 1px solid var(--border, var(--aether-ui-border));
  border-radius: 13px 13px 4px 13px; background: var(--card, var(--aether-ui-card));
  max-inline-size: 85%; overflow-wrap: anywhere;
}
[data-aether-ui="bubble-preview-status"] { font-size: 11px; }
[data-aether-ui="ambient-preview"] { block-size: 88px; position: relative; overflow: hidden; }
[data-aether-ui="ambient-preview"] > :is([data-aether-ui="ambient-glow"], canvas) {
  position: absolute; inset: 0; inline-size: 100%; block-size: 100%; pointer-events: none;
}
[data-aether-ui="ambient-preview"] > canvas { color: light-dark(black, white); }
.aether-preview-dock { padding: 13px; }
.aether-preview-composer, .aether-preview-conversation {
  position: relative; display: flex; align-items: center; gap: 10px; border-radius: 9px;
  border: 1px solid var(--border, var(--aether-ui-border));
  background: var(--card, var(--aether-ui-card)); padding: 8px 10px;
}
.aether-preview-composer { justify-content: space-between; min-block-size: 40px; color: var(--aether-ui-muted); }
.aether-preview-send {
  flex: none; display: grid; place-items: center; inline-size: 24px; block-size: 24px;
  color: var(--aether-ui-fg); border-radius: 7px;
  background: color-mix(in srgb, var(--aether-ui-fg) 9%, var(--aether-ui-card));
}
.aether-preview-spinner {
  flex: none; inline-size: 12px; block-size: 12px; border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, currentColor 25%, transparent);
  border-block-start-color: currentColor; color: var(--aether-ui-muted);
  animation: aether-preview-spin 900ms linear infinite;
}
[${sidebarAttr}="approval"] > .aether-preview-spinner {
  color: var(--aether-glow-accent); animation-play-state: paused;
}
@keyframes aether-preview-spin { to { transform: rotate(1turn); } }
.aether-preview-surface[data-paused] *,
.aether-preview-surface[data-paused] *::before,
.aether-preview-surface[data-paused] *::after {
  animation-play-state: paused !important;
}
`;

const glowModes = [
  { value: 'off', label: '关闭' },
  { value: 'running', label: '运行中' },
  { value: 'approval', label: '等待审批' },
] as const;

export function createSettingsPreviews(
  doc: Document,
  root: ShadowRoot | HTMLElement,
  initial: AetherConfig,
  signal: AbortSignal,
) {
  const win = doc.defaultView;
  const motion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
  let focused = doc.hasFocus();
  let effectsVisible = false;
  let bubble = initial;
  let effects = initial.effects;

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, className = '') {
    const element = doc.createElement(tag);
    element.setAttribute('data-aether-ui', name);
    if (className) element.className = className;
    return element;
  }

  function preview<T extends string>(
    name: string,
    label: string,
    value: T,
    options: readonly UiOption<T>[],
    sync: () => void,
  ) {
    const element = node('div', 'settings-preview', 'aether-settings-preview');
    const controls = node('div', 'preview-controls', 'aether-preview-controls');
    const caption = node('span', 'preview-label');
    caption.textContent = label;
    const control = createSegmented(doc, {
      ariaLabel: label,
      options,
      value,
      signal,
      onChange: sync,
    });
    const surface = node('div', name, 'aether-preview-surface');
    controls.append(caption, control.element);
    element.append(controls, surface);
    return { element, surface, mode: control.getValue };
  }

  const baseStyle = node('style', 'settings-preview-style');
  baseStyle.textContent = AMBIENT_GLOW_CSS + previewCss;
  const bubbleStyle = node('style', 'settings-bubble-preview-style');
  const ambientStyle = node('style', 'settings-ambient-preview-style');
  const glowStyle = node('style', 'settings-glow-preview-style');
  root.append(baseStyle, bubbleStyle, ambientStyle, glowStyle);
  const caretPreview = node('div', 'settings-caret-preview', 'aether-settings-preview');
  const caretField = node('textarea', 'caret-preview-input', 'aether-input');
  caretField.rows = 2;
  caretField.value = '试着输入文字，或用方向键移动光标。\n也可以点击任意位置。';
  caretField.setAttribute('aria-label', '平滑光标预览');
  caretField.setAttribute('data-aether-smooth-caret-preview', '');
  caretPreview.append(caretField);
  const smoothCaret = createSmoothCaretController(doc, { field: caretField, root });

  function syncCaret() {
    if (effectsVisible) smoothCaret.update(effects);
    else smoothCaret.unmount();
  }

  // Chromium resolves the registration for shadow-tree animations from the document.
  const property = node('style', 'settings-glow-property');
  property.textContent = GLOW_ANGLE_PROPERTY_CSS;
  (doc.head ?? doc.documentElement).append(property);

  const messagePreview = preview(
    'bubble-preview',
    '气泡预览',
    'live',
    [
      { value: 'off', label: '隐藏' },
      { value: 'live', label: '实时预览' },
      { value: 'native', label: '原生态' },
    ],
    syncBubble,
  );
  const message = node('div', 'bubble-preview-message', 'aether-preview-bubble-message');
  message.textContent = '帮我优化这段流光动画的性能';
  const bubbleStatus = node('p', 'bubble-preview-status', 'aether-settings-meta');
  bubbleStatus.textContent = '气泡着色未开启';
  bubbleStatus.setAttribute('role', 'status');
  messagePreview.surface.append(message, bubbleStatus);

  function setCss(style: HTMLStyleElement, css: string) {
    if (style.textContent !== css) style.textContent = css;
  }

  function syncBubble() {
    const mode = messagePreview.mode();
    messagePreview.surface.hidden = mode === 'off';
    bubbleStatus.hidden = mode !== 'live' || bubble.userBubbleTint;
    setCss(
      bubbleStyle,
      mode === 'live' && bubble.userBubbleTint
        ? `.aether-preview-bubble-message {${buildUserBubbleDeclaration(bubble)}}`
        : '',
    );
  }

  const ambientPreview = preview(
    'ambient-preview',
    '背景预览',
    'active',
    [
      { value: 'off', label: '关闭' },
      { value: 'active', label: '微光与波纹' },
    ],
    syncMotion,
  );
  const aurora = node('div', 'ambient-glow');
  const canvas = node('canvas', 'ambient-preview-ripple');
  aurora.setAttribute('aria-hidden', 'true');
  canvas.setAttribute('aria-hidden', 'true');
  appendAuroraOrbs(doc, aurora);
  ambientPreview.surface.append(aurora, canvas);
  const ripple = win && createCharacterRipple(win, canvas);
  let rippleActive = false;

  const composerPreview = preview(
    'composer-glow-preview',
    '输入框预览',
    'running',
    glowModes,
    syncGlows,
  );
  const sidebarPreview = preview(
    'sidebar-glow-preview',
    '侧栏预览',
    'running',
    glowModes,
    syncGlows,
  );
  const composer = node('div', 'preview-composer', 'aether-preview-composer');
  const placeholder = node('span', 'preview-placeholder');
  placeholder.textContent = '工作输入框流光预览';
  const send = node('span', 'preview-send', 'aether-preview-send');
  send.setAttribute('aria-hidden', 'true');
  send.textContent = '↑';
  composer.append(placeholder, send);
  const conversation = node('div', 'preview-conversation', 'aether-preview-conversation');
  const spinner = node('span', 'preview-sidebar-spinner', 'aether-preview-spinner animate-spin');
  spinner.setAttribute('aria-hidden', 'true');
  const conversationTitle = node('span', 'preview-conversation-title');
  conversationTitle.textContent = '重构侧栏流光动效';
  conversation.append(spinner, conversationTitle);
  composerPreview.surface.className += ' aether-preview-dock';
  sidebarPreview.surface.className += ' aether-preview-dock';
  composerPreview.surface.append(composer);
  sidebarPreview.surface.append(conversation);

  function syncGlows() {
    const composerMode = composerPreview.mode();
    const sidebarMode = sidebarPreview.mode();
    composerPreview.surface.hidden = composerMode === 'off';
    sidebarPreview.surface.hidden = sidebarMode === 'off';
    composer.setAttribute(composerAttr, effects.composerGlowStyle);
    composer.setAttribute(stateAttr, composerMode);
    conversation.setAttribute(sidebarAttr, sidebarMode);
    conversation.setAttribute(sidebarStyleAttr, effects.sidebarGlowStyle);
    setCss(
      glowStyle,
      buildGlowCss({ ...effects, sidebarGlow: true }, false, '.aether-settings-dialog '),
    );
    syncMotion();
  }

  function flag(element: HTMLElement, attribute: string, enabled: boolean) {
    if (enabled && !element.hasAttribute(attribute)) element.setAttribute(attribute, '');
    if (!enabled && element.hasAttribute(attribute)) element.removeAttribute(attribute);
  }

  function syncMotion() {
    const active = effectsVisible && focused && !doc.hidden && !motion?.matches && !signal.aborted;
    const ambientEnabled = ambientPreview.mode() === 'active';
    ambientPreview.surface.hidden = !ambientEnabled;
    for (const sample of [ambientPreview, composerPreview, sidebarPreview]) {
      flag(sample.surface, 'data-paused', !active || sample.surface.hidden);
    }
    flag(
      aurora,
      'data-drifting',
      active &&
        ambientEnabled &&
        (effects.homeGlow || effects.convGlow) &&
        effects.ambientIntensity > 0,
    );
    rippleActive = active && ambientEnabled && effects.homeRipple;
    if (!rippleActive) ripple?.stop();
  }

  function syncAmbient() {
    setCss(
      ambientStyle,
      `[data-aether-ui="ambient-preview"] > [data-aether-ui="ambient-glow"] {
        opacity: ${effects.homeGlow || effects.convGlow ? effects.ambientIntensity / 100 : 0};
      }`,
    );
    syncMotion();
  }

  function pointer(event: Event) {
    if (!rippleActive || !ripple) return;
    if (event.type === 'pointermove' && effects.rippleTrigger !== 'click-and-move') return;
    ripple.layout(ambientPreview.surface.getBoundingClientRect());
    ripple.pointer(event);
  }

  const pointerOptions = { signal, passive: true };
  ambientPreview.surface.addEventListener('pointerdown', pointer, pointerOptions);
  ambientPreview.surface.addEventListener('pointermove', pointer, pointerOptions);
  doc.addEventListener('visibilitychange', syncMotion, { signal });
  win?.addEventListener(
    'focus',
    () => {
      focused = true;
      syncMotion();
    },
    { signal },
  );
  win?.addEventListener(
    'blur',
    () => {
      focused = false;
      syncMotion();
    },
    { signal },
  );
  motion?.addEventListener('change', syncMotion, { signal });
  signal.addEventListener(
    'abort',
    () => {
      ripple?.stop();
      property.remove();
      smoothCaret.unmount();
    },
    { once: true },
  );

  syncBubble();
  syncGlows();
  syncAmbient();

  return {
    bubble: messagePreview.element,
    ambient: ambientPreview.element,
    composer: composerPreview.element,
    sidebar: sidebarPreview.element,
    caret: caretPreview,
    setEffectsVisible(visible: boolean) {
      effectsVisible = visible;
      syncMotion();
      syncCaret();
    },
    update({
      userBubbleTint,
      userBubblePreset,
      userBubbleColor,
      userBubbleStrength,
      effects: next,
    }: ConfigPatch) {
      if (
        (userBubbleTint !== undefined && userBubbleTint !== bubble.userBubbleTint) ||
        (userBubblePreset !== undefined && userBubblePreset !== bubble.userBubblePreset) ||
        (userBubbleColor !== undefined && userBubbleColor !== bubble.userBubbleColor) ||
        (userBubbleStrength !== undefined && userBubbleStrength !== bubble.userBubbleStrength)
      ) {
        bubble = {
          ...bubble,
          userBubbleTint: userBubbleTint ?? bubble.userBubbleTint,
          userBubblePreset: userBubblePreset ?? bubble.userBubblePreset,
          userBubbleColor: userBubbleColor ?? bubble.userBubbleColor,
          userBubbleStrength: userBubbleStrength ?? bubble.userBubbleStrength,
        };
        syncBubble();
      }
      if (next) {
        const previous = effects;
        effects = { ...effects, ...next };
        if (previous.rippleTrigger !== effects.rippleTrigger) ripple?.resetMove();
        syncAmbient();
        syncGlows();
        syncCaret();
      }
    },
  };
}
