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

function documentStub() {
  interface Style {
    slot?: string;
    textContent: string;
    remove(): void;
  }
  const nodes: Style[] = [];
  const doc = {
    head: {
      insertBefore(node: Style, next: Style | null) {
        const index = next === null ? nodes.length : nodes.indexOf(next);
        assert.ok(index >= 0);
        nodes.splice(index, 0, node);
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
  return { doc: doc as unknown as Document, nodes, slots: () => nodes.map((node) => node.slot) };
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
const fullSlots = ['compact', 'user-bubble', 'fonts', 'custom-css'];

test('mounts independent style slots and removes each immediately when disabled', () => {
  const { doc, nodes, slots } = documentStub();
  const style = createStyleEngine(doc);
  const assets = assetsWithCss('main { color: red; }');
  style.mount({ config: allEnabled, assets });
  assert.deepEqual(slots(), fullSlots);
  const [compact, bubble, fonts, custom] = nodes;
  assert.match(compact?.textContent ?? '', /agent-response.*user-input-step/);
  assert.match(compact?.textContent ?? '', /data-markdown-root/);
  assert.doesNotMatch(compact?.textContent ?? '', /font-size/);
  assert.match(bubble?.textContent ?? '', /color-mix.*var\(--card\).*var\(--primary\)/);
  assert.match(bubble?.textContent ?? '', /var\(--border\)/);
  assert.match(fonts?.textContent ?? '', /local\("Inter"\)/);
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
  const { doc, nodes, slots } = documentStub();
  const code = readFileSync(new URL('../dist/injected/bundle.js', import.meta.url), 'utf8');
  const requests: RpcRequest[] = [];
  const host = {
    document: doc,
    crypto,
    [BINDING](payload: string) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  } as Pick<Window, 'document' | 'crypto' | typeof BINDING | '__aether'>;
  const sandbox = { window: host, setTimeout, clearTimeout };
  return {
    host,
    nodes,
    slots,
    requests,
    inject: () => runInNewContext(code, sandbox),
    dispatch: (message: Downstream) => runInNewContext(dispatchExpression(message), sandbox),
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('bundle applies bootstrap and pushes, refetches re-enabled assets, and tears down cleanly', async (t) => {
  const { host, inject, dispatch, requests, slots, nodes } = renderer();
  t.after(() => host.__aether?.teardown());
  inject();
  assert.equal(host.__aether?.version, VERSION);
  assert.deepEqual(
    requests.map(({ method }) => method),
    ['config:get', 'assets:get'],
  );
  const [configGet, assetsGet] = requests;
  assert.ok(configGet && assetsGet);
  dispatch({ event: 'assets:cssUpdated', data: cssAsset('main { color: blue; }') });
  dispatch({ id: assetsGet.id, ok: true, result: assetsWithCss('main { color: red; }') });
  dispatch({ id: configGet.id, ok: true, result: allEnabled });
  await flush();
  assert.deepEqual(slots(), fullSlots);
  assert.equal(nodes.at(-1)?.textContent, 'main { color: blue; }');

  dispatch({ event: 'config:updated', data: { ...allEnabled, customCssEnabled: false } });
  assert.deepEqual(slots(), fullSlots.slice(0, -1));
  dispatch({ event: 'config:updated', data: allEnabled });
  const refresh = requests.at(-1);
  assert.equal(refresh?.method, 'assets:get');
  assert.notEqual(refresh.id, assetsGet.id);
  assert.deepEqual(slots(), fullSlots.slice(0, -1));
  dispatch({ id: refresh.id, ok: true, result: assetsWithCss('main { color: green; }') });
  await flush();
  assert.equal(nodes.at(-1)?.textContent, 'main { color: green; }');

  dispatch({
    event: 'assets:i18nUpdated',
    data: { ...assetsWithCss('').customI18n, content: { Settings: '设置' } },
  });
  assert.deepEqual(slots(), fullSlots);
  dispatch({ event: 'config:updated', data: { ...allEnabled, enabled: false } });
  assert.deepEqual(slots(), []);
  dispatch({ event: 'runtime:teardown' });
  assert.equal(host.__aether, undefined);
});

test('config pushes beat initial replies and hot reinjection owns a single set of styles', async (t) => {
  const { host, inject, dispatch, requests, slots } = renderer();
  t.after(() => host.__aether?.teardown());
  inject();
  const first = host.__aether;
  const [configGet, oldAssets] = requests;
  assert.ok(configGet && oldAssets);
  const config = { ...DEFAULT_CONFIG, userBubbleTint: true, customI18nHotReload: false };
  dispatch({ event: 'config:updated', data: config });
  dispatch({ id: configGet.id, ok: true, result: DEFAULT_CONFIG });
  await flush();
  assert.deepEqual(slots(), ['compact', 'user-bubble']);

  inject();
  assert.notEqual(host.__aether, first);
  assert.deepEqual(slots(), []);
  const [, , newConfig, newAssets] = requests;
  assert.ok(newConfig && newAssets);
  dispatch({ id: oldAssets.id, ok: true, result: assetsWithCss('stale') });
  dispatch({ id: newConfig.id, ok: true, result: allEnabled });
  dispatch({ id: newAssets.id, ok: true, result: assetsWithCss('fresh') });
  first?.teardown();
  await flush();
  assert.deepEqual(slots(), fullSlots);
  host.__aether?.teardown();
  assert.deepEqual(slots(), []);
});
