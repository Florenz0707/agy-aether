import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { detectClaudeBackend, runClaudeAsk, runClaudeWorker } from '../src/mcp/providers/claude.ts';
import { CliRunError } from '../src/mcp/providers/cli.ts';
import { detectCodexBackend, runCodexAsk, runCodexWorker } from '../src/mcp/providers/codex.ts';
import { runProcess } from '../src/mcp/providers/process.ts';
import type { WorkerProgressUpdate } from '../src/shared/subagents.ts';
import { tempDir } from './helpers.ts';

function fixture(t: TestContext, kind: 'codex' | 'claude', mcpList = '[]') {
  const home = tempDir(t);
  const command = join(home, kind);
  const executable =
    '#!' +
    process.execPath +
    '\n' +
    [
      "const fs = require('node:fs');",
      "const cp = require('node:child_process');",
      'const kind = ' + JSON.stringify(kind) + ';',
      'const args = process.argv.slice(2);',
      "if (args[0] === '--version') { console.log(kind + ' 1.2.3'); process.exit(); }",
      `if (args[0] === 'mcp') { console.log(${JSON.stringify(mcpList)}); process.exit(); }`,
      "const prompt = fs.readFileSync(0, 'utf8');",
      'const proxies = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(https?|all|no)_proxy$/i.test(name)));',
      "fs.writeFileSync('invocation.json', JSON.stringify({ args, prompt, extra: process.env.UNLISTED_VALUE, proxies: Object.keys(proxies).length ? proxies : undefined }));",
      "const text = prompt === 'proxies' ? 'proxy ' + process.env.HTTPS_PROXY + ' returned my@secret' : kind === 'codex' ? 'Codex reply' : 'Claude reply';",
      "if (prompt === 'idle' || prompt === 'hard') {",
      "  const child = cp.spawn(process.execPath, ['-e', " +
        JSON.stringify(
          "process.on('SIGTERM', () => {}); setInterval(() => require('node:fs').appendFileSync('heartbeat', 'x'), 30)",
        ) +
        "], { stdio: 'ignore' });",
      "  fs.writeFileSync('descendant', String(child.pid));",
      "  process.on('SIGTERM', () => {});",
      "  setInterval(() => { if (prompt === 'hard') console.log('activity'); }, 25);",
      "} else if (prompt === 'progress') {",
      "  process.stdout.write(fs.readFileSync('progress.jsonl', 'utf8'));",
      '} else if (kind === "codex") {',
      "  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread' }));",
      "  if (prompt === 'rollout timeout') setInterval(() => {}, 25);",
      "  if (prompt === 'rollout failed' || prompt === 'completed but failed') {",
      "    if (prompt === 'rollout failed') process.stdout.write(('x'.repeat(1023) + '\\n').repeat(2200));",
      "    if (prompt === 'completed but failed') console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 14, cached_input_tokens: 6, output_tokens: 4 } }));",
      "    console.log(JSON.stringify({ type: 'error' }));",
      "    console.log(JSON.stringify({ type: 'turn.failed' }));",
      '    process.exitCode = 1;',
      '  }',
      "  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }));",
      "  if (prompt === 'usage') {",
      "    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 14, cached_input_tokens: 6, output_tokens: 4, total_tokens: 20 } }));",
      "    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 11, output_tokens: 3 } }));",
      "    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: '8', cached_input_tokens: -1, output_tokens: 1.5 } }));",
      "    console.log(JSON.stringify({ type: 'turn.completed' }));",
      "    console.log(JSON.stringify({ type: 'turn.started', usage: { input_tokens: 500 } }));",
      '  }',
      '} else {',
      "  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-thread' }));",
      "  const usage = prompt === 'usage' ? { input_tokens: 13, cache_read_input_tokens: 7, cache_creation_input_tokens: 4, output_tokens: 9 } : undefined;",
      "  console.log(JSON.stringify({ type: 'result', subtype: 'success', result: text, session_id: 'claude-thread', usage }));",
      '}',
    ].join('\n');
  writeFileSync(command, executable, { mode: 0o700 });
  const invocation = () =>
    JSON.parse(readFileSync(join(home, 'invocation.json'), 'utf8')) as {
      args: string[];
      prompt: string;
      extra?: string;
      proxies?: NodeJS.ProcessEnv;
    };
  return { command, home, cwd: home, env: { PATH: home, UNLISTED_VALUE: 'private' }, invocation };
}

test('Codex reads model catalog verbatim and handles ask, worker and explicit resume sandbox', async (t) => {
  const mock = fixture(t, 'codex');
  const configDir = join(mock.home, '.codex');
  mkdirSync(configDir);
  writeFileSync(
    join(configDir, 'config.toml'),
    'model = "OpenAI/Model-X"\nmodel_catalog_json = "catalog.json"\n[profiles.dev]\nmodel = "ignored"\n',
  );
  writeFileSync(
    join(configDir, 'catalog.json'),
    JSON.stringify({ models: [{ slug: 'OpenAI/Model-X' }, { slug: 'Case-Preserved' }] }),
  );
  assert.deepEqual(await detectCodexBackend(mock), {
    kind: 'codex',
    available: true,
    command: mock.command,
    version: 'codex 1.2.3',
    defaultModel: 'OpenAI/Model-X',
    models: ['OpenAI/Model-X', 'Case-Preserved'],
  });
  const result = await runCodexAsk({
    ...mock,
    prompt: '--prompt via stdin',
    model: 'Case-Preserved',
    effort: 'high',
  });
  assert.equal(result.text, 'Codex reply');
  assert.equal(result.sessionId, 'codex-thread');
  assert.equal(result.permission, 'read-only');
  assert.deepEqual(result.usage, {
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    totalTokens: 0,
  });
  assert.deepEqual(mock.invocation(), {
    args: [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '-s',
      'read-only',
      '--ephemeral',
      '-c',
      'approval_policy="never"',
      '-c',
      'mcp_servers={}',
      '-m',
      'Case-Preserved',
      '-c',
      'model_reasoning_effort="high"',
      '-',
    ],
    prompt: '--prompt via stdin',
  });
  await runCodexWorker({
    ...mock,
    prompt: 'resume',
    sessionId: 'codex-thread',
    permissionCeiling: 'workspace-write',
  });
  const resumed = mock.invocation().args;
  assert.deepEqual(resumed.slice(0, 4), ['exec', '--json', 'resume', '--skip-git-repo-check']);
  assert.ok(resumed.includes('codex-thread'));
  assert.ok(resumed.includes('sandbox_mode="workspace-write"'));
  assert.ok(resumed.includes('mcp_servers={}'));
  assert.ok(!resumed.includes('--ephemeral'));
  await runCodexWorker({
    ...mock,
    prompt: 'continue',
    permission: 'full-access',
    permissionCeiling: 'full-access',
  });
  assert.deepEqual(mock.invocation().args.slice(0, 5), [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '-s',
    'danger-full-access',
  ]);
  assert.ok(mock.invocation().args.includes('mcp_servers={}'));
  assert.ok(!mock.invocation().args.includes('--ephemeral'));

  await runCodexAsk({ ...mock, prompt: 'resume read-only', sessionId: 'codex-thread' });
  assert.ok(mock.invocation().args.includes('resume'));
  assert.ok(!mock.invocation().args.includes('--ephemeral'));
});

test('Codex disables listed MCP entries without inheriting their secrets into arguments', async (t) => {
  const mock = fixture(
    t,
    'codex',
    JSON.stringify([
      {
        name: 'local-tool',
        enabled: true,
        transport: { type: 'stdio', env: { TOKEN: 'sensitive' } },
      },
      {
        name: 'remote',
        enabled: true,
        transport: { type: 'streamable_http', url: 'https://private.invalid' },
      },
      { name: 'disabled', enabled: false, transport: { type: 'stdio' } },
    ]),
  );
  await runCodexAsk({ ...mock, prompt: 'review' });
  const { args } = mock.invocation();
  assert.deepEqual(
    args.filter((arg) => arg.startsWith('mcp_servers')),
    [
      'mcp_servers={}',
      'mcp_servers.local-tool={enabled=false, command="false"}',
      'mcp_servers.remote={enabled=false, url="http://127.0.0.1:1"}',
    ],
  );
  assert.doesNotMatch(args.join(' '), /sensitive|private\.invalid/);
});

test('Codex does not execute a prompt when its MCP configuration probe fails', async (t) => {
  const mock = fixture(t, 'codex', 'malformed result with sensitive content');
  await assert.rejects(runCodexAsk({ ...mock, prompt: 'review' }), {
    message: 'Codex MCP configuration could not be checked',
  });
  assert.equal(existsSync(join(mock.cwd, 'invocation.json')), false);
});

test('process output queues retain exactly the trailing bytes across chunks', async (t) => {
  const result = await runProcess(
    process.execPath,
    [
      '-e',
      `process.stdout.write('0123456789'); process.stderr.write('abc');
       setTimeout(() => { process.stdout.write('ab'); process.stderr.write('def'); }, 30);
       setTimeout(() => { process.stdout.write('c'); process.stderr.write('gh'); }, 60);`,
    ],
    { cwd: tempDir(t), env: {}, timeoutMs: 1000, maxOutputBytes: 5 },
  );
  assert.deepEqual(result, {
    stdout: '89abc',
    stderr: 'defgh',
    code: 0,
    truncated: true,
    status: 'exited',
  });
});

test('process error settles without a close event and clears abort listeners and escalation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const removeListener = t.mock.method(controller.signal, 'removeEventListener');
  const child = Object.assign(new EventEmitter(), {
    pid: 2000,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  t.mock.method(childProcess, 'spawn', () => child);
  const kill = t.mock.method(process, 'kill', () => true);
  syncBuiltinESMExports();

  try {
    const pending = runProcess(process.execPath, [], {
      cwd: tempDir(t),
      env: {},
      timeoutMs: 1000,
      idleTimeoutMs: 500,
      maxOutputBytes: 5,
      signal: controller.signal,
    });
    child.stdout.write('123456');
    controller.abort();
    child.emit('error', new Error('synthetic child error'));
    assert.deepEqual(await pending, {
      stdout: '23456',
      stderr: '',
      code: null,
      truncated: true,
      status: 'aborted',
    });
    assert.equal(removeListener.mock.callCount(), 1);
    assert.equal(child.stdout.listenerCount('data'), 0);
    assert.equal(child.stderr.listenerCount('data'), 0);
    assert.equal(kill.mock.callCount(), 2);
    t.mock.timers.tick(2000);
    assert.equal(kill.mock.callCount(), 2);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('Claude maps read-only, writes and explicit full-access, and downgrades implicit resume', async (t) => {
  const mock = fixture(t, 'claude');
  assert.equal((await detectClaudeBackend(mock)).version, 'claude 1.2.3');
  assert.equal(
    (await detectClaudeBackend({ ...mock, command: join(mock.home, 'missing') })).available,
    false,
  );
  const ask = await runClaudeAsk({ ...mock, prompt: 'review', model: 'Claude-Model' });
  assert.equal(ask.sessionId, 'claude-thread');
  assert.equal(ask.text, 'Claude reply');
  assert.deepEqual(ask.usage, {
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    totalTokens: 0,
  });
  assert.ok(mock.invocation().args.includes('dontAsk'));
  assert.ok(mock.invocation().args.includes('Read,Glob,Grep'));
  assert.equal(mock.invocation().extra, undefined);
  const resumed = await runClaudeWorker({
    ...mock,
    prompt: 'again',
    sessionId: 'claude-thread',
    permissionCeiling: 'full-access',
  });
  assert.equal(resumed.permission, 'workspace-write');
  assert.ok(mock.invocation().args.includes('--resume'));
  assert.ok(mock.invocation().args.includes('claude-thread'));
  assert.ok(mock.invocation().args.includes('acceptEdits'));
  assert.ok(!mock.invocation().args.includes('--dangerously-skip-permissions'));
  await runClaudeWorker({
    ...mock,
    prompt: 'explicit',
    sessionId: 'claude-thread',
    permission: 'full-access',
    permissionCeiling: 'full-access',
  });
  assert.ok(mock.invocation().args.includes('--dangerously-skip-permissions'));
});

test('Codex sums completed turn usage including explicit and inferred totals', async (t) => {
  const result = await runCodexAsk({ ...fixture(t, 'codex'), prompt: 'usage' });
  assert.deepEqual(result.usage, {
    inputTokens: 25,
    outputTokens: 7,
    cachedInputTokens: 6,
    totalTokens: 34,
  });
});

test('Codex recovers the latest valid cumulative rollout usage on timeout and nonzero exit', async (t) => {
  const mock = fixture(t, 'codex');
  const codexHome = join(mock.home, 'custom-home');
  const day = new Date().toISOString().slice(0, 10).split('-');
  const directory = join(codexHome, 'sessions', ...day);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'rollout-test-codex-thread.jsonl'),
    [
      JSON.stringify({ total_token_usage: { input_tokens: 7, total_tokens: 7 } }),
      JSON.stringify({
        payload: {
          info: {
            total_token_usage: { input_tokens: 34, cached_input_tokens: 12, output_tokens: 8 },
          },
        },
      }),
      '{"total_token_usage":',
    ].join('\n'),
  );
  for (const [prompt, status] of [
    ['rollout timeout', 'timeout'],
    ['rollout failed', 'failed'],
  ] as const) {
    await assert.rejects(
      runCodexWorker({
        ...mock,
        env: { ...mock.env, CODEX_HOME: codexHome },
        prompt,
        timeoutMs: 1200,
      }),
      {
        name: 'CliRunError',
        message: 'codex CLI ' + status,
        sessionId: 'codex-thread',
        usage: { inputTokens: 34, cachedInputTokens: 12, outputTokens: 8, totalTokens: 42 },
      },
    );
  }
});

test('Codex retains completed stdout usage when failure events precede nonzero exit', async (t) => {
  await assert.rejects(
    runCodexWorker({ ...fixture(t, 'codex'), prompt: 'completed but failed' }),
    (error: unknown) => {
      assert.ok(error instanceof CliRunError);
      assert.equal(error.message, 'codex CLI failed');
      assert.equal(error.sessionId, 'codex-thread');
      assert.deepEqual(error.usage, {
        inputTokens: 14,
        cachedInputTokens: 6,
        outputTokens: 4,
        totalTokens: 18,
      });
      return true;
    },
  );
});

test('Claude includes cache reads and creations in the result input token total', async (t) => {
  const result = await runClaudeAsk({ ...fixture(t, 'claude'), prompt: 'usage' });
  assert.deepEqual(result.usage, {
    inputTokens: 24,
    outputTokens: 9,
    cachedInputTokens: 7,
    totalTokens: 33,
  });
});

test('CLI backends preserve uppercase and lowercase proxies and redact proxy passwords', async (t) => {
  const proxies = {
    HTTP_PROXY: 'http://proxy.example:8080',
    HTTPS_PROXY: 'https://proxy-user:my%40secret@proxy.example:8443',
    ALL_PROXY: 'socks5://proxy.example:1080',
    NO_PROXY: 'localhost,127.0.0.1',
    http_proxy: 'http://proxy.example:8180',
    https_proxy: 'https://proxy.example:8444',
    all_proxy: 'socks5://proxy.example:1081',
    no_proxy: 'example.internal',
  };
  for (const [kind, invoke] of [
    ['codex', runCodexAsk],
    ['claude', runClaudeAsk],
  ] as const) {
    const mock = fixture(t, kind);
    const result = await invoke({ ...mock, prompt: 'proxies', env: { ...mock.env, ...proxies } });
    assert.deepEqual(mock.invocation().proxies, proxies);
    assert.equal(result.text, 'proxy [redacted] returned [redacted]');
  }
});

for (const [kind, invoke, prompt] of [
  ['codex', runCodexWorker, 'idle'],
  ['claude', runClaudeWorker, 'hard'],
] as const) {
  test(kind + ' ' + prompt + ' watchdog stops a SIGTERM-resistant descendant', async (t) => {
    const mock = fixture(t, kind);
    await assert.rejects(
      invoke({
        ...mock,
        prompt,
        timeoutMs: prompt === 'hard' ? 900 : 1500,
        idleTimeoutMs: prompt === 'hard' ? 600 : 350,
      }),
      prompt === 'idle' ? /idle-timeout/ : /CLI timeout/,
    );
    assert.equal(existsSync(join(mock.cwd, 'descendant')), true);
    const heartbeat = join(mock.cwd, 'heartbeat');
    const before = readFileSync(heartbeat, 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 220));
    assert.equal(readFileSync(heartbeat, 'utf8'), before);
  });
}

test('Codex progress classifies streamed items and redacts credential-bearing targets', async (t) => {
  const mock = fixture(t, 'codex');
  const secret = 'codex-private-fixture';
  const events = [
    { type: 'turn.started' },
    { type: 'item.started', item: { type: 'command_execution', command: 'pnpm test ' + secret } },
    {
      type: 'item.updated',
      item: {
        type: 'file_change',
        changes: [{ path: join(mock.cwd, secret + '.ts') }, { path: 'bar.ts' }],
      },
    },
    { type: 'item.completed', item: { type: 'mcp_tool_call', tool: 'fast_batch_search' } },
    { type: 'item.completed', item: { type: 'reasoning', text: secret } },
    { type: 'item.completed', item: { type: 'agent_message', text: '完成 ' + secret } },
    { type: 'turn.completed' },
  ];
  writeFileSync(
    join(mock.cwd, 'progress.jsonl'),
    events.map((event) => JSON.stringify(event)).join('\n'),
  );
  const progress: WorkerProgressUpdate[] = [];
  const result = await runCodexWorker({
    ...mock,
    env: { ...mock.env, OPENAI_API_KEY: secret },
    prompt: 'progress',
    onProgress: (event) => progress.push(event),
  });
  assert.equal(result.text, '完成 [redacted]');
  assert.equal(progress[5]?.summary, '任务输出: 完成 [redacted]');
  assert.deepEqual(
    progress.map(({ kind }) => kind),
    ['phase', 'command', 'edit', 'tool', 'thinking', 'output', 'phase'],
  );
  assert.deepEqual(progress.slice(1, 4), [
    { kind: 'command', phase: '执行命令', summary: '执行命令: pnpm test [redacted]' },
    { kind: 'edit', phase: '改文件', summary: '修改 2 个文件: [redacted].ts, bar.ts' },
    { kind: 'tool', phase: '调用工具', summary: '调用工具: fast_batch_search' },
  ]);
  assert.ok(!JSON.stringify(progress).includes(secret));
});

test('Claude reports each assistant content block in order and redacts tool inputs', async (t) => {
  const mock = fixture(t, 'claude');
  const secret = 'claude-private-fixture';
  const events = [
    { type: 'system', subtype: 'init' },
    {
      type: 'assistant',
      message: {
        content: [
          { type: 'thinking', thinking: secret },
          { type: 'tool_use', name: 'Read', input: { file_path: secret + '.txt' } },
          { type: 'tool_use', name: 'Edit', input: { file_path: 'foo.ts' } },
          { type: 'tool_use', name: 'Bash', input: { command: 'pnpm test ' + secret } },
          { type: 'text', text: secret },
        ],
      },
    },
    { type: 'result', subtype: 'success', result: '完成' },
  ];
  writeFileSync(
    join(mock.cwd, 'progress.jsonl'),
    events.map((event) => JSON.stringify(event)).join('\n'),
  );
  const progress: WorkerProgressUpdate[] = [];
  await runClaudeWorker({
    ...mock,
    env: { ...mock.env, ANTHROPIC_API_KEY: secret },
    prompt: 'progress',
    onProgress: (event) => progress.push(event),
  });
  assert.deepEqual(
    progress.map(({ kind }) => kind),
    ['phase', 'thinking', 'read', 'edit', 'command', 'output', 'output'],
  );
  assert.deepEqual(progress.slice(2, 5), [
    { kind: 'read', phase: '读文件', summary: '读取工作区: [redacted].txt' },
    { kind: 'edit', phase: '改文件', summary: '修改文件: foo.ts' },
    { kind: 'command', phase: '执行命令', summary: '执行命令: pnpm test [redacted]' },
  ]);
  assert.ok(!JSON.stringify(progress).includes(secret));
});
