import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { forkSessionViaCdp, runForkSessionCli } from '../src/cdp/fork-session.ts';
import { createBranchService } from '../src/core/branch-service.ts';
import { tempDir } from './helpers.ts';
import { generation, openConversation } from './conversation-db-fixture.ts';

const source = 'source_1';
const fork = {
  conversationId: 'fork_1',
  projectId: 'project_1',
  title: 'Test (分支)',
  forkedAtStepIndex: 7,
  promotedViaSideQuestion: false,
};

test('reads completed transcript replies in monotonic order, deduplicates steps, and defaults to latest', async (t) => {
  const brain = tempDir(t);
  const dir = join(brain, source, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'transcript.jsonl'),
    [
      { type: 'USER_INPUT', step_index: 0 },
      { type: 'PLANNER_RESPONSE', step_index: 2 },
      { type: 'PLANNER_RESPONSE', step_index: 7 },
      { type: 'USER_INPUT', step_index: 8 },
      { type: 'PLANNER_RESPONSE', step_index: 7 },
      { type: 'USER_INPUT', step_index: 3 },
      { type: 'PLANNER_RESPONSE', step_index: 4 },
      { type: 'USER_INPUT', step_index: 9 },
    ]
      .map((entry) => JSON.stringify(entry))
      .join('\n') + '\n',
  );
  const service = createBranchService(brain);
  const turns = [
    { turnNumber: 1, stepIndex: 4 },
    { turnNumber: 2, stepIndex: 7 },
  ];
  assert.deepEqual(await service.listTurns(source), turns);
  assert.deepEqual(await service.resolveStep(source), {
    conversationId: source,
    totalTurns: 2,
    turnNumber: 2,
    stepIndex: 7,
    turns,
  });
  assert.equal((await service.resolveStep(source, 1))?.stepIndex, 4);
  for (const turn of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, 3])
    assert.equal(await service.resolveStep(source, turn), null);
  for (const id of ['../source_1', 'missing', '']) {
    assert.equal(await service.listTurns(id), null);
    assert.equal(await service.resolveStep(id), null);
  }
});

test('reads SQLite turn boundaries and excludes a final unfinished planner/tool chain', async (t) => {
  const dbDir = tempDir(t);
  const db = openConversation(dbDir, source);
  db.exec('DELETE FROM steps; DELETE FROM gen_metadata');
  const step = db.prepare('INSERT INTO steps VALUES (?, ?, ?)');
  const done = Uint8Array.of(58, 2, 8, 100);
  step.run(1, 14, null);
  step.run(2, 15, done);
  step.run(3, 132, done);
  step.run(4, 15, done);
  step.run(5, 14, null);
  step.run(6, 15, done);
  step.run(7, 14, null);
  step.run(8, 15, done);
  step.run(9, 132, null);
  db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(0, generation({ step: 8 }));
  db.close();
  const service = createBranchService(tempDir(t), dbDir);
  assert.deepEqual(await service.listTurns(source), [
    { turnNumber: 1, stepIndex: 4 },
    { turnNumber: 2, stepIndex: 6 },
  ]);
  assert.equal((await service.resolveStep(source))?.stepIndex, 6);
  const legacy = openConversation(dbDir, 'legacy');
  legacy.close();
  assert.equal((await service.resolveStep('legacy'))?.stepIndex, 7);
});

function cdpMock(result: unknown = fork) {
  let closes = 0;
  const calls: unknown[][] = [];
  const target = (id: string) => ({
    id,
    type: 'page' as const,
    title: 'Antigravity',
    url: 'app://main',
    webSocketDebuggerUrl: `ws://localhost/devtools/page/${id}`,
  });
  return {
    calls,
    closes: () => closes,
    paths: {
      portFile: '/mock/port',
      brainDir: '/mock/brain',
      conversationsDir: '/mock/conversations',
    },
    async discoverTargets(path: string) {
      assert.equal(path, '/mock/port');
      return [target('hidden'), target('focused')];
    },
    async connectCdp(url: string) {
      const focused = url.endsWith('/focused');
      return {
        async send(method: string, params?: Record<string, unknown>) {
          assert.equal(method, 'Runtime.evaluate');
          assert.equal(params?.awaitPromise, true);
          assert.equal(params?.returnByValue, true);
          assert.equal(typeof params?.expression, 'string');
          const value: unknown = await runInNewContext(String(params?.expression), {
            document: { hasFocus: () => focused, visibilityState: 'hidden' },
            window: {
              __aether: {
                forkSession(...args: unknown[]) {
                  calls.push(args);
                  return result;
                },
              },
            },
          });
          return { result: { value } };
        },
        on: () => () => undefined,
        close() {
          closes++;
        },
      };
    },
  };
}

test('CDP selects the focused Aether renderer, passes safe arguments and validates the result', async () => {
  const cdp = cdpMock();
  assert.deepEqual(await forkSessionViaCdp({ ...cdp, conversationId: source, stepIndex: 7 }), fork);
  assert.deepEqual(cdp.calls, [[source, 7]]);
  assert.equal(cdp.closes(), 2);
  const invalid = cdpMock({ ...fork, promotedViaSideQuestion: 1 });
  await assert.rejects(
    forkSessionViaCdp({ ...invalid, conversationId: source, stepIndex: 7 }),
    /结果无效/,
  );
  assert.equal(invalid.closes(), 2);
});

test('CLI parses help, JSON list, explicit turns and steps, and reports invalid arguments', async () => {
  const cdp = cdpMock();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const deps = {
    ...cdp,
    stdout: (message: string) => stdout.push(message),
    stderr: (message: string) => stderr.push(message),
    createBranchService: () => ({
      listTurns: async () => [{ turnNumber: 1, stepIndex: 7 }],
      resolveStep: async (conversationId: string, turn?: number) =>
        turn === undefined || turn === 1
          ? {
              conversationId,
              totalTurns: 1,
              turnNumber: 1,
              stepIndex: 7,
              turns: [{ turnNumber: 1, stepIndex: 7 }],
            }
          : null,
    }),
  };
  assert.equal(await runForkSessionCli(['--help'], deps), 0);
  assert.match(stdout.pop() ?? '', /--conversation/);
  assert.equal(await runForkSessionCli([source, '--list', '--json'], deps), 0);
  assert.deepEqual(JSON.parse(stdout.pop() ?? ''), [{ turnNumber: 1, stepIndex: 7 }]);
  assert.equal(cdp.calls.length, 0);
  assert.equal(
    await runForkSessionCli(['--conversation', source, '--turn', '1', '--json'], deps),
    0,
  );
  assert.deepEqual(JSON.parse(stdout.pop() ?? ''), fork);
  assert.equal(await runForkSessionCli([source, '--step', '7'], deps), 0);
  assert.match(stdout.pop() ?? '', /已从步骤 7/);
  assert.equal(await runForkSessionCli([source, '--turn', '2'], deps), 1);
  assert.match(stderr.pop() ?? '', /1–1/);
  for (const args of [
    ['--not-a-flag'],
    ['--step'],
    [source, '--step', '-1'],
    [source, '--turn', '0'],
    [source, '--turn', '1.1'],
    [source, '--turn', '9007199254740992'],
    [source, '--step', '1', '--turn', '1'],
    ['--conversation', source, source],
    ['../escape'],
    [source, '--list', '--turn', '1'],
  ])
    assert.equal(await runForkSessionCli(args, deps), 1, args.join(' '));
  assert.deepEqual(cdp.calls, [
    [source, 7],
    [source, 7],
  ]);
});
