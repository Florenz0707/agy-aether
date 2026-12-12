import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFontCss, escapeFontFamily } from '../src/injected/font-css.ts';
import { protectedSelectors } from '../src/injected/selectors.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';

const defaults = DEFAULT_CONFIG.fonts;
const latinRange = 'U+0000-024F, U+2000-206F';
const cjkRange = 'U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF';

test('empty families leave the native stack alone', () => {
  assert.equal(buildFontCss(defaults), '');
  assert.equal(buildFontCss({ ...defaults, latin: ' ;{} ', code: ' ' }), '');
});

test('Latin-only and CJK-only families keep their unicode ranges', () => {
  const latin = buildFontCss({ ...defaults, latin: 'FiraCode Nerd Font' });
  assert.ok(latin.includes('src: local("FiraCode Nerd Font")'));
  assert.ok(latin.includes(`unicode-range: ${latinRange};`));
  assert.ok(latin.includes('font-family: "Aether Latin", system-ui, sans-serif'));
  assert.ok(!latin.includes('Aether CJK'));

  const cjk = buildFontCss({ ...defaults, cjk: 'PingFang SC' });
  assert.ok(cjk.includes('src: local("PingFang SC"), local("PingFang SC Regular")'));
  assert.ok(cjk.includes(`unicode-range: ${cjkRange};`));
  assert.ok(cjk.includes('font-family: "Aether CJK", system-ui, sans-serif'));
  assert.ok(!cjk.includes('Aether Latin'));
});

test('mixed Latin fonts use separate alias faces and yield to configured CJK glyphs', () => {
  const css = buildFontCss({ ...defaults, latin: 'Noto Sans CJK SC', cjk: '霞鹜文楷' });
  assert.equal(css.match(/@font-face/g)?.length, 2);
  assert.ok(css.includes(`unicode-range: ${latinRange};`));
  assert.ok(css.includes(`unicode-range: ${cjkRange};`));
  assert.ok(css.includes('font-family: "Aether Latin", "Aether CJK", system-ui, sans-serif'));
  assert.ok(css.includes('[data-markdown-root]'));
  assert.ok(css.includes("[data-testid='user-message-bubble']"));
  assert.ok(
    css.includes(':not(:is(pre, code, kbd, samp, .font-mono, .code-block, .monaco-editor)'),
  );
});

test('hostile names stay inside quoted CSS strings', () => {
  const name = ' A"\'\\\r\n\0\u001f\u0085\u2028 };@import url("evil");{ B ';
  const escaped = escapeFontFamily(name);
  assert.equal(escaped, String.raw`A\"\'\\ @import url(\"evil\") B`);
  const css = buildFontCss({ ...defaults, latin: name, code: name });
  assert.ok(css.includes(`local("${escaped}")`));
  assert.ok(css.includes(`font-family: "${escaped}", monospace`));
  assert.equal(css.match(/\{/g)?.length, 3);
  assert.doesNotMatch(css, /^\s*@import/m);
});

test('code font covers all code anchors and preserves icon and terminal subtrees', () => {
  const code = buildFontCss({ ...defaults, code: 'Maple Mono NF CN' });
  assert.ok(code.includes(':is(pre, code, kbd, samp, .font-mono, .code-block, .monaco-editor)'));
  assert.ok(code.includes('font-family: "Maple Mono NF CN", monospace'));
  assert.ok(code.includes('font-variant-ligatures: contextual'));
  assert.ok(code.includes(':not(.xterm):not(.xterm *)'));
  assert.ok(!code.includes(':has('));
  for (const selector of protectedSelectors) assert.ok(code.includes(`:not(${selector})`));
  assert.ok(!code.includes('@font-face'));

  const disabled = buildFontCss({ ...defaults, code: 'Maple Mono NF CN', codeLigatures: false });
  assert.ok(disabled.includes('font-variant-ligatures: none'));
  assert.ok(!disabled.includes('contextual'));
});
