import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { findTitlebar, findTitlebarActions } from '../src/injected/selectors.ts';
import { createStyleEngine } from '../src/injected/style-engine.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  BINDING,
  decodeRequest,
  dispatchExpression,
  VERSION,
  type Assets,
  type Downstream,
  type RpcRequest,
} from '../src/shared/protocol.ts';
import { EMPTY_PARTITIONS, EMPTY_QUOTA } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const bubbleAttribute = 'data-aether-user-bubble';

function documentStub() {
  interface Style {
    slot?: string;
    textContent: string;
    remove(): void;
  }
  const nodes: Style[] = [];
  const attributes = new Map<string, string>();
  const doc = {
    head: {
      insertBefore(node: Style, next: Style | null) {
        const index = next === null ? nodes.length : nodes.indexOf(next);
        assert.ok(index >= 0);
        nodes.splice(index, 0, node);
      },
    },
    documentElement: {
      setAttribute(name: string, value: string) {
        attributes.set(name, value);
      },
      removeAttribute(name: string) {
        attributes.delete(name);
      },
    },
    createElement(tag: string) {
      assert.equal(tag, 'style');
      const style: Style = {
        textContent: '',
        remove() {
          const index = nodes.indexOf(style);
          if (index !== -1) nodes.splice(index, 1);
        },
      };
      return Object.assign(style, {
        setAttribute(name: string, value: string) {
          assert.equal(name, 'data-aether-style');
          style.slot = value;
        },
      });
    },
  };
  return {
    doc: doc as unknown as Document,
    nodes,
    slots: () => nodes.map((node) => node.slot),
    tinted: () => attributes.has(bubbleAttribute),
  };
}

function cssAsset(content: string, status: Assets['customCss']['status'] = 'ready') {
  return { path: '/assets/custom.css', status, bytes: content.length, content };
}

function assetsWithCss(content: string): Assets {
  return {
    dataDir: '/assets',
    customCss: cssAsset(content),
    customI18n: { path: '/assets/custom-i18n.json', status: 'ready', bytes: 2, content: {} },
  };
}

const allEnabled = {
  ...DEFAULT_CONFIG,
  userBubbleTint: true,
  fonts: { ...DEFAULT_CONFIG.fonts, latin: 'Inter' },
  customCssEnabled: true,
};
const fullSlots = ['compact', 'user-bubble', 'fonts', 'composer-chrome', 'custom-css'];

test('mounts independent style slots and removes each immediately when disabled', () => {
  const { doc, nodes, slots } = documentStub();
  const style = createStyleEngine(doc);
  const assets = assetsWithCss(
    '.surface-composer:has(.surface-composer-card) { padding: 2px !important; }',
  );
  style.mount({ config: allEnabled, assets });
  assert.deepEqual(slots(), fullSlots);
  const [compact, , fonts, chrome, custom] = nodes;
  assert.match(compact?.textContent ?? '', /agent-response.*user-input-step/);
  assert.match(compact?.textContent ?? '', /data-markdown-root/);
  assert.doesNotMatch(compact?.textContent ?? '', /font-size/);
  assert.match(fonts?.textContent ?? '', /local\("Inter"\)/);
  assert.deepEqual(
    chrome?.textContent
      .trim()
      .split('\n')
      .map((line) => line.trim()),
    [
      '.surface-composer:has(.surface-composer-card) {',
      'background: transparent !important;',
      'border: 0 !important;',
      'outline: 0 !important;',
      'box-shadow: none !important;',
      'padding: 0 !important;',
      '--tw-ring-shadow: 0 0 #0000 !important;',
      '--tw-ring-offset-shadow: 0 0 #0000 !important;',
      '--tw-shadow: 0 0 #0000 !important;',
      '}',
    ],
  );
  assert.equal(custom?.textContent, assets.customCss.content);

  for (const [slot, config] of [
    ['compact', { ...allEnabled, compactChat: false }],
    ['user-bubble', { ...allEnabled, userBubbleTint: false }],
    ['fonts', { ...allEnabled, fonts: DEFAULT_CONFIG.fonts }],
    ['custom-css', { ...allEnabled, customCssEnabled: false }],
  ] as const) {
    style.update({ config, assets });
    assert.deepEqual(
      slots(),
      fullSlots.filter((entry) => entry !== slot),
    );
    style.update({ config: allEnabled, assets });
    assert.deepEqual(slots(), fullSlots);
  }

  style.update({ config: { ...allEnabled, enabled: false }, assets });
  assert.deepEqual(nodes, []);
  style.update({ config: allEnabled, assets });
  assert.deepEqual(slots(), fullSlots);
  style.unmount();
  style.unmount();
  style.update({ config: allEnabled, assets });
  assert.deepEqual(nodes, []);
});

test('scopes important user bubble tint to the root toggle and cleans it up', () => {
  const { doc, nodes, slots, tinted } = documentStub();
  const style = createStyleEngine(doc);
  const assets = assetsWithCss('main { color: red; }');
  const config = { ...allEnabled, userBubbleTint: false };
  style.mount({ config, assets });
  assert.equal(tinted(), false);

  style.update({ config: allEnabled, assets });
  assert.equal(tinted(), true);
  assert.deepEqual(slots(), fullSlots);
  const css = nodes.find((node) => node.slot === 'user-bubble')?.textContent ?? '';
  assert.match(
    css,
    /html\[data-aether-user-bubble\] \[data-testid='user-input-step'\] \[data-testid='user-message-bubble'\],\s+html\[data-aether-user-bubble\] \[data-testid='user-message-bubble'\] \{/,
  );
  assert.match(css, /--aether-user-bubble-tint: light-dark\(oklch\(from var\(--primary, #6482f6\)/);
  assert.ok(
    css.includes(
      'background: color-mix(in srgb, var(--aether-user-bubble-tint) 20%, var(--card, var(--background, Canvas))) !important;',
    ),
  );
  const border =
    'color-mix(in srgb, var(--aether-user-bubble-tint) 34%, var(--border, currentColor))';
  assert.ok(css.includes(`border-color: ${border} !important;`));
  assert.ok(css.includes(`box-shadow: inset 0 0 0 1px ${border} !important;`));
  assert.equal(nodes.at(-1)?.textContent, assets.customCss.content);

  style.update({ config, assets });
  assert.equal(tinted(), false);
  assert.ok(!slots().includes('user-bubble'));
  style.update({ config: allEnabled, assets });
  assert.equal(tinted(), true);
  style.update({ config: { ...allEnabled, enabled: false }, assets });
  assert.equal(tinted(), false);
  style.update({ config: allEnabled, assets });
  assert.equal(tinted(), true);
  style.unmount();
  assert.equal(tinted(), false);
  assert.deepEqual(slots(), []);
});

test('scopes compact sidebar styles away from chat and terminals and cleans up on disable', () => {
  const { doc, document } = rendererDom();
  const style = createStyleEngine(document);
  const attribute = 'data-aether-compact-sidebar';
  const root = `html[${attribute}]`;
  const slot = "style[data-aether-style='compact-sidebar']";
  const stylesheet = () => doc.documentElement.querySelector(slot);
  const state = { config: { ...DEFAULT_CONFIG, compactSidebar: true }, assets: {} };

  function assertRemoved() {
    assert.equal(doc.documentElement.getAttribute(attribute), null);
    assert.equal(stylesheet(), null);
  }

  style.mount({ ...state, config: { ...state.config, compactSidebar: false } });
  assertRemoved();
  style.update(state);
  assert.equal(doc.documentElement.getAttribute(attribute), '');
  assert.equal(doc.documentElement.querySelectorAll(slot).length, 1);
  const sheet = stylesheet();
  assert.ok(sheet);
  const rules = [...sheet.textContent.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
  const densitySelectors: string[] = [];
  for (const [, selectors = '', declarations = ''] of rules) {
    if (selectors.trim() === root) {
      assert.match(declarations, /--aether-partition-card-gap:/);
      for (const declaration of declarations.trim().split(/;\s*/).filter(Boolean)) {
        assert.match(declaration, /^--aether-partition-/);
      }
    } else {
      densitySelectors.push(...selectors.trim().split(/,\s*\n/));
    }
  }
  assert.ok(densitySelectors.length > 0);
  for (const selector of densitySelectors) {
    assert.ok(selector.startsWith(root), selector);
    const sidebarRoots = selector
      .slice(root.length)
      .match(/^ :(?:where|is)\(([^)]+)\)/)?.[1]
      ?.split(', ');
    assert.ok(sidebarRoots?.includes("[data-testid='sidebar']"), selector);
    const protectedContent = selector.match(/:not\(:is\(([^)]+)\)\)$/)?.[1]?.split(', ');
    assert.ok(protectedContent, selector);
    for (const content of ["[data-testid='conversation-view']", '[data-markdown-root]', '.xterm']) {
      assert.ok(protectedContent.includes(content), selector);
      assert.ok(protectedContent.includes(`${content} *`), selector);
    }
  }

  style.update({ ...state, config: { ...state.config, compactSidebar: false } });
  assertRemoved();
  style.update(state);
  assert.equal(doc.documentElement.getAttribute(attribute), '');
  assert.ok(stylesheet());
  style.update({ ...state, config: { ...state.config, enabled: false } });
  assertRemoved();
  style.update(state);
  assert.equal(doc.documentElement.getAttribute(attribute), '');
  assert.ok(stylesheet());
  style.unmount();
  assertRemoved();
});

test('reuses style nodes for hot updates and drops unreadable or blank custom CSS', () => {
  const { doc, nodes, slots } = documentStub();
  const style = createStyleEngine(doc);
  const assets = assetsWithCss('main { color: red; }');
  style.mount({ config: allEnabled, assets });
  const custom = nodes.at(-1);
  style.mount({ config: allEnabled, assets: assetsWithCss('main { color: blue; }') });
  assert.deepEqual(slots(), fullSlots);
  assert.equal(nodes.at(-1), custom);
  assert.equal(custom?.textContent, 'main { color: blue; }');

  for (const asset of [cssAsset('old content', 'unreadable'), cssAsset('  \n'), undefined]) {
    style.update({ config: allEnabled, assets: asset ? { customCss: asset } : {} });
    assert.deepEqual(slots(), fullSlots.slice(0, -1));
  }
});

test('titlebar lookups prefer semantic anchors and fall back inside the titlebar only', () => {
  const right = {} as Element;
  const semantic = {} as Element;
  const titlebar = {
    querySelector: (selector: string) => (selector === '.titlebar-right' ? right : null),
  };
  const fallback = {
    querySelector: (selector: string) => (selector === '.titlebar' ? titlebar : null),
  } as Pick<ParentNode, 'querySelector'>;
  const preferred = {
    querySelector: (selector: string) =>
      selector === "[data-testid='titlebar-actions']" ? semantic : fallback.querySelector(selector),
  } as Pick<ParentNode, 'querySelector'>;
  assert.equal(findTitlebar(fallback), titlebar);
  assert.equal(findTitlebarActions(fallback), right);
  assert.equal(findTitlebarActions(preferred), semantic);
  assert.equal(findTitlebarActions({ querySelector: () => null }), null);
});

function renderer() {
  const { doc, document } = rendererDom();
  const composer = doc.createElement('div');
  composer.setAttribute('data-testid', 'composer-telemetry-anchor');
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'sidebar-project-list');
  doc.body.append(composer, sidebar);
  const nodes = () => doc.documentElement.querySelectorAll('style[data-aether-style]');
  const slots = () => nodes().map((node) => node.getAttribute('data-aether-style'));
  const code = readFileSync(new URL('../dist/injected/bundle.js', import.meta.url), 'utf8');
  const requests: RpcRequest[] = [];
  const host = {
    document,
    crypto,
    [BINDING](payload: string) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  } as Pick<Window, 'document' | 'crypto' | typeof BINDING | '__aether'>;
  const sandbox = {
    window: host,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  return {
    doc,
    host,
    nodes,
    slots,
    requests,
    inject: () => runInNewContext(code, sandbox),
    dispatch: (message: Downstream) => runInNewContext(dispatchExpression(message), sandbox),
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('renderer runtime notices use the shared Toast stack and teardown removes it', (t) => {
  const { doc, host, inject, dispatch } = renderer();
  t.after(() => host.__aether?.teardown());
  inject();
  const message = 'config.json 格式有误，已保留当前生效配置';
  dispatch({ event: 'runtime:notice', data: { tone: 'warning', message } });
  dispatch({ event: 'runtime:notice', data: { tone: 'warning', message } });
  const toasts = doc.querySelectorAll('.aether-toast');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.getAttribute('data-tone'), 'warning');
  assert.match(toasts[0]?.innerText ?? '', /已保留当前生效配置/);
  dispatch({ event: 'runtime:teardown' });
  assert.equal(doc.querySelector('.aether-toast-stack'), null);
  assert.equal(doc.querySelector('style[data-aether-ui="ui-kit-style"]'), null);
});

test('bundle applies bootstrap and pushes, refetches re-enabled assets, and tears down cleanly', async (t) => {
  const { doc, host, inject, dispatch, requests, slots, nodes } = renderer();
  t.after(() => host.__aether?.teardown());
  inject();
  assert.equal(host.__aether?.version, VERSION);
  assert.deepEqual(
    requests.map(({ method }) => method),
    ['config:get', 'assets:get', 'mascots:get'],
  );
  const [configGet, assetsGet, mascotsGet] = requests;
  assert.ok(configGet && assetsGet && mascotsGet);
  dispatch({ id: mascotsGet.id, ok: true, result: { dir: '/tmp/mascots', packs: [], errors: [] } });
  dispatch({ event: 'assets:cssUpdated', data: cssAsset('main { color: blue; }') });
  dispatch({ id: assetsGet.id, ok: true, result: assetsWithCss('main { color: red; }') });
  dispatch({ id: configGet.id, ok: true, result: allEnabled });
  await flush();
  assert.deepEqual(slots(), fullSlots);
  assert.equal(nodes().at(-1)?.textContent, 'main { color: blue; }');
  const [, , , active, updater, workers, partitions, quota] = requests;
  assert.equal(active?.method, 'telemetry:setActive');
  assert.deepEqual(active.params, { conversationId: null });
  assert.equal(updater?.method, 'updater:status');
  assert.equal(workers?.method, 'subagents:listWorkers');
  assert.equal(quota?.method, 'quota:refresh');
  assert.equal(partitions?.method, 'partitions:get');
  dispatch({ id: active.id, ok: true, result: null });
  dispatch({
    id: updater.id,
    ok: true,
    result: {
      currentVersion: VERSION,
      mode: 'installed',
      phase: 'idle',
      lastCheckedAt: null,
      available: null,
      progress: null,
      error: null,
      rollbackNotice: null,
    },
  });
  dispatch({ id: workers.id, ok: true, result: [] });
  dispatch({ id: quota.id, ok: true, result: EMPTY_QUOTA });
  dispatch({ id: partitions.id, ok: true, result: EMPTY_PARTITIONS });
  await flush();
  assert.match(doc.querySelector("[data-aether-ui='telemetry']")?.innerText ?? '', /离线/);
  assert.ok(doc.querySelector("[data-aether-ui='partition-toolbar']"));

  dispatch({ event: 'config:updated', data: { ...allEnabled, customCssEnabled: false } });
  assert.deepEqual(slots(), fullSlots.slice(0, -1));
  dispatch({ event: 'config:updated', data: allEnabled });
  const refresh = requests.at(-1);
  assert.equal(refresh?.method, 'assets:get');
  assert.notEqual(refresh.id, assetsGet.id);
  assert.deepEqual(slots(), fullSlots.slice(0, -1));
  dispatch({ id: refresh.id, ok: true, result: assetsWithCss('main { color: green; }') });
  await flush();
  assert.equal(nodes().at(-1)?.textContent, 'main { color: green; }');

  dispatch({
    event: 'assets:i18nUpdated',
    data: { ...assetsWithCss('').customI18n, content: { Settings: '设置' } },
  });
  assert.deepEqual(slots(), fullSlots);
  dispatch({ event: 'config:updated', data: { ...allEnabled, enabled: false } });
  assert.deepEqual(slots(), []);
  assert.equal(doc.querySelector('[data-aether-ui]'), null);
  dispatch({ event: 'runtime:teardown' });
  assert.equal(host.__aether, undefined);
});

test('config pushes beat initial replies and hot reinjection owns a single set of styles', async (t) => {
  const { doc, host, inject, dispatch, requests, slots } = renderer();
  t.after(() => host.__aether?.teardown());
  inject();
  const first = host.__aether;
  const [configGet, oldAssets] = requests;
  assert.ok(configGet && oldAssets);
  const config = { ...DEFAULT_CONFIG, userBubbleTint: true, customI18nHotReload: false };
  dispatch({ event: 'config:updated', data: config });
  dispatch({ id: configGet.id, ok: true, result: DEFAULT_CONFIG });
  await flush();
  assert.deepEqual(slots(), ['compact', 'user-bubble', 'composer-chrome']);
  assert.equal(doc.documentElement.getAttribute(bubbleAttribute), '');

  const oldRequestCount = requests.length;
  inject();
  assert.notEqual(host.__aether, first);
  assert.deepEqual(slots(), []);
  assert.equal(doc.documentElement.getAttribute(bubbleAttribute), null);
  const [newConfig, newAssets] = requests.slice(oldRequestCount);
  assert.ok(newConfig && newAssets);
  dispatch({ id: oldAssets.id, ok: true, result: assetsWithCss('stale') });
  dispatch({ id: newConfig.id, ok: true, result: allEnabled });
  dispatch({ id: newAssets.id, ok: true, result: assetsWithCss('fresh') });
  first?.teardown();
  await flush();
  assert.deepEqual(slots(), fullSlots);
  assert.equal(doc.documentElement.getAttribute(bubbleAttribute), '');
  host.__aether?.teardown();
  assert.deepEqual(slots(), []);
  assert.equal(doc.documentElement.getAttribute(bubbleAttribute), null);
});

test('hot updates bubble presets, custom colors and tint strength on one scoped stylesheet', () => {
  const { doc, nodes } = documentStub();
  const style = createStyleEngine(doc);
  const assets = {};
  style.mount({ config: allEnabled, assets });
  const bubble = nodes.find((node) => node.slot === 'user-bubble');
  assert.ok(bubble);

  for (const [preset, color] of [
    ['slate', '#78869c'],
    ['ocean', '#4e9bc2'],
    ['sage', '#729a7a'],
    ['sand', '#b8905c'],
    ['plum', '#a47cac'],
    ['custom', '#000000'],
  ] as const) {
    style.update({
      config: {
        ...allEnabled,
        userBubblePreset: preset,
        userBubbleColor: '#000000',
        userBubbleStrength: 60,
      },
      assets,
    });
    assert.equal(
      nodes.find((node) => node.slot === 'user-bubble'),
      bubble,
    );
    const css = bubble.textContent;
    assert.ok(css?.includes(`light-dark(oklch(from ${color} clamp(0.76, l, 0.92)`));
    assert.ok(css?.includes(`oklch(from ${color} clamp(0.30, l, 0.48)`));
    assert.match(css ?? '', /background: color-mix\(in srgb, var\(--aether-user-bubble-tint\) 60%/);
    assert.match(
      css ?? '',
      /border-color: color-mix\(in srgb, var\(--aether-user-bubble-tint\) 72%/,
    );
  }

  style.update({
    config: {
      ...allEnabled,
      userBubblePreset: 'custom',
      userBubbleColor: '#ffffff',
      userBubbleStrength: 10,
    },
    assets,
  });
  assert.match(bubble.textContent ?? '', /oklch\(from #ffffff/);
  assert.match(
    bubble.textContent ?? '',
    /background: color-mix\(in srgb, var\(--aether-user-bubble-tint\) 10%/,
  );
  assert.match(
    bubble.textContent ?? '',
    /border-color: color-mix\(in srgb, var\(--aether-user-bubble-tint\) 24%/,
  );
});
