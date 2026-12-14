import {
  DIRECT_API_PROTOCOLS,
  isApiKey,
  isProviderMetadata,
  parseTarget,
  type CliBackendStatus,
  type DirectApiProvider,
  type DirectApiProtocol,
  type SaveDirectApiProviderInput,
  type SubagentBackendsSnapshot,
} from '../shared/subagents.ts';
import type { RendererContext } from './index.ts';

export function createSubagentSettings({
  doc,
  bridge,
  signal,
  report,
  targetInput,
  writeTarget,
}: {
  doc: Document;
  bridge: RendererContext['bridge'];
  signal: AbortSignal;
  report: (message: string) => void;
  targetInput: HTMLInputElement;
  writeTarget: (value: string) => void;
}) {
  let providers: DirectApiProvider[] = [];
  let backends: SubagentBackendsSnapshot | undefined;
  let detecting = false;
  let loaded = false;
  let busy = false;
  let editingId: string | undefined;

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function action(label: string, run: () => void) {
    const button = element('button', label);
    button.type = 'button';
    button.addEventListener('click', run, { signal });
    return button;
  }

  const selector = element('select');
  selector.setAttribute('aria-label', '已知外部模型');
  selector.addEventListener(
    'change',
    () => {
      targetInput.value = selector.value;
      writeTarget(selector.value);
    },
    { signal },
  );

  function syncSelector() {
    const target = targetInput.value === 'auto' ? '' : targetInput.value;
    const selected = [...selector.querySelectorAll('option')].some(
      (option) => option.value === target,
    );
    selector.value = selected ? target : ':custom';
  }

  function renderTargets() {
    const choices: [string, string][] = [
      ['', '自动选择'],
      ['codex::', 'Codex CLI 默认模型'],
      ['claude::', 'Claude CLI 默认模型'],
    ];
    for (const backend of [backends?.codex, backends?.claude])
      for (const model of backend?.models ?? [])
        choices.push([backend?.kind + '::' + model, backend?.kind + ' · ' + model]);
    for (const provider of providers.filter((provider) => provider.enabled))
      for (const model of provider.models)
        choices.push([provider.id + '::' + model, provider.name + ' · ' + model]);
    choices.push([':custom', '自定义目标']);
    selector.replaceChildren(
      ...choices.map(([value, label]) => {
        const option = element('option', label);
        option.value = value;
        if (value === ':custom') option.disabled = true;
        return option;
      }),
    );
    syncSelector();
  }

  const cliCard = element('div', '', 'aether-settings-details');
  const codexStatus = element('p', 'Codex CLI · 等待检测', 'aether-settings-meta');
  const claudeStatus = element('p', 'Claude CLI · 等待检测', 'aether-settings-meta');
  const wakeupStatus = element('p', '原生唤醒 · 等待检测', 'aether-settings-meta');
  wakeupStatus.setAttribute('aria-live', 'polite');
  const refresh = action('刷新本机状态', refreshStatus);
  cliCard.append(element('h3', '本机状态'), codexStatus, claudeStatus, wakeupStatus, refresh);

  function backendText(label: string, value: CliBackendStatus) {
    return (
      label +
      (value.available
        ? ' · 可用 · ' + value.version + ' · 默认模型 ' + (value.defaultModel ?? 'CLI 自动选择')
        : ' · 不可用')
    );
  }

  function refreshStatus() {
    if (detecting || signal.aborted) return;
    detecting = true;
    refresh.disabled = true;
    void Promise.all([detect(), loadWakeupStatus()]).finally(() => {
      detecting = false;
      refresh.disabled = false;
    });
  }

  function detect() {
    return bridge
      .call('subagents:detectBackends')
      .then((result) => {
        if (signal.aborted) return;
        backends = result;
        codexStatus.textContent = backendText('Codex CLI', result.codex);
        claudeStatus.textContent = backendText('Claude CLI', result.claude);
        renderTargets();
      })
      .catch(() => report('无法检测本机 CLI。'));
  }

  function loadWakeupStatus() {
    return bridge
      .call('subagents:wakeupStatus')
      .then(({ enabled, nativePushAvailable, via, preToolHookConfigured }) => {
        if (signal.aborted) return;
        const status = !enabled
          ? '已关闭'
          : nativePushAvailable
            ? via === 'sidecar'
              ? '可用（Sidecar）'
              : '可用（本机 agentapi）'
            : '不可用';
        wakeupStatus.textContent =
          '原生唤醒 · ' + status + ' · ' + (preToolHookConfigured ? 'Hook 已配置' : 'Hook 未配置');
      })
      .catch(() => {
        if (!signal.aborted) wakeupStatus.textContent = '原生唤醒 · 无法读取状态';
      });
  }

  const providerCard = element('div', '', 'aether-settings-details');
  const cards = element('div');
  const form = element('form', '', 'aether-settings-details');
  form.hidden = true;

  function field(label: string, control: HTMLInputElement | HTMLSelectElement) {
    const row = element('div', '', 'aether-settings-row');
    const name = element('label', label);
    control.id = 'aether-provider-' + form.children.length;
    name.htmlFor = control.id;
    row.append(name, control);
    form.append(row);
  }

  const formTitle = element('h3', '新增供应商');
  form.append(formTitle);
  function input(label: string, type = 'text') {
    const control = element('input');
    control.type = type;
    field(label, control);
    return control;
  }

  const id = input('供应商 ID');
  const name = input('供应商名称');
  const protocol = element('select');
  for (const value of DIRECT_API_PROTOCOLS) {
    const option = element('option', value);
    option.value = value;
    protocol.append(option);
  }
  field('供应商协议', protocol);
  const baseUrl = input('Base URL', 'url');
  const models = input('模型（以逗号分隔）');
  const defaultModel = input('供应商默认模型');
  const enabled = input('启用此供应商', 'checkbox');
  const key = input('API 密钥', 'password');
  key.setAttribute('autocomplete', 'new-password');
  key.setAttribute('spellcheck', 'false');
  const clear = input('清除已保存的密钥', 'checkbox');
  clear.addEventListener(
    'change',
    () => {
      if (clear.checked) key.value = '';
      key.disabled = clear.checked;
    },
    { signal },
  );

  const save = element('button', '保存供应商');
  save.type = 'submit';
  const cancel = action('取消编辑', closeEditor);
  const actions = element('div', '', 'aether-settings-actions');
  actions.append(save, cancel);
  form.append(actions);
  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      submit();
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      key.value = '';
    },
    { once: true },
  );

  function closeEditor() {
    editingId = undefined;
    key.value = '';
    clear.checked = false;
    form.hidden = true;
  }

  function edit(provider?: DirectApiProvider) {
    if (busy) return;
    editingId = provider?.id;
    formTitle.textContent = provider ? '编辑供应商' : '新增供应商';
    id.value = provider?.id ?? '';
    id.disabled = provider !== undefined;
    name.value = provider?.name ?? '';
    protocol.value = provider?.protocol ?? 'openai';
    baseUrl.value = provider?.baseUrl ?? '';
    models.value = provider?.models.join(', ') ?? '';
    defaultModel.value = provider?.defaultModel ?? '';
    enabled.checked = provider?.enabled ?? true;
    key.value = '';
    key.disabled = false;
    clear.checked = false;
    clear.disabled = !provider?.hasApiKey;
    form.hidden = false;
    (provider ? name : id).focus();
  }

  const add = action('新增供应商', () => edit());
  const refreshProviders = action('刷新供应商', loadProviders);
  const providerActions = element('div', '', 'aether-settings-actions');
  providerActions.append(add, refreshProviders);
  providerCard.append(element('h3', 'Direct-API 供应商'), providerActions, cards, form);

  function renderProviders(result: DirectApiProvider[]) {
    providers = result;
    cards.replaceChildren();
    if (!result.length) cards.append(element('p', '尚未配置供应商', 'aether-settings-meta'));
    for (const provider of result) {
      const card = element('div', '', 'aether-settings-details');
      const controls = element('div', '', 'aether-settings-actions');
      const testStatus = element('p', '', 'aether-settings-meta');
      const test = action('测试连通性', () => {
        test.disabled = true;
        testStatus.textContent = '正在测试…';
        void bridge
          .call('subagents:testProvider', { id: provider.id })
          .then((value) => {
            if (signal.aborted) return;
            const status = value.ok
              ? '连接成功 · ' + value.model + ' · ' + value.latencyMs + ' ms'
              : '连接失败 · ' + value.message;
            testStatus.textContent = status;
          })
          .catch(() => {
            if (!signal.aborted) testStatus.textContent = '无法测试供应商。';
          })
          .finally(() => {
            test.disabled = false;
          });
      });
      controls.append(
        test,
        action('编辑', () => edit(provider)),
        action('删除', () => {
          if (busy) return;
          mutate(
            bridge.call('subagents:deleteProvider', { id: provider.id }),
            '无法删除供应商。',
            (result) => {
              if (editingId === provider.id) closeEditor();
              renderProviders(result);
            },
          );
        }),
      );
      card.append(
        element('h3', provider.name + (provider.enabled ? '' : '（已停用）')),
        element('p', provider.protocol + ' · ' + provider.baseUrl, 'aether-settings-meta'),
        element(
          'p',
          '默认模型 ' +
            provider.defaultModel +
            ' · ' +
            (provider.hasApiKey ? '密钥已保存' : '未保存密钥'),
          'aether-settings-meta',
        ),
        controls,
        testStatus,
      );
      cards.append(card);
    }
    renderTargets();
  }

  function mutate<T>(request: Promise<T>, error: string, onResult: (value: T) => void) {
    busy = true;
    save.disabled = add.disabled = refreshProviders.disabled = true;
    void request
      .then((value) => {
        if (!signal.aborted) onResult(value);
      })
      .catch(() => report(error))
      .finally(() => {
        busy = false;
        save.disabled = add.disabled = refreshProviders.disabled = false;
      });
  }

  function loadProviders() {
    if (busy || signal.aborted) return;
    mutate(bridge.call('subagents:listProviders'), '无法读取供应商。', renderProviders);
  }

  function submit() {
    if (busy) return;
    const apiKey = key.value.trim();
    const data: SaveDirectApiProviderInput = {
      id: id.value.trim(),
      name: name.value.trim(),
      protocol: protocol.value as DirectApiProtocol,
      baseUrl: baseUrl.value.trim(),
      models: models.value
        .split(/[,，]/u)
        .map((model) => model.trim())
        .filter(Boolean),
      defaultModel: defaultModel.value.trim(),
      enabled: enabled.checked,
      ...(apiKey ? { apiKey } : {}),
      ...(clear.checked ? { clearApiKey: true } : {}),
    };
    if (!isProviderMetadata(data) || !isApiKey(apiKey) || (clear.checked && apiKey)) {
      report('请检查供应商 ID、地址、模型或密钥格式。');
      return;
    }
    key.value = '';
    mutate(bridge.call('subagents:saveProvider', data), '无法保存供应商。', (provider) => {
      const index = providers.findIndex((entry) => entry.id === provider.id);
      const next = [...providers];
      if (index < 0) next.push(provider);
      else next[index] = provider;
      closeEditor();
      renderProviders(next);
    });
  }

  targetInput.placeholder = '自动选择，或输入 后端::模型';
  targetInput.addEventListener(
    'change',
    () => {
      if (!parseTarget(targetInput.value.trim())) report('请输入 后端::模型 格式的默认目标。');
      syncSelector();
    },
    { signal },
  );
  renderTargets();

  return {
    selector,
    cliCard,
    providerCard,
    syncSelector,
    load() {
      if (loaded) return;
      loaded = true;
      loadProviders();
      refreshStatus();
    },
  };
}
