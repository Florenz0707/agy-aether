import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  askDirectApi,
  runDirectApiWorker,
  testDirectApiProvider,
} from '../src/mcp/providers/direct-api.ts';
import { createWorkspaceTools } from '../src/mcp/providers/workspace-tools.ts';
import {
  DIRECT_API_PROTOCOLS,
  type DirectApiProtocol,
  type ProviderMetadata,
  type WorkerProgressUpdate,
} from '../src/shared/subagents.ts';
import { tempDir } from './helpers.ts';

type Wire = Record<string, unknown>;
interface RequestData {
  path: string;
  headers: Headers;
  body: Wire;
}

async function server(t: TestContext, respond: (request: RequestData) => Wire | Response) {
  const requests: RequestData[] = [];
  function handle(path: string, headers: Headers, body: string) {
    const request = { path, headers, body: JSON.parse(body) as Wire };
    requests.push(request);
    const response = respond(request);
    return response instanceof Response ? response : Response.json(response);
  }
  const mock = createServer(async (request, response) => {
    if (request.url === '/__probe') {
      response.writeHead(204);
      response.end();
      return;
    }
    const parts: Buffer[] = [];
    for await (const chunk of request) parts.push(Buffer.from(chunk));
    const result = handle(
      request.url ?? '',
      new Headers(request.headers as Record<string, string>),
      Buffer.concat(parts).toString(),
    );
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(await result.text());
  });
  const closeMock = () =>
    new Promise<void>((resolve) => {
      mock.closeAllConnections();
      mock.close(() => resolve());
    });
  try {
    await new Promise<void>((ready, reject) => {
      mock.once('error', reject);
      mock.listen(0, '127.0.0.1', ready);
    });
    const address = mock.address();
    assert.ok(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    await fetch(origin + '/__probe');
    t.after(closeMock);
    return { baseUrl: origin + '/v1', requests };
  } catch (error) {
    if (mock.listening) await closeMock();
    const cause = error instanceof Error ? error.cause : undefined;
    const code =
      (error instanceof Error && 'code' in error ? String(error.code) : '') ||
      (cause instanceof Error && 'code' in cause ? String(cause.code) : '');
    if (!['EACCES', 'EPERM'].includes(code)) throw error;
    t.diagnostic(
      'Loopback HTTP denied by runtime sandbox. Exercising HTTP request/response shapes through injected fetch.',
    );
    const fetchMock: typeof fetch = async (resource, options) => {
      const request = new Request(resource, options);
      return handle(new URL(request.url).pathname, request.headers, await request.text());
    };
    return { baseUrl: 'http://127.0.0.1/v1', requests, fetch: fetchMock };
  }
}

const apiKey = 'fixture-private-key';
const model = 'Fixture-Model';
const makeProvider = (protocol: DirectApiProtocol, baseUrl: string): ProviderMetadata => ({
  id: 'fixture',
  name: 'Fixture',
  protocol,
  baseUrl,
  models: [model],
  defaultModel: model,
  enabled: true,
});

const paths = {
  openai: '/v1/chat/completions',
  'openai-responses': '/v1/responses',
  anthropic: '/v1/messages',
  gemini: '/v1/models/Fixture-Model:generateContent',
};
const answer = 'fixture reply';
const calls = [
  { id: 'list', name: 'list_dir', args: {} },
  { id: 'glob', name: 'glob_files', args: { pattern: '**/*.txt' } },
  { id: 'search', name: 'search_files', args: { query: 'first' } },
  { id: 'read', name: 'read_file', args: { path: 'initial.txt' } },
  {
    id: 'edit',
    name: 'edit_file',
    args: { path: 'initial.txt', oldText: 'first', newText: 'second' },
  },
  { id: 'write', name: 'write_file', args: { path: 'generated.txt', content: 'created' } },
  { id: 'run', name: 'run_command', args: { command: 'echo', args: ['command-result'] } },
];
type FixtureCall = (typeof calls)[number];

function response(protocol: DirectApiProtocol, invoked: FixtureCall[] = []) {
  switch (protocol) {
    case 'openai':
      return {
        choices: [
          {
            message: {
              role: 'assistant',
              content: invoked.length ? null : answer,
              ...(invoked.length
                ? {
                    tool_calls: invoked.map(({ id, name, args }) => ({
                      id,
                      type: 'function',
                      function: { name, arguments: JSON.stringify(args) },
                    })),
                  }
                : {}),
            },
          },
        ],
        usage: {
          prompt_tokens: 5,
          completion_tokens: 3,
          prompt_tokens_details: { cached_tokens: 2 },
        },
      };
    case 'openai-responses':
      return {
        output: invoked.length
          ? [
              { type: 'reasoning', id: 'rs_test', encrypted_content: 'opaque' },
              ...invoked.map(({ id, name, args }) => ({
                type: 'function_call',
                call_id: id,
                name,
                arguments: JSON.stringify(args),
              })),
            ]
          : [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: answer }],
              },
            ],
        usage: { input_tokens: 5, output_tokens: 3, input_tokens_details: { cached_tokens: 2 } },
      };
    case 'anthropic':
      return {
        content: invoked.length
          ? invoked.map(({ id, name, args }) => ({ type: 'tool_use', id, name, input: args }))
          : [{ type: 'text', text: answer }],
        usage: { input_tokens: 3, cache_read_input_tokens: 2, output_tokens: 3 },
      };
    case 'gemini':
      return {
        candidates: [
          {
            content: {
              role: 'model',
              parts: invoked.length
                ? invoked.map(({ id, name, args }) => ({
                    functionCall: { id, name, args },
                    thoughtSignature: 'opaque',
                  }))
                : [{ text: 'internal thought', thought: true }, { text: answer }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 5,
          candidatesTokenCount: 2,
          thoughtsTokenCount: 1,
          cachedContentTokenCount: 2,
        },
      };
  }
}

for (const protocol of DIRECT_API_PROTOCOLS) {
  test(
    protocol + ' authenticates, decodes usage, and continues with the protocol tool pairing',
    async (t) => {
      let index = 0;
      const fixture = await server(t, () => response(protocol, ++index === 3 ? calls : []));
      const provider = makeProvider(protocol, fixture.baseUrl);
      const options = { ...fixture, provider, apiKey, prompt: 'hello' };
      const single = await askDirectApi(options);
      assert.equal(single.text, answer);
      assert.deepEqual(single.usage, {
        inputTokens: 5,
        outputTokens: 3,
        cachedInputTokens: 2,
        totalTokens: 8,
      });
      assert.equal((await testDirectApiProvider(options)).ok, true);
      const request = fixture.requests[0];
      assert.ok(request);
      assert.equal(request.path, paths[protocol]);
      assert.equal(
        request.headers.get(
          protocol === 'anthropic'
            ? 'x-api-key'
            : protocol === 'gemini'
              ? 'x-goog-api-key'
              : 'authorization',
        ),
        protocol.startsWith('openai') ? 'Bearer ' + apiKey : apiKey,
      );
      if (protocol === 'anthropic')
        assert.equal(request.headers.get('anthropic-version'), '2023-06-01');
      assert.equal(request.body.model, protocol === 'gemini' ? undefined : model);
      assert.match(JSON.stringify(request.body), /hello/);

      const cwd = tempDir(t);
      writeFileSync(join(cwd, 'initial.txt'), 'first');
      const result = await runDirectApiWorker({ ...options, cwd, maxSteps: 3 });
      assert.equal(result.text, answer);
      assert.equal(result.steps, 2);
      assert.equal(result.usage.totalTokens, 16);
      assert.deepEqual(result.touchedFiles, ['generated.txt', 'initial.txt']);
      assert.equal(readFileSync(join(cwd, 'initial.txt'), 'utf8'), 'second');
      assert.equal(readFileSync(join(cwd, 'generated.txt'), 'utf8'), 'created');
      assert.match(JSON.stringify(fixture.requests[2]?.body.tools), /run_command/);
      const followup = JSON.stringify(fixture.requests[3]?.body);
      assert.match(followup, /first/);
      assert.match(followup, /initial.txt/);
      assert.match(followup, /generated.txt/);
      const payload = fixture.requests[3]?.body;
      const history = (payload?.messages ?? payload?.input ?? payload?.contents) as Wire[];
      const last = history.at(-1);
      const block = (last?.content ?? last?.parts) as Wire[] | undefined;
      const geminiResult = block?.at(-1)?.functionResponse as
        { response: { output?: string; error?: string } } | undefined;
      const commandResult =
        protocol === 'gemini'
          ? (geminiResult?.response.output ?? geminiResult?.response.error)
          : protocol === 'anthropic'
            ? block?.at(-1)?.content
            : (last?.content ?? last?.output);
      assert.equal(typeof commandResult, 'string');
      assert.match(
        String(commandResult),
        /command-result|sandbox_apply|sandbox is unavailable|sandbox-exec|bwrap|Operation not permitted/,
      );
      assert.match(
        followup,
        {
          openai: /tool_call_id/,
          'openai-responses': /function_call_output/,
          anthropic: /tool_use_id/,
          gemini: /functionResponse/,
        }[protocol],
      );
      if (protocol === 'gemini' || protocol === 'openai-responses')
        assert.match(followup, /opaque/);
    },
  );
}

test('Direct-API emits progress for each model round and redacts workspace tool targets', async (t) => {
  const cwd = tempDir(t);
  const path = apiKey + '.txt';
  writeFileSync(join(cwd, path), 'input');
  let round = 0;
  const fixture = await server(t, () => {
    if (++round > 1) return response('openai', []);
    return {
      choices: [
        {
          message: {
            tool_calls: [
              { id: 'read', function: { name: 'read_file', arguments: JSON.stringify({ path }) } },
              {
                id: 'edit',
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({ path, content: 'output' }),
                },
              },
              {
                id: 'command',
                function: { name: 'run_command', arguments: JSON.stringify({ command: apiKey }) },
              },
              { id: 'other', function: { name: 'other_tool', arguments: '{}' } },
            ],
          },
        },
      ],
    };
  });
  const progress: WorkerProgressUpdate[] = [];
  await runDirectApiWorker({
    ...fixture,
    cwd,
    provider: makeProvider('openai', fixture.baseUrl),
    apiKey,
    prompt: 'progress',
    onProgress: (event) => progress.push(event),
  });
  assert.deepEqual(progress, [
    { kind: 'thinking', phase: '思考中', summary: '第 1 轮推理中' },
    { kind: 'read', phase: '读文件', summary: '读取工作区: [redacted].txt' },
    { kind: 'edit', phase: '改文件', summary: '修改文件: [redacted].txt' },
    { kind: 'command', phase: '执行命令', summary: '执行命令: [redacted]' },
    { kind: 'tool', phase: '调用工具', summary: '调用工具: other_tool' },
    { kind: 'thinking', phase: '思考中', summary: '第 2 轮推理中' },
    { kind: 'output', phase: '生成结果', summary: '正在生成任务结果' },
  ]);
});

test('workspace permission, bounds, symlinks, and step caps precede model-supplied actions', async (t) => {
  const cwd = tempDir(t);
  const outside = tempDir(t);
  const secret = join(outside, 'private.txt');
  writeFileSync(secret, 'private-exterior');
  mkdirSync(join(cwd, 'src'));
  symlinkSync(outside, join(cwd, 'shortcut'));
  symlinkSync(secret, join(cwd, 'alias.txt'));
  const write = createWorkspaceTools({ cwd, permission: 'workspace-write' });
  for (const path of [
    '../private.txt',
    secret,
    'shortcut/private.txt',
    'alias.txt',
    'src/../../private.txt',
  ])
    assert.equal((await write.execute('read_file', { path })).ok, false);
  assert.equal(
    (await write.execute('write_file', { path: 'shortcut/new.txt', content: 'escaped' })).ok,
    false,
  );
  assert.equal(existsSync(join(outside, 'new.txt')), false);
  assert.equal(
    (await write.execute('write_file', { path: 'src/new.txt', content: 'local' })).ok,
    true,
  );
  assert.deepEqual(write.touchedFiles(), ['src/new.txt']);
  const fixture = await server(t, () => response('openai', calls.slice(4)));
  const options = {
    ...fixture,
    provider: makeProvider('openai', fixture.baseUrl),
    cwd,
    prompt: 'test',
  };
  await assert.rejects(
    runDirectApiWorker({ ...options, permission: 'full-access', permissionCeiling: 'read-only' }),
    /full-access/,
  );
  assert.equal(fixture.requests.length, 0);
  const limited = await runDirectApiWorker({
    ...options,
    permissionCeiling: 'read-only',
    maxSteps: 2,
  });
  assert.equal(limited.finishReason, 'step-limit');
  assert.equal(limited.steps, 2);
  assert.deepEqual(limited.touchedFiles, []);
  const definitions = JSON.stringify(fixture.requests[0]?.body.tools);
  for (const name of ['edit_file', 'write_file', 'run_command'])
    assert.ok(!definitions.includes(name));
  const history = fixture.requests[1]?.body.messages as Wire[];
  assert.equal(history.filter((entry) => entry.role === 'tool').length, 3);
  assert.ok(
    history
      .filter((entry) => entry.role === 'tool')
      .every((entry) => /unavailable/.test(String(entry.content))),
  );
});

test('provider connectivity and ask errors sanitize echoed credentials and block redirects', async (t) => {
  const fixture = await server(t, () =>
    Response.json(
      {
        error: {
          message: 'Credential ' + apiKey + ' rejected. Bearer external-token key=other-key',
        },
      },
      { status: 401 },
    ),
  );
  const options = {
    ...fixture,
    provider: makeProvider('openai', fixture.baseUrl),
    apiKey,
    prompt: 'test',
  };
  const result = await testDirectApiProvider(options);
  assert.equal(result.ok, false);
  assert.match(result.message, /HTTP 401/);
  assert.doesNotMatch(result.message, /fixture-private-key|external-token|other-key/);
  await assert.rejects(
    askDirectApi(options),
    (error: Error) =>
      /401/.test(error.message) &&
      !/fixture-private-key|external-token|other-key/.test(error.message),
  );
  const checked = await testDirectApiProvider({
    ...options,
    fetch: async (_url, init) => {
      assert.equal(init?.redirect, 'error');
      return Response.redirect('http://127.0.0.1/other', 307);
    },
  });
  assert.equal(checked.ok, false);
});

test('run_command confines writes to the workspace or fails closed when the OS sandbox is unavailable', async (t) => {
  const cwd = tempDir(t);
  const outside = tempDir(t);
  const escaped = join(outside, 'escaped.txt');
  symlinkSync(outside, join(cwd, 'shortcut'));
  const tools = createWorkspaceTools({ cwd, permission: 'workspace-write' });
  const result = await tools.execute('run_command', {
    command: 'sh',
    args: [
      '-c',
      'printf local > created.txt; printf escape > "$1"; printf escape > shortcut/linked.txt',
      'sh',
      escaped,
    ],
  });
  assert.equal(existsSync(escaped), false);
  assert.equal(existsSync(join(outside, 'linked.txt')), false);
  const created = join(cwd, 'created.txt');
  if (existsSync(created)) {
    assert.equal(readFileSync(created, 'utf8'), 'local');
    assert.deepEqual(tools.touchedFiles(), ['created.txt']);
    assert.match(
      result.output,
      /denied|not permitted|read-only|no such file|directory nonexistent/i,
    );
  } else {
    assert.match(
      result.output,
      /sandbox_apply|sandbox is unavailable|sandbox-exec|bwrap|Operation not permitted/,
    );
    t.diagnostic(
      'The OS command sandbox is unavailable to this test runner. Verified fail-closed behavior.',
    );
  }
});
