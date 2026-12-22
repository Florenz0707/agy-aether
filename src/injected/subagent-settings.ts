import {
  DIRECT_API_PROTOCOLS,
  isApiKey,
  isProviderMetadata,
  parseTarget,
  type CliBackendStatus,
  type DirectApiProvider,
  type SaveDirectApiProviderInput,
  type SubagentBackendsSnapshot,
} from '../shared/subagents.ts';
import type { RendererContext } from './index.ts';
import {
  createButton,
  createCheckbox,
  createCombobox,
  createFieldError,
  createInput,
  createSelect,
  type ButtonOptions,
  type InputOptions,
  type NoticeTone,
  type PopConfirmOptions,
  type UiOption,
} from './ui-kit.ts';

export function createSubagentSettings({
  doc,
  bridge,
  signal,
  report,
  confirmAction,
  writeTarget,
}: {
  doc: Document;
  bridge: RendererContext['bridge'];
  signal: AbortSignal;
  report: (message: string, tone?: NoticeTone) => void;
  confirmAction: (options: Omit<PopConfirmOptions, 'container'>) => void;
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

  function action(
    label: string,
    onClick: () => void,
    variant: ButtonOptions['variant'] = 'secondary',
  ) {
    return createButton(doc, { label, onClick, variant, signal });
  }

  const targetError = createFieldError(doc);
  targetError.element.id = 'aether-default-target-error';
  function setTargetError(message = '') {
    targetError.setMessage(message);
    if (message) target.input.setAttribute('aria-invalid', 'true');
    else target.input.removeAttribute('aria-invalid');
  }
  const target = createCombobox(doc, {
    ariaLabel: '默认目标',
    placeholder: '自动选择，或输入 后端::模型',
    clearLabel: '清空默认目标，恢复自动选择',
    options: [],
    signal,
    onChange() {
      setTargetError();
    },
    onCommit(value) {
      const trimmed = value.trim();
      if (!parseTarget(trimmed)) {
        setTargetError('请输入 后端::模型 格式的默认目标。');
        return;
      }
      setTargetError();
      const normalized = trimmed === 'auto' ? '' : trimmed;
      if (normalized !== value) target.setValue(normalized);
      writeTarget(normalized);
    },
  });
  target.input.setAttribute('aria-describedby', targetError.element.id);

  function renderTargets() {
    const entries: UiOption[] = [
      { value: '', label: '自动选择' },
      { value: 'codex::', label: 'Codex CLI 默认模型' },
      { value: 'claude::', label: 'Claude CLI 默认模型' },
    ];
    if (backends) {
      for (const { kind, models } of [backends.codex, backends.claude])
        for (const model of models)
          entries.push({ value: kind + '::' + model, label: kind + ' · ' + model });
    }
    for (const provider of providers.filter((provider) => provider.enabled))
      for (const model of provider.models)
        entries.push({ value: provider.id + '::' + model, label: provider.name + ' · ' + model });
    target.setOptions(entries);
  }

  const cliCard = element('div', '', 'aether-settings-details');
  const codexStatus = element('p', 'Codex CLI · 等待检测', 'aether-settings-meta');
  const claudeStatus = element('p', 'Claude CLI · 等待检测', 'aether-settings-meta');
  const wakeupStatus = element('p', '原生唤醒 · 等待检测', 'aether-settings-meta');
  wakeupStatus.setAttribute('aria-live', 'polite');
  const refresh = action('刷新本机状态', refreshStatus);
  cliCard.append(
    element('h3', '本机状态'),
    codexStatus,
    claudeStatus,
    wakeupStatus,
    refresh.element,
  );

  function backendText(label: string, value: CliBackendStatus) {
    return (
      label +
      (value.available
        ? ' · 可用 · ' + value.version + ' · 默认模型 ' + (value.defaultModel ?? 'CLI 自动选择')
        : ' · 不可用')
    );
  }

  async function refreshStatus() {
    if (detecting || signal.aborted) return;
    detecting = true;
    refresh.setLoading(true);
    try {
      await Promise.all([detect(), loadWakeupStatus()]);
    } finally {
      detecting = false;
      refresh.setLoading(false);
    }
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
      .catch(() => report('无法检测本机 CLI。', 'error'));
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
  const cards = element('div', '', 'aether-settings-provider-list');
  const form = element('form', '', 'aether-settings-details');
  form.hidden = true;
  form.noValidate = true;
  const formError = createFieldError(doc);
  const clearFormError = () => formError.setMessage();
  form.addEventListener('input', clearFormError, { signal });

  function field(label: string, control: HTMLElement) {
    const row = element('div', '', 'aether-settings-row');
    const controls = element('div', '', 'aether-settings-actions');
    controls.append(control);
    row.append(element('span', label, 'aether-settings-row-info'), controls);
    form.append(row);
  }

  const formTitle = element('h3', '新增供应商');
  form.append(formTitle);
  function input(label: string, type: InputOptions['type'] = 'text') {
    const { element: control } = createInput(doc, { ariaLabel: label, type, signal });
    field(label, control);
    return control;
  }

  const id = input('供应商 ID');
  const name = input('供应商名称');
  const protocol = createSelect(doc, {
    ariaLabel: '供应商协议',
    options: DIRECT_API_PROTOCOLS.map((value) => ({ value, label: value })),
    value: 'openai',
    onChange: clearFormError,
    signal,
  });
  field('供应商协议', protocol.element);
  const baseUrl = input('Base URL', 'url');
  const models = input('模型（以逗号分隔）');
  const defaultModel = input('供应商默认模型');
  const enabled = createCheckbox(doc, {
    ariaLabel: '启用此供应商',
    onChange: clearFormError,
    signal,
  });
  field('启用此供应商', enabled.element);
  const key = input('API 密钥', 'password');
  key.setAttribute('autocomplete', 'new-password');
  key.setAttribute('spellcheck', 'false');
  const clear = createCheckbox(doc, {
    ariaLabel: '清除已保存的密钥',
    signal,
    onChange(checked) {
      clearFormError();
      if (checked) clearSecret();
      key.disabled = checked;
    },
  });
  field('清除已保存的密钥', clear.element);

  const save = createButton(doc, {
    label: '保存供应商',
    type: 'submit',
    variant: 'primary',
    signal,
  });
  const cancel = action(
    '取消编辑',
    () => {
      closeEditor();
      add.element.focus();
    },
    'ghost',
  );
  const actions = element('div', '', 'aether-settings-actions');
  actions.append(save.element, cancel.element);
  form.append(formError.element, actions);
  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      submit();
    },
    { signal },
  );
  signal.addEventListener('abort', clearSecret, { once: true });

  function clearSecret() {
    key.value = '';
  }

  function closeEditor() {
    editingId = undefined;
    clearSecret();
    clear.setValue(false);
    form.hidden = true;
  }

  function edit(provider?: DirectApiProvider) {
    if (busy) return;
    clearFormError();
    editingId = provider?.id;
    formTitle.textContent = provider ? '编辑供应商' : '新增供应商';
    id.value = provider?.id ?? '';
    id.disabled = provider !== undefined;
    name.value = provider?.name ?? '';
    protocol.setValue(provider?.protocol ?? 'openai');
    baseUrl.value = provider?.baseUrl ?? '';
    models.value = provider?.models.join(', ') ?? '';
    defaultModel.value = provider?.defaultModel ?? '';
    enabled.setValue(provider?.enabled ?? true);
    clearSecret();
    key.disabled = false;
    clear.setValue(false);
    clear.setDisabled(!provider?.hasApiKey);
    form.hidden = false;
    (provider ? name : id).focus();
  }

  const add = action('新增供应商', () => edit(), 'primary');
  const refreshProviders = action('刷新供应商', loadProviders);
  const providerActions = element('div', '', 'aether-settings-actions');
  providerActions.append(add.element, refreshProviders.element);
  providerCard.append(element('h3', 'Direct-API 供应商'), providerActions, cards, form);

  function renderProviders(result: DirectApiProvider[]) {
    providers = result;
    cards.replaceChildren();
    if (!result.length) cards.append(element('p', '尚未配置供应商', 'aether-settings-meta'));
    for (const provider of result) {
      const card = element('div', '', 'aether-settings-details');
      const controls = element('div', '', 'aether-settings-actions');
      const testStatus = element('p', '', 'aether-settings-meta');
      testStatus.setAttribute('role', 'status');
      const test = action('测试连通性', async () => {
        test.setLoading(true);
        testStatus.textContent = '正在测试…';
        try {
          const value = await bridge.call('subagents:testProvider', { id: provider.id });
          if (signal.aborted) return;
          testStatus.textContent = value.ok
            ? '连接成功 · ' + value.model + ' · ' + value.latencyMs + ' ms'
            : '连接失败 · ' + value.message;
        } catch {
          if (!signal.aborted) testStatus.textContent = '无法测试供应商。';
        } finally {
          test.setLoading(false);
        }
      });
      const editButton = action('编辑', () => edit(provider), 'ghost');
      const remove = action(
        '删除',
        () => {
          if (busy) return;
          confirmAction({
            anchor: remove.element,
            title: `删除供应商「${provider.name}」？`,
            description: '关联密钥也将一并安全清除。',
            confirmLabel: '确认删除',
            tone: 'danger',
            onConfirm: () =>
              mutate(
                remove,
                () => bridge.call('subagents:deleteProvider', { id: provider.id }),
                '无法删除供应商。',
                (result) => {
                  if (editingId === provider.id) closeEditor();
                  renderProviders(result);
                  report('已删除供应商。', 'success');
                },
                () => {
                  throw new Error('无法删除供应商。');
                },
              ),
          });
        },
        'danger',
      );
      controls.append(test.element, editButton.element, remove.element);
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

  async function mutate<T>(
    button: ReturnType<typeof createButton>,
    request: () => Promise<T>,
    error: string,
    onResult: (value: T) => void,
    onError: (message: string) => void = (message) => report(message, 'error'),
  ) {
    if (busy || signal.aborted) return;
    busy = true;
    button.setLoading(true);
    const otherControls = [save, add, refreshProviders].filter((control) => control !== button);
    for (const control of otherControls) control.setDisabled(true);
    try {
      const value = await request();
      if (!signal.aborted) onResult(value);
    } catch {
      if (!signal.aborted) onError(error);
    } finally {
      busy = false;
      button.setLoading(false);
      for (const control of otherControls) control.setDisabled(false);
    }
  }

  function loadProviders() {
    void mutate(
      refreshProviders,
      () => bridge.call('subagents:listProviders'),
      '无法读取供应商。',
      renderProviders,
    );
  }

  function submit() {
    if (busy) return;
    const apiKey = key.value.trim();
    const clearApiKey = clear.getValue();
    const data: SaveDirectApiProviderInput = {
      id: id.value.trim(),
      name: name.value.trim(),
      protocol: protocol.getValue() ?? 'openai',
      baseUrl: baseUrl.value.trim(),
      models: models.value
        .split(/[,，]/u)
        .map((model) => model.trim())
        .filter(Boolean),
      defaultModel: defaultModel.value.trim(),
      enabled: enabled.getValue(),
      ...(apiKey ? { apiKey } : {}),
      ...(clearApiKey ? { clearApiKey: true } : {}),
    };
    if (!isProviderMetadata(data) || !isApiKey(apiKey) || (clearApiKey && apiKey)) {
      formError.setMessage('请检查供应商 ID、地址、模型或密钥格式。');
      return;
    }
    clearFormError();
    clearSecret();
    void mutate(
      save,
      () => bridge.call('subagents:saveProvider', data),
      '无法保存供应商。',
      (provider) => {
        const index = providers.findIndex((entry) => entry.id === provider.id);
        const next = [...providers];
        if (index < 0) next.push(provider);
        else next[index] = provider;
        closeEditor();
        renderProviders(next);
      },
      (message) => {
        if (!form.hidden) formError.setMessage(message);
      },
    );
  }

  renderTargets();

  return {
    target,
    targetError: targetError.element,
    setTargetError,
    cliCard,
    providerCard,
    clearSecret,
    load() {
      if (loaded) return;
      loaded = true;
      loadProviders();
      refreshStatus();
    },
  };
}
