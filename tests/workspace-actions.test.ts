import assert from 'node:assert/strict';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import test from 'node:test';
import { createWorkspaceActions } from '../src/core/workspace-actions.ts';
import { CONVERSATION_SEARCH_LIMIT } from '../src/shared/conversation-search.ts';
import { tempDir } from './helpers.ts';

const conversationId = '6f17935b-d1e2-4990-bf93-3d78c2d36263';

function fixture(t: Parameters<typeof tempDir>[0], platform: NodeJS.Platform = 'darwin') {
  const home = tempDir(t);
  const brainDir = join(home, 'brain');
  const conversationsDir = join(home, 'conversations');
  const downloadsDir = join(home, 'export');
  const installed = new Set<string>();
  const calls: [string, string[]][] = [];
  const actions = createWorkspaceActions({
    home,
    platform,
    brainDir,
    conversationsDir,
    downloadsDir,
    exists: (path) => installed.has(path),
    run: async (command, args) => {
      calls.push([command, args]);
    },
  });
  const logs = join(brainDir, conversationId, '.system_generated', 'logs');
  return { actions, home, conversationsDir, downloadsDir, installed, calls, logs };
}

test('detects macOS editors from system and user bundles and PATH', (t) => {
  const { actions, home, installed, calls } = fixture(t);
  const defaultEditor = { id: 'default', label: '系统默认', command: 'open', supportsLine: false };
  assert.deepEqual(actions.detectEditors(), [defaultEditor]);
  const code = '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code';
  const zed = join(home, 'Applications/Zed.app/Contents/MacOS/cli');
  const path = (process.env.PATH ?? '').split(delimiter).find(isAbsolute);
  assert.ok(path);
  const cursor = join(path, 'cursor');
  installed.add(code).add(cursor).add(zed).add(join(home, 'Applications/Antigravity.app'));
  assert.deepEqual(actions.detectEditors(), [
    defaultEditor,
    { id: 'vscode', label: 'Visual Studio Code', command: code, supportsLine: true },
    { id: 'cursor', label: 'Cursor', command: cursor, supportsLine: true },
    { id: 'zed', label: 'Zed', command: zed, supportsLine: true },
    { id: 'antigravity', label: 'Antigravity', command: 'open', supportsLine: false },
  ]);
  installed.delete(code);
  installed.add('/Applications/Visual Studio Code.app');
  assert.deepEqual(actions.detectEditors()[1], {
    id: 'vscode',
    label: 'Visual Studio Code',
    command: 'open',
    supportsLine: false,
  });
  assert.deepEqual(calls, []);

  const linux = fixture(t, 'linux');
  linux.installed.add(code).add(cursor);
  assert.deepEqual(
    linux.actions.detectEditors().map(({ id }) => id),
    ['cursor'],
  );
});

test('passes literal file paths and optional positions as execFile arguments', async (t) => {
  const { actions, installed, home, calls } = fixture(t);
  const name = 'space ; "quote" $(ignored).txt';
  const path = join(home, name);
  writeFileSync(path, '');
  const code = join(home, 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code');
  const cursor = '/Applications/Cursor.app/Contents/Resources/app/bin/cursor';
  const zed = '/Applications/Zed.app/Contents/MacOS/cli';
  installed.add(code).add(cursor).add(zed);

  assert.deepEqual(await actions.openFile({ path: `~/${name}` }), { opened: true });
  await actions.openFile({ path, editor: 'reveal' });
  await actions.openFile({ path, editor: 'vscode', line: 11, column: 4 });
  await actions.openFile({ path, editor: 'cursor', line: 5 });
  await actions.openFile({ path, editor: 'cursor' });
  await actions.openFile({ path, editor: 'zed', line: 12, column: 7 });
  await actions.openFile({ path, editor: 'antigravity' });
  installed.delete(code);
  await actions.openFile({ path, editor: 'vscode', line: 9 });
  installed.delete(cursor);
  await actions.openFile({ path, editor: 'cursor' });
  assert.deepEqual(calls, [
    ['open', [path]],
    ['open', ['-R', path]],
    [code, ['-g', `${path}:11:4`]],
    [cursor, ['-g', `${path}:5`]],
    [cursor, [path]],
    [zed, [`${path}:12:7`]],
    ['open', ['-a', 'Antigravity', path]],
    ['open', ['-a', 'Visual Studio Code', path]],
    ['open', ['-a', 'Cursor', path]],
  ]);
});

test('rejects invalid file inputs before launching any command', async (t) => {
  const { actions, home, calls } = fixture(t);
  for (const path of [
    '',
    '  ',
    'relative/path',
    'foo/../bar',
    '~someone/file',
    '/x\nfile',
    '/x\0file',
    '/x\u0085file',
    '/' + 'x'.repeat(4096),
  ]) {
    await assert.rejects(actions.openFile({ path }), /路径/);
  }
  await assert.rejects(actions.openFile({ path: '~/../' }), /主目录/);
  await assert.rejects(actions.openFile({ path: join(home, 'missing') }), /不存在/);
  await assert.rejects(actions.openFile({ path: home, line: 0 }), /参数/);
  await assert.rejects(actions.openFile({ path: home, column: 1.5 }), /参数/);
  assert.deepEqual(calls, []);
});

test('exports private UTF-8 Markdown atomically with ordered turns and optional tool names', async (t) => {
  const { actions, logs, downloadsDir, calls } = fixture(t);
  mkdirSync(logs, { recursive: true });
  const rows = [
    { type: 'USER_INPUT', content: '你好，**世界**。' },
    {
      type: 'PLANNER_RESPONSE',
      content: '第一段\n\n```ts\nconst n = 1;\n```',
      thinking: 'private reasoning',
      tool_calls: [
        { name: 'read_file', args: { API_KEY: 'private-credential' }, result: 'secret-result' },
        { function: { name: 'run_command', arguments: 'secret-command' } },
        { name: 'bad`\nname' },
        { name: 'sk-secret-as-name' },
      ],
    },
    { type: 'GENERIC', content: 'secret tool log', tool_calls: [{ name: 'read_file' }] },
    { type: 'PLANNER_RESPONSE', text: '第二段' },
    { type: 'USER_INPUT', user_input: { user_response: '第二个问题' } },
    { type: 'PLANNER_RESPONSE', content: '第二轮回答' },
  ];
  writeFileSync(
    join(logs, 'transcript.jsonl'),
    rows.map((row) => JSON.stringify(row)).join('\n') + '\n{"type":',
  );
  const title = '../../方案 <草稿>：第一版';
  const [plain, withTools] = await Promise.all([
    actions.exportMarkdown({ conversationId, title }),
    actions.exportMarkdown({ conversationId, title, includeTools: true }),
  ]);
  assert.notEqual(plain.path, withTools.path);
  for (const result of [plain, withTools]) {
    assert.equal(dirname(result.path), downloadsDir);
    assert.match(basename(result.path), /^aether-方案-草稿-第一版-[\w.-]+\.md$/);
    assert.equal(result.turns, 2);
    assert.equal(result.bytes, statSync(result.path).size);
    if (process.platform !== 'win32') assert.equal(statSync(result.path).mode & 0o777, 0o600);
    const body = readFileSync(result.path, 'utf8');
    assert.ok(body.startsWith('# ../../方案 \\<草稿\\>：第一版\n\n'));
    assert.ok(body.includes(`会话 ID：\`${conversationId}\``));
    assert.match(body, /导出时间：\d{4}-\d\d-\d\dT/);
    assert.ok(body.includes('## 第 1 轮\n\n### 用户提问\n\n你好，**世界**。\n\n### 助手回复'));
    assert.ok(body.includes('```ts\nconst n = 1;\n```\n\n第二段'));
    assert.match(body, /## 第 2 轮[\s\S]*第二个问题[\s\S]*第二轮回答/);
    assert.doesNotMatch(body, /private|secret|API_KEY|bad/);
  }
  assert.doesNotMatch(readFileSync(plain.path, 'utf8'), /### 工具|read_file/);
  const toolBody = readFileSync(withTools.path, 'utf8');
  assert.ok(toolBody.includes('### 工具\n\n- `read_file`\n- `run_command`\n- `工具名已隐藏`'));
  assert.equal(toolBody.match(/read_file/g)?.length, 1);
  assert.equal(readdirSync(downloadsDir).length, 2);
  assert.deepEqual(calls, []);
});

test('falls back to the full transcript or reports an unavailable text export', async (t) => {
  const { actions, logs, conversationsDir } = fixture(t);
  await assert.rejects(actions.exportMarkdown({ conversationId: '../elsewhere' }), /ID/);
  await assert.rejects(actions.exportMarkdown({ conversationId }), /找不到/);
  mkdirSync(conversationsDir);
  writeFileSync(join(conversationsDir, `${conversationId}.db`), 'placeholder');
  await assert.rejects(actions.exportMarkdown({ conversationId }), /会话数据库无法/);
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'transcript.jsonl'), '{"type":"GENERIC"}\n');
  writeFileSync(
    join(logs, 'transcript_full.jsonl'),
    '{"type":"USER_INPUT","content":"仅一条提问"}\n',
  );
  const result = await actions.exportMarkdown({ conversationId });
  assert.ok(basename(result.path).startsWith(`aether-${conversationId}-`));
  assert.match(readFileSync(result.path, 'utf8'), /仅一条提问/);
});

test('rejects symlinks in transcript directories and at the transcript file', async (t) => {
  const { actions, home, logs } = fixture(t);
  const outside = join(home, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'transcript.jsonl'), '{"type":"USER_INPUT","content":"private"}');
  mkdirSync(dirname(logs), { recursive: true });
  symlinkSync(outside, logs, 'dir');
  await assert.rejects(actions.exportMarkdown({ conversationId }), /符号链接/);
  await assert.rejects(actions.turnSummaries({ conversationId }), /符号链接/);
  await assert.rejects(
    actions.searchConversation({ conversationId, query: 'private', scope: 'all' }),
    /符号链接/,
  );

  const separate = fixture(t);
  mkdirSync(separate.logs, { recursive: true });
  symlinkSync(join(outside, 'transcript.jsonl'), join(separate.logs, 'transcript.jsonl'), 'file');
  await assert.rejects(separate.actions.exportMarkdown({ conversationId }), { code: 'ELOOP' });
  await assert.rejects(separate.actions.turnSummaries({ conversationId }), { code: 'ELOOP' });
  await assert.rejects(
    separate.actions.searchConversation({ conversationId, query: 'private', scope: 'all' }),
    { code: 'ELOOP' },
  );
});

test('summarizes user input from complete local history while preserving empty turn positions', async (t) => {
  const { actions, logs, calls } = fixture(t);
  assert.deepEqual(await actions.turnSummaries({ conversationId }), { summaries: [] });
  await assert.rejects(actions.turnSummaries({ conversationId: '../outside' }), /ID/);
  mkdirSync(logs, { recursive: true });
  const recent = { type: 'USER_INPUT', user_input: { user_response: ' Last\t question  ' } };
  writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify(recent));
  assert.deepEqual(await actions.turnSummaries({ conversationId }), {
    summaries: ['Last question'],
  });
  const rows = [
    { type: 'PLANNER_RESPONSE', content: '<USER_REQUEST>Model output</USER_REQUEST>' },
    { type: 'SYSTEM_MESSAGE', content: 'System output' },
    {
      type: 'USER_INPUT',
      content:
        '<CONTEXT_SUMMARY>Old context</CONTEXT_SUMMARY> Outside text ' +
        '<USER_REQUEST>  First\n<ADDITIONAL_METADATA>Internal\nmetadata</ADDITIONAL_METADATA>  question   </USER_REQUEST>' +
        '<SYSTEM_MESSAGE>Internal system message</SYSTEM_MESSAGE> Outside reply',
    },
    { type: 'PLANNER_RESPONSE', content: 'Exclude the reply' },
    { type: 'USER_INPUT' },
    { type: 'PLANNER_RESPONSE', content: 'Reply for an empty input' },
    {
      type: 'USER_INPUT',
      text: 'Plain<CONTEXT_SUMMARY>Ignore this</CONTEXT_SUMMARY> question</USER_REQUEST>',
    },
    { type: 'USER_INPUT', text: '🙂'.repeat(61) },
    recent,
  ];
  writeFileSync(
    join(logs, 'transcript_full.jsonl'),
    rows.map((row) => JSON.stringify(row)).join('\n') + '\n{"type":',
  );
  assert.deepEqual(await actions.turnSummaries({ conversationId }), {
    summaries: ['First question', '', 'Plain question', '🙂'.repeat(59) + '…', 'Last question'],
  });
  assert.deepEqual(calls, []);
});

test('does not produce turn summaries from system records, replies or metadata-only input', async (t) => {
  const { actions, logs } = fixture(t);
  mkdirSync(logs, { recursive: true });
  const rows = [
    { type: 'SYSTEM_MESSAGE', content: 'System instructions' },
    { type: 'USER_INPUT', content: '<ADDITIONAL_METADATA>Internal</ADDITIONAL_METADATA>' },
    { type: 'PLANNER_RESPONSE', content: 'Model output' },
  ];
  writeFileSync(join(logs, 'transcript.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n'));
  assert.deepEqual(await actions.turnSummaries({ conversationId }), { summaries: [] });
});

test('searches complete local history for literal user and assistant matches', async (t) => {
  const { actions, logs, calls } = fixture(t);
  const params = { conversationId, query: 'needle [v1]', scope: 'all' } as const;
  assert.deepEqual(await actions.searchConversation(params), { hits: [] });
  await assert.rejects(
    actions.searchConversation({ ...params, conversationId: '../elsewhere' }),
    /ID/,
  );
  mkdirSync(logs, { recursive: true });
  const recent = { type: 'USER_INPUT', user_input: { user_response: 'Ask Needle [V1]' } };
  writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify(recent));
  assert.equal((await actions.searchConversation(params)).hits[0]?.turn, 1);
  const full = [
    { type: 'USER_INPUT', content: 'First question' },
    { type: 'PLANNER_RESPONSE', content: 'Agent says: Earlier\n NEEDLE [V1]' },
    { type: 'GENERIC', content: 'tool needle [v1]' },
    { type: 'USER_INPUT' },
    recent,
    { type: 'PLANNER_RESPONSE', text: '智能体说 ： needle [v1] again' },
    ...Array.from({ length: CONVERSATION_SEARCH_LIMIT }, (_, index) => ({
      type: 'USER_INPUT',
      text: `needle [v1] ${index}`,
    })),
  ];
  writeFileSync(
    join(logs, 'transcript_full.jsonl'),
    full.map((row) => JSON.stringify(row)).join('\n') + '\n{"type":',
  );
  const [{ hits }, assistant, user] = await Promise.all([
    actions.searchConversation(params),
    actions.searchConversation({ ...params, scope: 'assistant' }),
    actions.searchConversation({ ...params, scope: 'user' }),
  ]);
  assert.equal(hits.length, CONVERSATION_SEARCH_LIMIT);
  assert.deepEqual(hits.slice(0, 3), [
    {
      turn: 1,
      role: 'AI',
      before: 'Earlier ',
      match: 'NEEDLE [V1]',
      after: '',
      anchorText: 'Earlier NEEDLE [V1]',
    },
    {
      turn: 3,
      role: '用户',
      before: 'Ask ',
      match: 'Needle [V1]',
      after: '',
      anchorText: 'Ask Needle [V1]',
    },
    {
      turn: 3,
      role: 'AI',
      before: '',
      match: 'needle [v1]',
      after: ' again',
      anchorText: 'needle [v1] again',
    },
  ]);
  assert.deepEqual(assistant.hits, [hits[0], hits[2]]);
  assert.equal(user.hits.length, CONVERSATION_SEARCH_LIMIT);
  assert.ok(user.hits.every(({ role }) => role === '用户'));
  assert.deepEqual(calls, []);
});
