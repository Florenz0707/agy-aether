import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { createBridge } from '../src/injected/bridge.ts';
import { allocateChangeBlocks, createGitBranchBar } from '../src/injected/git-branch-bar.ts';
import type { RendererState } from '../src/injected/index.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import {
  BINDING,
  decodeRequest,
  type GitBranchInfo,
  type GitStatusSnapshot,
  type RpcRequest,
} from '../src/shared/protocol.ts';
import { EMPTY_QUOTA } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

const status: GitStatusSnapshot = {
  repoRoot: '/work/repo',
  repoName: 'repo',
  branch: 'main',
  detached: false,
  commitShort: 'a1b2c3d',
  staged: 1,
  unstaged: 1,
  untracked: 1,
  dirtyCount: 3,
  added: 1,
  modified: 1,
  deleted: 1,
  ahead: 1,
  behind: 2,
};
const branches: GitBranchInfo[] = [
  {
    name: 'main',
    current: true,
    worktreePath: null,
    isOtherWorktree: false,
    added: 40,
    modified: 0,
    deleted: 0,
    dirtyCount: 40,
  },
  { name: 'feat/alpha', current: false, worktreePath: null, isOtherWorktree: false },
  {
    name: 'feat/beta',
    current: false,
    worktreePath: '/work/linked copy',
    isOtherWorktree: true,
    added: 12,
    modified: 0,
    deleted: 2,
    dirtyCount: 14,
  },
];

const statusSelector = '[data-aether-ui="git-branch-status"]';
const blockSelector = '[data-aether-ui="git-branch-block"]';
const tooltipSelector = '[role="tooltip"]';

function fixture(t: TestContext, workspacePath: string | null = '/work/repo') {
  const dom = rendererDom();
  const navigation = new EventTarget();
  Object.assign(dom.window, { navigation });
  const view = dom.doc.createElement('div');
  view.setAttribute('data-testid', 'conversation-view');
  view.setAttribute('data-conversation-id', 'chat-a');
  if (workspacePath) view.setAttribute('data-workspace-path', workspacePath);
  const toolbar = dom.doc.createElement('div');
  toolbar.setAttribute('data-testid', 'agent-input-toolbar');
  const input = dom.doc.createElement('div');
  input.setAttribute('data-testid', 'agent-input-box');
  const composer = dom.doc.createElement('div');
  composer.className = 'surface-composer';
  const card = dom.doc.createElement('div');
  card.className = 'surface-composer-card';
  card.append(toolbar);
  composer.append(card);
  input.append(composer);
  view.append(input);
  dom.doc.body.append(view);

  const requests: RpcRequest[] = [];
  const bridge = createBridge({
    crypto,
    [BINDING](payload) {
      const request = decodeRequest(payload);
      assert.ok(request);
      requests.push(request);
    },
  });
  const state: RendererState = { config: DEFAULT_CONFIG, assets: {} };
  const ui = createGitBranchBar(dom.document);
  ui.mount(state, {
    document: dom.document,
    bridge,
    listFonts: async () => [],
    refreshAssets: async () => {},
    getModuleHealth: () => [],
    refreshQuota: async () => EMPTY_QUOTA,
  });
  t.after(() => {
    ui.unmount();
    bridge.dispose();
  });

  const find = (name: string) =>
    dom.doc.querySelector('[data-aether-ui="git-branch-' + name + '"]');
  function reply(method: RpcRequest['method'], result: unknown) {
    const request = requests.findLast((request) => request.method === method);
    assert.ok(request);
    bridge.handleDownstream({ id: request.id, ok: true, result });
  }
  async function open() {
    find('trigger')?.click();
    assert.ok(find('popover'));
    reply('git:status', status);
    reply('git:listBranches', { branches });
    await flush();
  }
  function change(attributeName: string, value: string | null, target = view) {
    if (value === null) target.removeAttribute(attributeName);
    else target.setAttribute(attributeName, value);
    dom.mutation({ type: 'attributes', target, attributeName });
    dom.deliver();
  }
  return {
    ...dom,
    requests,
    view,
    input,
    composer,
    bridge,
    state,
    ui,
    find,
    reply,
    open,
    change,
    navigation,
  };
}

test('allocates one block per ten changes up to five while preserving each category', () => {
  assert.deepEqual(allocateChangeBlocks({ added: 0, modified: 0, deleted: 0 }), []);
  for (const added of [1, 10])
    assert.deepEqual(allocateChangeBlocks({ added, modified: 0, deleted: 0 }), ['added']);
  assert.deepEqual(allocateChangeBlocks({ added: 11, modified: 20, deleted: 1 }), [
    'added',
    'added',
    'modified',
    'modified',
    'deleted',
  ]);
  assert.deepEqual(allocateChangeBlocks({ added: 0, modified: 0, deleted: 91 }), [
    'deleted',
    'deleted',
    'deleted',
    'deleted',
    'deleted',
  ]);
  assert.deepEqual(allocateChangeBlocks({ added: 1, modified: 90, deleted: 1 }), [
    'added',
    'modified',
    'modified',
    'modified',
    'deleted',
  ]);
  assert.deepEqual(allocateChangeBlocks({ added: 29, modified: 20, deleted: 11 }), [
    'added',
    'added',
    'modified',
    'modified',
    'deleted',
  ]);
  assert.deepEqual(allocateChangeBlocks({ added: 24, modified: 11, deleted: 5 }), [
    'added',
    'added',
    'modified',
    'modified',
    'deleted',
  ]);
  assert.deepEqual(allocateChangeBlocks({ added: 0, modified: 27, deleted: 28 }), [
    'modified',
    'modified',
    'deleted',
    'deleted',
    'deleted',
  ]);
  assert.deepEqual(allocateChangeBlocks({ added: 20, modified: 20, deleted: 20 }), [
    'added',
    'added',
    'modified',
    'modified',
    'deleted',
  ]);
});

test('mounts a frosted capsule with ordered indicators and updates the mascot inset without polling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t, null);
  const insets: (string | null)[] = [];
  f.doc.addEventListener('aether:composer-top-inset-change', () =>
    insets.push(f.composer.getAttribute('data-aether-git-inset')),
  );
  assert.equal(f.requests.length, 0);
  assert.equal(f.find('trigger'), null);
  f.change('data-workspace-path', '/work/plain');
  f.reply('git:status', null);
  await flush();
  assert.equal(f.find('trigger'), null);
  assert.equal(f.find('style'), null);
  assert.deepEqual(insets, []);

  f.change('data-workspace-path', '/work/repo');
  const branch = 'feat/a-very-long-branch-with-full-name';
  f.reply('git:status', { ...status, branch, modified: 90, dirtyCount: 92 });
  await flush();
  const trigger = f.find('trigger');
  assert.equal(trigger?.parentNode, f.composer);
  assert.equal(trigger.innerText, branch);
  assert.deepEqual(
    f.find('capsule')?.children.map((child) => child.getAttribute('data-aether-ui')),
    [
      'git-branch-icon',
      'git-branch-label',
      'git-branch-chevron',
      'git-branch-divider',
      'git-branch-status',
    ],
  );
  assert.equal(f.find('icon')?.getAttribute('width'), '13');
  assert.equal(f.find('chevron')?.tag, 'svg');
  assert.equal(f.find('chevron')?.getAttribute('width'), '11');
  const blocks = f.find('blocks');
  assert.ok(blocks);
  assert.deepEqual(
    blocks.children.map((block) => block.getAttribute('data-kind')),
    ['added', 'modified', 'modified', 'modified', 'deleted'],
  );
  const tip = (text: string) => {
    assert.ok(trigger.getAttribute('aria-label')?.endsWith(' · ' + text));
    const strip = f.find('status');
    assert.ok(strip);
    strip.dispatchEvent(new Event('mouseenter'));
    t.mock.timers.tick(350);
    assert.equal(f.doc.querySelector(tooltipSelector)?.innerText, text);
    strip.dispatchEvent(new Event('mouseleave'));
  };
  for (const name of ['trigger', 'label', 'icon', 'chevron']) {
    f.find(name)?.dispatchEvent(new Event('mouseenter'));
    t.mock.timers.tick(350);
    assert.equal(f.doc.querySelector(tooltipSelector), null, name);
    f.find(name)?.dispatchEvent(new Event('mouseleave'));
  }
  tip('新增 1 · 更改 90 · 删除 1');
  assert.equal(f.composer.getAttribute('data-aether-git-anchor'), '');
  const css = f.find('style')?.textContent ?? '';
  assert.match(css, /position: absolute; bottom: calc\(100% \+ 6px\); left: 12px; z-index: 4/);
  assert.match(css, /max-inline-size: min\(48%, 260px\)/);
  assert.match(
    css,
    /border-radius: 999px; min-block-size: 26px; padding-inline: 10px; font-size: 12px/,
  );
  assert.match(css, /border: 1px solid var\(--aether-ui-border\)/);
  assert.match(
    css,
    /background: color-mix\(in srgb, var\(--aether-ui-popover\) 86%, transparent\)/,
  );
  assert.match(css, /backdrop-filter: blur\(8px\)/);
  assert.match(css, /box-shadow: light-dark\(0 2px 8px[^}]*0 4px 14px/);
  assert.match(css, /text-overflow: ellipsis/);
  assert.match(css, /:hover,[^}]*\[aria-expanded="true"\][^}]*98%, transparent\)[^}]*accent\) 55%/);
  assert.match(css, /\[aria-expanded="true"\][^}]*git-branch-chevron[^}]*rotate\(180deg\)/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)[^}]*transition: transform/);
  assert.match(
    css,
    /git-branch-block"\] \{ width: 4px; height: 10px; border-radius: 1.5px; flex: none; \}/,
  );
  assert.match(css, /git-branch-blocks"\] \{[^}]*gap: 2px;/);
  assert.match(css, /\[data-kind="clean"\] \{ background: light-dark\(#c5cbd6, #4b5263\); \}/);
  assert.match(
    css,
    /@media \(forced-colors: active\)[\s\S]*git-branch-block"\][^{]*\{\s*outline: 1px solid ButtonText;/,
  );
  assert.match(
    f.doc.querySelector('[data-aether-ui="ui-kit-style"]')?.textContent ?? '',
    /:active \{ transform: scale\(\.96\); \}/,
  );
  assert.equal(insets.length, 1);

  const resize = f.resizeObservers.find(({ target }) => target === (trigger as unknown as Node));
  assert.ok(resize);
  f.composer.rect = { ...f.composer.rect, left: 30, right: 430 };
  trigger.rect = { left: 42, top: 270, right: 139, bottom: 296, width: 97, height: 26 };
  resize.callback();
  assert.equal(insets.at(-1), '119');
  resize.callback();
  assert.equal(insets.length, 2);
  trigger.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  resize.callback();
  assert.equal(insets.at(-1), '214');
  f.setFocus(true);
  f.reply('git:status', {
    ...status,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    added: 0,
    modified: 0,
    deleted: 0,
    dirtyCount: 0,
  });
  await flush();
  assert.equal(f.find('blocks'), blocks);
  assert.deepEqual(
    blocks.children.map((block) => [
      block.getAttribute('data-aether-ui'),
      block.getAttribute('data-kind'),
    ]),
    Array.from({ length: 3 }, () => ['git-branch-block', 'clean']),
  );
  assert.equal(f.find('clean'), null);
  assert.equal(f.find('clean-dot'), null);
  assert.equal(trigger.innerText, 'main');
  tip('新增 0 · 更改 0 · 删除 0');
  assert.equal(insets.at(-1), '129');
  assert.equal(insets.length, 4);

  f.change('data-workspace-path', '/work/plain');
  f.reply('git:status', null);
  await flush();
  assert.equal(insets.at(-1), null);
  assert.equal(f.composer.getAttribute('data-aether-git-anchor'), null);
  assert.equal(resize.target, null);
  f.change('data-workspace-path', '/work/repo');
  f.reply('git:status', status);
  await flush();
  assert.ok(f.composer.hasAttribute('data-aether-git-inset'));
  f.ui.update({
    ...f.state,
    config: { ...DEFAULT_CONFIG, workflow: { ...DEFAULT_CONFIG.workflow, composerGitBar: false } },
  });
  assert.equal(f.find('trigger'), null);
  assert.equal(f.find('style'), null);
  assert.equal(f.doc.querySelector('[data-aether-ui="ui-kit-style"]'), null);
  assert.equal(f.composer.getAttribute('data-aether-git-anchor'), null);
  assert.equal(f.composer.getAttribute('data-aether-git-inset'), null);
  assert.equal(insets.length, 7);
  f.setFocus(true);
  assert.equal(f.requests.length, 5);
});

test('opens a compact branch toolbar and shows change strips beside every branch', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  const collapsedStrip = f.find('status');
  assert.ok(collapsedStrip);
  collapsedStrip.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector(tooltipSelector)?.innerText, '新增 1 · 更改 1 · 删除 1');
  await f.open();
  assert.equal(f.doc.querySelector(tooltipSelector), null);
  collapsedStrip.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector(tooltipSelector), null);
  assert.equal(f.find('popover')?.parentNode, f.doc.body);
  const trigger = f.find('trigger');
  const popover = f.find('popover');
  assert.ok(trigger && popover);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  trigger.rect = { left: 20, top: 272, right: 88, bottom: 294, width: 68, height: 22 };
  Object.assign(popover, { scrollHeight: 180 });
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(popover.style.left, '20px');
  assert.equal(popover.style.bottom, '536px');
  trigger.rect = { ...trigger.rect, top: 20, bottom: 42 };
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(popover.style.top, '50px');
  const css = f.find('style')?.textContent ?? '';
  assert.match(
    css,
    /\[data-aether-ui="git-branch-popover"\] \{\s*position: fixed; z-index: 10000;/,
  );
  assert.doesNotMatch(css, /mascot-rig/);
  assert.equal(f.find('repo'), null);
  assert.equal(f.find('meta'), null);
  const header = f.find('header');
  const search = f.find('search');
  const refresh = f.find('refresh');
  assert.ok(header && search && refresh);
  assert.equal(popover.firstElementChild, header);
  assert.deepEqual(header.children, [search, refresh]);
  assert.equal(f.doc.activeElement, search);
  assert.match(
    css,
    /git-branch-header"\] \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto; align-items: center;/,
  );
  assert.match(
    css,
    /git-branch-search"\]\.aether-input \{[^}]*block-size: 26px; min-block-size: 26px; padding: 2px 8px; font-size: 12px; border-radius: 7px;/,
  );
  assert.match(
    css,
    /git-branch-refresh"\]\.aether-button \{[^}]*inline-size: 26px; block-size: 26px;/,
  );
  assert.match(css, /@layer theme \{\s*\[data-aether-ui="git-branch-search"/);
  const focusRule =
    css.match(/git-branch-search"\]\.aether-input:is\(:focus, :focus-visible\) \{([^}]+)/)?.[1] ??
    '';
  for (const declaration of [
    'outline: none',
    'box-shadow: none',
    '--tw-ring-shadow: 0 0 #0000',
    '--tw-ring-offset-shadow: 0 0 #0000',
    'border-color: var(--aether-ui-accent)',
  ])
    assert.ok(focusRule.includes(declaration), declaration);
  assert.match(
    css,
    /@media \(forced-colors: active\) \{\s*\[data-aether-ui="git-branch-search"[^}]*outline: 2px solid Highlight/,
  );
  assert.match(
    css,
    /git-branch-row"\]\.aether-button \{[^}]*inline-size: 100%; grid-template-columns: minmax\(0, 1fr\); justify-items: stretch;/,
  );
  assert.match(
    css,
    /git-branch-row"\] \.aether-button-label,\s*\[data-aether-ui="git-branch-row-content"\] \{ inline-size: 100%;/,
  );
  assert.match(css, /git-branch-row"\]\[aria-current="true"\] \{\s*background:/);
  assert.match(
    css,
    /git-branch-row-label"\] \{[^}]*display: flex; flex: 1; min-inline-size: 0; align-items: baseline; gap: var\(--aether-git-occupied-gap, 12px\);/,
  );
  assert.match(css, /git-branch-occupied-label"\] \{ white-space: nowrap; \}/);
  assert.equal(f.find('check'), null);
  const rows = f.find('list')?.querySelectorAll('[data-aether-ui="git-branch-row"]');
  assert.ok(rows);
  assert.deepEqual(
    rows.map((row) => row.getAttribute('aria-current')),
    ['true', null, null],
  );
  assert.deepEqual(
    rows.map((row) =>
      row
        .querySelector(statusSelector)
        ?.querySelectorAll(blockSelector)
        .map((block) => block.getAttribute('data-kind')),
    ),
    [
      ['added', 'modified', 'deleted'],
      ['clean', 'clean', 'clean'],
      ['added', 'added', 'deleted'],
    ],
  );
  const currentStrip = rows[0]?.querySelector(statusSelector);
  const cleanStrip = rows[1]?.querySelector(statusSelector);
  assert.ok(currentStrip && cleanStrip);
  for (const [strip, text] of [
    [currentStrip, '新增 1 · 更改 1 · 删除 1'],
    [cleanStrip, '新增 0 · 更改 0 · 删除 0'],
  ] as const) {
    strip.dispatchEvent(new Event('mouseenter'));
    t.mock.timers.tick(350);
    assert.equal(f.doc.querySelector(tooltipSelector)?.innerText, text);
    strip.dispatchEvent(new Event('mouseleave'));
  }
  const occupied = f.find('occupied');
  assert.ok(occupied);
  assert.match(occupied.innerText, /feat\/betaWorktree 占用/);
  const occupiedStrip = occupied.querySelector(statusSelector);
  const occupiedLabel = f.find('occupied-label');
  assert.ok(occupiedStrip && occupiedLabel);
  assert.equal(occupiedLabel.parentElement?.firstElementChild?.innerText, 'feat/beta');
  assert.equal(occupiedLabel.parentElement?.nextSibling, occupiedStrip);
  assert.equal(occupied.querySelector('button')?.disabled, true);
  occupied.querySelector('button')?.click();
  assert.equal(
    f.requests.some(({ method }) => method === 'git:checkout'),
    false,
  );
  occupiedStrip.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector(tooltipSelector), null);
  occupied.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector('[role="tooltip"]')?.innerText, '/work/linked copy');

  refresh.click();
  assert.deepEqual(
    f.requests.slice(-2).map(({ method }) => method),
    ['git:status', 'git:listBranches'],
  );
  f.reply('git:status', { ...status, staged: 2, deleted: 12, dirtyCount: 14 });
  await flush();
  assert.deepEqual(
    currentStrip.querySelectorAll(blockSelector).map((block) => block.getAttribute('data-kind')),
    ['added', 'modified', 'deleted', 'deleted'],
  );
  assert.equal(currentStrip.isConnected, true);
  search.value = 'ALPHA';
  search.dispatchEvent(new Event('input'));
  assert.equal(f.find('row')?.innerText, 'feat/alpha');
  assert.equal(f.find('occupied'), null);
  assert.equal(f.doc.querySelector('[role="tooltip"]'), null);
  f.reply('git:listBranches', { branches });
  await flush();
  assert.equal(search.value, 'ALPHA');

  f.key({ key: 'Escape' });
  assert.equal(f.find('popover'), null);
  assert.equal(f.find('trigger')?.getAttribute('aria-expanded'), 'false');
  assert.equal(f.doc.activeElement, f.find('trigger'));
  collapsedStrip.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(350);
  assert.equal(f.doc.querySelector(tooltipSelector)?.innerText, '新增 1 · 更改 1 · 删除 12');
  await f.open();
  f.doc.dispatchEvent(new Event('pointerdown'));
  assert.equal(f.find('popover'), null);
});

test('locks the opened panel above the trigger and renders cached branches on reopen', async (t) => {
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  const trigger = f.find('trigger');
  assert.ok(trigger);
  trigger.rect = { left: 80, right: 200, top: 425, bottom: 450, width: 120, height: 25 };
  trigger.click();
  const panel = f.find('popover');
  assert.ok(panel);
  assert.equal(f.find('empty')?.innerText, '正在读取分支…');
  assert.equal(panel.style.top, 'auto');
  assert.equal(panel.style.left, '80px');
  assert.equal(panel.style.bottom, '383px');

  trigger.rect = { left: 91, right: 310, top: 445, bottom: 470, width: 219, height: 25 };
  Object.assign(panel, { scrollHeight: 460 });
  f.reply('git:status', { ...status, branch: 'feat/alpha', added: 100, dirtyCount: 102 });
  f.reply('git:listBranches', { branches });
  await flush();
  assert.equal(f.find('label')?.innerText, 'feat/alpha');
  assert.equal(panel.style.left, '80px');
  assert.equal(panel.style.bottom, '383px');
  assert.equal(panel.style.top, 'auto');
  f.window.dispatchEvent(new Event('scroll'));
  assert.equal(panel.style.left, '91px');
  assert.equal(panel.style.bottom, '363px');

  trigger.click();
  trigger.click();
  assert.equal(f.find('row')?.getAttribute('aria-label'), 'main');
  assert.equal(f.find('empty'), null);
  const reopened = f.find('popover');
  assert.ok(reopened);
  assert.equal(reopened.style.left, '91px');
  assert.equal(reopened.style.bottom, '363px');
  f.reply('git:status', status);
  f.reply('git:listBranches', { branches: branches.slice(0, 1) });
  await flush();
  assert.equal(f.find('occupied'), null);
  assert.equal(reopened.style.left, '91px');
  assert.equal(reopened.style.bottom, '363px');
  assert.match(
    f.find('style')?.textContent ?? '',
    /box-sizing: border-box; scrollbar-gutter: stable;/,
  );
});

test('shows pending checkout, reports failures inline, and updates the branch with a success toast', async (t) => {
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  await f.open();
  const branch = f.doc.querySelector('button[aria-label="feat/alpha"]');
  assert.ok(branch);
  branch.click();
  branch.click();
  assert.equal(branch.getAttribute('data-loading'), 'true');
  assert.equal(f.find('search')?.disabled, true);
  assert.equal(f.requests.filter(({ method }) => method === 'git:checkout').length, 1);
  const request = f.requests.at(-1);
  assert.deepEqual(request?.params, { workspacePath: '/work/repo', branch: 'feat/alpha' });
  f.bridge.handleDownstream({ id: request?.id, ok: false, error: '本地未提交改动与目标分支冲突' });
  await flush();
  assert.equal(
    f.find('popover')?.querySelector('[role="alert"]')?.innerText,
    '本地未提交改动与目标分支冲突',
  );
  assert.equal(branch.disabled, false);
  assert.equal(f.doc.querySelector('.aether-toast'), null);

  branch.click();
  f.reply('git:checkout', { branch: 'feat/alpha', status: { ...status, branch: 'feat/alpha' } });
  await flush();
  assert.equal(f.find('trigger')?.innerText, 'feat/alpha');
  assert.equal(
    f.find('trigger')?.getAttribute('aria-label'),
    'repo · feat/alpha · 新增 1 · 更改 1 · 删除 1',
  );
  assert.equal(f.find('popover'), null);
  assert.match(f.doc.querySelector('.aether-toast')?.innerText ?? '', /已切换至分支 feat\/alpha/);
  f.ui.unmount();
  assert.equal(f.doc.querySelector('.aether-toast'), null);
  assert.equal(f.find('trigger'), null);
});

test('refreshes on conversation changes, streaming completion and focus with a five-second cooldown', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100_000 });
  const intervals = t.mock.method(globalThis, 'setInterval');
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  f.setFocus(true);
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.requests.at(-1)?.params, { workspacePath: '/work/repo', force: true });
  f.reply('git:status', status);
  await flush();
  f.setHidden(true);
  t.mock.timers.tick(4999);
  f.setHidden(false);
  f.setFocus(true);
  assert.equal(f.requests.length, 2);
  t.mock.timers.tick(1);
  f.setFocus(true);
  assert.equal(f.requests.length, 3);
  f.reply('git:status', status);
  await flush();
  f.change('data-streaming', 'true');
  assert.equal(f.requests.length, 3);
  f.change('data-streaming', 'false');
  assert.equal(f.requests.length, 4);

  f.window.history.pushState(null, '', '/conversation/chat-b?project=/work/new');
  f.navigation.dispatchEvent(new Event('currententrychange'));
  assert.equal(f.find('trigger'), null);
  assert.deepEqual(f.requests.at(-1)?.params, { workspacePath: '/work/new' });
  f.bridge.handleDownstream({ id: f.requests[3]?.id, ok: true, result: status });
  await flush();
  assert.equal(f.find('trigger'), null, 'old status cannot reattach to the new conversation');
  f.reply('git:status', { ...status, repoRoot: '/work/new', repoName: 'new' });
  await flush();
  assert.ok(f.find('trigger'));
  t.mock.timers.tick(600_000);
  assert.equal(f.requests.length, 5);
  assert.equal(intervals.mock.callCount(), 0);
});

test('yields to question, permission and portal cards and restores the cached capsule', async (t) => {
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  await f.open();
  const trigger = f.find('trigger');
  assert.ok(trigger);
  const requestCount = f.requests.length;
  const inset = f.composer.getAttribute('data-aether-git-inset');
  assert.ok(inset);
  const shown = () => {
    assert.equal(f.find('trigger'), trigger);
    assert.equal(f.composer.getAttribute('data-aether-git-inset'), inset);
    assert.equal(f.requests.length, requestCount);
  };
  const hidden = () => {
    assert.equal(f.find('trigger'), null);
    assert.equal(f.find('popover'), null);
    assert.equal(f.composer.getAttribute('data-aether-git-inset'), null);
    assert.equal(f.requests.length, requestCount);
  };

  const card = f.doc.createElement('section');
  const header = f.doc.createElement('div');
  const option = f.doc.createElement('button');
  card.setAttribute('data-testid', 'inline-card');
  header.setAttribute('data-testid', 'ask-question-header-text');
  option.setAttribute('data-testid', 'ask-question-option');
  card.append(header, option);
  f.input.prepend(card);
  f.mutation({ type: 'childList', target: f.input, addedNodes: [card] });
  f.deliver();
  hidden();
  f.change('aria-disabled', 'true', option);
  shown();
  f.change('aria-disabled', null, option);
  hidden();
  f.change('data-inline-card-state', 'settled', card);
  shown();
  card.replaceChildren();
  f.change('data-inline-card-state', 'pending', card);
  hidden();
  f.change('data-inline-card-state', 'dismissed', card);
  shown();
  card.setAttribute('data-testid', 'inline-permission-card');
  f.change('data-inline-card-state', null, card);
  hidden();
  f.change('hidden', '', card);
  shown();
  f.change('hidden', null, card);
  hidden();
  card.remove();
  f.mutation({ type: 'childList', target: f.input, removedNodes: [card] });
  f.deliver();
  shown();

  const portal = f.doc.createElement('div');
  portal.setAttribute('data-floating-ui-portal', '');
  portal.append(card);
  f.doc.body.append(portal);
  f.mutation({ type: 'childList', target: f.doc.body, addedNodes: [portal] });
  f.deliver();
  hidden();
  f.change('aria-hidden', 'true', portal);
  shown();
  f.change('aria-hidden', null, portal);
  hidden();
  f.change('data-testid', 'permission-prompt', card);
  shown();
  const allow = f.doc.createElement('button');
  allow.textContent = 'Allow once';
  card.append(allow);
  f.mutation({ type: 'childList', target: card, addedNodes: [allow] });
  f.deliver();
  hidden();
  f.change('disabled', '', allow);
  shown();
  f.change('data-approval-required', 'true', portal);
  hidden();
  f.change('data-approval-required', null, portal);
  shown();
});

test('yields to an unknown overlapping sibling but skips history, sidebar and Aether nodes', async (t) => {
  const f = fixture(t);
  f.composer.rect = { left: 20, top: 300, right: 420, bottom: 400, width: 400, height: 100 };
  f.reply('git:status', status);
  await flush();
  await f.open();
  const trigger = f.find('trigger');
  assert.ok(trigger);
  const requestCount = f.requests.length;
  const overlay = f.doc.createElement('div');
  overlay.rect = { left: 20, top: 235, right: 220, bottom: 295, width: 200, height: 60 };
  const history = f.doc.createElement('div');
  history.rect = overlay.rect;
  const response = f.doc.createElement('div');
  response.setAttribute('data-testid', 'agent-response');
  history.append(response);
  const scrolling = f.doc.createElement('div');
  scrolling.rect = overlay.rect;
  Object.assign(f.window, {
    getComputedStyle: (node: unknown) => ({ overflowY: node === scrolling ? 'auto' : 'visible' }),
  });
  const sidebar = f.doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-row-sidebar');
  const question = f.doc.createElement('div');
  question.setAttribute('data-testid', 'ask-question-header-text');
  sidebar.append(question);
  const aether = f.doc.createElement('div');
  aether.setAttribute('data-aether-ui', 'test');
  aether.rect = overlay.rect;
  f.view.prepend(history, scrolling, sidebar, aether);
  f.mutation({
    type: 'childList',
    target: f.view,
    addedNodes: [history, scrolling, sidebar, aether],
  });
  f.deliver();
  assert.equal(f.find('trigger'), trigger);
  assert.ok(f.find('popover'));

  f.input.prepend(overlay);
  f.mutation({ type: 'childList', target: f.input, addedNodes: [overlay] });
  f.deliver();
  assert.equal(f.find('trigger'), null);
  assert.equal(f.find('popover'), null);
  assert.equal(f.composer.getAttribute('data-aether-git-inset'), null);
  overlay.remove();
  f.mutation({ type: 'childList', target: f.input, removedNodes: [overlay] });
  f.deliver();
  assert.equal(f.find('trigger'), trigger);
  assert.ok(f.composer.getAttribute('data-aether-git-inset'));
  assert.equal(f.requests.length, requestCount);
});

test('keeps the confirmed workspace during history loading and resets on conversation or route changes', async (t) => {
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  const trigger = f.find('trigger');
  assert.ok(trigger);
  const requestCount = f.requests.length;
  let fiberReads = 0;
  Object.defineProperty(f.view, '__reactFiber$test', {
    get() {
      fiberReads++;
      return undefined;
    },
  });
  f.change('data-workspace-path', null);
  assert.ok(fiberReads > 0);
  assert.equal(f.find('trigger'), trigger);
  assert.equal(f.requests.length, requestCount);

  fiberReads = 0;
  const history = f.doc.createElement('div');
  f.view.prepend(history);
  f.mutation({ type: 'childList', target: f.view, addedNodes: [history] });
  f.deliver();
  for (let i = 0; i < 5; i++) {
    const response = f.doc.createElement('div');
    response.setAttribute('data-testid', 'agent-response');
    history.prepend(response);
    f.mutation({ type: 'childList', target: history, addedNodes: [response] });
    f.deliver();
  }
  assert.equal(fiberReads, 0);
  assert.equal(f.find('trigger'), trigger);
  assert.equal(f.requests.length, requestCount);

  f.change('data-conversation-id', 'chat-b');
  assert.equal(f.find('trigger'), null);
  assert.equal(f.requests.length, requestCount);
  f.change('data-workspace-path', '/work/plain');
  f.reply('git:status', null);
  await flush();
  assert.equal(f.find('trigger'), null);
  f.change('data-workspace-path', '/work/repo');
  f.reply('git:status', status);
  await flush();
  f.change('data-workspace-path', null);
  assert.equal(f.find('trigger'), trigger);
  const countBeforeNavigation = f.requests.length;
  f.window.history.pushState(null, '', '/home');
  f.navigation.dispatchEvent(new Event('currententrychange'));
  assert.equal(f.find('trigger'), null);
  assert.equal(f.requests.length, countBeforeNavigation);
});

test('keeps an unidentified conversation on the same route until the composer goes away', async (t) => {
  const f = fixture(t, null);
  f.change('data-conversation-id', null);
  f.change('data-workspace-path', '/work/repo');
  f.reply('git:status', status);
  await flush();
  const trigger = f.find('trigger');
  assert.ok(trigger);
  f.change('data-workspace-path', null);
  assert.equal(f.find('trigger'), trigger);
  assert.equal(f.requests.length, 1);
  f.input.remove();
  f.mutation({ type: 'childList', target: f.view, removedNodes: [f.input] });
  f.deliver();
  assert.equal(f.find('trigger'), null);
  assert.equal(f.composer.getAttribute('data-aether-git-inset'), null);
  f.view.append(f.input);
  f.mutation({ type: 'childList', target: f.view, addedNodes: [f.input] });
  f.deliver();
  assert.equal(f.find('trigger'), null);
  assert.equal(f.requests.length, 1);
});

test('unmount destroys the open portal, tooltip, styling, listeners and ignores old replies', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  f.reply('git:status', status);
  await flush();
  await f.open();
  const occupied = f.find('occupied');
  occupied?.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(350);
  assert.ok(f.doc.querySelector('[role="tooltip"]'));
  f.find('refresh')?.click();
  f.ui.unmount();
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
  assert.equal(f.composer.getAttribute('data-aether-git-inset'), null);
  assert.equal(f.composer.getAttribute('data-aether-git-anchor'), null);
  assert.ok(f.resizeObservers.every(({ target }) => !target));
  assert.equal(occupied?.getAttribute('aria-describedby'), null);
  assert.ok(f.observers.every(({ active }) => !active));
  const count = f.requests.length;
  f.setHidden(false);
  f.setFocus(true);
  f.navigation.dispatchEvent(new Event('currententrychange'));
  f.change('data-conversation-id', 'chat-b');
  f.reply('git:status', status);
  f.reply('git:listBranches', { branches });
  t.mock.timers.tick(350);
  await flush();
  assert.equal(f.requests.length, count);
  assert.equal(f.doc.querySelector('[data-aether-ui]'), null);
});
