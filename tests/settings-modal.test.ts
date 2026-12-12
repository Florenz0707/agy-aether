import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createSettingsModal } from '../src/injected/settings-modal.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  BINDING,
  decodeRequest,
  type RpcRequest,
  type RpcResults,
} from '../src/shared/protocol.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const state: RendererState = {
  config: { ...DEFAULT_CONFIG, fonts: { ...DEFAULT_CONFIG.fonts, latin: 'Inter' } },
  assets: {
    customCss: { path: '/data/custom.css', status: 'ready', bytes: 124, content: '' },
    customI18n: { path: '/data/custom-i18n.json', status: 'invalid', bytes: 16, content: {} },
  },
};

function fixture(options?: Parameters<typeof rendererDom>[0]) {
  const dom = rendererDom(options);
  const requests: RpcRequest[] = [];
  let fontReads = 0;
  let assetReads = 0;
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  });
  const modal = createSettingsModal(dom.document);
  const context = {
    document: dom.document,
    bridge,
    listFonts() {
      fontReads++;
      return Promise.resolve([
        { label: 'Inter', family: 'Inter' },
        { label: '苹方-简 (PingFang SC)', family: 'PingFang SC' },
      ]);
    },
    refreshAssets() {
      assetReads++;
      return Promise.resolve();
    },
  };
  const trigger = () => dom.doc.querySelector('[data-aether-ui="settings-trigger"]');
  const host = () => dom.doc.querySelector('[data-aether-ui="settings-modal"]');
  function root() {
    const mounted = host();
    assert.ok(mounted);
    return mounted.shadowRoot ?? mounted;
  }
  function click(label: string, tag = 'button') {
    const control = root()
      .querySelectorAll(tag)
      .find((node) => node.textContent === label);
    assert.ok(control, `Missing control: ${label}`);
    control.click();
    return control;
  }
  function control(label: string, tag = 'input') {
    const name = root()
      .querySelectorAll('label')
      .find((node) => node.textContent === label);
    assert.ok(name);
    const input = root()
      .querySelectorAll(tag)
      .find((node) => node.id === name.htmlFor);
    assert.ok(input);
    return input;
  }
  function assertRequest(method: RpcRequest['method'], params?: unknown) {
    const last = requests.at(-1);
    assert.equal(last?.method, method);
    assert.deepEqual(last && 'params' in last ? last.params : undefined, params);
  }
  return {
    ...dom,
    modal,
    trigger,
    host,
    root,
    click,
    control,
    requests,
    assertRequest,
    fontReads: () => fontReads,
    assetReads: () => assetReads,
    mount: () => modal.mount(state, context),
    close() {
      modal.unmount();
      bridge.dispose();
    },
    reply(result: RpcResults[keyof RpcResults], request = requests.at(-1)) {
      assert.ok(request);
      bridge.handleDownstream({ id: request.id, ok: true, result });
    },
    fail() {
      const request = requests.at(-1);
      assert.ok(request);
      bridge.handleDownstream({ id: request.id, ok: false, error: 'Request failed' });
    },
  };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

test('reuses one titlebar trigger, follows late anchors, and removes all event and observer effects', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const trigger = f.trigger();
  assert.ok(trigger);
  assert.equal(trigger.parentNode, f.doc.body);
  assert.match(trigger.style.cssText, /position:fixed/);

  const titlebar = f.doc.createElement('header');
  titlebar.setAttribute('role', 'banner');
  titlebar.setAttribute('aria-label', 'Title bar');
  f.doc.body.append(titlebar);
  f.mutation({ type: 'childList', target: f.doc.body, addedNodes: [titlebar] });
  f.deliver();
  assert.equal(trigger.parentNode, titlebar);

  const actions = f.doc.createElement('div');
  actions.setAttribute('role', 'toolbar');
  actions.setAttribute('aria-label', 'Window actions');
  titlebar.append(actions);
  f.mutation({ type: 'childList', target: titlebar, addedNodes: [actions] });
  f.deliver();
  assert.equal(trigger.parentNode, actions);
  assert.doesNotMatch(trigger.style.cssText, /position:fixed/);

  actions.setAttribute('aria-label', '窗口操作');
  f.mutation({ type: 'attributes', target: actions, attributeName: 'aria-label' });
  f.deliver();
  assert.equal(trigger.parentNode, actions);

  actions.remove();
  f.mutation({ type: 'childList', target: titlebar, removedNodes: [actions] });
  f.deliver();
  assert.equal(trigger.parentNode, titlebar);
  assert.equal(f.trigger(), trigger);

  trigger.focus();
  trigger.click();
  assert.ok(f.host()?.shadowRoot);
  assert.equal(f.root().querySelector('dialog')?.getAttribute('open'), '');
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, true);
  assert.equal(f.host(), null);
  assert.equal(f.doc.activeElement, trigger);

  f.key({ key: ',', shiftKey: true, ctrlKey: true });
  assert.equal(f.host(), null);
  assert.equal(
    f.key({ key: '<', code: 'Comma', shiftKey: true, metaKey: true }).defaultPrevented,
    true,
  );
  assert.ok(f.host());
  f.key({ key: '<', code: 'Comma', shiftKey: true, metaKey: true, repeat: true });
  assert.ok(f.host());
  f.key({ key: '<', code: 'Comma', shiftKey: true, metaKey: true });
  assert.equal(f.host(), null);

  trigger.click();
  const cancel = new Event('cancel', { cancelable: true });
  f.root().querySelector('dialog')?.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true);
  assert.equal(f.host(), null);

  trigger.click();
  f.modal.unmount();
  f.modal.unmount();
  assert.equal(f.host(), null);
  assert.equal(f.trigger(), null);
  assert.ok(f.observers.every((observer) => !observer.active));
  trigger.click();
  assert.equal(f.key({ key: ',', shiftKey: true, metaKey: true }).defaultPrevented, false);
  assert.equal(f.host(), null);

  f.mount();
  assert.ok(f.trigger());
  assert.notEqual(f.trigger(), trigger);
});

test('supports Ctrl shortcuts and keyboard focus in the light-DOM dialog fallback', (t) => {
  const f = fixture({ platform: 'Linux x86_64', shadow: false, nativeDialog: false });
  t.after(f.close);
  f.mount();
  f.key({ key: ',', shiftKey: true, metaKey: true });
  assert.equal(f.host(), null);
  f.key({ key: '<', code: 'Comma', shiftKey: true, altKey: true, ctrlKey: true });
  assert.equal(f.host(), null);
  f.key({ key: '<', code: 'Comma', shiftKey: true, ctrlKey: true });
  assert.equal(f.root(), f.host());
  assert.equal(f.root().querySelector('dialog')?.getAttribute('aria-modal'), 'true');
  assert.equal(f.root().querySelectorAll('nav')[0]?.children.length, 4);
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), '关闭设置');
  assert.equal(f.key({ key: 'Tab', shiftKey: true }).defaultPrevented, true);
  assert.equal(f.doc.activeElement?.textContent, '在 Finder 中显示');
  assert.equal(f.key({ key: 'Tab' }).defaultPrevented, true);
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), '关闭设置');
  f.click('×');
  assert.equal(f.host(), null);
});

test('shows only M1 sections and connects language, fonts, styling, and both file actions', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const nav = f.root().querySelector('nav');
  assert.deepEqual(
    nav?.children.map((node) => node.textContent),
    ['常规与汉化', '字体与排版', '自定义样式', '系统与启动'],
  );
  assert.equal(nav?.children[0]?.getAttribute('aria-current'), 'true');
  assert.match(
    f.root().innerText,
    /custom-i18n\.json文件格式无效 · 16 字节\/data\/custom-i18n\.json/,
  );
  assert.equal(f.root().querySelector('textarea'), null);

  const enabled = f.control('启用 Aether');
  enabled.checked = false;
  enabled.change();
  f.assertRequest('config:patch', { enabled: false });
  f.fail();
  await flush();
  assert.equal(enabled.checked, true);
  assert.match(f.root().innerText, /无法保存设置/);

  const locale = f.control('界面语言', 'select');
  locale.value = 'native';
  locale.change();
  f.assertRequest('config:patch', { locale: 'native' });
  f.reply({ ...state.config, locale: 'native' });
  const hot = f.control('热重载本地词典');
  hot.checked = false;
  hot.change();
  f.assertRequest('config:patch', { customI18nHotReload: false });
  f.reply({ ...state.config, locale: 'native', customI18nHotReload: false });

  f.click('在默认编辑器中打开');
  f.assertRequest('assets:open', { target: 'customI18n', action: 'open' });
  f.reply(null);
  await flush();
  assert.equal(f.assetReads(), 1);
  f.click('在 Finder 中显示');
  f.assertRequest('assets:open', { target: 'customI18n', action: 'reveal' });
  f.reply(null);

  f.click('字体与排版');
  await flush();
  assert.equal(f.fontReads(), 1);
  const fonts = f.root().querySelector('datalist');
  assert.deepEqual(
    fonts?.children.map((node) => node.value),
    ['Inter', 'PingFang SC'],
  );
  assert.match(f.control('中文字体').getAttribute('list') ?? '', /aether-font-families/);
  const latin = f.control('英文字体');
  assert.equal(latin.value, 'Inter');
  latin.value = ' Manual family ';
  f.modal.update({ ...state, config: { ...state.config, userBubbleTint: true } });
  assert.equal(latin.value, ' Manual family ');
  latin.change();
  f.assertRequest('config:patch', { fonts: { latin: 'Manual family' } });
  f.reply({ ...state.config, fonts: { ...state.config.fonts, latin: 'Manual family' } });
  await flush();
  assert.equal(latin.value, 'Manual family');
  const clear = f.root().querySelector('[aria-label="清除英文字体"]');
  assert.ok(clear);
  clear.click();
  f.assertRequest('config:patch', { fonts: { latin: '' } });
  f.reply({ ...state.config, fonts: { ...state.config.fonts, latin: '' } });

  for (const [label, checked, patch] of [
    ['代码字体连字', false, { fonts: { codeLigatures: false } }],
    ['紧凑聊天排版', false, { compactChat: false }],
    ['用户消息气泡着色', true, { userBubbleTint: true }],
    ['启用自定义样式', true, { customCssEnabled: true }],
  ] as const) {
    const control = f.control(label);
    control.checked = checked;
    control.change();
    f.assertRequest('config:patch', patch);
    f.reply(state.config);
  }

  const cssTab = f.click('自定义样式');
  assert.equal(cssTab.getAttribute('aria-current'), 'true');
  const css = f
    .root()
    .querySelectorAll('section')
    .find((panel) => panel.id === 'aether-settings-css');
  assert.ok(css);
  assert.equal(css.hidden, false);
  assert.match(css.innerText, /custom\.css已读取 · 124 字节\/data\/custom\.css/);
  const [open, reveal] = css.querySelectorAll('button');
  open?.click();
  f.assertRequest('assets:open', { target: 'customCss', action: 'open' });
  f.reply(null);
  reveal?.click();
  f.assertRequest('assets:open', { target: 'customCss', action: 'reveal' });
  f.reply(null);

  f.modal.update({
    ...state,
    assets: {
      customCss: { path: '/data/custom.css', status: 'tooLarge', bytes: 524289, content: '' },
    },
  });
  assert.match(css.innerText, /文件过大 · 524289 字节/);
});

test('loads runtime and launcher status and wires launcher management and reset', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');
  const [runtimeRequest, launcherRequest] = f.requests;
  assert.equal(runtimeRequest?.method, 'runtime:status');
  assert.equal(launcherRequest?.method, 'launcher:status');
  const launcher = {
    supported: true,
    installed: false,
    path: '/Applications/Antigravity (Aether).app',
  };
  f.reply({ version: '0.1.0', mode: 'dev', connected: true, circuitOpen: true }, runtimeRequest);
  f.reply(launcher, launcherRequest);
  await flush();
  assert.match(f.root().innerText, /版本 0\.1\.0 · 开发模式 · CDP 已连接 · 自动重启已熔断/);
  assert.match(f.root().innerText, /尚未创建\/Applications\/Antigravity \(Aether\)\.app/);

  assert.equal(f.click('移除启动器').disabled, true);
  f.click('创建启动器');
  f.assertRequest('launcher:create');
  f.reply({ ...launcher, installed: true });
  await flush();
  assert.match(f.root().innerText, /已创建\/Applications/);
  assert.equal(f.click('创建启动器').disabled, true);
  f.click('移除启动器');
  f.assertRequest('launcher:remove');
  f.reply(launcher);

  const auto = f.control('自动携带调试端口重启');
  auto.checked = false;
  auto.change();
  f.assertRequest('config:patch', { runtime: { autoRelaunchWithDebugPort: false } });
  f.reply({ ...state.config, runtime: { autoRelaunchWithDebugPort: false } });
  await flush();
  f.click('恢复默认设置');
  f.assertRequest('config:reset');
  f.reply(DEFAULT_CONFIG);
  await flush();
  assert.equal(auto.checked, true);
  assert.match(f.root().innerText, /已恢复默认设置/);

  f.key({ key: 'Escape' });
  f.trigger()?.click();
  f.click('系统与启动');
  f.reply(
    { version: '0.1.0', mode: 'installed', connected: false, circuitOpen: false },
    f.requests.at(-2),
  );
  f.reply({ ...launcher, supported: false });
  await flush();
  assert.match(f.root().innerText, /安装模式 · CDP 未连接 · 自动重启未熔断/);
  assert.match(f.root().innerText, /仅支持 macOS/);
  assert.equal(f.click('创建启动器').disabled, true);
  assert.equal(f.click('移除启动器').disabled, true);
});

test('late status replies cannot repopulate a closed modal', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');
  const oldView = f.root();
  f.modal.unmount();
  f.reply({ version: '99', mode: 'dev', connected: true, circuitOpen: true }, f.requests[0]);
  f.fail();
  await flush();
  assert.equal(f.host(), null);
  assert.doesNotMatch(oldView.innerText, /版本 99|无法读取启动器状态/);
});
