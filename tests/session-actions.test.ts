import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererState } from '../src/injected/index.ts';
import {
  findUserStepAnchors,
  forkConversationUrl,
  getUserStepIndex,
} from '../src/injected/selectors.ts';
import { createSessionActions } from '../src/injected/session-actions.ts';
import { createTelemetryUi } from '../src/injected/telemetry-ui.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { BINDING, decodeRequest, type RpcRequest } from '../src/shared/protocol.ts';
import { EMPTY_QUOTA } from '../src/shared/telemetry.ts';
import { until } from './helpers.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const source = 'source-123';
const forkId = 'fork-456';
const payload = {
  text: 'Original message',
  items: [
    { chunk: { case: 'text', value: 'Original message' } },
    { type: 'file', uri: 'file:///test.txt' },
  ],
  media: [{ mimeType: 'image/png', data: 'image' }],
  commentOverrides: [{ id: 'comment' }],
};

function fixture(t: TestContext) {
  const dom = rendererDom();
  const { doc, document, window } = dom;
  window.history.replaceState(null, '', `/c/${source}?tab=chat`);
  function element(tag: string, testId: string) {
    const node = doc.createElement(tag);
    node.setAttribute('data-testid', testId);
    return node;
  }
  const view = element('div', 'conversation-view');
  const response = element('div', 'agent-response');
  response.setAttribute('data-step-index', '7');
  const nativeAction = element('button', 'native-response-action');
  const footer = doc.createElement('div');
  footer.setAttribute('data-aether-ui', 'turn-metrics');
  response.append(nativeAction, footer);
  const user = element('div', 'user-input-step');
  const bubble = element('div', 'user-message');
  const content = element('div', 'user-message-content');
  content.textContent = payload.text;
  const actions = element('div', 'user-message-actions');
  actions.append(element('button', 'revert-button'));
  bubble.append(content, actions);
  user.append(bubble);
  user.setAttribute('data-step-index', '2');
  Object.assign(content, { __reactFiber$test: { memoizedProps: { message: payload } } });
  const composer = element('div', 'agent-input-box');
  view.append(user, response, composer);
  doc.body.append(view);

  const calls: { name: string; args: unknown[] }[] = [];
  const log = (name: string, ...args: unknown[]) => calls.push({ name, args });
  const conversationService = {
    forkConversation(
      ...args: unknown[]
    ): { newCascadeId: string; newProjectId: string } | Promise<never> {
      assert.equal(this, conversationService);
      log('fork', ...args);
      return { newCascadeId: forkId, newProjectId: 'project-1' };
    },
    startCascade(...args: unknown[]) {
      log('start', ...args);
    },
    deleteCascadeTrajectory(...args: unknown[]) {
      log('delete', ...args);
    },
    renameConversation(...args: unknown[]) {
      log('rename', ...args);
    },
  };
  const stepHandler = {
    revertToIndex(...args: unknown[]) {
      assert.equal(this, stepHandler);
      log('revert', ...args);
    },
  };
  const props = {
    conversationService,
    stepHandler,
    conversationTitle: 'Original title',
    sendMessage(...args: unknown[]) {
      log('send', ...args);
    },
    navigateToConversation: ((...args: unknown[]) => log('navigate', ...args)) as
      ((...args: unknown[]) => void) | undefined,
  };
  Object.assign(composer, { __reactFiber$test: { return: { memoizedProps: { value: props } } } });
  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](json) {
      const request = decodeRequest(json);
      assert.ok(request);
      requests.push(request);
    },
  });
  const session = createSessionActions(document);
  function state(branchSession = true, messageEdit = true): RendererState {
    return {
      config: {
        ...DEFAULT_CONFIG,
        workflow: { ...DEFAULT_CONFIG.workflow, branchSession, messageEdit },
      },
      assets: {},
    };
  }
  session.mount(state(), {
    document,
    bridge,
    listFonts: async () => [],
    refreshAssets: async () => {},
    refreshQuota: async () => EMPTY_QUOTA,
  });
  t.after(() => {
    session.unmount();
    bridge.dispose();
  });
  function ui(marker: string) {
    return doc.querySelector(`[data-aether-ui="${marker}"]`);
  }
  function click(marker: string, text?: string) {
    const node = ui(marker);
    const control = text
      ? node?.querySelectorAll('button').find((button) => button.innerText === text)
      : node;
    assert.ok(control, `${marker} ${text ?? ''}`);
    control.click();
    return control;
  }
  function area() {
    const input = ui('edit-inline')?.querySelector('textarea');
    assert.ok(input);
    return input;
  }
  function key(key: string, modifiers: Partial<KeyboardEvent> = {}) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...modifiers });
    area().dispatchEvent(event);
    return event;
  }

  return {
    ...dom,
    session,
    bridge,
    state,
    element,
    view,
    user,
    bubble,
    content,
    response,
    composer,
    nativeAction,
    footer,
    props,
    conversationService,
    stepHandler,
    calls,
    log,
    requests,
    ui,
    click,
    area,
    key,
  };
}

test('injects a distinct branch action alongside native actions and telemetry and forks once', async (t) => {
  const f = fixture(t);
  assert.equal(f.ui('branch-action')?.innerText, '分支会话');
  assert.equal(f.ui('branch-action')?.parentElement, f.response);
  assert.equal(f.nativeAction.parentElement, f.response);
  assert.equal(f.footer.parentElement, f.response);
  f.click('branch-action');
  f.click('branch-action');
  await until(() => f.calls.some(({ name }) => name === 'navigate'));
  assert.deepEqual(f.calls, [
    {
      name: 'fork',
      args: [{ sourceCascadeId: source, forkAtStepIndex: 7, targetForkWorkspace: 1 }],
    },
    { name: 'rename', args: [forkId, 'Original title (分支)'] },
    { name: 'navigate', args: [forkId, 'project-1'] },
  ]);
});

test('shows the fork loading state and disables other actions until a failed request settles', async (t) => {
  const f = fixture(t);
  let rejectFork: (error: Error) => void = () => {};
  const pending = new Promise<never>((_resolve, reject) => {
    rejectFork = reject;
  });
  f.conversationService.forkConversation = (...args) => {
    f.log('fork', ...args);
    return pending;
  };
  const branch = f.click('branch-action');
  assert.equal(branch.getAttribute('data-variant'), 'ghost');
  assert.equal(branch.getAttribute('data-loading'), 'true');
  assert.equal(branch.getAttribute('aria-busy'), 'true');
  assert.equal(branch.disabled, false);
  assert.equal(branch.querySelector('.aether-spinner')?.hidden, false);
  assert.equal(f.ui('edit-action')?.disabled, true);
  f.click('branch-action');
  await until(() => f.calls.length > 0);
  rejectFork(new Error('fork unavailable'));
  await until(() => !!f.ui('session-toast'));
  assert.equal(f.calls.length, 1);
  assert.equal(branch.getAttribute('data-loading'), null);
  assert.equal(branch.getAttribute('aria-disabled'), null);
  assert.equal(branch.querySelector('.aether-spinner')?.hidden, true);
  assert.equal(f.ui('edit-action')?.disabled, false);
});

test('shares one UI kit stylesheet with telemetry through either module lifecycle', (t) => {
  const f = fixture(t);
  const telemetry = createTelemetryUi(f.document);
  const shared = () => f.doc.querySelectorAll('style[data-aether-ui="ui-kit-style"]');
  const initial = shared()[0];
  assert.match(initial?.textContent ?? '', /aether-button/);
  telemetry.mount(f.state(), {
    document: f.document,
    bridge: f.bridge,
    listFonts: async () => [],
    refreshAssets: async () => {},
    refreshQuota: async () => EMPTY_QUOTA,
  });
  t.after(telemetry.unmount);
  assert.deepEqual(shared(), [initial]);
  f.session.update(f.state(false, false));
  assert.deepEqual(shared(), [initial]);
  f.session.update(f.state());
  telemetry.unmount();
  assert.deepEqual(shared(), [initial]);
  f.session.unmount();
  assert.equal(shared().length, 0);
});

test('promotes subagent conversations through a side question, cleans up, and preserves an existing suffix', async (t) => {
  const f = fixture(t);
  f.props.conversationTitle = 'Original title (分支)';
  f.conversationService.forkConversation = (...args) => {
    f.log('fork', ...args);
    if (f.calls.length === 1) throw new Error('Cannot fork because it invoked subagents');
    return { newCascadeId: forkId, newProjectId: 'project-1' };
  };
  f.conversationService.deleteCascadeTrajectory = (...args) => {
    f.log('delete', ...args);
    throw new Error('cleanup failed');
  };
  const result = await f.session.forkSession(source, 7);
  const sqId = (f.calls[1]?.args[0] as { cascadeId: string }).cascadeId;
  assert.match(sqId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(f.calls.slice(1), [
    {
      name: 'start',
      args: [
        {
          cascadeId: sqId,
          trajectoryType: 22,
          source: 1,
          baseTrajectoryIdentifier: { identifier: { case: 'cascadeId', value: source } },
        },
      ],
    },
    { name: 'fork', args: [{ sourceCascadeId: sqId, forkAtStepIndex: 7, targetForkWorkspace: 1 }] },
    { name: 'delete', args: [sqId] },
    { name: 'rename', args: [forkId, 'Original title (分支)'] },
    { name: 'navigate', args: [forkId, 'project-1'] },
  ]);
  assert.deepEqual(result, {
    conversationId: forkId,
    projectId: 'project-1',
    title: 'Original title (分支)',
    forkedAtStepIndex: 7,
    promotedViaSideQuestion: true,
  });
});

test('cleans up the side question if its fork fails; rename errors permit history navigation', async (t) => {
  const f = fixture(t);
  const original = f.conversationService.forkConversation;
  f.conversationService.forkConversation = (...args) => {
    f.log('fork', ...args);
    throw new Error(f.calls.length === 1 ? 'invoked subagents' : 'side question fork failed');
  };
  await assert.rejects(f.session.forkSession(source, 7), /side question fork failed/);
  assert.deepEqual(
    f.calls.map(({ name }) => name),
    ['fork', 'start', 'fork', 'delete'],
  );
  assert.equal(f.calls[3]?.args[0], (f.calls[1]?.args[0] as { cascadeId: string }).cascadeId);

  f.conversationService.forkConversation = original;
  f.conversationService.renameConversation = () => {
    throw new Error('rename failed');
  };
  f.props.navigateToConversation = undefined;
  let popstates = 0;
  f.window.addEventListener('popstate', () => popstates++);
  const fork = await f.session.forkSession(source, 7);
  assert.equal(fork.title, null);
  const location: unknown = Reflect.get(f.window, 'location');
  assert.ok(location instanceof URL);
  assert.equal(location.pathname, `/c/${forkId}`);
  assert.equal(location.search, '?tab=chat&project=project-1');
  assert.equal(popstates, 1);
});

test('uses branch:resolveStep when DOM, Fiber, and telemetry have no step for the response', async (t) => {
  const f = fixture(t);
  f.response.removeAttribute('data-step-index');
  f.click('branch-action');
  const request = f.requests[0];
  assert.ok(request);
  assert.equal(request.method, 'branch:resolveStep');
  assert.deepEqual(request.params, { conversationId: source, turnNumber: 1 });
  f.bridge.handleDownstream({
    id: request.id,
    ok: true,
    result: {
      conversationId: source,
      totalTurns: 1,
      turnNumber: 1,
      stepIndex: 11,
      turns: [{ turnNumber: 1, stepIndex: 11 }],
    },
  });
  await until(() => f.calls.some(({ name }) => name === 'navigate'));
  assert.deepEqual(f.calls[0]?.args, [
    { sourceCascadeId: source, forkAtStepIndex: 11, targetForkWorkspace: 1 },
  ]);
});

for (const [label, sourceIndex, useSliceLength] of [
  ['number metadata', 1299, false],
  ['bigint metadata', 1301n, false],
  ['trajectoryLength', undefined, false],
  ['trajectorySlice.totalStepsLength', undefined, true],
] as const) {
  test(`forks a truncated Antigravity 2.35.1 response using ${label}`, async (t) => {
    const f = fixture(t);
    f.response.removeAttribute('data-step-index');
    for (let index = 0; index < 3; index++) {
      f.view.insertBefore(f.element('div', 'agent-response'), f.response);
    }
    const step = {
      metadata:
        sourceIndex === undefined ? {} : { sourceTrajectoryStepInfo: { stepIndex: sourceIndex } },
    };
    const trajectorySteps = Array.from({ length: 89 }, (_, index) => (index === 23 ? step : {}));
    const lengthProps = useSliceLength
      ? { trajectorySlice: { totalStepsLength: 1315 } }
      : { trajectoryLength: 1315 };
    let ancestor: object = {
      memoizedProps: {
        container: { steps: typeof sourceIndex === 'number' ? [step, {}] : [step] },
      },
      return: { memoizedProps: { trajectorySteps }, return: { memoizedProps: lengthProps } },
    };
    for (let depth = 0; depth < 17; depth++) ancestor = { return: ancestor };
    Object.assign(f.response, { __reactFiber$test: { stateNode: f.response, return: ancestor } });
    f.session.update(f.state());
    assert.equal(f.doc.querySelectorAll('[data-aether-ui="branch-action"]').length, 4);
    const branch = f.response.querySelector('[data-aether-ui="branch-action"]');
    assert.ok(branch);
    branch.click();
    assert.deepEqual(f.requests, []);
    await until(() => f.calls.some(({ name }) => name === 'navigate'));
    assert.deepEqual(f.calls[0], {
      name: 'fork',
      args: [
        {
          sourceCascadeId: source,
          forkAtStepIndex: sourceIndex === undefined ? 1249 : Number(sourceIndex),
          targetForkWorkspace: 1,
        },
      ],
    });
  });
}

test('renames with the host annotation signature and navigates with TanStack Router', async (t) => {
  const f = fixture(t);
  f.props.navigateToConversation = undefined;
  Object.assign(f.conversationService, {
    renameConversation: undefined,
    updateConversationAnnotations(ids: unknown, annotations: unknown, merge: unknown) {
      assert.equal(this, f.conversationService);
      f.log('annotations', ids, annotations, merge);
    },
  });
  let failNavigation = false;
  const router = {
    routeTree: {},
    async navigate(options: unknown) {
      assert.equal(this, router);
      f.log('router', options);
      if (failNavigation) throw new Error('router failure');
    },
  };
  Object.assign(f.composer, {
    __reactFiber$test: {
      memoizedProps: { value: f.props },
      return: { memoizedProps: { value: router } },
    },
  });
  await f.session.forkSession(source, 7);
  assert.deepEqual(f.calls.slice(1), [
    { name: 'annotations', args: [[forkId], { title: 'Original title (分支)' }, true] },
    {
      name: 'router',
      args: [
        {
          to: '/c/$conversationId',
          params: { conversationId: forkId },
          search: { project: 'project-1' },
        },
      ],
    },
  ]);

  f.window.history.replaceState(null, '', `/c/${source}?project=old&tab=chat`);
  let popstates = 0;
  f.window.addEventListener('popstate', () => popstates++);
  failNavigation = true;
  await f.session.forkSession(source, 7);
  assert.equal(f.document.defaultView?.location.pathname, `/c/${forkId}`);
  assert.equal(f.document.defaultView?.location.search, '?project=project-1&tab=chat');
  assert.equal(popstates, 1);
});

test('preserves single-object annotation services and omits router search without a project', async (t) => {
  const f = fixture(t);
  f.props.navigateToConversation = undefined;
  Object.assign(f.conversationService, {
    forkConversation: () => ({ newCascadeId: forkId }),
    renameConversation: undefined,
    updateConversationAnnotations(request: unknown) {
      f.log('annotations', request);
    },
  });
  Object.assign(f.composer, {
    __reactFiber$test: {
      memoizedProps: { value: f.props },
      return: {
        memoizedProps: {
          value: { matchRoutes() {}, navigate: (options: unknown) => f.log('router', options) },
        },
      },
    },
  });
  await f.session.forkSession(source, 7);
  assert.deepEqual(f.calls, [
    {
      name: 'annotations',
      args: [
        {
          cascadeId: forkId,
          annotations: { title: 'Original title (分支)' },
          mergeAnnotations: true,
        },
      ],
    },
    { name: 'router', args: [{ to: '/c/$conversationId', params: { conversationId: forkId } }] },
  ]);
});

test('updates project on /c/ URLs and other URLs with a project query', () => {
  for (const [path, project, expected] of [
    [`/c/${source}?tab=chat`, 'new', `/c/${forkId}?tab=chat&project=new`],
    [`/conversation/${source}?project=old`, 'new', `/conversation/${forkId}?project=new`],
    [`/conversation/${source}?tab=chat`, 'new', `/conversation/${forkId}?tab=chat`],
    [`/c/${source}?project=old`, '', `/c/${forkId}?project=old`],
    [`/c/${source}?project=old`, undefined, `/c/${forkId}?project=old`],
  ] as const) {
    const url = forkConversationUrl(`https://example.test${path}`, forkId, project);
    assert.equal(`${url.pathname}${url.search}`, expected);
  }
});

test('edits a nested Antigravity 2.35.1 user step and resends media and structured comments', async (t) => {
  const f = fixture(t);
  const outer = f.element('div', 'user-message');
  f.view.insertBefore(outer, f.user);
  outer.append(f.user);
  f.user.removeAttribute('data-step-index');
  f.bubble.setAttribute('data-testid', 'user-message-bubble');
  f.content.textContent = 'Rendered message';
  const commentOverrides = {
    artifactComments: [{ id: 'artifact' }],
    fileDiffComments: [{ id: 'diff' }],
    fileComments: [{ id: 'file' }],
  };
  const step = {
    $typeName: 'exa.cortex_pb.CortexStepUserInput',
    items: payload.items,
    userResponse: 'Original response from Fiber',
    media: payload.media,
    ...commentOverrides,
  };
  const outerFiber = { stateNode: outer };
  const userFiber = {
    stateNode: f.user,
    return: {
      memoizedProps: { cascadeId: source, step },
      return: { memoizedProps: { userStep: step, userStepIndex: 1247 }, return: outerFiber },
    },
  };
  Object.assign(outer, { __reactFiber$test: outerFiber });
  Object.assign(f.user, { __reactFiber$test: userFiber });
  Object.assign(f.content, {
    __reactFiber$test: { stateNode: f.content, return: { stateNode: f.bubble, return: userFiber } },
  });
  f.session.update(f.state());
  assert.deepEqual(findUserStepAnchors(f.document), [f.user]);
  const outerAnchor = f.document.querySelector('[data-testid="user-message"]');
  assert.ok(outerAnchor);
  assert.equal(getUserStepIndex(outerAnchor), 1247);
  const contentAnchor = f.document.querySelector('[data-testid="user-message-content"]');
  assert.ok(contentAnchor);
  assert.equal(getUserStepIndex(contentAnchor), 1247);
  assert.equal(f.doc.querySelectorAll('[data-aether-ui="edit-action"]').length, 1);
  f.click('edit-action');
  assert.equal(f.area().value, step.userResponse);
  f.area().value = 'Edited response';
  f.click('edit-inline', '重发');
  await until(() => f.ui('edit-inline') === null);
  assert.deepEqual(f.calls, [
    { name: 'revert', args: [source, 1246, { conversationOnly: true }] },
    {
      name: 'send',
      args: [
        {
          type: 1,
          cascadeId: source,
          items: [{ chunk: { case: 'text', value: 'Edited response' } }, payload.items[1]],
          media: payload.media,
          resend: 'edit',
          commentOverrides,
        },
      ],
    },
  ]);
});

test('edits in place, restores the original node on cancel, then reverts conversation only and resends attachments', async (t) => {
  const f = fixture(t);
  const original = f.content.parentElement;
  f.click('edit-action');
  assert.equal(f.ui('edit-inline')?.parentElement, original);
  assert.equal(f.content.hidden, true);
  assert.equal(f.content.getAttribute('data-aether-edit-hidden'), '');
  assert.equal(f.area().value, payload.text);
  assert.equal(
    f.ui('edit-inline')?.querySelector('small')?.textContent,
    '仅撤回该条及后续对话，不改动磁盘文件',
  );
  assert.equal(f.key('Escape').defaultPrevented, true);
  assert.equal(f.content.hidden, false);
  assert.equal(f.content.getAttribute('data-aether-edit-hidden'), null);
  assert.equal(f.content.parentElement, original);
  assert.equal(f.ui('edit-inline'), null);
  f.click('edit-action');
  f.area().value = 'Edited\nmessage';
  assert.equal(f.key('Enter', { metaKey: true }).defaultPrevented, true);
  await until(() => f.ui('edit-inline') === null);
  assert.deepEqual(f.calls, [
    { name: 'revert', args: [source, 1, { conversationOnly: true }] },
    {
      name: 'send',
      args: [
        {
          type: 1,
          cascadeId: source,
          items: [{ chunk: { case: 'text', value: 'Edited\nmessage' } }, payload.items[1]],
          media: payload.media,
          resend: 'edit',
          commentOverrides: payload.commentOverrides,
        },
      ],
    },
  ]);
  assert.equal(f.content.hidden, false);
});

test('shows the resend loading state and restores the form when revert fails', async (t) => {
  const f = fixture(t);
  let rejectRevert: (error: Error) => void = () => {};
  const pending = new Promise<void>((_resolve, reject) => {
    rejectRevert = reject;
  });
  f.stepHandler.revertToIndex = (...args) => {
    f.log('revert', ...args);
    return pending;
  };
  f.click('edit-action');
  const field = f.area() as unknown as HTMLTextAreaElement;
  assert.equal(field.className, 'aether-input');
  const submit = f.click('edit-inline', '重发');
  assert.equal(submit.getAttribute('data-variant'), 'primary');
  assert.equal(submit.getAttribute('aria-busy'), 'true');
  assert.equal(submit.querySelector('.aether-spinner')?.hidden, false);
  assert.equal(f.ui('branch-action')?.disabled, true);
  assert.equal(field.readOnly, true);
  assert.equal(f.click('edit-inline', '取消').disabled, true);
  f.key('Escape');
  f.key('Enter', { metaKey: true });
  assert.ok(f.ui('edit-inline'));

  rejectRevert(new Error('revert unavailable'));
  await until(() => !!f.ui('session-toast'));
  assert.deepEqual(
    f.calls.map(({ name }) => name),
    ['revert'],
  );
  assert.equal(submit.getAttribute('aria-busy'), null);
  assert.equal(submit.querySelector('.aether-spinner')?.hidden, true);
  assert.equal(field.readOnly, false);
  assert.equal(f.ui('branch-action')?.disabled, false);
  f.click('edit-inline', '取消');
  assert.equal(f.ui('edit-inline'), null);
});

test('blocks opening and submitting edits while streaming or running tools, and rejects blank text alone', (t) => {
  const f = fixture(t);
  const spinner = f.element('span', 'status-loading-spinner');
  f.view.append(spinner);
  f.click('edit-action');
  assert.equal(f.ui('edit-inline'), null);
  assert.match(f.ui('session-toast')?.textContent ?? '', /运行工具/);
  spinner.remove();
  Object.assign(f.content, { __reactFiber$test: undefined });
  f.click('edit-action');
  f.area().value = '   ';
  f.key('Enter', { ctrlKey: true });
  assert.match(f.ui('session-toast')?.textContent ?? '', /请输入消息/);
  const cancel = f.element('button', 'input-cancel-button');
  f.composer.append(cancel);
  f.area().value = 'edited';
  f.key('Enter', { ctrlKey: true });
  assert.match(f.ui('session-toast')?.textContent ?? '', /运行工具/);
  assert.equal(f.calls.length, 0);
});

test('retains failed resend with attachments, restores above the composer, and retries without a second revert', async (t) => {
  const f = fixture(t);
  f.stepHandler.revertToIndex = (...args) => {
    f.log('revert', ...args);
    f.user.remove();
  };
  f.props.sendMessage = (...args) => {
    f.log('send', ...args);
    if (f.calls.length === 2) throw new Error('delivery failed');
  };
  f.click('edit-action');
  f.area().value = 'Recovered text';
  f.key('Enter', { ctrlKey: true });
  await until(() => f.ui('edit-draft-banner') !== null);
  assert.equal(f.content.hidden, false);
  assert.equal(f.ui('edit-draft-banner')?.nextSibling, f.composer);
  assert.equal(
    f.click('edit-draft-banner', '恢复未发送的修改').getAttribute('data-variant'),
    'secondary',
  );
  assert.equal(f.area().value, 'Recovered text');
  f.key('Escape');
  await until(() => f.ui('edit-draft-banner') !== null);
  f.click('edit-draft-banner', '恢复未发送的修改');
  f.key('Enter', { metaKey: true });
  await until(() => f.ui('edit-inline') === null);
  assert.deepEqual(
    f.calls.map(({ name }) => name),
    ['revert', 'send', 'send'],
  );
  assert.deepEqual(f.calls[1]?.args, f.calls[2]?.args);
  assert.equal(f.ui('edit-draft-banner'), null);
});

test('discarding a draft or disabling editing clears the recovery banner and its listeners', async (t) => {
  const f = fixture(t);
  f.props.sendMessage = () => {
    throw new Error('delivery failed');
  };
  f.click('edit-action');
  f.key('Enter', { metaKey: true });
  await until(() => !!f.ui('edit-draft-banner'));
  assert.equal(f.click('edit-draft-banner', '丢弃').getAttribute('data-variant'), 'danger');
  assert.equal(f.ui('edit-draft-banner'), null);
  f.click('edit-action');
  f.key('Enter', { metaKey: true });
  await until(() => !!f.ui('edit-draft-banner'));
  const restore = f.ui('edit-draft-banner')?.querySelector('button');
  f.session.update(f.state(true, false));
  f.session.update(f.state(true, true));
  assert.equal(f.ui('edit-draft-banner'), null);
  restore?.click();
  assert.equal(f.ui('edit-inline'), null);
});

test('ignores mutations on its own DOM, coalesces host mutations, and drains records after sync', (t) => {
  const f = fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const observer = f.observers[0];
  assert.ok(observer);
  const takeRecords = t.mock.method(observer, 'takeRecords');
  const own = f.ui('branch-action');
  assert.ok(own);
  f.mutation({ type: 'attributes', target: own, attributeName: 'data-testid' });
  f.mutation({ type: 'childList', target: f.response, addedNodes: [own] });
  f.deliver();
  assert.equal(takeRecords.mock.callCount(), 1);
  t.mock.timers.tick(30);
  assert.equal(takeRecords.mock.callCount(), 1);

  const added = f.element('article', 'agent-response');
  f.view.append(added);
  f.mutation({ type: 'childList', target: f.view, addedNodes: [added] });
  f.mutation({ type: 'attributes', target: f.response, attributeName: 'data-step-index' });
  f.deliver();
  t.mock.timers.tick(30);
  assert.equal(takeRecords.mock.callCount(), 3);
  assert.ok(added.querySelector('[data-aether-ui="branch-action"]'));
});

test('feature toggles and unmount restore hidden state, disconnect the observer, and remove listeners', async (t) => {
  const f = fixture(t);
  const oldBranch = f.ui('branch-action');
  const oldEdit = f.click('edit-action');
  const oldField = f.area();
  assert.equal(f.content.hidden, true);
  f.session.update(f.state(true, false));
  assert.equal(f.content.hidden, false);
  assert.equal(f.ui('edit-action'), null);
  assert.equal(f.ui('edit-inline'), null);
  assert.ok(f.ui('branch-action'));
  oldEdit.click();
  const staleKey = Object.assign(new Event('keydown', { cancelable: true }), {
    key: 'Enter',
    metaKey: true,
  });
  oldField.dispatchEvent(staleKey);
  assert.equal(staleKey.defaultPrevented, false);
  f.session.update(f.state(false, false));
  assert.equal(f.ui('branch-action'), null);
  assert.equal(f.ui('session-actions-style'), null);
  assert.ok(f.observers.every((observer) => !observer.active));
  oldBranch?.click();
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.session.forkSession(source, 7), /已关闭/);

  f.session.update(f.state(false, true));
  f.content.hidden = true;
  f.click('edit-action');
  f.session.unmount();
  assert.equal(f.content.hidden, true);
  assert.equal(f.content.parentElement, f.bubble);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), [f.footer]);
});
