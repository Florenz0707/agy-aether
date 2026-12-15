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
  assert.equal(f.root().querySelectorAll('nav')[0]?.children.length, 9);
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), '关闭设置');
  assert.equal(f.key({ key: 'Tab', shiftKey: true }).defaultPrevented, true);
  assert.equal(f.doc.activeElement?.textContent, '在 Finder 中显示');
  assert.equal(f.key({ key: 'Tab' }).defaultPrevented, true);
  assert.equal(f.doc.activeElement?.getAttribute('aria-label'), '关闭设置');
  f.click('×');
  assert.equal(f.host(), null);
});

test('shows all settings sections and connects language, fonts, styling, and both file actions', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const nav = f.root().querySelector('nav');
  assert.deepEqual(
    nav?.children.map((node) => node.textContent),
    [
      '常规与汉化',
      '字体与排版',
      '自定义样式',
      '遥测与指标',
      '工作流与分区',
      '系统与启动',
      '外部子智能体',
      '光影与动效',
      '像素桌宠',
    ],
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

test('saves every telemetry toggle and displays manual refresh, push, and offline quota status', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  assert.equal(f.click('遥测与指标').getAttribute('aria-current'), 'true');
  f.assertRequest('quota:get');
  f.reply(EMPTY_QUOTA);
  await flush();
  assert.match(f.root().innerText, /离线 · 暂无配额缓存/);

  for (const [label, key] of [
    ['启用遥测', 'enabled'],
    ['显示配额双环', 'showQuotaRing'],
    ['显示上下文圆环', 'showContextRing'],
    ['显示速度与缓存命中率', 'showSpeedAndCache'],
    ['显示每轮回复指标', 'showTurnFooter'],
  ] as const) {
    const control = f.control(label);
    assert.equal(control.checked, true);
    control.checked = false;
    control.change();
    f.assertRequest('config:patch', { telemetry: { [key]: false } });
    f.reply({ ...state.config, telemetry: { ...state.config.telemetry, [key]: false } });
    await flush();
    assert.equal(control.checked, false);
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
  assert.equal(reload.disabled, true);
  assert.deepEqual(f.forcedQuota, [true]);
  f.assertRequest('quota:refresh');
  f.reply(snapshot);
  await flush();
  assert.equal(reload.disabled, false);
  assert.match(f.root().innerText, /配额已更新/);
  assert.match(f.root().innerText, /Gemini · 每周 50%/);
  f.modal.update({ ...state, quota: { ...snapshot, offline: true, stale: true } });
  assert.match(f.root().innerText, /离线 · 显示缓存配额/);
  reload.click();
  f.fail();
  await flush();
  assert.equal(reload.disabled, false);
  assert.match(f.root().innerText, /无法刷新配额/);
});

test('keeps refreshed quota when the initial status reply arrives late', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('遥测与指标');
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
  f.click('工作流与分区');
  f.reply({ status: 'missing', projectCount: 0, partitionCount: 0, sourcePath: null });
  const branch = f.control('启用分支会话');
  const edit = f.control('启用消息原位编辑');
  assert.equal(branch.checked, true);
  assert.equal(edit.checked, true);
  branch.checked = false;
  branch.change();
  f.assertRequest('config:patch', { workflow: { branchSession: false } });
  const workflow = { ...state.config.workflow, branchSession: false };
  f.reply({ ...state.config, workflow });
  await flush();
  assert.equal(branch.checked, false);
  assert.equal(edit.checked, true);
  edit.checked = false;
  edit.change();
  f.assertRequest('config:patch', { workflow: { messageEdit: false } });
  f.reply({ ...state.config, workflow: { ...workflow, messageEdit: false } });
  await flush();
  assert.equal(branch.checked, false);
  assert.equal(edit.checked, false);
});

test('checks Prism availability and imports partitions through the workflow page', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  assert.equal(f.click('工作流与分区').getAttribute('aria-current'), 'true');
  f.assertRequest('partitions:prismStatus');
  const importButton = f.click('导入分区');
  assert.equal(importButton.disabled, true);
  f.reply({ status: 'missing', projectCount: 0, partitionCount: 0, sourcePath: null });
  await flush();
  assert.match(f.root().innerText, /未找到 Prism 分区文件/);
  assert.equal(importButton.disabled, true);

  const enabled = f.control('启用项目分区');
  enabled.checked = false;
  enabled.change();
  f.assertRequest('config:patch', { workflow: { projectPartitions: false } });
  f.reply({ ...state.config, workflow: { ...state.config.workflow, projectPartitions: false } });

  f.click('常规与汉化');
  f.click('工作流与分区');
  const available = {
    status: 'available',
    projectCount: 1,
    partitionCount: 1,
    sourcePath: '/data/obsidian-prism-sidebar.json',
  } as const;
  f.reply(available);
  await flush();
  assert.match(f.root().innerText, /从 Obsidian Prism 一键导入分区1 个分区 · 1 个项目/);
  assert.ok(f.root().innerText.includes(available.sourcePath));
  assert.equal(importButton.disabled, false);

  importButton.click();
  assert.equal(importButton.disabled, true);
  f.assertRequest('partitions:migratePrism');
  const imported: ProjectPartitionsState = {
    partitions: [{ id: 'triminfo', name: 'triminfo', collapsed: false }],
    projectToPartition: { app: 'triminfo' },
    expandedProjects: ['app'],
  };
  f.reply({ state: imported, importedPartitions: 1, importedProjects: 1 });
  await flush();
  assert.match(f.root().innerText, /已导入 1 个分区、1 个项目/);
  f.assertRequest('partitions:prismStatus');
  f.reply(available);
  await flush();
  assert.equal(importButton.disabled, false);
});

test('imports a chosen local JSON before Prism file discovery completes', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  f.click('工作流与分区');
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
  assert.equal(button.disabled, true);
  assert.equal(picker.value, '');
  await until(() => f.requests.at(-1)?.method === 'partitions:importPrismJson');
  f.assertRequest('partitions:importPrismJson', { content });
  const imported: ProjectPartitionsState = {
    partitions: [{ id: 'Local', name: 'Local', collapsed: false }],
    projectToPartition: {},
    expandedProjects: [],
  };
  f.reply({ state: imported, importedPartitions: 1, importedProjects: 0 });
  await until(() => !button.disabled);
  assert.match(f.root().innerText, /已导入 1 个分区、0 个项目/);
  assert.equal(button.disabled, false);
  f.reply(
    { status: 'missing', projectCount: 0, partitionCount: 0, sourcePath: null },
    statusRequest,
  );
  await flush();
  assert.match(f.root().innerText, /未找到 Prism 分区文件/);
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
  const target = f.root().querySelector('[aria-label="已知外部模型"]');
  assert.ok(target);
  assert.ok(
    target.querySelectorAll('option').some((option) => option.value === 'codex::Codex-Case'),
  );
  target.value = 'gateway::Vendor/Model';
  target.change();
  f.assertRequest('config:patch', { subagents: { defaultTarget: target.value } });
  f.reply({
    ...state.config,
    subagents: { ...state.config.subagents, defaultTarget: target.value },
  });
  await flush();
  assert.equal(f.control('默认目标').value, target.value);

  const effort = f.control('默认推理强度', 'select');
  effort.value = 'xhigh';
  effort.change();
  f.assertRequest('config:patch', { subagents: { defaultEffort: 'xhigh' } });
  f.reply({ ...state.config, subagents: { ...state.config.subagents, defaultEffort: 'xhigh' } });
  const permission = f.control('权限上限', 'select');
  permission.value = 'read-only';
  permission.change();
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
  const { hasApiKey: _hasApiKey, ...metadata } = provider;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  f.assertRequest('subagents:saveProvider', metadata);
  f.reply(provider);
  await flush();

  f.click('编辑');
  const clear = f.control('清除已保存的密钥');
  clear.checked = true;
  clear.change();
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
  f.click('测试连通性');
  f.assertRequest('subagents:testProvider', { id: 'gateway' });
  f.reply({ ok: true, latencyMs: 27, model: 'Vendor/Model', message: '连接成功' });
  await flush();
  assert.match(f.root().innerText, /连接成功 · Vendor\/Model · 27 ms/);
  f.click('删除');
  f.assertRequest('subagents:deleteProvider', { id: 'gateway' });
  f.reply([]);
  await flush();
  assert.match(f.root().innerText, /尚未配置供应商/);
  f.click('刷新本机状态');
  assert.equal(f.requests.at(-2)?.method, 'subagents:detectBackends');
  f.assertRequest('subagents:wakeupStatus');
  f.fail();
  await flush();
  assert.match(f.root().innerText, /原生唤醒 · 无法读取状态/);
  assert.match(f.root().innerText, /Codex CLI · 可用/);
});

test('edits all visual effects through the eighth tab and previews both range values', async (t) => {
  const f = fixture();
  t.after(f.close);
  f.mount();
  f.trigger()?.click();
  const tab = f.click('光影与动效');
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
      .querySelectorAll('output')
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
    assert.equal(control.checked, true);
    control.checked = false;
    control.change();
    f.assertRequest('config:patch', { effects: { [key]: false } });
  }
  for (const [label, key, value, labels] of [
    ['对话页字符波纹', 'convRipple', 'medium', ['关闭', '轻微', '适中']],
    ['流光配色', 'composerGlowStyle', 'mono', ['极光', '钴蓝', '翡翠', '琥珀', '玫瑰', '单色']],
    ['侧栏流光样式', 'sidebarGlowStyle', 'outer-pulse', ['底部扫光', '内发光脉冲', '外光晕脉冲']],
  ] as const) {
    const control = f.control(label, 'select');
    assert.deepEqual(
      control.children.map(({ textContent }) => textContent),
      labels,
    );
    control.value = value;
    control.change();
    f.assertRequest('config:patch', { effects: { [key]: value } });
  }
  f.modal.update({
    ...state,
    config: {
      ...state.config,
      effects: { ...state.config.effects, ambientIntensity: 0, composerGlowSpeed: 2 },
    },
  });
  await flush();
  assert.deepEqual(readouts(), ['0', '2.00x']);
});

test('edits pixel mascot settings through the ninth tab and previews active mascots', async (t) => {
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
  assert.equal(tab, f.root().querySelector('nav')?.children[8]);
  assert.equal(tab.getAttribute('aria-current'), 'true');
  const panel = f.root().querySelector('#aether-settings-mascot');
  assert.equal(panel?.hidden, false);
  const mode = f.control('显示模式', 'select');
  const primary = f.control('主桌宠', 'select');
  const secondary = f.control('副桌宠', 'select');
  const interactive = f.control('点击互动与水平拖拽');
  const options = (control: typeof primary) =>
    control.children.map(({ value, textContent }) => [value, textContent]);
  assert.deepEqual(options(mode), [
    ['off', '关闭'],
    ['single', '单宠'],
    ['dual', '双宠'],
  ]);
  for (const picker of [primary, secondary]) {
    assert.deepEqual(options(picker), [
      ['crab', '螃蟹'],
      ['cat', '小猫'],
      ['whale', '小鲸鱼'],
      ['dragon', '白龙'],
    ]);
  }
  const preview = () =>
    panel?.querySelectorAll('canvas').map((canvas) => {
      assert.ok(canvas.canvasContext.marks > 0);
      assert.equal(canvas.height, 16);
      assert.ok(canvas.width >= 16 && canvas.width <= 20);
      return canvas.getAttribute('aria-label');
    });
  assert.equal(mode.value, 'single');
  assert.equal(secondary.disabled, true);
  assert.equal(interactive.checked, true);
  assert.deepEqual(preview(), ['螃蟹']);

  let mascot = { ...state.config.mascot };
  for (const [control, key, next, expected] of [
    [mode, 'mode', 'dual', ['螃蟹', '小猫']],
    [primary, 'primary', 'whale', ['小鲸鱼', '小猫']],
    [secondary, 'secondary', 'dragon', ['小鲸鱼', '白龙']],
    [mode, 'mode', 'off', []],
  ] as const) {
    control.value = next;
    control.change();
    f.assertRequest('config:patch', { mascot: { [key]: next } });
    assert.deepEqual(preview(), expected);
    mascot = { ...mascot, [key]: next };
    assert.equal(secondary.disabled, mascot.mode !== 'dual');
    f.reply({ ...state.config, mascot });
    await flush();
  }

  interactive.checked = false;
  interactive.change();
  f.assertRequest('config:patch', { mascot: { interactive: false } });
  f.reply({ ...state.config, mascot: { ...mascot, interactive: false } });
  await flush();
  assert.equal(interactive.checked, false);

  f.modal.update({ ...state, config: { ...state.config, mascot: { ...mascot, mode: 'dual' } } });
  assert.equal(secondary.disabled, false);
  assert.deepEqual(preview(), ['小鲸鱼', '白龙']);
  const requests = f.requests.length;
  f.click('重置停靠位置');
  assert.equal(resets, 1);
  assert.equal(storage.get('unrelated'), 'keep');
  assert.equal(f.requests.length, requests);
});
