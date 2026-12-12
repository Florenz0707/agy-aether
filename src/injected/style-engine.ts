import type { AetherConfig } from '../shared/config.ts';
import type { Assets } from '../shared/protocol.ts';
import { buildFontCss } from './font-css.ts';
import { chat, codeTextSelector, protectInheritedStyles } from './selectors.ts';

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

const userBubbleCss = `
${chat.userBubble} {
  background-color: color-mix(in srgb, var(--card) 90%, var(--primary));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border) 80%, var(--primary));
}
`;

interface StyleState {
  config: AetherConfig;
  assets: Partial<Assets>;
}

const slots = ['custom-css', 'fonts', 'user-bubble', 'compact'] as const;

export function createStyleEngine(
  doc: Pick<Document, 'head' | 'documentElement' | 'createElement'>,
) {
  const styles = new Map<(typeof slots)[number], HTMLStyleElement>();
  let mounted = false;

  function update({ config, assets }: StyleState) {
    if (!mounted) return;
    const parent = doc.head ?? doc.documentElement;
    if (!parent) return;
    const css = assets.customCss;
    const content = {
      compact: config.compactChat ? compactCss : '',
      'user-bubble': config.userBubbleTint ? userBubbleCss : '',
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
      for (const style of styles.values()) style.remove();
      styles.clear();
    },
  };
}
