import { UNKNOWN_HOST_VERSION, type ModuleHealthEntry } from '../src/shared/compat.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivitySignal } from '../src/injected/activity-signal.ts';
import { createAmbientBackdrop } from '../src/injected/ambient-backdrop.ts';
import { createBridge } from '../src/injected/bridge.ts';
import { collectUiDiagnostics } from '../src/injected/file-context-menu.ts';
import type { RendererContext, RendererState } from '../src/injected/index.ts';
import { createSettingsModal } from '../src/injected/settings-modal.ts';
import { buildUserBubbleDeclaration, USER_BUBBLE_PRESETS } from '../src/injected/style-engine.ts';
import { createToastManager } from '../src/injected/ui-kit.ts';
import { GLOW_ANGLE_PROPERTY_CSS } from '../src/injected/working-glow.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { COMPOSER_GLOW_THEMES } from '../src/shared/effects.ts';
import { validateMascotManifest, type MascotPacksSnapshot } from '../src/shared/mascot-pack.ts';
import { MASCOT_LABELS } from '../src/shared/mascot-sprites.ts';
import {
  BINDING,
  decodeRequest,
  type RpcRequest,
  type RpcResults,
  type UpdaterStatus,
  VERSION,
} from '../src/shared/protocol.ts';
import type { WorkerSummary } from '../src/shared/subagents.ts';
import { EMPTY_QUOTA, type QuotaSnapshot } from '../src/shared/telemetry.ts';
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
  const moduleHealth: ModuleHealthEntry[] = [];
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
    getModuleHealth: () => moduleHealth,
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
    preview(name: string) {
      const node = root().querySelector(`[data-aether-ui="${name}"]`);
      assert.ok(node, `Missing preview node: ${name}`);
      return node;
    },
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
    moduleHealth,
    mount: () => modal.mount(state, context),
    close() {
      modal.unmount();
      bridge.dispose();
    },
    reply(result: RpcResults[keyof RpcResults], request = requests.at(-1)) {
      assert.ok(request);
      bridge.handleDownstream({ id: request.id, ok: true, result });
    },
    pushUpdate(status: UpdaterStatus) {
      bridge.handleDownstream({ event: 'updater:progress', data: status });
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
  assert.equal(f.root().querySelector('textarea:not([data-aether-smooth-caret-preview])'), null);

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

test('syncs bubble appearance and saves only valid custom colors', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('字体与排版');

  const palette = f.preview('bubble-color-palette');
  const buttons = palette.querySelectorAll('button');
  const selected = () =>
    buttons
      .find((option) => option.getAttribute('aria-pressed') === 'true')
      ?.getAttribute('aria-label');
  assert.deepEqual(
    buttons.map((option) => option.getAttribute('aria-label')),
    ['主题强调色', '石板灰', '蔚蓝', '鼠尾草', '暖沙', '梅紫', '自定义取色'],
  );
  assert.equal(selected(), '主题强调色');
  const custom = f.preview('bubble-custom-color');
  const error = custom.querySelector('.aether-field-error');
  const swatch = f.preview('bubble-color-preview');
  const picker = f.preview('bubble-color-picker');
  const color = f.control('自定义气泡颜色', 'input');
  assert.equal(picker.getAttribute('type'), 'color');
  assert.ok(custom.hidden && color.disabled && error?.hidden);

  const openPicker = t.mock.method(picker, 'click');
  f.click('自定义取色');
  assert.equal(openPicker.mock.callCount(), 1);
  assert.equal(selected(), '自定义取色');
  assert.equal(custom.hidden, false);
  f.assertRequest('config:patch', { userBubblePreset: 'custom' });
  const config = { ...state.config, userBubblePreset: 'custom' as const };
  f.reply(config);
  await flush();
  assert.equal(custom.hidden, false);
  assert.equal(color.disabled, false);
  assert.equal(color.value, config.userBubbleColor);
  assert.equal(swatch.style.background, config.userBubbleColor);
  assert.equal(color.getAttribute('aria-describedby'), error.id);

  f.click('选择自定义气泡颜色');
  assert.equal(openPicker.mock.callCount(), 2);
  const before = f.requests.length;
  for (const value of ['', '#abc', 'rgba(1,2,3,0.5)', '#12345g']) {
    color.value = value;
    color.dispatchEvent(new Event('input'));
    assert.equal(f.requests.length, before);
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /#RRGGBB/);
    assert.equal(color.getAttribute('aria-invalid'), 'true');
    assert.equal(f.doc.querySelector('.aether-toast[data-tone="error"]'), null);
  }
  picker.value = '#294862';
  picker.dispatchEvent(new Event('input'));
  assert.equal(color.value, '#294862');
  assert.equal(swatch.style.background, '#294862');
  assert.equal(error.hidden, true);
  assert.equal(color.getAttribute('aria-invalid'), null);
  assert.equal(f.requests.length, before);
  picker.change();
  f.assertRequest('config:patch', { userBubbleColor: '#294862' });
  f.reply({ ...config, userBubbleColor: '#294862' });
  await flush();

  color.value = '#AB12CD';
  color.dispatchEvent(new Event('input'));
  f.assertRequest('config:patch', { userBubbleColor: '#ab12cd' });
  assert.equal(swatch.style.background, '#ab12cd');
  assert.equal(picker.value, '#ab12cd');
  assert.equal(error.hidden, true);
  assert.equal(color.getAttribute('aria-invalid'), null);
  f.reply({ ...config, userBubbleColor: '#ab12cd' });
  await flush();
  assert.equal(color.value, '#ab12cd');

  const strength = f.control('气泡着色强度');
  assert.deepEqual(
    [strength.min, strength.max, strength.step, strength.value],
    ['10', '60', '1', '20'],
  );
  strength.value = '37';
  strength.dispatchEvent(new Event('input'));
  assert.equal(strength.getAttribute('aria-valuetext'), '37%');
  strength.change();
  f.assertRequest('config:patch', { userBubbleStrength: 37 });
  f.reply({ ...config, userBubbleColor: '#ab12cd', userBubbleStrength: 37 });
  await flush();

  f.modal.update({
    ...state,
    config: {
      ...config,
      userBubblePreset: 'ocean',
      userBubbleColor: '#123456',
      userBubbleStrength: 60,
    },
  });
  assert.equal(selected(), '蔚蓝');
  assert.equal(custom.hidden, true);
  assert.equal(color.disabled, true);
  assert.equal(color.value, '#123456');
  assert.equal(swatch.style.background, '#123456');
  assert.equal(picker.value, '#123456');
  assert.equal(strength.getAttribute('aria-valuetext'), '60%');
});

test('compares native and tinted bubbles and updates presets, custom ink and strength immediately', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('字体与排版');
  const surface = f.preview('bubble-preview');
  const style = f.preview('settings-bubble-preview-style');
  const status = f.preview('bubble-preview-status');
  assert.equal(surface.hidden, false);
  assert.equal(status.hidden, false);
  assert.equal(style.textContent, '');

  f.control('用户消息气泡着色').click();
  assert.equal(status.hidden, true);
  assert.ok(style.textContent.includes(buildUserBubbleDeclaration(state.config)));
  const presets = Object.values(USER_BUBBLE_PRESETS);
  for (const [index, label] of [
    '主题强调色',
    '石板灰',
    '蔚蓝',
    '鼠尾草',
    '暖沙',
    '梅紫',
  ].entries()) {
    f.click(label);
    assert.ok(style.textContent.includes(`oklch(from ${presets[index]} `));
  }
  f.click('自定义取色');
  const color = f.control('自定义气泡颜色', 'input');
  color.value = '#123abc';
  color.dispatchEvent(new Event('input'));
  assert.match(style.textContent, /oklch\(from #123abc /);
  const strength = f.control('气泡着色强度');
  const requests = f.requests.length;
  strength.value = '57';
  strength.dispatchEvent(new Event('input'));
  assert.match(style.textContent, /tint\) 57%/);
  assert.equal(f.requests.length, requests);

  f.choose('气泡预览', '原生态');
  assert.equal(style.textContent, '');
  assert.equal(status.hidden, true);
  assert.equal(surface.hidden, false);
  f.choose('气泡预览', '隐藏');
  assert.equal(surface.hidden, true);
  f.choose('气泡预览', '实时预览');
  assert.equal(surface.hidden, false);
  assert.match(style.textContent, /tint\) 57%/);
  assert.equal(f.requests.length, requests);
  f.control('用户消息气泡着色').click();
  assert.equal(status.hidden, false);
  assert.equal(style.textContent, '');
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
    ['掉缓存与压缩标记', 'showTurnAnomalyBadges'],
    ['回复顶部工具明细', 'showTurnTiming'],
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
    const field = f.control(label, '[role="checkbox"][data-variant="chip"]');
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
  const preview = f.preview('quota-palette-preview');
  const samples = preview.children;
  const ranges = () => samples.map((sample) => sample.children[0]?.textContent);
  assert.deepEqual(ranges(), ['健康 ≥75%', '正常 35–74%', '预警 16–34%', '告急 ≤15%']);
  assert.deepEqual(
    card
      .querySelectorAll('[data-aether-ui="quota-color-preview"]')
      .map(({ style }) => style.background),
    [
      'var(--aether-ui-success)',
      'var(--aether-ui-accent)',
      'var(--aether-ui-warning)',
      'var(--aether-ui-danger)',
    ],
  );
  assert.equal(
    card
      .querySelectorAll('span')
      .filter((node) => node.textContent === '默认主题色' && !node.hidden).length,
    4,
  );
  const picker = card.querySelector('[data-aether-ui="quota-color-picker"]');
  assert.ok(picker);
  assert.equal((picker as unknown as HTMLInputElement).type, 'color');
  const openPicker = t.mock.method(picker, 'click');
  f.click('选择健康颜色');
  assert.equal(openPicker.mock.callCount(), 1);
  picker.value = '#123456';
  picker.dispatchEvent(new Event('input'));
  assert.equal(color.value, '#123456');
  assert.equal(swatch.style.background, '#123456');
  assert.equal(samples[0]?.style.getPropertyValue('--quota-fill'), '#123456');
  f.click('清空健康颜色，恢复默认主题色');
  assert.equal(color.value, '');
  assert.equal(swatch.style.background, 'var(--aether-ui-success)');
  assert.deepEqual(
    samples.map(({ style }) => style.getPropertyValue('--quota-fill')),
    [
      'var(--aether-ui-success)',
      'var(--aether-ui-accent)',
      'var(--aether-ui-warning)',
      'var(--aether-ui-danger)',
    ],
  );
  const css = f.root().querySelector('[data-aether-ui="settings-dialog-style"]')?.textContent ?? '';
  assert.match(css, /quota-palette-preview'\] strong \{[^}]*color: var\(--quota-fill\)/);
  assert.match(
    css,
    /quota-palette-preview'\] \.aether-progress-fill \{[^}]*background: var\(--quota-fill\)/,
  );
  assert.equal(healthy.value, '75');
  assert.equal(warning.value, '35');
  warning.value = '90';
  warning.dispatchEvent(new Event('input'));
  assert.deepEqual(ranges(), ['健康 —', '正常 —', '预警 —', '告急 —']);
  const before = f.requests.length;
  f.click('保存阈值与色阶');
  assert.equal(f.requests.length, before);
  assert.match(error.textContent, /告急 < 预警 < 健康/);
  healthy.value = '101';
  f.click('保存阈值与色阶');
  assert.equal(f.requests.length, before);
  assert.match(error.textContent, /0 到 100/);
  healthy.value = '95';
  healthy.dispatchEvent(new Event('input'));
  assert.deepEqual(ranges(), ['健康 ≥95%', '正常 90–94%', '预警 16–89%', '告急 ≤15%']);
  assert.equal(
    samples[0]?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
    '95',
  );
  assert.equal(samples[1]?.querySelector('strong')?.textContent, '94%');
  color.value = 'red';
  color.dispatchEvent(new Event('input'));
  f.click('保存阈值与色阶');
  assert.equal(f.requests.length, before);
  assert.match(error.textContent, /#RRGGBB/);
  assert.equal(f.doc.querySelector('.aether-toast[data-tone="error"]'), null);
  color.value = '#ABCDEF';
  color.dispatchEvent(new Event('input'));
  assert.equal(swatch.style.background, '#abcdef');
  assert.equal(picker.value, '#abcdef');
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
  assert.equal(swatch.style.background, 'var(--aether-ui-success)');
  assert.deepEqual(ranges(), ['健康 ≥75%', '正常 35–74%', '预警 16–34%', '告急 ≤15%']);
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

test('syncs the project conversation limit and new workflow switches', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('工作流与分组');
  const limit = '项目默认展示会话数';
  const selected = () =>
    f.choices(limit).find((option) => option.getAttribute('aria-selected') === 'true')?.textContent;
  assert.deepEqual(
    f.choices(limit).map(({ textContent }) => textContent),
    ['宿主默认', ...Array.from({ length: 10 }, (_, index) => `${index + 1} 条`), '全部展开'],
  );
  assert.equal(selected(), '宿主默认');
  const workflow = { ...state.config.workflow };
  for (const [label, value] of [
    ['7 条', 7],
    ['全部展开', -1],
    ['宿主默认', 0],
  ] as const) {
    f.choose(limit, label);
    f.assertRequest('config:patch', { workflow: { sidebarProjectLimit: value } });
    workflow.sidebarProjectLimit = value;
    f.reply({ ...state.config, workflow: { ...workflow } });
    await flush();
    assert.equal(selected(), label);
  }
  const toggles = [
    ['增强模型选择器（2D 分组卡片 + 思考强度滑块）', 'modelPickerEnhanced'],
    ['左侧常驻轮次目录', 'turnOutline'],
    ['输入框 Git 分支栏', 'composerGitBar'],
    ['窗口标题未读数提醒', 'taskbarUnreadBadge'],
    ['文件右键菜单与导出 Markdown', 'fileContextMenu'],
  ] as const;
  for (const [label, key] of toggles) {
    const control = f.control(label);
    assert.equal(checked(control), true);
    control.click();
    f.assertRequest('config:patch', { workflow: { [key]: false } });
    workflow[key] = false;
    f.reply({ ...state.config, workflow: { ...workflow } });
    await flush();
    assert.equal(checked(control), false);
  }
  f.modal.update({
    ...state,
    config: { ...state.config, workflow: { ...workflow, sidebarProjectLimit: 10 } },
  });
  assert.equal(selected(), '10 条');
  for (const [label] of toggles) assert.equal(checked(f.control(label)), false);
  f.modal.update(state);
  assert.equal(selected(), '宿主默认');
  for (const [label] of toggles) assert.equal(checked(f.control(label)), true);
});

test('workflow settings omit Prism migration and its discovery request', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const before = f.requests.length;
  const workflow = f.click('工作流与分组');
  assert.equal(workflow.getAttribute('aria-current'), 'true');
  const panel = f.root().querySelector('#' + workflow.getAttribute('aria-controls'));
  assert.ok(panel);
  assert.doesNotMatch(panel.innerText, /Prism|导入分组|选择本地 JSON 导入/i);
  assert.equal(panel.querySelector('input[type="file"]'), null);
  assert.equal(f.requests.length, before);
});

function maintenanceButtons(f: ReturnType<typeof fixture>, title: string) {
  const heading = f
    .root()
    .querySelectorAll('[data-aether-ui="runtime-maintenance"]')
    .find((node) => node.tagName === 'H3' && node.textContent === title);
  const card = heading?.parentElement;
  assert.ok(card, `Missing maintenance card: ${title}`);
  return card
    .querySelectorAll('button')
    .filter((button) => !button.hidden)
    .map((button) => button.innerText);
}

test('loads runtime and launcher status and wires launcher management and reset', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');
  const runtimeRequest = f.requests.find(({ method }) => method === 'runtime:status');
  const launcherRequest = f.requests.find(({ method }) => method === 'launcher:status');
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
      hostVersion: UNKNOWN_HOST_VERSION,
      bundleHash: 'a12b34c56d78e9f0',
    },
    runtimeRequest,
  );
  f.reply(launcher, launcherRequest);
  await flush();
  assert.match(f.root().innerText, /CDP 已连接 · 自动重启已熔断/);
  assert.match(f.root().innerText, /Antigravity 版本未知 · 未知/);
  assert.deepEqual(maintenanceButtons(f, '热重载与维护'), [
    '重新加载前端注入',
    '重启 Sidecar 服务',
    '复制界面诊断',
  ]);
  assert.match(f.root().innerText, /开发软链模式 · Bundle a12b34c5\b/);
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
  f.reply({
    ...state.config,
    runtime: { ...state.config.runtime, autoRelaunchWithDebugPort: false },
  });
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
      hostVersion: UNKNOWN_HOST_VERSION,
      bundleHash: 'abcdef12',
    },
    f.requests.at(-2),
  );
  f.reply({ ...launcher, supported: false });
  await flush();
  assert.match(f.root().innerText, /CDP 未连接 · 自动重启未熔断/);
  assert.deepEqual(maintenanceButtons(f, '故障恢复与诊断'), ['重启后台服务', '复制诊断摘要']);
  assert.doesNotMatch(f.root().innerText, /Bundle|abcdef12|开发软链模式|正式安装目录/);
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
    {
      version: '99',
      mode: 'dev',
      connected: true,
      circuitOpen: true,
      hostVersion: UNKNOWN_HOST_VERSION,
      bundleHash: 'abcdef12',
    },
    f.requests.find(({ method }) => method === 'runtime:status'),
  );
  f.fail(f.requests.find(({ method }) => method === 'launcher:status'));
  f.reply(DEFAULT_CONFIG, reset);
  await flush();
  assert.equal(f.host(), null);
  assert.equal(oldView.querySelector('.aether-popconfirm'), null);
  assert.equal(oldView.querySelector('.aether-toast-stack'), null);
  assert.equal(f.doc.querySelector('.aether-toast-stack'), null);
  confirm.click();
  assert.equal(f.requests.length, 4);
  assert.doesNotMatch(oldView.innerText, /版本 99|无法读取启动器状态/);
});

test('maintenance actions use loading buttons with Toast feedback and inline errors', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');

  f.reply(
    {
      version: '0.1.0',
      mode: 'dev',
      connected: true,
      circuitOpen: false,
      hostVersion: UNKNOWN_HOST_VERSION,
      bundleHash: 'abcdef12',
    },
    f.requests.find((request) => request.method === 'runtime:status'),
  );
  await flush();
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
  assert.equal(app.getAttribute('data-aether-modal-inert'), '');
  assert.equal(lateHostOverlay.getAttribute('data-aether-modal-inert'), '');
  assert.equal(alreadyInert.hasAttribute('data-aether-modal-inert'), false);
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
  assert.equal(f.doc.querySelectorAll('[data-aether-modal-inert]').length, 0);
  assert.equal(alreadyInert.getAttribute('inert'), 'prior');
  assert.equal(f.doc.activeElement, trigger);
  assert.deepEqual(stack.children, [sessionToast]);
});

test('opening settings preserves the effect surface and composer while the chat becomes inert', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.window.history.replaceState({}, '', '/c/current');
  const app = f.doc.createElement('div');
  app.id = 'root';
  const conversation = f.doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  const composer = f.doc.createElement('div');
  composer.setAttribute('data-testid', 'agent-input-box');
  conversation.append(composer);
  app.append(conversation);
  f.doc.body.append(app);
  const activity = createActivitySignal(f.document);
  const backdrop = createAmbientBackdrop(f.document, activity);
  t.after(() => {
    backdrop.unmount();
    activity.dispose();
  });
  backdrop.mount(state, { document: f.document } as RendererContext);
  const glow = f.doc.querySelector('[data-aether-ui="ambient-glow"]');
  const ripple = f.doc.querySelector('[data-aether-ui="ambient-ripple"]');
  assert.ok(glow);
  assert.ok(ripple);
  f.mount();
  f.trigger()?.click();
  assert.ok(f.host());
  assert.ok(app.hasAttribute('inert'));
  assert.equal(app.getAttribute('data-aether-modal-inert'), '');
  assert.equal(glow.hasAttribute('inert'), false);
  assert.equal(ripple.hasAttribute('inert'), false);

  f.mutation({ type: 'attributes', target: app, attributeName: 'inert' });
  f.deliver();
  t.mock.timers.tick(32);
  assert.equal(activity.getSnapshot().surface, conversation);
  assert.equal(activity.getSnapshot().composer, composer);
  assert.equal(f.doc.querySelector('[data-aether-ui="ambient-glow"]'), glow);
  assert.equal(f.doc.querySelector('[data-aether-ui="ambient-ripple"]'), ripple);
  assert.equal(collectUiDiagnostics(f.document, state.config).ambientGlow.mounted, true);
  f.click('关闭设置');
  assert.equal(app.hasAttribute('inert'), false);
  assert.equal(f.doc.querySelector('[data-aether-modal-inert]'), null);
});

test('external subagent settings manage active workers with and without a conversation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('外部子智能体');
  const card = f.root().querySelector('[data-aether-ui="subagent-running-workers"]');
  assert.ok(card);
  assert.equal(f.root().querySelector('#aether-settings-subagents')?.firstChild, card);
  const empty = card.querySelector('[data-aether-ui="subagent-workers-empty"]');
  assert.equal(empty?.hidden, false);
  const orphan: WorkerSummary = {
    id: 'orphan-worker',
    kind: 'codex',
    role: '审校',
    target: 'gpt-6.2-sol',
    status: 'running',
    permission: 'read-only',
    createdAt: Date.now() - 72_000,
    finishedAt: null,
    currentPhase: '读文件',
    lastActivity: '读取 README.md',
  };
  const assigned: WorkerSummary = {
    ...orphan,
    id: 'assigned-worker',
    kind: 'claude',
    conversationId: 'abcd1234-remaining',
  };
  const ended: WorkerSummary = {
    ...orphan,
    id: 'ended-worker',
    status: 'aborted',
    finishedAt: Date.now(),
  };
  f.modal.update({ ...state, workers: [orphan, assigned, ended] });
  assert.equal(empty?.hidden, true);
  const rows = card.querySelectorAll('[data-aether-ui="subagent-worker"]');
  assert.equal(rows.length, 2);
  const orphanRow = rows[0];
  assert.ok(orphanRow);
  assert.match(orphanRow.innerText, /Codex CLI · 审校 · gpt-6.2-sol/);
  assert.match(orphanRow.innerText, /未归属会话（孤儿任务）/);
  assert.match(orphanRow.innerText, /读文件 · 读取 README\.md/);
  assert.match(orphanRow.innerText, /已运行 1 分 12 秒/);
  assert.match(rows[1]?.innerText ?? '', /Claude CLI.*会话 abcd1234/);

  const cancel = orphanRow.querySelector('button');
  assert.ok(cancel);
  const pending = f.requests.length;
  cancel.click();
  const dialog = f.root().querySelector('[data-aether-ui="subagent-worker-confirmation"]');
  assert.ok(dialog);
  assert.equal(f.requests.length, pending);
  f.modal.update({ ...state, workers: [{ ...orphan, currentPhase: '思考中' }, assigned] });
  assert.match(orphanRow.innerText, /思考中/);
  assert.equal(dialog.isConnected, true);
  const confirm = f.click('确认中止');
  f.assertRequest('subagents:cancelWorker', { sessionId: orphan.id });
  assert.equal(loading(confirm), 'true');
  f.fail();
  await until(() => loading(confirm) === null);
  assert.match(dialog.innerText, /操作失败，请重试。/);
  confirm.click();
  f.assertRequest('subagents:cancelWorker', { sessionId: orphan.id });
  f.reply({ ...ended, id: orphan.id });
  await until(() => !dialog.isConnected);
  f.modal.update({ ...state, workers: [assigned] });
  assert.equal(orphanRow.isConnected, false);
  f.modal.update({ ...state, workers: [ended] });
  assert.equal(card.querySelector('[data-aether-ui="subagent-worker"]'), null);
  assert.equal(empty?.hidden, false);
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
  const target = f.control('默认目标', 'input[role="combobox"]');
  assert.equal(f.root().querySelector('[aria-label="已知外部模型"]'), null);
  assert.deepEqual(
    f.choices('默认目标').map(({ textContent }) => textContent),
    [
      '自动选择',
      'Codex CLI 默认模型',
      'Claude CLI 默认模型',
      'codex · Codex-Case',
      'Gateway · Vendor/Model',
    ],
  );
  const count = f.requests.length;
  target.value = 'vendor';
  target.dispatchEvent(new Event('input'));
  assert.deepEqual(
    f.choices('默认目标').map(({ textContent }) => textContent),
    ['Gateway · Vendor/Model'],
  );
  assert.equal(f.requests.length, count);
  const selected = 'gateway::Vendor/Model';
  f.choose('默认目标', 'Gateway · Vendor/Model');
  f.assertRequest('config:patch', { subagents: { defaultTarget: selected } });
  f.reply({
    ...state.config,
    subagents: { ...state.config.subagents, defaultTarget: selected },
  });
  await flush();
  assert.equal(target.value, selected);
  target.value = 'invalid';
  target.dispatchEvent(new Event('input'));
  target.dispatchEvent(new Event('change'));
  assert.equal(f.requests.length, count + 1);
  assert.equal(target.getAttribute('aria-invalid'), 'true');
  const targetError = f.root().querySelector('#' + target.getAttribute('aria-describedby'));
  assert.match(targetError?.textContent ?? '', /后端::模型/);
  target.value = ' claude::Manual-Model ';
  target.dispatchEvent(new Event('input'));
  target.dispatchEvent(new Event('change'));
  const manual = 'claude::Manual-Model';
  f.assertRequest('config:patch', { subagents: { defaultTarget: manual } });
  f.reply({ ...state.config, subagents: { ...state.config.subagents, defaultTarget: manual } });
  await flush();
  assert.equal(target.value, manual);
  assert.equal(targetError?.hidden, true);
  f.click('清空默认目标，恢复自动选择');
  f.assertRequest('config:patch', { subagents: { defaultTarget: '' } });
  f.reply(state.config);
  await flush();
  assert.equal(target.value, '');
  f.choose('默认目标', 'Codex CLI 默认模型');
  f.assertRequest('config:patch', { subagents: { defaultTarget: 'codex::' } });
  f.fail();
  await flush();
  assert.equal(target.value, '');
  assert.match(targetError?.textContent ?? '', /无法保存/);
  f.modal.update({
    ...state,
    config: { ...state.config, subagents: { ...state.config.subagents, defaultTarget: manual } },
  });
  assert.equal(target.value, manual);
  assert.equal(targetError?.hidden, true);
  f.choose('默认目标', '自动选择');
  f.assertRequest('config:patch', { subagents: { defaultTarget: '' } });
  f.reply(state.config);
  await flush();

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

test('syncs visual effects and previews slider values before saving', async (t) => {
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
  const thickness = f.control('流光边框粗细');
  const sidebarSpeed = f.control('侧栏流光速度');
  assert.deepEqual(
    [thickness.min, thickness.max, thickness.step, thickness.value],
    ['1', '3', '0.5', '1.5'],
  );
  assert.deepEqual(
    [sidebarSpeed.min, sidebarSpeed.max, sidebarSpeed.step, sidebarSpeed.value],
    ['0.25', '2', '0.05', '1'],
  );
  assert.deepEqual(
    [intensity.min, intensity.max, intensity.step, intensity.value],
    ['0', '100', '1', '70'],
  );
  assert.deepEqual([speed.min, speed.max, speed.step, speed.value], ['0.25', '2', '0.05', '1']);
  const effectsPage = f.root().querySelector('#aether-settings-effects');
  assert.ok(effectsPage);
  const readouts = () =>
    effectsPage.querySelectorAll('.aether-slider-value').map(({ textContent }) => textContent);
  assert.deepEqual(readouts(), ['70', '1.00x', '1.5 px', '1.00x', '2.0 px', '1.00x']);
  intensity.value = '100';
  intensity.dispatchEvent(new Event('input'));
  speed.value = '0.25';
  speed.dispatchEvent(new Event('input'));
  thickness.value = '2.5';
  thickness.dispatchEvent(new Event('input'));
  sidebarSpeed.value = '1.35';
  sidebarSpeed.dispatchEvent(new Event('input'));
  assert.deepEqual(readouts(), ['100', '0.25x', '2.5 px', '1.35x', '2.0 px', '1.00x']);
  assert.equal(f.requests.length, requests);
  intensity.change();
  f.assertRequest('config:patch', { effects: { ambientIntensity: 100 } });
  speed.change();
  f.assertRequest('config:patch', { effects: { composerGlowSpeed: 0.25 } });
  thickness.change();
  f.assertRequest('config:patch', { effects: { composerGlowThickness: 2.5 } });
  sidebarSpeed.change();
  f.assertRequest('config:patch', { effects: { sidebarGlowSpeed: 1.35 } });

  for (const [label, key] of [
    ['主页背景微光', 'homeGlow'],
    ['主页字符波纹', 'homeRipple'],
    ['工作输入框流光', 'composerGlow'],
    ['侧栏进行中流光', 'sidebarGlow'],
    ['流光时隐藏宿主原生转圈', 'sidebarHideNativeSpinner'],
    ['美化侧栏状态图标', 'sidebarStatusIcons'],
  ]) {
    assert.ok(label && key);
    const control = f.control(label);
    assert.equal(checked(control), true);
    control.click();
    f.assertRequest('config:patch', { effects: { [key]: false } });
    f.reply({ ...state.config, effects: { ...state.config.effects, [key]: false } });
    await until(() => checked(control) === false);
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
      '侧栏流光配色',
      'sidebarGlowColor',
      'rose',
      '玫瑰',
      ['跟随输入框流光', '极光', '钴蓝', '翡翠', '琥珀', '玫瑰', '单色'],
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
  await flush();
  f.modal.update({
    ...state,
    config: {
      ...state.config,
      effects: {
        ...state.config.effects,
        ambientIntensity: 0,
        composerGlowSpeed: 2,
        composerGlowThickness: 3,
        sidebarGlowSpeed: 0.5,
        sidebarGlowColor: 'cobalt',
        sidebarHideNativeSpinner: true,
        rippleTrigger: 'click-only',
      },
    },
  });
  await flush();
  assert.deepEqual(readouts(), ['0', '2.00x', '3.0 px', '0.50x', '2.0 px', '1.00x']);
  assert.equal(
    f.choices('侧栏流光配色').find((option) => option.getAttribute('aria-selected') === 'true')
      ?.textContent,
    '钴蓝',
  );
  assert.equal(checked(f.control('流光时隐藏宿主原生转圈')), true);
  assert.equal(checked(click), true);
});

test('renders all effect samples with shared palettes, playback modes, and local slider drafts', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('光影与波纹');
  const ambient = f.preview('ambient-preview');
  const aurora = f.preview('ambient-glow');
  const composer = f.preview('preview-composer');
  const sidebar = f.preview('preview-conversation');
  const glowCss = f.preview('settings-glow-preview-style');
  const ambientCss = f.preview('settings-ambient-preview-style');
  const property = f.doc.querySelector('[data-aether-ui="settings-glow-property"]');
  assert.equal(property?.textContent, GLOW_ANGLE_PROPERTY_CSS);
  assert.equal(f.root().querySelector('[data-aether-ui="settings-glow-property"]'), null);

  assert.deepEqual(
    aurora.children.map((orb) => orb.getAttribute('data-orb')),
    ['indigo', 'cyan', 'lavender'],
  );
  assert.match(ambientCss.textContent, /opacity: 0.7/);
  const homeGlow = f.control('主页背景微光');
  const convGlow = f.control('对话页背景微光');
  assert.equal(checked(convGlow), true);
  homeGlow.click();
  assert.match(ambientCss.textContent, /opacity: 0.7/);
  assert.equal(aurora.hasAttribute('data-drifting'), true);
  convGlow.click();
  f.assertRequest('config:patch', { effects: { convGlow: false } });
  assert.match(ambientCss.textContent, /opacity: 0;/);
  assert.equal(aurora.hasAttribute('data-drifting'), false);
  homeGlow.click();
  assert.match(ambientCss.textContent, /opacity: 0.7/);
  f.choose('背景预览', '关闭');
  assert.equal(ambient.hidden, true);
  f.choose('背景预览', '微光与波纹');
  assert.equal(ambient.hidden, false);

  const requests = f.requests.length;
  for (const [label, value] of [
    ['背景微光强度', '42'],
    ['流光速度', '2'],
    ['流光边框粗细', '3'],
    ['侧栏流光速度', '2'],
  ]) {
    assert.ok(label && value);
    const slider = f.control(label);
    slider.value = value;
    slider.dispatchEvent(new Event('input'));
  }
  assert.equal(f.requests.length, requests);
  assert.match(ambientCss.textContent, /opacity: 0.42/);
  assert.match(glowCss.textContent, /inset:-3px;[\s\S]*padding:3px/);
  assert.match(glowCss.textContent, /aether-composer-flow 1.8s linear/);
  assert.match(glowCss.textContent, /aether-sidebar-sweep 1.2s/);

  function assertSidebarAccent(theme: keyof typeof COMPOSER_GLOW_THEMES) {
    const [light, dark] = COMPOSER_GLOW_THEMES[theme];
    assert.ok(
      glowCss.textContent.includes(
        `[data-aether-sidebar-glow] { --aether-glow-accent:light-dark(${light.split(' ')[0]}, ${dark.split(' ')[0]}); }`,
      ),
    );
  }
  f.choose('流光配色', '翡翠');
  assert.equal(composer.getAttribute('data-aether-composer-glow'), 'emerald');
  assertSidebarAccent('emerald');
  f.choose('侧栏流光配色', '玫瑰');
  f.choose('流光配色', '单色');
  assertSidebarAccent('rose');
  f.choose('侧栏流光配色', '跟随输入框流光');
  assertSidebarAccent('mono');
  f.choose('侧栏流光样式', '外光晕脉冲');
  assert.equal(sidebar.getAttribute('data-aether-sidebar-style'), 'outer-pulse');
  assert.match(glowCss.textContent, /aether-glow-breathe 1.05s/);

  const suppression = /sidebar-glow="running"[^\n]+animate-spin[^\n]+\{\s*display:none !important/;
  assert.ok(sidebar.querySelector('.animate-spin'));
  assert.match(glowCss.textContent, suppression);
  f.control('流光时隐藏宿主原生转圈').click();
  assert.doesNotMatch(glowCss.textContent, suppression);
  f.control('流光时隐藏宿主原生转圈').click();

  for (const [label, sample, target, attribute] of [
    ['输入框预览', f.preview('composer-glow-preview'), composer, 'data-aether-glow-state'],
    ['侧栏预览', f.preview('sidebar-glow-preview'), sidebar, 'data-aether-sidebar-glow'],
  ] as const) {
    assert.equal(target.getAttribute(attribute), 'running');
    f.choose(label, '等待审批');
    assert.equal(target.getAttribute(attribute), 'approval');
    assert.equal(sample.hidden, false);
    assert.match(glowCss.textContent, /light-dark\(#b46b09, #ffc164\)/);
    f.choose(label, '关闭');
    assert.equal(sample.hidden, true);
    assert.equal(sample.hasAttribute('data-paused'), true);
    f.choose(label, '运行中');
    assert.equal(sample.hidden, false);
    assert.equal(target.getAttribute(attribute), 'running');
  }
});

test('cancels preview motion on suspension, respects pointer mode, and cleans up on close and unmount', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const ambient = f.preview('ambient-preview');
  const aurora = f.preview('ambient-glow');
  const canvas = f.preview('ambient-preview-ripple');
  const propertySelector = '[data-aether-ui="settings-glow-property"]';
  const samples = [ambient, f.preview('composer-glow-preview'), f.preview('sidebar-glow-preview')];
  const press = () => f.pointer(ambient, 'pointerdown', 80, 40);
  const assertPaused = () => {
    for (const sample of samples) assert.equal(sample.hasAttribute('data-paused'), true);
    assert.equal(aurora.hasAttribute('data-drifting'), false);
    assert.equal(f.frames.size, 0);
    press();
    assert.equal(f.frames.size, 0);
  };

  assertPaused();
  const showEffects = () => f.click('光影与波纹');
  showEffects();
  f.choose('波纹触发模式', '仅点击显示');
  f.pointer(ambient, 'pointermove', 80, 40);
  assert.equal(f.frames.size, 0);
  press();
  f.flushFrame(80);
  assert.ok(canvas.canvasContext.glyphs.length > 0);
  f.flushFrame(1600);
  assert.equal(f.frames.size, 0);
  f.choose('波纹触发模式', '点击和移动显示');
  f.pointer(ambient, 'pointermove', 80, 40);
  assert.equal(f.frames.size, 1);
  f.flushFrame(3200);
  assert.equal(f.frames.size, 0);
  f.pointer(ambient, 'pointermove', 100, 40);
  assert.equal(f.frames.size, 0);
  f.pointer(ambient, 'pointermove', 112, 40);
  assert.equal(f.frames.size, 1);
  f.choose('背景预览', '关闭');
  assert.equal(f.frames.size, 0);
  f.choose('背景预览', '微光与波纹');

  for (const [suspend, resume] of [
    [() => f.click('常规与汉化'), showEffects],
    [() => f.setFocus(false), () => f.setFocus(true)],
    [() => f.setHidden(true), () => f.setHidden(false)],
    [() => f.setReducedMotion(true), () => f.setReducedMotion(false)],
  ] as const) {
    for (const sample of samples) assert.equal(sample.hasAttribute('data-paused'), false);
    assert.equal(aurora.hasAttribute('data-drifting'), true);
    press();
    assert.equal(f.frames.size, 1);
    suspend();
    assertPaused();
    resume();
    assert.equal(f.frames.size, 0);
  }
  f.control('主页字符波纹').click();
  press();
  assert.equal(f.frames.size, 0);
  f.control('主页字符波纹').click();
  press();
  assert.equal(f.frames.size, 1);
  f.click('关闭设置');
  assert.equal(f.frames.size, 0);
  assert.equal(f.doc.querySelector(propertySelector), null);
  assert.equal(f.host(), null);
  press();
  assert.equal(f.frames.size, 0);

  f.trigger()?.click();
  showEffects();
  assert.equal(f.doc.querySelectorAll(propertySelector).length, 1);
  f.pointer(f.preview('ambient-preview'), 'pointerdown', 80, 40);
  assert.equal(f.frames.size, 1);
  f.modal.unmount();
  assert.equal(f.frames.size, 0);
  assert.equal(f.doc.querySelector(propertySelector), null);
  assert.equal(f.host(), null);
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
    assert.equal(labels(picker).length, 12);
    assert.deepEqual(labels(picker), Object.values(MASCOT_LABELS));
  }
  const preview = () =>
    panel?.querySelectorAll('canvas').map((canvas) => {
      assert.ok(canvas.canvasContext.marks > 0);
      assert.equal(canvas.height, 16);
      assert.ok(canvas.width >= 16 && canvas.width <= 20);
      return canvas.parentNode?.getAttribute('aria-label');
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

  assert.deepEqual(labels('桌宠尺寸'), ['自动', '紧凑', '标准']);
  assert.equal(f.choices('桌宠尺寸').find(checked)?.textContent, '自动');
  f.choose('桌宠尺寸', '紧凑');
  f.assertRequest('config:patch', { mascot: { scale: 'compact' } });
  mascot = { ...mascot, scale: 'compact' };
  f.reply({ ...state.config, mascot });
  await flush();
  assert.equal(f.choices('桌宠尺寸').find(checked)?.textContent, '紧凑');

  const patrol = f.control('自主巡逻漫步');
  assert.equal(checked(patrol), true);
  patrol.click();
  f.assertRequest('config:patch', { mascot: { patrol: false } });
  mascot = { ...mascot, patrol: false };
  f.reply({ ...state.config, mascot });
  await flush();
  assert.equal(checked(patrol), false);

  f.modal.update({ ...state, config: { ...state.config, mascot: { ...mascot, mode: 'dual' } } });
  assert.equal(secondary.disabled, false);
  assert.deepEqual(preview(), ['小鲸鱼', '白龙']);
  const requests = f.requests.length;
  f.click('重置停靠位置');
  assert.equal(resets, 1);
  assert.equal(storage.get('unrelated'), 'keep');
  assert.equal(f.requests.length, requests);
});

test('refreshes local mascot pack choices, availability, previews, and status', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('像素桌宠');
  const picker = f.control('主桌宠');
  const status = f.preview('mascot-pack-status');
  const errors = f.preview('mascot-pack-errors');
  const format = f.preview('mascot-pack-format');
  const pack: MascotPacksSnapshot['packs'][number] = {
    id: 'cloud',
    manifest: { name: '云朵', kind: 'gif', states: { idle: 'idle.gif' } },
    assets: { 'idle.gif': 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' },
  };
  assert.equal(format.localName, 'details');
  const examples = format.querySelectorAll('pre');
  assert.deepEqual(
    examples.map((example) => validateMascotManifest(JSON.parse(example.textContent))?.kind),
    ['spritesheet', 'gif'],
  );
  const mascots = { dir: '/data/mascots', packs: [pack], errors: ['damaged: manifest.json 无效'] };
  const config: RendererState['config'] = {
    ...state.config,
    mascot: { ...state.config.mascot, primary: 'custom:cloud' },
  };
  const labels = (label: string) => f.choices(label).map(({ textContent }) => textContent);
  f.modal.update({ ...state, mascots });
  assert.equal(status.textContent, '已加载 1 个自定义精灵包');
  assert.deepEqual(
    errors.querySelectorAll('li').map(({ textContent }) => textContent),
    mascots.errors,
  );
  assert.equal(labels('主桌宠').at(-1), '自定义 · 云朵');
  assert.equal(labels('副桌宠').at(-1), '自定义 · 云朵');

  f.choose('主桌宠', '自定义 · 云朵');
  f.assertRequest('config:patch', { mascot: { primary: 'custom:cloud' } });
  f.reply(config);
  f.modal.update({ ...state, mascots, config });
  await flush();
  assert.equal(f.preview('mascot-visual').getAttribute('aria-label'), '云朵');
  assert.ok(f.preview('mascot-visual').querySelector('img'));

  const renamed = {
    ...mascots,
    packs: [{ ...pack, manifest: { ...pack.manifest, name: '雨云' } }],
  };
  f.modal.update({ ...state, mascots: renamed, config });
  assert.equal(picker.innerText, '自定义 · 雨云');
  assert.equal(f.preview('mascot-visual').getAttribute('aria-label'), '雨云');
  f.modal.update({ ...state, mascots: { ...mascots, packs: [], errors: [] }, config });
  assert.equal(status.textContent, '已加载 0 个自定义精灵包');
  assert.equal(errors.hidden, true);
  assert.equal(picker.innerText, '自定义 · cloud（未加载）');
  assert.equal(labels('副桌宠').length, 12);
  assert.equal(f.preview('mascot-visual').getAttribute('aria-label'), '螃蟹');
  f.modal.update({ ...state, mascots, config });
  assert.equal(picker.innerText, '自定义 · 云朵');

  const open = f.click('打开桌宠目录');
  f.assertRequest('assets:open', { target: 'mascotsDir', action: 'open' });
  assert.equal(loading(open), 'true');
  f.reply(null);
  await flush();
  assert.notEqual(loading(open), 'true');
});

test('animates mascot previews only on the active settings page', (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  assert.equal(f.frames.size, 0);
  f.click('像素桌宠');
  assert.equal(f.frames.size, 1);
  const canvas = f.preview('mascot-canvas');
  const initial = canvas.canvasContext.marks;
  f.flushFrame(20);
  f.flushFrame(1000);
  assert.ok(canvas.canvasContext.marks > initial);
  assert.equal(f.frames.size, 1);
  for (const [stop, resume] of [
    [() => f.setFocus(false), () => f.setFocus(true)],
    [() => f.setHidden(true), () => f.setHidden(false)],
    [() => f.setReducedMotion(true), () => f.setReducedMotion(false)],
  ] as const) {
    stop();
    assert.equal(f.frames.size, 0);
    assert.ok(f.preview('mascot-canvas').canvasContext.marks > 0);
    resume();
    assert.equal(f.frames.size, 1);
  }
  f.click('常规与汉化');
  assert.equal(f.frames.size, 0);
  assert.equal(f.preview('mascot-preview').children.length, 0);
  f.click('像素桌宠');
  assert.equal(f.frames.size, 1);
  f.click('关闭设置');
  assert.equal(f.frames.size, 0);
  assert.equal(f.host(), null);
});

test('shows runtime status on one row and hides compatibility until there is an issue', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.moduleHealth.push(
    { id: 'settings', status: 'healthy', errorCount: 0 },
    { id: 'mascot-rig', status: 'disabled', errorCount: 0 },
  );
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');
  const panel = f.root().querySelector('#aether-settings-system');
  const cards = panel?.querySelectorAll('.aether-settings-details');
  const runtime = cards?.find((card) => card.firstElementChild?.textContent === '运行状态');
  const compatibility = cards?.find(
    (card) => card.firstElementChild?.textContent === '兼容性与模块健康',
  );
  assert.ok(runtime);
  assert.equal(runtime.matches('.aether-settings-inline'), true);
  assert.equal(runtime.firstElementChild?.tagName, 'H3');
  assert.ok(compatibility);
  assert.equal(compatibility.hidden, true);
  assert.equal(compatibility.querySelector('p')?.textContent, '');
  assert.match(
    f.preview('settings-dialog-style').textContent,
    /\.aether-settings-details\[hidden\]\s*\{\s*display:\s*none/,
  );

  f.reply(
    {
      version: '0.1.0',
      mode: 'installed',
      connected: true,
      circuitOpen: false,
      hostVersion: {
        ...UNKNOWN_HOST_VERSION,
        version: '2.43.0',
        source: 'cdp',
        compatibility: 'verified',
      },
      bundleHash: 'abcdef12',
    },
    f.requests.find(({ method }) => method === 'runtime:status'),
  );
  await flush();
  assert.deepEqual(
    runtime.children.map((child) => child.textContent),
    ['运行状态', 'CDP 已连接 · 自动重启未熔断'],
  );
  assert.equal(compatibility.hidden, true);
  assert.equal(compatibility.querySelector('p')?.textContent, '');

  f.moduleHealth.push({ id: 'partitions', status: 'degraded', errorCount: 3 });
  f.modal.update(state);
  await flush();
  assert.equal(compatibility.hidden, false);
  assert.equal(compatibility.querySelector('p')?.hidden, true);
  assert.deepEqual(
    compatibility.querySelectorAll('li').map((item) => item.textContent),
    ['partitions · 未知模块错误'],
  );
  f.moduleHealth.pop();
  f.modal.update(state);
  await flush();
  assert.equal(compatibility.hidden, true);
});

test('copies a structural UI snapshot and reports clipboard results inline', async (t) => {
  const f = fixture();
  t.after(f.close);
  const conversation = f.doc.createElement('main');
  conversation.setAttribute('data-testid', 'conversation-view');
  conversation.setAttribute('data-conversation-id', 'private-chat-id');
  conversation.textContent = 'private chat text /Users/private/file.ts';
  const glow = f.doc.createElement('div');
  glow.setAttribute('data-aether-ui', 'ambient-glow');
  glow.setAttribute('data-theme', 'light');
  glow.style.opacity = '0.6';
  glow.rect = { left: 180, top: 20, right: 400, bottom: 320, width: 220, height: 300 };
  f.doc.body.append(conversation, glow);
  const copies: string[] = [];
  Object.assign(f.window.navigator, {
    clipboard: { writeText: async (value: string) => void copies.push(value) },
  });
  const hostVersion = {
    ...UNKNOWN_HOST_VERSION,
    version: '2.44.0',
    source: 'cdp',
    compatibility: 'unverified-newer',
  } as const;
  f.moduleHealth.push(
    { id: 'settings', status: 'healthy', errorCount: 0 },
    {
      id: 'partitions',
      status: 'degraded',
      errorCount: 3,
      degradedReason: '宿主节点不可用',
      degradedAt: 1000,
    },
  );
  f.mount();
  f.trigger()?.click();
  f.click('系统与启动');
  f.reply(
    {
      version: '0.1.0',
      mode: 'installed',
      connected: true,
      circuitOpen: false,
      hostVersion,
      bundleHash: 'abcdef12',
    },
    f.requests.find((request) => request.method === 'runtime:status'),
  );
  await flush();
  assert.match(f.root().innerText, /兼容性与模块健康/);
  assert.match(
    f.root().innerText,
    /Antigravity 2\.44\.0 · 未验证新版（继续运行） · 已验证范围 2\.35\.0 – 2\.43\.x/,
  );
  assert.match(f.root().innerText, /partitions · 宿主节点不可用/);
  const copy = f.click('复制诊断摘要');
  assert.equal(copy.getAttribute('data-aether-ui'), 'runtime-maintenance');
  assert.equal(loading(copy), 'true');
  await flush();
  assert.equal(loading(copy), null);
  const payload = copies[0];
  assert.ok(payload);
  assert.doesNotMatch(payload, /private|file\.ts|custom\.css/);
  const summary = JSON.parse(payload) as {
    flags: { convGlow: boolean; fileContextMenu: boolean };
    hostVersion: unknown;
    moduleHealth: unknown;
    effectSurface: unknown;
    ambientGlow: unknown;
    recentContextEvents: unknown[];
  };
  assert.deepEqual(summary.hostVersion, hostVersion);
  assert.deepEqual(summary.moduleHealth, f.moduleHealth);
  assert.equal(summary.flags.convGlow, true);
  assert.equal(summary.flags.fileContextMenu, state.config.workflow.fileContextMenu);
  assert.deepEqual(summary.effectSurface, {
    found: true,
    isHome: false,
    hasConversationId: true,
    tag: 'main',
    testid: 'conversation-view',
    rect: { w: 400, h: 300 },
  });
  assert.deepEqual(summary.ambientGlow, {
    mounted: true,
    theme: 'light',
    opacity: 0.6,
    rect: { l: 180, t: 20, w: 220, h: 300 },
  });
  assert.deepEqual(summary.recentContextEvents, []);
  const status = f.root().querySelector('.aether-settings-status');
  assert.equal(status?.textContent, '已复制诊断摘要（不含聊天内容与路径）。');
  assert.equal(status?.getAttribute('data-tone'), 'success');

  f.moduleHealth.pop();
  f.modal.update(state);
  await flush();
  const hostWarning = f
    .root()
    .querySelectorAll('p')
    .find((p) => /未验证新版/.test(p.textContent));
  assert.equal(hostWarning?.parentNode?.hidden, false);
  assert.equal(hostWarning?.parentNode?.querySelectorAll('li').length, 0);

  Object.assign(f.window.navigator, {
    clipboard: {
      writeText: async () => {
        throw new Error('private clipboard failure');
      },
    },
  });
  copy.click();
  await flush();
  f.assertNotice('无法复制诊断摘要。', 'error');
  assert.equal(loading(copy), null);
});

test('offers a smooth caret card with an editable preview and validates optional colors inline', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('光影与波纹');
  assert.equal(f.root().querySelector('.aether-settings-caret-heading')?.textContent, '平滑光标');
  const editor = f.control('平滑光标预览', 'textarea');
  assert.equal(editor.hasAttribute('data-aether-smooth-caret-preview'), true);
  assert.ok(editor.value.includes('\n'));

  const width = f.control('光标宽度');
  const damping = f.control('阻尼手感倍率');
  assert.deepEqual([width.min, width.max, width.step, width.value], ['1.5', '4', '0.5', '2']);
  assert.deepEqual(
    [damping.min, damping.max, damping.step, damping.value],
    ['0.5', '2', '0.05', '1'],
  );
  const initial = f.requests.length;
  damping.value = '1.35';
  damping.dispatchEvent(new Event('input'));
  assert.equal(f.requests.length, initial);
  damping.change();
  f.assertRequest('config:patch', { effects: { smoothCaretDamping: 1.35 } });
  f.reply({ ...state.config, effects: { ...state.config.effects, smoothCaretDamping: 1.35 } });

  for (const [label, key] of [
    ['阻尼弹簧平滑光标', 'smoothCaret'],
    ['微光拖尾', 'smoothCaretTrail'],
  ] as const) {
    const toggle = f.control(label);
    assert.equal(checked(toggle), true);
    toggle.click();
    f.assertRequest('config:patch', { effects: { [key]: false } });
    f.reply({ ...state.config, effects: { ...state.config.effects, [key]: false } });
  }

  const input = f.control('自定义光标颜色');
  const error = f.preview('caret-color-error');
  const swatch = f.preview('caret-color-swatch');
  const before = f.requests.length;
  input.value = '#123';
  input.dispatchEvent(new Event('input'));
  assert.equal(f.requests.length, before);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), error.id);
  assert.equal(error.hidden, false);
  input.value = '#123ABC';
  input.dispatchEvent(new Event('input'));
  f.assertRequest('config:patch', { effects: { smoothCaretColor: '#123abc' } });
  assert.equal(swatch.style.background, '#123abc');
  assert.equal(error.hidden, true);
  f.reply({ ...state.config, effects: { ...state.config.effects, smoothCaretColor: '#123abc' } });
  await until(() => input.value === '#123abc');

  input.value = '';
  input.dispatchEvent(new Event('input'));
  f.assertRequest('config:patch', { effects: { smoothCaretColor: '' } });
  assert.equal(swatch.style.background, 'var(--aether-ui-accent)');
  assert.equal(input.getAttribute('aria-invalid'), null);
  f.reply(state.config);
});

test('toggles draft persistence and clears saved drafts only after confirmation', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('工作流与分组');
  const toggle = f.control('草稿跨刷新 / 重启防丢', '[role="switch"]');
  const limit = f.control('项目默认展示会话数', '[role="combobox"]');
  const row = toggle.closest('.aether-settings-row');
  const clear = toggle.parentElement?.querySelector('button[data-variant="secondary"]');
  assert.ok(row && clear);
  assert.equal(clear.innerText, '清空已保存草稿');
  assert.equal(clear.getAttribute('data-size'), 'sm');
  assert.equal(clear.nextSibling, toggle);
  assert.equal(row.nextSibling, limit.closest('.aether-settings-row'));
  assert.equal(checked(toggle), true);
  toggle.click();
  f.assertRequest('config:patch', { workflow: { draftPersistence: false } });
  f.reply({ ...state.config, workflow: { ...state.config.workflow, draftPersistence: false } });
  await flush();
  assert.equal(checked(toggle), false);
  clear.click();
  const confirmation = f.root().querySelector('.aether-popconfirm');
  assert.ok(confirmation);
  assert.match(confirmation.innerText, /清空已保存草稿？/);
  assert.ok(!f.requests.some(({ method }) => method === 'drafts:clear'));
  f.click('取消');
  assert.ok(!f.requests.some(({ method }) => method === 'drafts:clear'));
  clear.click();
  const confirm = f.click('确认清空');
  f.assertRequest('drafts:clear');
  assert.equal(loading(confirm), 'true');
  f.reply({ cleared: 3 });
  await flush();
  assert.equal(f.root().querySelector('.aether-popconfirm'), null);
  assert.equal(f.root().querySelector('.aether-settings-status')?.textContent, '已清理 3 条草稿。');
});

test('renders and saves reading toggles and integer sliders in fonts and layout', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  const trigger = f.trigger();
  assert.ok(trigger);
  trigger.click();
  f.click('字体与排版');
  assert.ok(
    f
      .root()
      .querySelectorAll('.aether-settings-group-heading')
      .some((heading) => heading.innerText === '对话阅读体验'),
  );
  const config = structuredClone(state.config);
  for (const [name, key] of [
    ['长代码块吸顶折叠', 'codeBlockCollapse'],
    ['行内 Diff 视觉降噪', 'inlineDiffDenoise'],
    ['多行用户消息展开', 'userMessageExpand'],
  ] as const) {
    const control = f.control(name);
    assert.equal(checked(control), true);
    control.click();
    f.assertRequest('config:patch', { reading: { [key]: false } });
    config.reading[key] = false;
    f.reply(structuredClone(config));
    await flush();
    assert.equal(checked(control), false);
  }
  for (const [name, key, min, max, initial, next] of [
    ['代码块折叠阈值', 'codeBlockCollapseLines', '15', '80', '25', 34],
    ['用户消息预览行数', 'userMessagePreviewLines', '6', '24', '12', 17],
  ] as const) {
    const slider = f.control(name);
    assert.deepEqual([slider.min, slider.max, slider.step, slider.value], [min, max, '1', initial]);
    slider.value = String(next);
    slider.dispatchEvent(new Event('input'));
    assert.equal(slider.getAttribute('aria-valuetext'), `${next} 行`);
    slider.change();
    f.assertRequest('config:patch', { reading: { [key]: next } });
    config.reading[key] = next;
    f.reply(structuredClone(config));
    await flush();
  }
});

const updateAvailable: UpdaterStatus = {
  currentVersion: VERSION,
  mode: 'installed',
  phase: 'available',
  lastCheckedAt: Date.UTC(2026, 11, 28),
  available: {
    tag: 'v1.2.0',
    version: '1.2.0',
    publishedAt: '2026-12-27T00:00:00Z',
    releaseUrl: 'https://github.example/release',
    notes: '<b>发行说明</b>',
    assetName: 'agy-aether-v1.2.0.tar.gz',
    assetUrl: 'https://github.example/package',
    checksumUrl: 'https://github.example/checksums',
    assetSize: 200,
  },
  progress: null,
  error: null,
  rollbackNotice: null,
};

test('version card handles checks, safe release notes, install progress and restart feedback', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.assertRequest('updater:status');
  f.reply({ ...updateAvailable, available: null, phase: 'idle' });
  await flush();
  assert.equal(f.trigger()?.hasAttribute('data-update-available'), false);
  f.trigger()?.click();
  f.click('系统与启动');
  const card = f.preview('version-updates');
  const versionRow = card.querySelector('.aether-settings-inline');
  assert.deepEqual(
    versionRow?.children.map((child) => child.innerText),
    [`当前版本 ${VERSION}`, '检查更新'],
  );

  const toggle = f.control('自动检查更新');
  assert.equal(checked(toggle), true);
  toggle.click();
  f.assertRequest('config:patch', { runtime: { autoCheckUpdates: false } });
  f.reply({ ...DEFAULT_CONFIG, runtime: { ...DEFAULT_CONFIG.runtime, autoCheckUpdates: false } });
  await flush();

  const check = f.click('检查更新');
  assert.equal(check.parentNode, versionRow);
  assert.equal(check.getAttribute('data-variant'), 'secondary');
  assert.equal(loading(check), 'true');
  assert.doesNotMatch(card.innerText, /正在检查更新/);
  f.assertRequest('updater:check', { force: true });
  f.reply({
    ...updateAvailable,
    phase: 'error',
    error: '检查更新失败，请确认网络连接后重试。',
  });
  await flush();
  assert.match(card.querySelector('.aether-field-error')?.textContent ?? '', /网络连接/);
  assert.equal(f.doc.querySelector('.aether-toast-stack'), null);

  f.click('检查更新');
  f.reply(updateAvailable);
  await flush();
  assert.equal(f.trigger()?.hasAttribute('data-update-available'), true);
  assert.match(card.innerText, /新版本 v1\.2\.0/);
  assert.equal(f.preview('update-notes').textContent, '<b>发行说明</b>');
  assert.equal(f.preview('update-notes').querySelector('b'), null);

  const install = f.click('立即更新');
  assert.equal(install, check);
  assert.equal(install.getAttribute('data-variant'), 'primary');
  assert.equal(loading(install), 'true');
  f.assertRequest('updater:install', { tag: 'v1.2.0' });
  f.pushUpdate({
    ...updateAvailable,
    phase: 'downloading',
    progress: {
      phase: 'downloading',
      downloadedBytes: 100,
      totalBytes: 200,
      percent: 50,
      message: '正在下载更新包…',
    },
  });
  assert.equal(card.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'), '50');
  assert.match(card.innerText, /已下载 100 字节/);
  for (const phase of ['verifying', 'extracting', 'installing'] as const) {
    f.pushUpdate({ ...updateAvailable, phase });
    assert.equal(install.innerText, '立即更新');
    assert.equal(loading(install), 'true');
  }
  const restarting: UpdaterStatus = {
    ...updateAvailable,
    phase: 'restarting',
    progress: {
      phase: 'restarting',
      downloadedBytes: 200,
      totalBytes: 200,
      percent: 100,
      message: '更新已安装，后台服务正在重启…',
    },
  };
  f.pushUpdate(restarting);
  f.reply(restarting);
  await flush();
  assert.equal(install.innerText, '立即更新');
  assert.equal(loading(install), 'true');
  assert.match(card.innerText, /正在重启/);
  assert.equal(f.trigger()?.hasAttribute('data-update-available'), false);
  f.assertNotice('更新已安装，后台服务正在重启。', 'success');
  f.modal.unmount();
  f.pushUpdate(updateAvailable);
  assert.equal(f.trigger(), null);
  assert.equal(f.doc.querySelector('[data-aether-ui="settings-trigger-style"]'), null);
});

test('shows no update on the same button for 15 seconds and cancels stale feedback', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  const upToDate: UpdaterStatus = { ...updateAvailable, available: null, phase: 'up-to-date' };
  f.mount();
  f.reply(upToDate);
  await flush();
  f.trigger()?.click();
  f.click('系统与启动');
  const card = f.preview('version-updates');
  const button = f.click('检查更新');
  f.assertRequest('updater:check', { force: true });
  f.reply(upToDate);
  await flush();
  assert.equal(button.innerText, '暂无更新');
  assert.equal(loading(button), null);
  assert.doesNotMatch(card.innerText, /已是最新版本/);
  t.mock.timers.tick(14_999);
  assert.equal(button.innerText, '暂无更新');
  t.mock.timers.tick(1);
  assert.equal(button.innerText, '检查更新');

  f.pushUpdate(upToDate);
  t.mock.timers.tick(5_000);
  const before = f.requests.length;
  f.click('暂无更新');
  assert.equal(f.requests.length, before + 1);
  f.assertRequest('updater:check', { force: true });
  assert.equal(button.innerText, '检查更新');
  assert.equal(loading(button), 'true');
  f.reply(upToDate);
  await flush();
  t.mock.timers.tick(10_000);
  assert.equal(button.innerText, '暂无更新');

  f.pushUpdate({ ...upToDate, phase: 'idle' });
  assert.equal(button.innerText, '检查更新');
  f.pushUpdate(upToDate);
  t.mock.timers.tick(5_000);
  assert.equal(button.innerText, '暂无更新');
  f.click('关闭设置');
  t.mock.timers.tick(15_000);
  assert.equal(button.innerText, '暂无更新');
});

test('dev version card offers a safe Release link and shows rollback without offering install', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.pushUpdate({ ...updateAvailable, mode: 'dev', rollbackNotice: '版本启动失败，已自动恢复。' });
  // A late initial status reply must not overwrite a newer progress push.
  f.reply({ ...updateAvailable, available: null, phase: 'up-to-date' });
  await flush();
  assert.equal(f.trigger()?.hasAttribute('data-update-available'), true);
  f.trigger()?.click();
  f.click('系统与启动');
  const card = f.preview('version-updates');
  const link = f.preview('update-release-link');
  assert.equal(link.getAttribute('href'), updateAvailable.available?.releaseUrl);
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(
    card.querySelectorAll('button').some(({ innerText }) => innerText === '立即更新'),
    false,
  );
  const button = f.click('检查更新');
  f.assertRequest('updater:check', { force: true });
  const upToDate: UpdaterStatus = {
    ...updateAvailable,
    mode: 'dev',
    available: null,
    phase: 'up-to-date',
  };
  assert.match(card.innerText, /开发软链模式.*已自动恢复/s);
  f.reply(upToDate);
  await flush();
  assert.equal(button.innerText, '暂无更新');
  assert.equal(f.trigger()?.hasAttribute('data-update-available'), false);
  assert.equal(link.getAttribute('href'), null);
  t.mock.timers.tick(14_999);
  assert.equal(button.innerText, '暂无更新');
  t.mock.timers.tick(1);
  assert.equal(button.innerText, '检查更新');
});
