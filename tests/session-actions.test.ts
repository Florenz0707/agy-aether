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

function fixture(t: TestContext, { toolbar: hasToolbar = true, platform = 'MacIntel' } = {}) {
  const dom = rendererDom({ platform });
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
  const toolbar = element('div', 'response-actions');
  const copy = element('button', 'native-copy');
  copy.setAttribute('aria-label', '复制');
  const like = element('button', 'thumbs-up');
  like.setAttribute('title', '喜欢');
  const dislike = element('button', 'native-dislike');
  dislike.setAttribute('title', '不喜欢');
  toolbar.append(copy, like, dislike);
  const replyFooter = doc.createElement('div');
  const footer = doc.createElement('div');
  footer.setAttribute('data-aether-ui', 'turn-metrics');
  if (hasToolbar) replyFooter.append(toolbar);
  replyFooter.append(footer);
  response.append(replyFooter);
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
    getModuleHealth: () => [],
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
  function toast() {
    return ui('toast-stack')?.querySelector('.aether-toast');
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
    toolbar,
    copy,
    like,
    dislike,
    replyFooter,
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
    toast,
    key,
  };
}

test('appends one icon-only branch button after the native feedback buttons and forks once', async (t) => {
  const f = fixture(t);
  const branch = f.ui('branch-action');
  assert.ok(branch);
  assert.equal(branch.tag, 'button');
  assert.equal(branch.innerText, '');
  assert.equal(branch.getAttribute('aria-label'), '分支会话');
  assert.equal(branch.getAttribute('data-variant'), 'ghost');
  assert.equal(branch.getAttribute('data-size'), 'icon');
  assert.equal(branch.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
  assert.equal(branch.querySelectorAll('circle').length, 3);
  assert.ok(branch.querySelector('svg')?.querySelector('path'));
  assert.deepEqual(f.toolbar.children, [f.copy, f.like, f.dislike, branch]);
  assert.deepEqual(f.replyFooter.children, [f.toolbar, f.footer]);
  assert.deepEqual(f.response.children, [f.replyFooter]);
  f.click('branch-action');
  f.click('branch-action');
  await until(() => f.toast()?.getAttribute('data-tone') === 'success');
  assert.match(f.toast()?.innerText ?? '', /已创建分支会话/);
  assert.equal(branch.getAttribute('data-loading'), null);
  assert.deepEqual(f.calls, [
    {
      name: 'fork',
      args: [{ sourceCascadeId: source, forkAtStepIndex: 7, targetForkWorkspace: 1 }],
    },
    { name: 'rename', args: [forkId, 'Original title (分支)'] },
    { name: 'navigate', args: [forkId, 'project-1'] },
  ]);
});

test('falls back inline and moves into a late host toolbar without touching code copy controls', (t) => {
  const f = fixture(t, { toolbar: false });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const branch = f.ui('branch-action');
  assert.ok(branch);
  assert.equal(branch.parentElement, f.response);
  const code = f.element('div', 'code-block');
  code.append(f.element('button', 'copy'));
  f.response.insertBefore(code, f.replyFooter);
  f.mutation({ type: 'childList', target: f.response, addedNodes: [code] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(branch.parentElement, f.response);

  const bar = f.doc.createElement('div');
  const copy = f.element('button', 'copy');
  const good = f.element('button', 'good-response');
  const bad = f.element('button', 'native-feedback');
  bar.append(copy, good, bad);
  const items = bar.children.slice();
  f.replyFooter.insertBefore(bar, f.footer);
  f.mutation({ type: 'childList', target: f.replyFooter, addedNodes: [bar] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(f.ui('branch-action'), branch);
  assert.deepEqual(bar.children, [...items, branch]);

  bar.remove();
  f.mutation({ type: 'childList', target: f.replyFooter, removedNodes: [bar] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(branch.parentElement, f.response);

  const replacement = f.element('div', 'message-actions');
  const wrapper = f.doc.createElement('span');
  wrapper.append(bad);
  replacement.append(wrapper);
  f.replyFooter.prepend(f.element('button', 'copy'));
  f.replyFooter.prepend(replacement);
  bad.setAttribute('aria-label', 'Bad response');
  f.mutation({ type: 'attributes', target: bad, attributeName: 'aria-label' });
  f.deliver();
  t.mock.timers.tick(25);
  assert.deepEqual(replacement.children, [wrapper, branch]);
});

test('places the branch after native feedback wrappers in a late sibling row', (t) => {
  const f = fixture(t, { toolbar: false });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const branch = f.ui('branch-action');
  assert.ok(branch);
  assert.equal(branch.parentElement, f.response);

  const column = f.doc.createElement('div');
  column.className = 'flex flex-col';
  const line = f.doc.createElement('div');
  line.className = 'flex';
  const buttons = ['copy', 'like', 'dislike'].map((name) =>
    f.element('button', 'action-' + name.length),
  );
  const [copy, like, dislike] = buttons;
  assert.ok(copy && like && dislike);
  const copyIcon = f.doc.createElement('svg');
  copyIcon.setAttribute('class', 'lucide lucide-check');
  copy.append(copyIcon);
  const tip = f.doc.createElement('span');
  tip.id = 'feedback-tooltip';
  tip.textContent = '好评';
  f.doc.body.append(tip);
  like.setAttribute('aria-describedby', tip.id);
  const badIcon = f.doc.createElement('svg');
  const title = f.doc.createElement('title');
  title.textContent = 'thumb_down';
  badIcon.append(title);
  dislike.append(badIcon);
  const wrappers = buttons.map((button) => {
    const wrapper = f.doc.createElement('span');
    wrapper.setAttribute('data-state', 'closed');
    wrapper.append(button);
    return wrapper;
  });
  const trailing = f.doc.createElement('span');
  line.append(...wrappers, trailing);
  column.append(line);
  const outside = f.doc.createElement('div');
  const outsider = f.element('button', 'copy-response');
  outside.append(outsider);
  f.view.append(outside);
  f.view.insertBefore(column, f.composer);
  f.mutation({ type: 'childList', target: f.view, addedNodes: [column, outside] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.deepEqual(line.children, [...wrappers, branch, trailing]);
  assert.deepEqual(column.children, [line]);
  assert.deepEqual(outside.children, [outsider]);

  column.remove();
  f.mutation({ type: 'childList', target: f.view, removedNodes: [column] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(branch.parentElement, f.response);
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
  await until(() => !!f.toast());
  assert.equal(f.toast()?.getAttribute('data-tone'), 'error');
  assert.match(f.toast()?.innerText ?? '', /fork unavailable/);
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
    getModuleHealth: () => [],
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
  f.click('edit-inline', '发送');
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
  const editingBubble = 'data-aether-editing-bubble';
  f.bubble.setAttribute('data-testid', 'user-message-bubble');
  const original = f.content.parentElement;
  const edit = f.click('edit-action');
  assert.equal(edit.getAttribute('data-variant'), 'ghost');
  assert.equal(edit.parentElement?.getAttribute('data-testid'), 'user-message-actions');
  assert.ok(edit.querySelector('svg'));
  const card = f.ui('edit-inline');
  assert.ok(card);
  assert.equal(card.parentElement, original);
  assert.equal(f.bubble.getAttribute(editingBubble), '');
  assert.equal(f.content.hidden, true);
  assert.equal(f.content.getAttribute('data-aether-edit-hidden'), '');
  const field = f.area();
  const error = card.querySelector('.aether-field-error');
  const controls = card.querySelector('.aether-edit-controls');
  assert.ok(error && controls);
  assert.deepEqual(card.children, [field, error, controls]);
  assert.equal(error.hidden, true);
  assert.equal(error.getAttribute('role'), 'alert');
  assert.equal(card.getAttribute('data-recovery'), null);
  assert.equal(field.value, payload.text);
  assert.equal(f.doc.activeElement, field);
  Object.assign(field, { scrollHeight: 132 });
  field.dispatchEvent(new Event('input'));
  assert.equal(field.style.height, '132px');
  Object.assign(field, { scrollHeight: 80 });
  field.dispatchEvent(new Event('input'));
  assert.equal(field.style.height, '80px');
  const buttons = controls.querySelectorAll('button');
  assert.deepEqual(
    buttons?.map((button) => [
      button.innerText,
      button.getAttribute('data-variant'),
      button.getAttribute('data-size'),
    ]),
    [
      ['取消', 'ghost', 'sm'],
      ['发送', 'ghost', 'sm'],
    ],
  );
  assert.equal(f.key('Escape', { isComposing: true }).defaultPrevented, false);
  assert.equal(f.key('Enter', { metaKey: true, isComposing: true }).defaultPrevented, false);
  assert.equal(f.ui('edit-inline'), card);
  assert.equal(f.calls.length, 0);
  assert.equal(f.key('Escape').defaultPrevented, true);
  assert.equal(f.content.hidden, false);
  assert.equal(f.content.getAttribute('data-aether-edit-hidden'), null);
  assert.equal(f.bubble.getAttribute(editingBubble), null);
  assert.equal(f.content.parentElement, original);
  assert.equal(f.ui('edit-inline'), null);
  f.bubble.setAttribute(editingBubble, 'previous');
  f.click('edit-action');
  assert.equal(f.bubble.getAttribute(editingBubble), '');
  f.area().value = 'Edited\nmessage';
  assert.equal(f.key('Enter', { metaKey: true }).defaultPrevented, true);
  await until(() => f.ui('edit-inline') === null);
  assert.equal(f.bubble.getAttribute(editingBubble), 'previous');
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
  assert.equal(f.toast()?.getAttribute('data-tone'), 'success');
  assert.match(f.toast()?.innerText ?? '', /已重发消息/);
});

test('editing styles expand nested host wrappers within max width and neutralize Tailwind v4 textarea states', (t) => {
  const f = fixture(t);
  const marker = 'data-aether-editing-bubble';
  const frame = f.doc.createElement('div');
  const inner = f.doc.createElement('div');
  f.bubble.setAttribute('data-testid', 'user-message-bubble');
  f.bubble.setAttribute(marker, 'prior value');
  f.user.insertBefore(frame, f.bubble);
  frame.append(f.bubble);
  f.bubble.insertBefore(inner, f.content);
  inner.append(f.content);
  f.click('edit-action');
  assert.equal(f.user.getAttribute(marker), null);
  assert.equal(frame.getAttribute(marker), '');
  assert.equal(f.bubble.getAttribute(marker), '');
  assert.equal(inner.getAttribute(marker), '');
  const css = f.ui('session-actions-style')?.textContent ?? '';
  assert.ok(css.includes('@layer theme {'));
  const bubbleRule = css.match(/\[data-aether-editing-bubble\]\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(bubbleRule, /inline-size: 100% !important/);
  assert.match(bubbleRule, /width: 100% !important/);
  assert.match(bubbleRule, /box-sizing: border-box !important/);
  assert.doesNotMatch(bubbleRule, /max-width|max-inline-size/);
  const textareaRule =
    css.match(
      /\[data-aether-ui="edit-inline"\] > textarea,\s*\[data-aether-ui="edit-inline"\] > textarea:is\(:hover, :focus, :focus-visible, :active\)\s*\{([^}]+)\}/,
    )?.[1] ?? '';
  for (const rule of [
    'border: 0',
    'outline: 0 none',
    'box-shadow: none',
    '--tw-ring-shadow: 0 0 #0000',
    '--tw-ring-offset-shadow: 0 0 #0000',
    '--tw-shadow: 0 0 #0000',
    'background: transparent',
    'border-radius: 0',
    'appearance: none',
    '-webkit-appearance: none',
    'margin: 0',
    'padding: 0',
    'font: inherit',
    'color: inherit',
  ]) {
    assert.ok(textareaRule.includes(`${rule} !important;`), rule);
  }
  f.session.unmount();
  assert.equal(frame.getAttribute(marker), null);
  assert.equal(f.bubble.getAttribute(marker), 'prior value');
  assert.equal(inner.getAttribute(marker), null);
  assert.equal(f.ui('edit-inline'), null);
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
  const submit = f.click('edit-inline', '发送');
  assert.equal(submit.getAttribute('data-variant'), 'ghost');
  assert.equal(submit.getAttribute('data-loading'), 'true');
  assert.equal(submit.getAttribute('aria-busy'), 'true');
  assert.equal(submit.querySelector('.aether-spinner')?.hidden, false);
  assert.equal(f.ui('branch-action')?.disabled, true);
  assert.equal(field.readOnly, true);
  assert.equal(f.click('edit-inline', '取消').disabled, true);
  f.key('Escape');
  f.key('Enter', { metaKey: true });
  assert.ok(f.ui('edit-inline'));

  rejectRevert(new Error('revert unavailable'));
  const error = f.ui('edit-inline')?.querySelector('.aether-field-error');
  assert.ok(error);
  await until(() => !error.hidden);
  assert.match(error.innerText, /revert unavailable/);
  assert.equal(f.toast() ?? null, null);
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
  const f = fixture(t, { platform: 'Win32' });
  const spinner = f.element('span', 'status-loading-spinner');
  f.view.append(spinner);
  f.click('edit-action');
  assert.equal(f.ui('edit-inline'), null);
  assert.equal(f.toast()?.getAttribute('data-tone'), 'warning');
  assert.match(f.toast()?.innerText ?? '', /运行工具/);
  spinner.remove();
  Object.assign(f.content, { __reactFiber$test: undefined });
  f.click('edit-action');
  const error = f.ui('edit-inline')?.querySelector('.aether-field-error');
  assert.ok(error);
  f.area().value = '   ';
  f.key('Enter', { ctrlKey: true });
  assert.match(error.innerText, /请输入消息/);
  assert.equal(f.area().getAttribute('aria-invalid'), 'true');
  const cancel = f.element('button', 'input-cancel-button');
  f.composer.append(cancel);
  f.area().value = 'edited';
  f.area().dispatchEvent(new Event('input'));
  assert.equal(error.hidden, true);
  assert.equal(f.area().getAttribute('aria-invalid'), null);
  f.key('Enter', { ctrlKey: true });
  assert.match(error.innerText, /运行工具/);
  cancel.remove();
  Object.assign(f.props, { sendMessage: undefined });
  f.key('Enter', { ctrlKey: true });
  assert.match(error.innerText, /未提供消息撤回或发送服务/);
  assert.equal(f.toast()?.getAttribute('data-tone'), 'warning');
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
  const banner = f.ui('edit-draft-banner');
  assert.equal(banner?.nextSibling, f.composer);
  assert.ok(banner);
  assert.equal(
    banner.querySelector('.aether-edit-draft-label')?.innerText,
    '已保留未发送的编辑草稿',
  );
  assert.match(banner.querySelector('.aether-field-error')?.innerText ?? '', /delivery failed/);
  assert.equal(f.toast() ?? null, null);
  assert.equal(f.click('edit-draft-banner', '恢复编辑').getAttribute('data-variant'), 'primary');
  assert.equal(f.area().value, 'Recovered text');
  assert.equal(f.ui('edit-inline')?.getAttribute('data-recovery'), '');
  assert.equal(f.ui('edit-inline')?.nextSibling, f.composer);
  f.key('Escape');
  await until(() => f.ui('edit-draft-banner') !== null);
  f.click('edit-draft-banner', '恢复编辑');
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
  assert.equal(f.click('edit-draft-banner', '丢弃').getAttribute('data-variant'), 'ghost');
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
  f.mutation({ type: 'childList', target: f.toolbar, addedNodes: [own] });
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

test('shows UI Kit tooltips above both icons and destroys their overlays and timers on teardown', (t) => {
  const f = fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const branch = f.ui('branch-action');
  const edit = f.ui('edit-action');
  assert.ok(branch);
  assert.ok(edit);
  const hover = (node: typeof branch) => {
    node.rect = { ...node.rect, top: 400, bottom: 428 };
    node.dispatchEvent(new Event('mouseenter'));
  };
  const tooltip = (node: typeof branch) => {
    const id = node.getAttribute('aria-describedby');
    return id ? f.doc.querySelector(`[id="${id}"]`) : null;
  };
  hover(branch);
  hover(edit);
  t.mock.timers.tick(350);
  assert.equal(tooltip(branch)?.innerText, '从此轮创建分支会话');
  assert.equal(tooltip(edit)?.innerText, '编辑并重发消息');
  assert.equal(tooltip(branch)?.getAttribute('data-side'), 'top');
  assert.equal(tooltip(edit)?.getAttribute('data-side'), 'top');

  const spinner = f.element('span', 'status-loading-spinner');
  f.view.append(spinner);
  edit.click();
  assert.ok(f.ui('toast-stack'));
  spinner.remove();
  f.session.update(f.state(true, false));
  assert.equal(edit.getAttribute('aria-describedby'), null);
  assert.equal(f.ui('toast-stack'), null);
  assert.ok(tooltip(branch));

  f.session.update(f.state());
  const currentEdit = f.click('edit-action');
  f.view.append(spinner);
  f.key('Enter', { metaKey: true });
  const inlineError = f.ui('edit-inline')?.querySelector('.aether-field-error');
  assert.equal(inlineError?.hidden, false);
  assert.match(inlineError?.innerText ?? '', /运行工具/);
  assert.equal(f.ui('toast-stack'), null);
  spinner.remove();
  assert.ok(f.ui('edit-inline'));
  hover(currentEdit);
  f.session.unmount();
  assert.equal(branch.getAttribute('aria-describedby'), null);
  hover(branch);
  hover(currentEdit);
  t.mock.timers.tick(4000);
  assert.equal(f.doc.querySelectorAll('[role="tooltip"]').length, 0);
  assert.deepEqual(f.doc.querySelectorAll('[data-aether-ui]'), [f.footer]);
  assert.equal(f.content.hidden, false);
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

test('removes the fallback for a native branch control and restores it when the control disappears', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  const original = f.ui('branch-action');
  assert.ok(original);
  const native = f.element('button', 'native-action');
  const icon = f.doc.createElement('svg');
  icon.setAttribute('data-lucide', 'git-branch');
  native.append(icon);
  f.toolbar.append(native);
  f.mutation({ type: 'childList', target: f.toolbar, addedNodes: [native] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(f.ui('branch-action'), null);
  assert.equal(native.parentElement, f.toolbar);

  icon.removeAttribute('data-lucide');
  native.setAttribute('data-tooltip', 'Fork conversation');
  f.mutation({ type: 'attributes', target: native, attributeName: 'data-tooltip' });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(f.ui('branch-action'), null);

  native.remove();
  f.mutation({ type: 'childList', target: f.toolbar, removedNodes: [native] });
  f.deliver();
  t.mock.timers.tick(25);
  assert.equal(f.ui('branch-action')?.parentElement, f.toolbar);
});

function setOriginalMessage(
  f: ReturnType<typeof fixture>,
  original: { items: unknown[]; text: string; media?: unknown[] },
) {
  Object.assign(f.content, { __reactFiber$test: { memoizedProps: { message: original } } });
  f.content.textContent = original.text;
}

test('shows placeholders and retains surviving Skill and Mention items when resending', async (t) => {
  const f = fixture(t);
  const skill = { chunk: { case: 'skill', value: { name: 'review', id: 'skill-id' } } };
  const workflow = { type: 'slash_command', slashCommand: { commandName: 'deploy' } };
  const mention = { type: 'mention', value: { name: 'alice' } };
  const attachment = payload.items[1];
  setOriginalMessage(f, {
    text: 'Original @alice',
    items: [
      { chunk: { case: 'text', value: 'Original @alice' } },
      skill,
      mention,
      workflow,
      attachment,
    ],
  });
  f.click('edit-action');
  assert.equal(f.area().value, '/review /deploy Original @alice');
  f.area().value = '/review Updated @alice';
  f.click('edit-inline', '发送');
  await until(() => f.calls.some(({ name }) => name === 'send'));
  assert.deepEqual(f.calls[1]?.args, [
    {
      type: 1,
      cascadeId: source,
      items: [{ chunk: { case: 'text', value: 'Updated' } }, skill, mention, attachment],
      media: [],
      resend: 'edit',
      commentOverrides: undefined,
    },
  ]);
});

test('uses the host parser for a new slash command and sends original attachments', async (t) => {
  const f = fixture(t);
  const skill = { chunk: { case: 'slashCommand', value: { name: 'review', invocationId: 'id' } } };
  Object.assign(f.props, {
    slashCommandService: {
      parseUserInputItems(text: string) {
        f.log('parse', text);
        return { items: [skill] };
      },
    },
  });
  f.click('edit-action');
  f.area().value = 'Please /review this /Users/a/b';
  f.click('edit-inline', '发送');
  await until(() => f.calls.some(({ name }) => name === 'send'));
  assert.deepEqual(
    f.calls.map(({ name }) => name),
    ['parse', 'revert', 'send'],
  );
  assert.deepEqual(f.calls[2]?.args, [
    {
      type: 1,
      cascadeId: source,
      items: [
        { chunk: { case: 'text', value: 'Please this /Users/a/b' } },
        payload.items[1],
        skill,
      ],
      media: payload.media,
      resend: 'edit',
      commentOverrides: payload.commentOverrides,
    },
  ]);
});

test('uses a registered host Skill constructor when the parser fails', async (t) => {
  const f = fixture(t);
  const skill = { skill: { name: 'review', prompt: 'Host registration' } };
  const registry = new Map([['review', { createItem: () => skill }]]);
  Object.assign(f.props, {
    skillRegistry: registry,
    parseSlashCommands() {
      throw new Error('Host parser unavailable');
    },
  });
  f.click('edit-action');
  f.area().value = '/review';
  f.click('edit-inline', '发送');
  await until(() => f.calls.some(({ name }) => name === 'send'));
  assert.deepEqual(f.calls[1]?.args, [
    {
      type: 1,
      cascadeId: source,
      items: [payload.items[1], skill],
      media: payload.media,
      resend: 'edit',
      commentOverrides: payload.commentOverrides,
    },
  ]);
});

for (const tag of ['textarea', 'div']) {
  test(`writes and submits a new command through a native ${tag} composer after revert resolves`, async (t) => {
    const f = fixture(t);
    setOriginalMessage(f, { items: ['Original'], text: 'Original' });
    const input = f.element(tag, 'message-input');
    if (tag === 'div') input.setAttribute('contenteditable', 'true');
    const value = () => (tag === 'textarea' ? input.value : input.textContent);
    const send = f.element('button', 'send-button');
    send.disabled = true;
    input.addEventListener('input', () => {
      f.log('input', value());
      send.disabled = false;
    });
    send.addEventListener('click', () => {
      f.log('submit', value());
      input.value = '';
      input.textContent = '';
    });
    let completeRevert: () => void = () => assert.fail('revert was not called');
    f.stepHandler.revertToIndex = (...args) => {
      f.log('revert', ...args);
      return new Promise<void>((resolve) => {
        completeRevert = () => {
          f.user.remove();
          f.composer.append(input, send);
          resolve();
        };
      });
    };
    f.click('edit-action');
    f.area().value = '/review new text';
    f.click('edit-inline', '发送');
    await until(() => f.calls.length === 1);
    assert.deepEqual(
      f.calls.map(({ name }) => name),
      ['revert'],
    );
    completeRevert();
    await until(
      () => f.calls.some(({ name }) => name === 'submit') || f.ui('edit-draft-banner') !== null,
    );
    assert.equal(f.ui('edit-draft-banner')?.innerText, undefined);
    assert.deepEqual(f.calls.slice(1), [
      { name: 'input', args: ['/review new text'] },
      { name: 'submit', args: ['/review new text'] },
    ]);
    assert.equal(f.ui('edit-draft-banner'), null);
  });
}

test('paths and URLs still take the direct resend path', async (t) => {
  const f = fixture(t);
  const parser = t.mock.fn(() => []);
  Object.assign(f.props, { parseSlashCommands: parser });
  const text = '/Users/a/b foo/bar https://a/b ./other /Users/report.md';
  f.click('edit-action');
  f.area().value = text;
  f.click('edit-inline', '发送');
  await until(() => f.calls.some(({ name }) => name === 'send'));
  assert.equal(parser.mock.callCount(), 0);
  assert.deepEqual(
    f.calls.map(({ name }) => name),
    ['revert', 'send'],
  );
});

test('keeps the recovery banner when the host composer already contains a draft', async (t) => {
  const f = fixture(t);
  setOriginalMessage(f, { items: ['Original'], text: 'Original' });
  const input = f.element('textarea', 'message-input');
  input.value = 'Unrelated draft';
  f.composer.append(input, f.element('button', 'send-button'));
  f.stepHandler.revertToIndex = (...args) => {
    f.log('revert', ...args);
    f.user.remove();
  };
  f.click('edit-action');
  f.area().value = '/review unsent';
  f.click('edit-inline', '发送');
  await until(() => f.ui('edit-draft-banner') !== null);
  assert.match(f.ui('edit-draft-banner')?.innerText ?? '', /宿主输入框已有草稿/);
  assert.equal(input.value, 'Unrelated draft');
  assert.deepEqual(
    f.calls.map(({ name }) => name),
    ['revert'],
  );
  f.click('edit-draft-banner', '恢复编辑');
  assert.equal(f.area().value, '/review unsent');
});
