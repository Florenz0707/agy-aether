import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import { createSettingsModal } from '../src/injected/settings-modal.ts';
import { createToastManager } from '../src/injected/ui-kit.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  BINDING,
  decodeRequest,
  type RpcRequest,
  type RpcResults,
  VERSION,
} from '../src/shared/protocol.ts';
import {
  EMPTY_QUOTA,
  type ProjectPartitionsState,
  type QuotaSnapshot,
} from '../src/shared/telemetry.ts';
import { until } from './helpers.ts';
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
  const forcedQuota: (boolean | undefined)[] = [];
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
    refreshQuota(force?: boolean) {
      forcedQuota.push(force);
      return bridge.call('quota:refresh');
    },
  };
  const trigger = () => dom.doc.querySelector('[data-aether-ui="settings-trigger"]');
  const host = () => dom.doc.querySelector('[data-aether-ui="settings-modal"]');
  function root() {
    const mounted = host();
    assert.ok(mounted);
    return mounted.shadowRoot ?? mounted;
  }
  function click(label: string) {
    const button = root()
      .querySelectorAll('button')
      .find((node) => node.innerText === label || node.getAttribute('aria-label') === label);
    assert.ok(button, `Missing button: ${label}`);
    button.click();
    return button;
  }
  function control(label: string, selector = 'button, input') {
    const node = root()
      .querySelectorAll(selector)
      .find((candidate) => candidate.getAttribute('aria-label') === label);
    assert.ok(node, `Missing control: ${label}`);
    return node;
  }
  function choices(label: string) {
    const group = root()
      .querySelectorAll('[role="radiogroup"]')
      .find((candidate) => candidate.getAttribute('aria-label') === label);
    if (group) return group.querySelectorAll('[role="radio"]');
    const anchor = control(label, '[role="combobox"]');
    const list = root().querySelector('#' + anchor.getAttribute('aria-controls'));
    assert.ok(list, `Missing listbox: ${label}`);
    return list.querySelectorAll('[role="option"]');
  }
  function choose(label: string, value: string) {
    const options = choices(label);
    const choice = options.find((candidate) => candidate.textContent === value);
    assert.ok(choice, `Missing choice: ${label} / ${value}`);
    if (choice.getAttribute('role') === 'option') {
      const anchor = control(label, '[role="combobox"]');
      anchor.focus();
      anchor.click();
      assert.equal(anchor.getAttribute('aria-expanded'), 'true');
    }
    choice.click();
  }
  function assertRequest(method: RpcRequest['method'], params?: unknown) {
    const last = requests.at(-1);
    assert.equal(last?.method, method);
    assert.deepEqual(last && 'params' in last ? last.params : undefined, params);
  }
  function assertNotice(message: string, tone: string) {
    const dialog = root().querySelector('dialog');
    const stack = dom.doc.querySelector('.aether-toast-stack');
    const toast = stack
      ?.querySelectorAll('.aether-toast')
      .find((node) => node.children[1]?.textContent === message);
    const status = dialog?.querySelector('.aether-settings-status');
    assert.equal(status?.textContent, message);
    assert.equal(status?.getAttribute('data-tone'), tone);
    assert.equal(status?.getAttribute('role'), tone === 'error' ? 'alert' : 'status');
    if (tone === 'success' || tone === 'info') {
      assert.equal(stack?.parentNode, dom.doc.body);
      assert.equal(dialog?.querySelector('.aether-toast-stack'), null);
      assert.equal(toast?.getAttribute('data-tone'), tone);
    } else {
      assert.equal(toast, undefined);
      assert.equal(stack?.querySelector('.aether-toast[data-tone="' + tone + '"]') ?? null, null);
    }
  }
  return {
    ...dom,
    modal,
    trigger,
    host,
    root,
    click,
    control,
    choices,
    choose,
    requests,
    assertRequest,
    assertNotice,
    fontReads: () => fontReads,
    assetReads: () => assetReads,
    forcedQuota,
    mount: () => modal.mount(state, context),
    close() {
      modal.unmount();
      bridge.dispose();
    },
    reply(result: RpcResults[keyof RpcResults], request = requests.at(-1)) {
      assert.ok(request);
      bridge.handleDownstream({ id: request.id, ok: true, result });
    },
    fail(request = requests.at(-1)) {
      assert.ok(request);
      bridge.handleDownstream({ id: request.id, ok: false, error: 'Request failed' });
    },
  };
}

function checked(control: ReturnType<ReturnType<typeof fixture>['control']>) {
  return control.getAttribute('aria-checked') === 'true';
}

function loading(button: ReturnType<ReturnType<typeof fixture>['click']>) {
  return button.getAttribute('data-loading');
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
  const crest = trigger.querySelector('svg');
  assert.equal(crest?.getAttribute('width'), '19');
  assert.equal(crest?.getAttribute('height'), '19');
  assert.ok(crest?.querySelector('circle')?.getAttribute('class') === 'aether-crest-core');
  assert.doesNotMatch(trigger.innerText, /⚙/);
  assert.equal(trigger.getAttribute('data-variant'), 'ghost');
  assert.equal(trigger.getAttribute('data-size'), 'icon');
  assert.equal(trigger.parentNode, f.doc.body);
  assert.match(trigger.style.cssText, /position:fixed/);
  assert.equal(trigger.style.insetInlineEnd, '12px');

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
  assert.equal(trigger.style.cssText, 'flex:none;');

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

test('mounts first in the nearest horizontal titlebar actions group when it has no semantic anchor', (t) => {
  const f = fixture();
  t.after(f.close);
  const row = f.doc.createElement('div');
  const actions = f.doc.createElement('div');
  const column = f.doc.createElement('div');
  const native = f.doc.createElement('button');
  row.rect = { left: 0, top: 0, right: 1200, bottom: 50, width: 1200, height: 50 };
  actions.rect = { left: 1040, top: 4, right: 1190, bottom: 42, width: 150, height: 38 };
  column.rect = native.rect = {
    left: 1150,
    top: 8,
    right: 1182,
    bottom: 40,
    width: 32,
    height: 32,
  };
  column.append(native);
  actions.append(column);
  row.append(actions);
  f.doc.body.append(row);
  Object.assign(f.window, {
    getComputedStyle: (node: typeof row) => ({
      display: node === native ? 'block' : 'flex',
      flexDirection: node === column ? 'column' : 'row',
    }),
  });

  f.mount();
  const trigger = f.trigger();
  assert.ok(trigger);
  assert.equal(trigger.parentNode, actions);
  assert.equal(actions.firstElementChild, trigger);
  assert.equal(trigger.nextSibling, column);
  assert.equal(trigger.style.cssText, 'flex:none;');
});

test('fixed trigger clears visible host buttons and recomputes the inset after resize', (t) => {
  const f = fixture();
  t.after(f.close);
  const left = f.doc.createElement('button');
  const right = f.doc.createElement('div');
  right.setAttribute('role', 'button');
  left.rect = { left: 1060.5, top: 8, right: 1092.5, bottom: 40, width: 32, height: 32 };
  right.rect = { left: 1140, top: 10, right: 1172, bottom: 42, width: 32, height: 32 };
  const hidden = f.doc.createElement('button');
  hidden.hidden = true;
  hidden.rect = { left: 940, top: 10, right: 972, bottom: 42, width: 32, height: 32 };
  const injected = f.doc.createElement('div');
  injected.setAttribute('data-aether-ui', 'other-feature');
  const injectedButton = f.doc.createElement('button');
  injectedButton.rect = { left: 900, top: 10, right: 932, bottom: 42, width: 32, height: 32 };
  injected.append(injectedButton);
  f.doc.body.append(left, right, hidden, injected);
  f.mount();
  const trigger = f.trigger();
  assert.ok(trigger);
  assert.equal(trigger.parentNode, f.doc.body);
  assert.equal(trigger.style.insetInlineEnd, '148px');

  trigger.rect = left.rect;
  left.hidden = true;
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(trigger.style.insetInlineEnd, '68px');
  right.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(trigger.style.insetInlineEnd, '12px');
});

test('supports Ctrl shortcuts and keyboard focus in the light-DOM dialog', (t) => {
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
  const nav = f.root().querySelector('nav');
  const first = nav?.querySelector('button');
  assert.ok(first);
  assert.equal(nav?.querySelectorAll('button').length, 9);
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), '关闭设置');
  first.focus();
  assert.equal(f.key({ key: 'Tab', shiftKey: true }).defaultPrevented, true);
  assert.equal(f.doc.activeElement?.innerText, '在 Finder 中显示');
  assert.equal(f.key({ key: 'Tab' }).defaultPrevented, true);
  assert.equal(f.doc.activeElement, first);
  f.click('系统与启动');
  const dialog = f.root().querySelector('dialog');
  const beforeReset = f.requests.length;
  f.click('恢复默认设置');
  assert.equal(dialog?.querySelector('.aether-popconfirm')?.parentNode, dialog);
  f.click('取消');
  assert.equal(f.requests.length, beforeReset);
  f.click('关闭设置');
  assert.equal(f.host(), null);
});

test('shows the titlebar tooltip with the platform shortcut and destroys it on unmount', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [platform, shortcut] of [
    ['MacIntel', '⌘⇧,'],
    ['Linux x86_64', 'Ctrl+Shift+,'],
  ]) {
    const f = fixture({ platform });
    t.after(f.close);
    f.mount();
    const trigger = f.trigger();
    assert.ok(trigger);
    assert.equal(trigger.title, '');
    assert.equal(trigger.getAttribute('aria-label'), 'Aether 设置');
    assert.equal(trigger.querySelector('defs'), null);

    trigger.dispatchEvent(new Event('mouseenter'));
    t.mock.timers.tick(350);
    const tooltip = f.doc.querySelector('[role="tooltip"]');
    assert.ok(tooltip);
    assert.equal(tooltip.innerText, 'Aether 设置' + shortcut);
    assert.equal(tooltip.getAttribute('data-side'), 'bottom');
    assert.equal(trigger.getAttribute('aria-describedby'), tooltip.getAttribute('id'));

    trigger.click();
    assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
    f.click('关闭设置');
    trigger.dispatchEvent(new Event('focus'));
    t.mock.timers.tick(350);
    assert.ok(f.doc.querySelector('[role="tooltip"]'));
    f.modal.unmount();
    assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
    assert.equal(trigger.getAttribute('aria-describedby'), null);
    trigger.dispatchEvent(new Event('mouseenter'));
    t.mock.timers.tick(350);
    assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  }
});

test('shows all settings sections and connects language, fonts, styling, and both file actions', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const nav = f.root().querySelector('nav');
  const tabs = nav?.querySelectorAll('button') ?? [];
  assert.deepEqual(
    nav?.querySelectorAll('.aether-settings-nav-title').map((node) => node.textContent),
    ['界面与外观', '数据与工作流', '动效与桌宠', '扩展与系统'],
  );
  assert.deepEqual(
    tabs.map((node) => node.innerText),
    [
      '常规与汉化',
      '字体与排版',
      '自定义样式',
      '遥测与仪表盘',
      '工作流与分组',
      '光影与波纹',
      '像素桌宠',
      '外部子智能体',
      '系统与启动',
    ],
  );
  assert.ok(tabs.every((tab) => tab.querySelector('svg')));
  assert.equal(tabs[0]?.getAttribute('aria-current'), 'true');
  const brand = f.root().querySelector('.aether-settings-brand');
  assert.ok(brand?.querySelector('circle')?.getAttribute('class') === 'aether-crest-core');
  assert.ok(brand?.querySelector('defs'));
  assert.equal(brand?.innerText, `Aetherv${VERSION}`);
  const dialog = f.root().querySelector('dialog');
  const cssText =
    f.root().querySelector('style[data-aether-ui="settings-dialog-style"]')?.textContent ?? '';
  assert.match(cssText, /width: min\(780px, 92vw\)/);
  assert.match(cssText, /height: min\(560px, 86vh\)/);
  assert.match(cssText, /grid-template-columns: 184px minmax\(0, 1fr\)/);
  const kitCss = f.root().querySelector('style[data-aether-ui="ui-kit-style"]')?.textContent ?? '';
  assert.match(kitCss, /\.aether-slider-range\s*\{[^}]*opacity: 0/);
  for (const page of ['自定义样式', '光影与波纹', '外部子智能体', '常规与汉化']) {
    f.click(page);
    assert.equal(f.root().querySelector('dialog'), dialog);
    assert.equal(f.root().querySelector('#aether-settings-heading')?.textContent, page);
  }
  for (const tag of ['select', 'datalist']) assert.equal(f.root().querySelector(tag), null);
  assert.ok(
    f
      .root()
      .querySelectorAll('input')
      .every(
        (input) =>
          (input as unknown as HTMLInputElement).type !== 'checkbox' &&
          input.getAttribute('list') === null,
      ),
  );
  assert.match(
    f.root().innerText,
    /custom-i18n\.json文件格式无效 · 16 字节\/data\/custom-i18n\.json/,
  );
  assert.equal(f.root().querySelector('textarea'), null);

  const enabled = f.control('启用 Aether');
  enabled.click();
  f.assertRequest('config:patch', { enabled: false });
  f.fail();
  await flush();
  assert.equal(checked(enabled), true);
  f.assertNotice('无法保存设置。', 'error');

  f.choose('界面语言', '宿主原生');
  f.assertRequest('config:patch', { locale: 'native' });
  f.reply({ ...state.config, locale: 'native' });
  const hot = f.control('热重载本地词典');
  hot.click();
  f.assertRequest('config:patch', { customI18nHotReload: false });
  f.reply({ ...state.config, locale: 'native', customI18nHotReload: false });

  const openFile = f.click('在默认编辑器中打开');
  assert.equal(loading(openFile), 'true');
  const requestCount = f.requests.length;
  openFile.click();
  assert.equal(f.requests.length, requestCount);
  f.assertRequest('assets:open', { target: 'customI18n', action: 'open' });
  f.reply(null);
  await flush();
  assert.equal(f.assetReads(), 1);
  assert.equal(loading(openFile), null);
  f.click('在 Finder 中显示');
  f.assertRequest('assets:open', { target: 'customI18n', action: 'reveal' });
  f.reply(null);

  f.click('字体与排版');
  await flush();
  assert.equal(f.fontReads(), 1);
  for (const label of ['英文字体', '中文字体', '代码字体']) {
    const font = f.control(label);
    const count = f.requests.length;
    if (label === '英文字体') assert.equal(font.value, 'Inter');
    font.value = 'ping';
    font.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(f.requests.length, count);
    assert.deepEqual(
      f.choices(label).map((item) => item.textContent),
      ['苹方-简 (PingFang SC)'],
    );
    const escape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    font.focus();
    assert.equal(f.key({ key: 'Escape' }).defaultPrevented, false);
    font.dispatchEvent(escape);
    assert.equal(font.getAttribute('aria-expanded'), 'false');
    assert.equal(escape.defaultPrevented, true);
    assert.ok(f.host());
  }
  f.choose('中文字体', '苹方-简 (PingFang SC)');
  await until(() => f.requests.at(-1)?.method === 'config:patch');
  f.assertRequest('config:patch', { fonts: { cjk: 'PingFang SC' } });
  f.reply({ ...state.config, fonts: { ...state.config.fonts, cjk: 'PingFang SC' } });
  const latin = f.control('英文字体');
  latin.value = 'Inter';
  latin.dispatchEvent(new Event('input'));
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
  const beforeClear = f.requests.length;
  clear.click();
  await until(() => f.requests.length > beforeClear);
  f.assertRequest('config:patch', { fonts: { latin: '' } });
  f.reply({ ...state.config, fonts: { ...state.config.fonts, latin: '' } });

  for (const [label, initial, patch] of [
    ['代码字体连字', true, { fonts: { codeLigatures: false } }],
    ['紧凑聊天排版', true, { compactChat: false }],
    ['紧凑左侧边栏', false, { compactSidebar: true }],
    ['用户消息气泡着色', true, { userBubbleTint: false }],
    ['启用自定义样式', false, { customCssEnabled: true }],
  ] as const) {
    const control = f.control(label);
    assert.equal(checked(control), initial);
    control.click();
    f.assertRequest('config:patch', patch);
    f.reply(
      'fonts' in patch
        ? { ...state.config, fonts: { ...state.config.fonts, ...patch.fonts } }
        : { ...state.config, ...patch },
    );
    await flush();
    assert.equal(checked(control), !initial);
  }
  f.modal.update({ ...state, config: { ...state.config, compactSidebar: true } });
  assert.equal(checked(f.control('紧凑左侧边栏')), true);
  f.modal.update(state);
  assert.equal(checked(f.control('紧凑左侧边栏')), false);

  const cssTab = f.click('自定义样式');
  assert.equal(cssTab.getAttribute('aria-current'), 'true');
  const css = f
    .root()
    .querySelectorAll('section')
    .find((panel) => panel.id === 'aether-settings-css');
  assert.ok(css);
  assert.equal(css.hidden, false);
  assert.match(css.innerText, /custom\.css已读取 · 124 字节\/data\/custom\.css/);
  const [open, reveal] = css
    .querySelectorAll('button')
    .filter((node) => node.getAttribute('role') !== 'switch');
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

test('saves every telemetry toggle and displays manual refresh, push, and offline quota status', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  assert.equal(f.click('遥测与仪表盘').getAttribute('aria-current'), 'true');
  f.assertRequest('quota:get');
  f.reply(EMPTY_QUOTA);
  await flush();
  assert.match(f.root().innerText, /离线 · 暂无配额缓存/);

  for (const [label, key] of [
    ['启用遥测', 'enabled'],
    ['5 小时配额', 'showQuota5h'],
    ['一周配额', 'showQuotaWeekly'],
    ['上下文窗口占用', 'showContext'],
    ['Token 速率', 'showSpeed'],
    ['缓存命中率', 'showCacheHit'],
    ['显示每轮回复指标', 'showTurnFooter'],
    ['回复顶部耗时与工具明细', 'showTurnTiming'],
  ] as const) {
    const control = f.control(label);
    assert.equal(checked(control), true);
    control.click();
    f.assertRequest('config:patch', { telemetry: { [key]: false } });
    f.reply({ ...state.config, telemetry: { ...state.config.telemetry, [key]: false } });
    await flush();
    assert.equal(checked(control), false);
  }

  f.modal.update(state);
  for (const label of ['5 小时配额', '一周配额', 'Token 速率', '缓存命中率', '上下文窗口占用']) {
    assert.equal(checked(f.control(label)), true);
  }

  const snapshot: QuotaSnapshot = {
    groups: [
      {
        id: 'gemini',
        label: 'Gemini',
        buckets: [{ window: 'weekly', remainingFraction: 0.5, resetAt: 1_700_000_000_000 }],
      },
    ],
    updatedAt: 1_700_000_000_000,
    stale: false,
    offline: false,
  };
  const reload = f.click('刷新配额');
  assert.equal(loading(reload), 'true');
  assert.deepEqual(f.forcedQuota, [true]);
  f.assertRequest('quota:refresh');
  f.reply(snapshot);
  await flush();
  assert.equal(loading(reload), null);
  assert.match(f.root().innerText, /配额已更新/);
  assert.match(f.root().innerText, /Gemini · 每周 50%/);
  f.modal.update({ ...state, quota: { ...snapshot, offline: true, stale: true } });
  assert.match(f.root().innerText, /离线 · 显示缓存配额/);
  reload.click();
  f.fail();
  await flush();
  assert.equal(loading(reload), null);
  assert.match(f.root().innerText, /无法刷新配额/);
});

test('edits telemetry presentation, validates quota appearance inline and resets both settings together', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('遥测与仪表盘');
  f.reply(EMPTY_QUOTA);
  await flush();
  const config = structuredClone(state.config);

  for (const [label, key] of [
    ['Token 总量', 'tokens'],
    ['缓存命中率', 'cacheHit'],
    ['耗时', 'duration'],
    ['实际模型', 'model'],
    ['子智能体消耗', 'subagent'],
  ] as const) {
    const field = f.control(label, '[role="checkbox"]');
    assert.equal(checked(field), true);
    field.click();
    f.assertRequest('config:patch', { telemetry: { turnFooterFields: { [key]: false } } });
    config.telemetry.turnFooterFields[key] = false;
    f.reply(structuredClone(config));
    await flush();
    assert.equal(checked(field), false);
  }
  f.choose('Token 计数单位', '万 / 亿');
  f.assertRequest('config:patch', { telemetry: { tokenUnit: 'zh' } });
  config.telemetry.tokenUnit = 'zh';
  f.reply(structuredClone(config));
  f.choose('聊天栏指标配色', '静谧灰');
  f.assertRequest('config:patch', { telemetry: { indicatorTone: 'muted' } });
  config.telemetry.indicatorTone = 'muted';
  f.reply(structuredClone(config));
  await flush();
  f.modal.update({ ...state, config });
  assert.equal(f.choices('Token 计数单位').find(checked)?.textContent, '万 / 亿');

  const card = f.root().querySelector('[data-aether-ui="telemetry-quota-appearance"]');
  assert.ok(card);
  const error = card.querySelector('.aether-field-error');
  assert.ok(error?.hidden);
  const warning = f.control('预警阈值（%）', 'input');
  const healthy = f.control('健康阈值（%）', 'input');
  const color = f.control('健康颜色', 'input');
  const swatch = card.querySelector('[data-aether-ui="quota-color-preview"]');
  assert.ok(swatch);
  assert.equal(healthy.value, '75');
  assert.equal(warning.value, '35');
  warning.value = '90';
  const before = f.requests.length;
  f.click('保存阈值与色阶');
  assert.equal(f.requests.length, before);
  assert.match(error.textContent, /告急 < 预警 < 健康/);
  healthy.value = '101';
  f.click('保存阈值与色阶');
  assert.equal(f.requests.length, before);
  assert.match(error.textContent, /0 到 100/);
  healthy.value = '95';
  color.value = 'red';
  color.dispatchEvent(new Event('input'));
  f.click('保存阈值与色阶');
  assert.equal(f.requests.length, before);
  assert.match(error.textContent, /#RRGGBB/);
  assert.equal(f.doc.querySelector('.aether-toast[data-tone="error"]'), null);
  color.value = '#ABCDEF';
  color.dispatchEvent(new Event('input'));
  assert.equal(swatch.style.background, '#abcdef');
  f.click('保存阈值与色阶');
  config.telemetry.quotaThresholds = { healthy: 95, warning: 90, critical: 15 };
  config.telemetry.quotaColors.healthy = '#abcdef';
  f.assertRequest('config:patch', {
    telemetry: {
      quotaThresholds: config.telemetry.quotaThresholds,
      quotaColors: { healthy: '#abcdef' },
    },
  });
  f.reply(structuredClone(config));
  await flush();
  assert.equal(error.hidden, true);
  assert.equal(color.value, '#abcdef');

  f.click('恢复默认配色与阈值');
  assert.ok(f.root().querySelector('.aether-popconfirm'));
  f.click('恢复默认');
  const { quotaThresholds, quotaColors } = state.config.telemetry;
  f.assertRequest('config:patch', { telemetry: { quotaThresholds, quotaColors } });
  f.reply({ ...config, telemetry: { ...config.telemetry, quotaThresholds, quotaColors } });
  await flush();
  assert.equal(healthy.value, '75');
  assert.equal(warning.value, '35');
  assert.equal(color.value, '');
  assert.equal(swatch.style.background, '');
});

test('keeps refreshed quota when the initial status reply arrives late', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('遥测与仪表盘');
  const initial = f.requests.at(-1);
  f.click('刷新配额');
  f.reply({ ...EMPTY_QUOTA, offline: false, stale: false, updatedAt: 1_700_000_000_000 });
  await flush();
  f.reply(EMPTY_QUOTA, initial);
  await flush();
  assert.match(f.root().innerText, /配额已更新/);
  assert.doesNotMatch(f.root().innerText, /离线 · 暂无配额缓存/);
});

test('patches both session action toggles from the workflow page', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('工作流与分组');
  f.reply({ status: 'missing', projectCount: 0, partitionCount: 0, sourcePath: null });
  const branch = f.control('启用分支会话');
  const edit = f.control('启用消息原位编辑');
  assert.equal(checked(branch), true);
  assert.equal(checked(edit), true);
  branch.click();
  f.assertRequest('config:patch', { workflow: { branchSession: false } });
  const workflow = { ...state.config.workflow, branchSession: false };
  f.reply({ ...state.config, workflow });
  await flush();
  assert.equal(checked(branch), false);
  assert.equal(checked(edit), true);
  edit.click();
  f.assertRequest('config:patch', { workflow: { messageEdit: false } });
  f.reply({ ...state.config, workflow: { ...workflow, messageEdit: false } });
  await flush();
  assert.equal(checked(branch), false);
  assert.equal(checked(edit), false);
});

test('checks Prism availability and imports partitions through the workflow page', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  assert.equal(f.click('工作流与分组').getAttribute('aria-current'), 'true');
  f.assertRequest('partitions:prismStatus');
  assert.match(f.root().innerText, /正在检测 Prism 分组文件/);
  const importButton = f.click('导入分组');
  assert.equal(importButton.disabled, true);
  f.reply({ status: 'missing', projectCount: 0, partitionCount: 0, sourcePath: null });
  await flush();
  assert.match(f.root().innerText, /未找到 Prism 分组文件/);
  assert.equal(importButton.disabled, true);

  for (const [status, message] of [
    ['invalid', 'Prism 分组文件格式无效'],
    ['unreadable', '无法读取 Prism 分组文件'],
  ] as const) {
    f.click('工作流与分组');
    f.assertRequest('partitions:prismStatus');
    f.reply({ status, projectCount: 0, partitionCount: 0, sourcePath: null });
    await flush();
    assert.ok(f.root().innerText.includes(message));
    assert.equal(importButton.disabled, true);
  }

  f.click('工作流与分组');
  f.assertRequest('partitions:prismStatus');
  f.fail();
  await flush();
  assert.match(f.root().innerText, /无法检测 Prism 分组文件/);
  assert.equal(importButton.disabled, true);

  const enabled = f.control('启用项目分组');
  enabled.click();
  f.assertRequest('config:patch', { workflow: { projectPartitions: false } });
  f.reply({ ...state.config, workflow: { ...state.config.workflow, projectPartitions: false } });

  f.click('常规与汉化');
  f.click('工作流与分组');
  const available = {
    status: 'available',
    projectCount: 1,
    partitionCount: 1,
    sourcePath: '/data/obsidian-prism-sidebar.json',
  } as const;
  f.reply(available);
  await flush();
  assert.match(f.root().innerText, /从 Obsidian Prism 一键导入分组1 个分组 · 1 个项目/);
  assert.ok(f.root().innerText.includes(available.sourcePath));
  assert.equal(importButton.disabled, false);

  importButton.click();
  assert.equal(loading(importButton), 'true');
  f.assertRequest('partitions:migratePrism');
  const imported: ProjectPartitionsState = {
    partitions: [{ id: 'triminfo', name: 'triminfo', collapsed: false }],
    projectToPartition: { app: 'triminfo' },
    expandedProjects: ['app'],
  };
  f.reply({ state: imported, importedPartitions: 1, importedProjects: 1 });
  await flush();
  f.assertNotice('已导入 1 个分组、1 个项目。', 'success');
  f.assertRequest('partitions:prismStatus');
  f.reply(available);
  await flush();
  assert.equal(importButton.disabled, false);
  assert.equal(loading(importButton), null);

  importButton.click();
  f.assertRequest('partitions:migratePrism');
  f.fail();
  await flush();
  f.assertNotice('无法导入 Prism 分组。', 'error');
  f.assertRequest('partitions:prismStatus');
  f.reply(available);
  await flush();

  importButton.click();
  f.reply({ state: imported, importedPartitions: 0, importedProjects: 0 });
  await flush();
  f.assertNotice('没有可导入的新分组或项目。', 'info');

  const dialog = f.root().querySelector('dialog');
  f.click('关闭设置');
  assert.equal(dialog?.querySelector('.aether-toast-stack'), null);
  assert.equal(f.doc.querySelector('.aether-toast-stack'), null);
});

test('imports a chosen local JSON before Prism file discovery completes', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('工作流与分组');
  const statusRequest = f.requests.at(-1);
  f.assertRequest('partitions:prismStatus');
  const picker = f.root().querySelector("input[type='file']");
  assert.ok(picker?.hidden);
  assert.equal(picker.getAttribute('accept'), '.json,application/json');
  let opened = 0;
  picker.addEventListener('click', () => opened++);
  const button = f.click('选择本地 JSON 导入');
  assert.equal(opened, 1);
  assert.equal(button.disabled, false);

  const content = '{"folders":["Local"]}';
  Object.defineProperty(picker, 'files', { value: [new File([content], 'partitions.json')] });
  picker.value = 'partitions.json';
  picker.change();
  assert.equal(loading(button), 'true');
  assert.equal(picker.value, '');
  await until(() => f.requests.at(-1)?.method === 'partitions:importPrismJson');
  f.assertRequest('partitions:importPrismJson', { content });
  const imported: ProjectPartitionsState = {
    partitions: [{ id: 'Local', name: 'Local', collapsed: false }],
    projectToPartition: {},
    expandedProjects: [],
  };
  f.reply({ state: imported, importedPartitions: 1, importedProjects: 0 });
  await until(() => loading(button) === null);
  assert.match(f.root().innerText, /已导入 1 个分组、0 个项目/);
  assert.equal(button.disabled, false);
  f.reply(
    { status: 'missing', projectCount: 0, partitionCount: 0, sourcePath: null },
    statusRequest,
  );
  await flush();
  assert.match(f.root().innerText, /未找到 Prism 分组文件/);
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
  f.reply(
    {
      version: '0.1.0',
      mode: 'dev',
      connected: true,
      circuitOpen: true,
      bundleHash: 'a12b34c56d78e9f0',
    },
    runtimeRequest,
  );
  f.reply(launcher, launcherRequest);
  await flush();
  assert.match(f.root().innerText, /版本 0\.1\.0 · CDP 已连接 · 自动重启已熔断/);
  assert.match(f.root().innerText, /热重载与维护开发软链模式 · Bundle a12b34c5/);
  assert.match(f.root().innerText, /尚未创建\/Applications\/Antigravity \(Aether\)\.app/);

  assert.equal(f.click('移除启动器').disabled, true);
  const create = f.click('创建启动器');
  assert.equal(loading(create), 'true');
  f.assertRequest('launcher:create');
  f.reply({ ...launcher, installed: true });
  await flush();
  assert.match(f.root().innerText, /已创建\/Applications/);
  assert.equal(loading(create), null);
  assert.equal(f.click('创建启动器').disabled, true);
  const remove = f.click('移除启动器');
  assert.equal(loading(remove), 'true');
  f.assertRequest('launcher:remove');
  f.reply(launcher);

  const auto = f.control('自动携带调试端口重启');
  auto.click();
  f.assertRequest('config:patch', { runtime: { autoRelaunchWithDebugPort: false } });
  f.reply({ ...state.config, runtime: { autoRelaunchWithDebugPort: false } });
  await flush();
  assert.equal(loading(remove), null);
  const beforeReset = f.requests.length;
  const reset = f.click('恢复默认设置');
  const dialog = f.root().querySelector('dialog');
  const popup = () => dialog?.querySelector('.aether-popconfirm');
  assert.equal(popup()?.parentNode, dialog);
  assert.equal(popup()?.getAttribute('data-tone'), 'warning');
  assert.match(popup()?.innerText ?? '', /恢复默认设置？所有外观、遥测与动效开关将重置为默认值。/);
  assert.equal(f.requests.length, beforeReset);
  f.click('取消');
  assert.equal(popup(), null);
  assert.equal(f.requests.length, beforeReset);

  reset.click();
  assert.equal(f.key({ key: 'Escape' }).defaultPrevented, true);
  assert.equal(popup(), null);
  assert.ok(f.host());
  assert.equal(f.requests.length, beforeReset);

  reset.click();
  const confirm = f.click('确认重置');
  assert.equal(loading(confirm), 'true');
  f.assertRequest('config:reset');
  confirm.click();
  assert.equal(f.requests.length, beforeReset + 1);
  f.fail();
  await flush();
  f.assertNotice('无法恢复默认设置。', 'error');
  assert.equal(popup(), null);

  reset.click();
  assert.equal(loading(f.click('确认重置')), 'true');
  f.assertRequest('config:reset');
  f.reply(DEFAULT_CONFIG);
  await flush();
  assert.equal(checked(auto), true);
  f.assertNotice('已恢复默认设置。', 'success');
  assert.equal(popup(), null);
  assert.equal(loading(reset), null);

  f.key({ key: 'Escape' });
  assert.equal(dialog?.querySelector('.aether-toast-stack'), null);
  assert.equal(f.doc.querySelector('.aether-toast-stack'), null);
  f.trigger()?.click();
  f.click('系统与启动');
  f.reply(
    {
      version: '0.1.0',
      mode: 'installed',
      connected: false,
      circuitOpen: false,
      bundleHash: 'abcdef12',
    },
    f.requests.at(-2),
  );
  f.reply({ ...launcher, supported: false });
  await flush();
  assert.match(f.root().innerText, /CDP 未连接 · 自动重启未熔断/);
  assert.match(f.root().innerText, /正式安装目录 · Bundle abcdef12/);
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
  f.click('恢复默认设置');
  const confirm = f.click('确认重置');
  const reset = f.requests.at(-1);
  f.assertRequest('config:reset');
  f.modal.unmount();
  f.reply(
    { version: '99', mode: 'dev', connected: true, circuitOpen: true, bundleHash: 'abcdef12' },
    f.requests[0],
  );
  f.fail(f.requests[1]);
  f.reply(DEFAULT_CONFIG, reset);
  await flush();
  assert.equal(f.host(), null);
  assert.equal(oldView.querySelector('.aether-popconfirm'), null);
  assert.equal(oldView.querySelector('.aether-toast-stack'), null);
  assert.equal(f.doc.querySelector('.aether-toast-stack'), null);
  confirm.click();
  assert.equal(f.requests.length, 3);
  assert.doesNotMatch(oldView.innerText, /版本 99|无法读取启动器状态/);
});

test('maintenance actions use loading buttons with Toast feedback and inline errors', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');

  const reload = f.click('重新加载前端注入');
  f.assertRequest('runtime:reloadRenderer');
  assert.equal(reload.getAttribute('data-aether-ui'), 'runtime-maintenance');
  assert.equal(loading(reload), 'true');
  f.reply({ reloaded: 2, bundleHash: 'a12b34c5' });
  await flush();
  assert.equal(loading(reload), null);
  f.assertNotice('已请求重新加载 2 个窗口的前端注入。', 'success');
  reload.click();
  f.fail();
  await flush();
  f.assertNotice('无法重新加载前端注入。', 'error');

  const restart = f.click('重启 Sidecar 服务');
  f.assertRequest('runtime:restartSidecar');
  assert.equal(loading(restart), 'true');
  f.reply({ restarting: true });
  await flush();
  assert.equal(loading(restart), null);
  f.assertNotice('Sidecar 正在重启。', 'info');
  restart.click();
  f.reply({ restarting: false });
  await flush();
  f.assertNotice('无法重启 Sidecar 服务。', 'error');
});

test('settings shares the document toast above its scrim and restores background interaction', async (t) => {
  const f = fixture();
  const sessionNotices = createToastManager(f.document);
  t.after(f.close);
  t.after(sessionNotices.destroy);
  const app = f.doc.createElement('main');
  const alreadyInert = f.doc.createElement('div');
  const lateHostOverlay = f.doc.createElement('div');
  app.setAttribute('data-testid', 'conversation-view');
  app.rect = { ...app.rect, right: 950, top: 55 };
  alreadyInert.setAttribute('inert', 'prior');
  f.doc.body.append(app, alreadyInert);
  const sessionToast = sessionNotices.show({ message: '分支已创建', durationMs: 0 });
  assert.ok(sessionToast);

  f.mount();
  const trigger = f.trigger();
  trigger?.focus();
  trigger?.click();
  assert.equal(app.hasAttribute('inert'), true);
  f.doc.body.append(lateHostOverlay);
  f.mutation({ type: 'childList', target: f.doc.body, addedNodes: [lateHostOverlay] });
  f.deliver();
  assert.equal(lateHostOverlay.hasAttribute('inert'), true);
  assert.equal(
    f.root().querySelector('.aether-settings-scrim')?.querySelector('dialog')?.getAttribute('open'),
    '',
  );
  const settingsStyle = f.root().querySelector('style[data-aether-ui="settings-dialog-style"]');
  assert.match(settingsStyle?.textContent ?? '', /\.aether-settings-scrim\s*\{[^}]*z-index: 10000/);
  f.click('系统与启动');
  f.click('恢复默认设置');
  f.click('确认重置');
  f.reply(DEFAULT_CONFIG);
  await flush();
  f.assertNotice('已恢复默认设置。', 'success');

  const stack = f.doc.querySelector('.aether-toast-stack');
  assert.ok(stack);
  assert.deepEqual(
    [stack.style.top, stack.style.right, stack.style.inlineSize],
    ['67px', '266px', '368px'],
  );
  assert.equal(stack.childElementCount, 2);
  assert.equal(stack.hasAttribute('inert'), false);
  f.click('关闭设置');
  assert.equal(app.hasAttribute('inert'), false);
  assert.equal(lateHostOverlay.hasAttribute('inert'), false);
  assert.equal(alreadyInert.getAttribute('inert'), 'prior');
  assert.equal(f.doc.activeElement, trigger);
  assert.deepEqual(stack.children, [sessionToast]);
});

test('external subagent settings discover targets and manage credentials without pre-filling the key', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('外部子智能体');
  const list = f.requests.find((request) => request.method === 'subagents:listProviders');
  const detect = f.requests.find((request) => request.method === 'subagents:detectBackends');
  const wakeup = f.requests.find((request) => request.method === 'subagents:wakeupStatus');
  const provider = {
    id: 'gateway',
    name: 'Gateway',
    baseUrl: 'https://example.invalid/v1',
    protocol: 'openai' as const,
    models: ['Vendor/Model'],
    defaultModel: 'Vendor/Model',
    enabled: true,
    hasApiKey: true,
  };
  f.reply([provider], list);
  f.reply(
    {
      enabled: true,
      nativePushAvailable: true,
      via: 'sidecar',
      sidecarAvailable: true,
      preToolHookConfigured: true,
    },
    wakeup,
  );
  f.reply(
    {
      codex: {
        kind: 'codex',
        command: '/bin/codex',
        available: true,
        version: '1.2.3',
        defaultModel: 'Codex-Case',
        models: ['Codex-Case'],
      },
      claude: {
        kind: 'claude',
        command: null,
        available: false,
        version: null,
        defaultModel: null,
        models: [],
      },
    },
    detect,
  );
  await flush();
  assert.match(f.root().innerText, /Codex CLI · 可用 · 1\.2\.3 · 默认模型 Codex-Case/);
  assert.match(f.root().innerText, /Claude CLI · 不可用/);
  assert.match(f.root().innerText, /原生唤醒 · 可用（Sidecar） · Hook 已配置/);
  assert.match(f.root().innerText, /密钥已保存/);
  assert.ok(
    f.choices('已知外部模型').some((option) => option.textContent === 'codex · Codex-Case'),
  );
  const selected = 'gateway::Vendor/Model';
  f.choose('已知外部模型', 'Gateway · Vendor/Model');
  f.assertRequest('config:patch', { subagents: { defaultTarget: selected } });
  f.reply({
    ...state.config,
    subagents: { ...state.config.subagents, defaultTarget: selected },
  });
  await flush();
  assert.equal(f.control('默认目标').value, selected);

  f.choose('默认推理强度', 'xhigh');
  f.assertRequest('config:patch', { subagents: { defaultEffort: 'xhigh' } });
  f.reply({ ...state.config, subagents: { ...state.config.subagents, defaultEffort: 'xhigh' } });
  f.choose('权限上限', 'read-only');
  f.assertRequest('config:patch', { subagents: { permissionCeiling: 'read-only' } });
  f.reply({
    ...state.config,
    subagents: { ...state.config.subagents, permissionCeiling: 'read-only' },
  });

  f.click('编辑');
  const password = f.control('API 密钥');
  assert.equal((password as unknown as HTMLInputElement).type, 'password');
  assert.equal(password.value, '');
  const form = f.root().querySelector('form');
  assert.ok(form);
  const save = form.querySelectorAll('button').find((node) => node.innerText === '保存供应商');
  assert.ok(save);
  const { hasApiKey: _hasApiKey, ...metadata } = provider;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(loading(save), 'true');
  f.assertRequest('subagents:saveProvider', metadata);
  f.reply(provider);
  await flush();
  assert.equal(loading(save), null);

  f.click('编辑');
  const clear = f.control('清除已保存的密钥');
  clear.click();
  assert.equal(password.disabled, true);
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  f.assertRequest('subagents:saveProvider', { ...metadata, clearApiKey: true });
  const cleared = { ...provider, hasApiKey: false };
  f.reply(cleared);
  await flush();

  f.click('编辑');
  assert.equal(password.value, '');
  password.value = 'new-user-entered-key';
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  f.assertRequest('subagents:saveProvider', { ...metadata, apiKey: 'new-user-entered-key' });
  assert.equal(password.value, '');
  f.reply(provider);
  await flush();
  assert.doesNotMatch(f.root().innerText, /new-user-entered-key/);
  const testProvider = f.click('测试连通性');
  assert.equal(loading(testProvider), 'true');
  f.assertRequest('subagents:testProvider', { id: 'gateway' });
  f.reply({ ok: true, latencyMs: 27, model: 'Vendor/Model', message: '连接成功' });
  await flush();
  assert.equal(loading(testProvider), null);
  assert.match(f.root().innerText, /连接成功 · Vendor\/Model · 27 ms/);

  const refreshProviders = f.click('刷新供应商');
  assert.equal(loading(refreshProviders), 'true');
  f.assertRequest('subagents:listProviders');
  f.reply([provider]);
  await flush();
  assert.equal(loading(refreshProviders), null);
  const beforeDelete = f.requests.length;
  const remove = f.click('删除');
  const dialog = f.root().querySelector('dialog');
  const popup = () => dialog?.querySelector('.aether-popconfirm');
  assert.equal(popup()?.parentNode, dialog);
  assert.equal(popup()?.getAttribute('data-tone'), 'danger');
  assert.match(
    popup()?.innerText ?? '',
    new RegExp(`删除供应商「${provider.name}」？关联密钥也将一并安全清除。`),
  );
  assert.equal(f.requests.length, beforeDelete);
  f.click('取消');
  assert.equal(popup(), null);
  assert.equal(f.requests.length, beforeDelete);

  remove.click();
  assert.equal(loading(f.click('确认删除')), 'true');
  f.assertRequest('subagents:deleteProvider', { id: 'gateway' });
  f.reply([]);
  await flush();
  assert.equal(loading(remove), null);
  assert.equal(popup(), null);
  f.assertNotice('已删除供应商。', 'success');
  assert.match(f.root().innerText, /尚未配置供应商/);

  const refreshStatus = f.click('刷新本机状态');
  assert.equal(loading(refreshStatus), 'true');
  const refreshDetect = f.requests.at(-2);
  assert.equal(refreshDetect?.method, 'subagents:detectBackends');
  f.assertRequest('subagents:wakeupStatus');
  f.fail();
  await flush();
  assert.equal(loading(refreshStatus), 'true');
  assert.match(f.root().innerText, /原生唤醒 · 无法读取状态/);
  assert.match(f.root().innerText, /Codex CLI · 可用/);
  assert.ok(refreshDetect);
  f.fail(refreshDetect);
  await until(() => loading(refreshStatus) === null);
  assert.equal(loading(refreshStatus), null);

  f.click('新增供应商');
  const formError = form.querySelector('.aether-field-error');
  assert.ok(formError);
  const requestCount = f.requests.length;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(f.requests.length, requestCount);
  assert.equal(formError.hidden, false);
  assert.equal(formError.getAttribute('role'), 'alert');
  assert.match(formError.innerText, /请检查供应商/);
  form.dispatchEvent(new Event('input'));
  assert.equal(formError.hidden, true);
  f.control('供应商 ID').value = 'new';
  f.control('供应商名称').value = 'New';
  f.control('Base URL').value = 'https://example.invalid';
  f.control('模型（以逗号分隔）').value = 'one，two';
  f.control('供应商默认模型').value = 'one';
  f.choose('供应商协议', 'anthropic');
  assert.equal(checked(f.control('启用此供应商')), true);
  f.control('启用此供应商').click();
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  const added = {
    id: 'new',
    name: 'New',
    protocol: 'anthropic',
    baseUrl: 'https://example.invalid',
    models: ['one', 'two'],
    defaultModel: 'one',
    enabled: false,
  } as const;
  f.assertRequest('subagents:saveProvider', added);
  f.fail();
  await flush();
  assert.equal(form.hidden, false);
  assert.equal(formError.hidden, false);
  assert.equal(formError.innerText, '无法保存供应商。');
  assert.equal(f.root().querySelector('.aether-toast[data-tone="error"]'), null);
  form.dispatchEvent(new Event('input'));
  assert.equal(formError.hidden, true);
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  f.assertRequest('subagents:saveProvider', added);
  f.reply({ ...added, models: [...added.models], hasApiKey: false });
  await flush();
  assert.match(f.root().innerText, /New（已停用）/);

  f.click('编辑');
  password.value = 'only-in-this-field';
  f.click('常规与汉化');
  assert.equal(password.value, '');
  f.click('外部子智能体');
  password.value = 'cleared-on-close';
  f.key({ key: 'Escape' });
  assert.equal(password.value, '');
});

test('edits visual effects and previews both slider values before saving', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const tab = f.click('光影与波纹');
  assert.equal(tab.getAttribute('aria-current'), 'true');
  assert.equal(f.root().querySelector('#aether-settings-effects')?.hidden, false);
  const requests = f.requests.length;

  const intensity = f.control('背景微光强度');
  const speed = f.control('流光速度');
  assert.deepEqual(
    [intensity.min, intensity.max, intensity.step, intensity.value],
    ['0', '100', '1', '70'],
  );
  assert.deepEqual([speed.min, speed.max, speed.step, speed.value], ['0.25', '2', '0.05', '1']);
  const readouts = () =>
    f
      .root()
      .querySelectorAll('.aether-slider-value')
      .map(({ textContent }) => textContent);
  assert.deepEqual(readouts(), ['70', '1.00x']);
  intensity.value = '100';
  intensity.dispatchEvent(new Event('input'));
  speed.value = '0.25';
  speed.dispatchEvent(new Event('input'));
  assert.deepEqual(readouts(), ['100', '0.25x']);
  assert.equal(f.requests.length, requests);
  intensity.change();
  f.assertRequest('config:patch', { effects: { ambientIntensity: 100 } });
  speed.change();
  f.assertRequest('config:patch', { effects: { composerGlowSpeed: 0.25 } });

  for (const [label, key] of [
    ['主页背景微光', 'homeGlow'],
    ['主页字符波纹', 'homeRipple'],
    ['工作输入框流光', 'composerGlow'],
    ['侧栏进行中流光', 'sidebarGlow'],
  ]) {
    assert.ok(label && key);
    const control = f.control(label);
    assert.equal(checked(control), true);
    control.click();
    f.assertRequest('config:patch', { effects: { [key]: false } });
  }
  for (const [label, key, value, selected, labels] of [
    ['波纹触发模式', 'rippleTrigger', 'click-only', '仅点击显示', ['仅点击显示', '点击和移动显示']],
    ['对话页字符波纹', 'convRipple', 'medium', '适中', ['关闭', '轻微', '适中']],
    [
      '流光配色',
      'composerGlowStyle',
      'mono',
      '单色',
      ['极光', '钴蓝', '翡翠', '琥珀', '玫瑰', '单色'],
    ],
    [
      '侧栏流光样式',
      'sidebarGlowStyle',
      'outer-pulse',
      '外光晕脉冲',
      ['底部扫光', '内发光脉冲', '外光晕脉冲'],
    ],
  ] as const) {
    assert.deepEqual(
      f.choices(label).map(({ textContent }) => textContent),
      labels,
    );
    f.choose(label, selected);
    f.assertRequest('config:patch', { effects: { [key]: value } });
    f.reply({ ...state.config, effects: { ...state.config.effects, [key]: value } });
  }
  const [click, move] = f.choices('波纹触发模式');
  assert.ok(click && move);
  assert.equal(checked(click), true);
  f.choose('波纹触发模式', '点击和移动显示');
  assert.equal(checked(move), true);
  f.assertRequest('config:patch', { effects: { rippleTrigger: 'click-and-move' } });
  assert.match(f.root().innerText, /32 px.*180 ms/);
  f.modal.update({
    ...state,
    config: {
      ...state.config,
      effects: {
        ...state.config.effects,
        ambientIntensity: 0,
        composerGlowSpeed: 2,
        rippleTrigger: 'click-only',
      },
    },
  });
  await flush();
  assert.deepEqual(readouts(), ['0', '2.00x']);
  assert.equal(checked(click), true);
});

test('edits pixel mascot settings and previews active mascots', async (t) => {
  const f = fixture();
  t.after(f.close);
  const storageKey = 'agy-aether:mascot-pos';
  const storage = new Map([
    [storageKey, '{}'],
    ['unrelated', 'keep'],
  ]);
  Object.assign(f.window, {
    localStorage: { removeItem: (key: string) => storage.delete(key) },
  });
  let resets = 0;
  f.window.addEventListener('aether:mascot-reset-position', () => {
    assert.equal(storage.has(storageKey), false);
    resets++;
  });
  f.mount();
  f.trigger()?.click();
  const tab = f.click('像素桌宠');
  assert.equal(tab.getAttribute('aria-current'), 'true');
  const panel = f.root().querySelector('#aether-settings-mascot');
  assert.equal(panel?.hidden, false);
  const secondary = f.control('副桌宠');
  const interactive = f.control('点击互动与水平拖拽');
  const labels = (label: string) => f.choices(label).map(({ textContent }) => textContent);
  assert.deepEqual(labels('桌宠显示模式'), ['关闭', '单宠', '双宠']);
  for (const picker of ['主桌宠', '副桌宠']) {
    assert.deepEqual(labels(picker), ['螃蟹', '小猫', '小鲸鱼', '白龙']);
  }
  const preview = () =>
    panel?.querySelectorAll('canvas').map((canvas) => {
      assert.ok(canvas.canvasContext.marks > 0);
      assert.equal(canvas.height, 16);
      assert.ok(canvas.width >= 16 && canvas.width <= 20);
      return canvas.getAttribute('aria-label');
    });
  assert.equal(f.choices('桌宠显示模式').find(checked)?.textContent, '单宠');
  assert.equal(secondary.disabled, true);
  assert.equal(checked(interactive), true);
  assert.deepEqual(preview(), ['螃蟹']);

  let mascot = { ...state.config.mascot };
  for (const [label, key, next, choice, expected] of [
    ['桌宠显示模式', 'mode', 'dual', '双宠', ['螃蟹', '小猫']],
    ['主桌宠', 'primary', 'whale', '小鲸鱼', ['小鲸鱼', '小猫']],
    ['副桌宠', 'secondary', 'dragon', '白龙', ['小鲸鱼', '白龙']],
    ['桌宠显示模式', 'mode', 'off', '关闭', []],
  ] as const) {
    f.choose(label, choice);
    f.assertRequest('config:patch', { mascot: { [key]: next } });
    assert.deepEqual(preview(), expected);
    mascot = { ...mascot, [key]: next };
    assert.equal(secondary.disabled, mascot.mode !== 'dual');
    f.reply({ ...state.config, mascot });
    await flush();
  }

  interactive.click();
  f.assertRequest('config:patch', { mascot: { interactive: false } });
  f.reply({ ...state.config, mascot: { ...mascot, interactive: false } });
  await flush();
  assert.equal(checked(interactive), false);

  f.modal.update({ ...state, config: { ...state.config, mascot: { ...mascot, mode: 'dual' } } });
  assert.equal(secondary.disabled, false);
  assert.deepEqual(preview(), ['小鲸鱼', '白龙']);
  const requests = f.requests.length;
  f.click('重置停靠位置');
  assert.equal(resets, 1);
  assert.equal(storage.get('unrelated'), 'keep');
  assert.equal(f.requests.length, requests);
});
