import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { detectClaudeBackend, runClaudeAsk, runClaudeWorker } from '../src/mcp/providers/claude.ts';
import { detectCodexBackend, runCodexAsk, runCodexWorker } from '../src/mcp/providers/codex.ts';
import { tempDir } from './helpers.ts';

function fixture(t: TestContext, kind: 'codex' | 'claude') {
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
      '} else if (kind === "codex") {',
      "  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread' }));",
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
      '-c',
      'approval_policy="never"',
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
        timeoutMs: prompt === 'hard' ? 700 : 1500,
        idleTimeoutMs: 350,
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
