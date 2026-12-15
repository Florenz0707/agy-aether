import type { AetherConfig } from '../shared/config.ts';
import type { Assets } from '../shared/protocol.ts';
import { buildFontCss } from './font-css.ts';
import {
  chat,
  codeTextSelector,
  protectInheritedStyles,
  sidebarConversationRows,
  sidebarDensityProjectRows,
  sidebarDensityRoots,
  sidebarDensitySections,
} from './selectors.ts';

const markdownText = `${chat.markdown} :is(p, ul, ol, li, blockquote)`;
const compactCss = `
${chat.conversation} :is(${chat.response}, ${chat.userStep}) {
  margin-block: 0.375rem;
}
${chat.userBubble} {
  padding-block: 0.375rem;
}
${markdownText}:not(${codeTextSelector})${protectInheritedStyles} {
  margin-block: 0.35em;
  line-height: 1.45;
}
${chat.conversation} :is(${chat.workedFor}, ${chat.toolGroup}, ${chat.systemToolbar}) {
  margin-block: 0.25rem;
}
`;

const compactSidebarAttribute = 'data-aether-compact-sidebar';
const compactSidebarRoot = `html[${compactSidebarAttribute}]`;
const sidebarScope = `${compactSidebarRoot} :where(${sidebarDensityRoots})`;
const sidebarContentProtection = `:not(:is(${chat.conversation}, ${chat.markdown}, .xterm, ${chat.conversation} *, ${chat.markdown} *, .xterm *))`;
const compactSidebarCss = `
${compactSidebarRoot} {
  --aether-partition-card-gap: 5px;
  --aether-partition-section-gap: 6px;
  --aether-partition-header-padding: 2px;
  --aether-partition-button-size: 22px;
}
${sidebarScope} :is(${sidebarDensityProjectRows}, ${sidebarConversationRows})${sidebarContentProtection} {
  min-block-size: 24px !important;
  block-size: auto !important;
  padding-block: 2px !important;
  line-height: 1.3;
}
${sidebarScope} :is(${sidebarDensitySections})${sidebarContentProtection},
${compactSidebarRoot} :is(${sidebarDensityRoots})${sidebarContentProtection} {
  row-gap: 4px;
  padding-block: 2px;
}
`;

const userBubbleAttribute = 'data-aether-user-bubble';
const userBubbleRoot = `html[${userBubbleAttribute}]`;
const userBubbleBorder =
  'color-mix(in srgb, var(--primary, #2f6fb8) 36%, var(--border, currentColor))';
const userBubbleCss = `
${userBubbleRoot} ${chat.userStep} ${chat.userBubble},
${userBubbleRoot} ${chat.userBubble} {
  background: color-mix(in srgb, var(--primary, #2f6fb8) 20%, var(--card, var(--background, Canvas))) !important;
  border-color: ${userBubbleBorder} !important;
  box-shadow: inset 0 0 0 1px ${userBubbleBorder} !important;
}
`;

interface StyleState {
  config: AetherConfig;
  assets: Partial<Assets>;
}

const slots = ['custom-css', 'fonts', 'user-bubble', 'compact-sidebar', 'compact'] as const;

export function createStyleEngine(
  doc: Pick<Document, 'head' | 'documentElement' | 'createElement'>,
) {
  const styles = new Map<(typeof slots)[number], HTMLStyleElement>();
  let mounted = false;

  function update({ config, assets }: StyleState) {
    if (!mounted) return;
    const tintBubble = config.enabled && config.userBubbleTint;
    if (tintBubble) doc.documentElement?.setAttribute(userBubbleAttribute, '');
    else doc.documentElement?.removeAttribute(userBubbleAttribute);
    const compactSidebar = config.enabled && config.compactSidebar;
    if (compactSidebar) doc.documentElement?.setAttribute(compactSidebarAttribute, '');
    else doc.documentElement?.removeAttribute(compactSidebarAttribute);
    const parent = doc.head ?? doc.documentElement;
    if (!parent) return;
    const css = assets.customCss;
    const content = {
      compact: config.compactChat ? compactCss : '',
      'compact-sidebar': compactSidebar ? compactSidebarCss : '',
      'user-bubble': tintBubble ? userBubbleCss : '',
      fonts: config.enabled ? buildFontCss(config.fonts) : '',
      'custom-css': config.customCssEnabled && css?.status === 'ready' ? css.content : '',
    };

    let next: HTMLStyleElement | null = null;
    // Insert back to front so user CSS keeps cascade priority when earlier slots are re-enabled.
    for (const slot of slots) {
      const value = content[slot];
      let style = styles.get(slot);
      if (!config.enabled || !value.trim()) {
        style?.remove();
        styles.delete(slot);
        continue;
      }
      if (!style) {
        style = doc.createElement('style');
        style.setAttribute('data-aether-style', slot);
        style.textContent = value;
        parent.insertBefore(style, next);
        styles.set(slot, style);
      } else if (style.textContent !== value) {
        style.textContent = value;
      }
      next = style;
    }
  }

  return {
    mount(state: StyleState) {
      mounted = true;
      update(state);
    },
    update,
    unmount() {
      mounted = false;
      doc.documentElement?.removeAttribute(userBubbleAttribute);
      doc.documentElement?.removeAttribute(compactSidebarAttribute);
      for (const style of styles.values()) style.remove();
      styles.clear();
    },
  };
}
