import type { AetherConfig } from '../shared/config.ts';
import { chat, codeTextSelector, protectInheritedStyles } from './selectors.ts';

const latinRange = 'U+0000-024F, U+2000-206F';
const cjkRange = 'U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF';

export function escapeFontFamily(name: string): string {
  return name
    .replace(/[\p{Cc}\u2028\u2029{};]/gu, '')
    .trim()
    .replace(/["'\\]/g, '\\$&');
}

function localFace(alias: string, name: string, range: string): string {
  return `@font-face {
  font-family: "${alias}";
  src: local("${name}"), local("${name} Regular");
  unicode-range: ${range};
}`;
}

export function buildFontCss(fonts: AetherConfig['fonts']): string {
  const latin = escapeFontFamily(fonts.latin);
  const cjk = escapeFontFamily(fonts.cjk);
  const code = escapeFontFamily(fonts.code);
  const faces: string[] = [];
  const stack: string[] = [];

  if (latin) {
    faces.push(localFace('Aether Latin', latin, latinRange));
    stack.push('"Aether Latin"');
  }
  if (cjk) {
    faces.push(localFace('Aether CJK', cjk, cjkRange));
    stack.push('"Aether CJK"');
  }
  if (stack.length) {
    const prose = `:is(${chat.markdown}, ${chat.markdown} *, ${chat.userBubble}, ${chat.userBubble} *)`;
    faces.push(`${prose}:not(${codeTextSelector})${protectInheritedStyles} {
  font-family: ${stack.join(', ')}, system-ui, sans-serif !important;
}`);
  }
  if (code) {
    faces.push(`:is(${codeTextSelector})${protectInheritedStyles} {
  font-family: "${code}", monospace !important;
  font-variant-ligatures: ${fonts.codeLigatures ? 'contextual' : 'none'} !important;
  font-feature-settings: normal !important;
}`);
  }
  return faces.join('\n');
}
