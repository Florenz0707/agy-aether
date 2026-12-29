import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, existsSync, statSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import {
  CONVERSATION_SEARCH_LIMIT,
  conversationSearchHit,
  conversationSearchPattern,
  normalizeConversationMessageText,
  summarizeConversationTurn,
  type ConversationSearchHit,
  type ConversationSearchInput,
} from '../shared/conversation-search.ts';
import {
  isConversationSearchInput,
  isExportMarkdownInput,
  isOpenFileInput,
  isRecord,
  isTurnSummariesInput,
  type ExportMarkdownInput,
  type ExportMarkdownResult,
  type OpenFileInput,
  type WorkspaceEditor,
} from '../shared/protocol.ts';
import { atomicWrite, hasCode } from './atomic-fs.ts';

interface WorkspaceActionsOptions {
  brainDir: string;
  conversationsDir: string;
  platform?: NodeJS.Platform;
  home?: string;
  downloadsDir?: string;
  run?: (command: string, args: string[]) => Promise<unknown>;
  exists?: (path: string) => boolean;
}

const cliEditors = {
  vscode: { app: 'Visual Studio Code', bin: 'Contents/Resources/app/bin/code', cli: 'code' },
  cursor: { app: 'Cursor', bin: 'Contents/Resources/app/bin/cursor', cli: 'cursor' },
  zed: { app: 'Zed', bin: 'Contents/MacOS/cli', cli: 'zed' },
} as const;
const cliEditorIds = ['vscode', 'cursor', 'zed'] as const;
const transcriptNames = ['transcript.jsonl', 'transcript_full.jsonl'] as const;
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;

interface MarkdownTurn {
  user: string;
  replies: string[];
  tools: Set<string>;
}

function messageText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!isRecord(value)) return '';
  const text = value.text ?? value.user_response ?? value.content;
  return typeof text === 'string' ? text.trim() : '';
}

function addToolNames(turn: MarkdownTurn, calls: unknown) {
  if (!Array.isArray(calls)) return;
  for (const call of calls) {
    if (!isRecord(call)) continue;
    const details = isRecord(call.function) ? call.function : call;
    const name = details.name ?? call.tool_name ?? call.toolName;
    if (typeof name !== 'string' || !name) continue;
    const safe =
      /^[a-z][a-z0-9_-]{0,79}$/i.test(name) &&
      !/^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)/i.test(name);
    turn.tools.add(safe ? name : '工具名已隐藏');
  }
}

async function readTurns(path: string, includeTools: boolean) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_TRANSCRIPT_BYTES) {
      throw new Error('会话记录不是普通文件或超过读取大小限制');
    }
    const turns: MarkdownTurn[] = [];
    if (stat.size === 0) return turns;
    const stream = file.createReadStream({ end: stat.size - 1, autoClose: false });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    let current: MarkdownTurn | undefined;
    try {
      for await (const line of lines) {
        let row: unknown;
        try {
          row = JSON.parse(line);
        } catch {
          // The transcript can end in a partial record while the host writes it.
          continue;
        }
        if (!isRecord(row)) continue;
        if (row.type === 'USER_INPUT') {
          current = {
            user: messageText(row.user_input ?? row.content ?? row.text),
            replies: [],
            tools: new Set(),
          };
          turns.push(current);
        } else if (current && row.type === 'PLANNER_RESPONSE') {
          const reply = messageText(row.content ?? row.text ?? row.response);
          if (reply) current.replies.push(reply);
        }
        if (current && includeTools && (row.type === 'PLANNER_RESPONSE' || row.type === 'GENERIC'))
          addToolNames(current, row.tool_calls);
      }
    } finally {
      lines.close();
      stream.destroy();
    }
    return turns;
  } finally {
    await file.close();
  }
}

function hasTurnText({ user, replies, tools }: MarkdownTurn) {
  return !!user || replies.length > 0 || tools.size > 0;
}

async function transcriptTurns(
  brainDir: string,
  conversationId: string,
  includeTools: boolean,
  names: readonly string[] = transcriptNames,
) {
  try {
    const root = await realpath(brainDir);
    const logs = join(root, conversationId, '.system_generated', 'logs');
    if ((await realpath(logs)) !== logs) throw new Error('会话记录目录包含符号链接');
    for (const name of names) {
      try {
        const turns = await readTurns(join(logs, name), includeTools);
        if (turns.some(hasTurnText)) return turns;
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error;
      }
    }
  } catch (error) {
    if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTDIR')) throw error;
  }
  return [];
}

function markdown(title: string, id: string, date: Date, turns: MarkdownTurn[]) {
  const sections = [
    `# ${title.replace(/[\\\x60*_[\]<>#&]/g, '\\$&')}`,
    `会话 ID：\`${id}\`  \n导出时间：${date.toISOString()}`,
  ];
  for (const [index, { user, replies, tools }] of turns.entries()) {
    sections.push(`## 第 ${index + 1} 轮`);
    if (user) sections.push('### 用户提问', user);
    if (replies.length) sections.push('### 助手回复', ...replies);
    if (tools.size) sections.push('### 工具', [...tools].map((name) => `- \`${name}\``).join('\n'));
  }
  return sections.join('\n\n') + '\n';
}

export function createWorkspaceActions({
  brainDir,
  conversationsDir,
  platform = process.platform,
  home = homedir(),
  downloadsDir = join(home, 'Downloads'),
  run = promisify(execFile),
  exists = existsSync,
}: WorkspaceActionsOptions) {
  const mac = platform === 'darwin';
  function appPath(name: string, bin?: string) {
    if (!mac) return undefined;
    return ['/Applications', join(home, 'Applications')]
      .map((directory) => join(directory, `${name}.app`, bin ?? ''))
      .find(exists);
  }

  function cliPath(id: (typeof cliEditorIds)[number]) {
    const { app, bin, cli } = cliEditors[id];
    return (
      appPath(app, bin) ??
      (process.env.PATH ?? '')
        .split(delimiter)
        .filter(isAbsolute)
        .map((directory) => join(directory, cli))
        .find(exists)
    );
  }

  function detectEditors(): WorkspaceEditor[] {
    const editors: WorkspaceEditor[] = [];
    if (mac)
      editors.push({ id: 'default', label: '系统默认', command: 'open', supportsLine: false });
    for (const id of cliEditorIds) {
      const { app } = cliEditors[id];
      const cli = cliPath(id);
      if (cli) editors.push({ id, label: app, command: cli, supportsLine: true });
      else if (appPath(app)) editors.push({ id, label: app, command: 'open', supportsLine: false });
    }
    if (appPath('Antigravity')) {
      editors.push({
        id: 'antigravity',
        label: 'Antigravity',
        command: 'open',
        supportsLine: false,
      });
    }
    return editors;
  }

  async function openFile(input: OpenFileInput): Promise<{ opened: true }> {
    if (!isOpenFileInput(input)) throw new Error('文件路径或编辑器参数无效');
    const { editor = 'default', line, column } = input;
    const fromHome = input.path.startsWith('~/');
    const expanded = fromHome ? join(home, input.path.slice(2)) : input.path;
    if (!isAbsolute(expanded) || expanded.length > 4096) throw new Error('需要有效的绝对文件路径');
    const path = resolve(expanded);
    if (fromHome) {
      const child = relative(home, path);
      if (child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child))
        throw new Error('文件路径超出用户主目录');
    }
    if (!statSync(path, { throwIfNoEntry: false })) throw new Error('目标文件或目录不存在');

    if (editor === 'vscode' || editor === 'cursor' || editor === 'zed') {
      const cli = cliPath(editor);
      if (cli) {
        const location =
          line === undefined ? path : `${path}:${line}${column === undefined ? '' : `:${column}`}`;
        try {
          await run(cli, editor !== 'zed' && line !== undefined ? ['-g', location] : [location]);
          return { opened: true };
        } catch (error) {
          if (!mac || (!hasCode(error, 'ENOENT') && !hasCode(error, 'EACCES'))) throw error;
        }
      }
    }
    if (!mac) throw new Error('当前平台不支持所选打开方式');
    if (editor === 'reveal') await run('open', ['-R', path]);
    else if (editor === 'default') await run('open', [path]);
    else
      await run('open', [
        '-a',
        editor === 'antigravity' ? 'Antigravity' : cliEditors[editor].app,
        path,
      ]);
    return { opened: true };
  }

  async function exportMarkdown(input: ExportMarkdownInput): Promise<ExportMarkdownResult> {
    if (!isExportMarkdownInput(input)) throw new Error('会话 ID 或导出选项无效');
    const turns = (
      await transcriptTurns(brainDir, input.conversationId, input.includeTools === true)
    ).filter(hasTurnText);
    if (!turns.length) {
      const database = statSync(join(conversationsDir, `${input.conversationId}.db`), {
        throwIfNoEntry: false,
      });
      throw new Error(
        database?.isFile()
          ? '缺少可导出的对话文本记录，现有会话数据库无法用于 Markdown 导出'
          : '找不到可导出的对话文本记录',
      );
    }
    const { conversationId: id } = input;
    const title = input.title?.trim() || id;
    const slug =
      Array.from(
        title
          .normalize('NFC')
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, ''),
      )
        .slice(0, 36)
        .join('') || id;
    const date = new Date();
    const stamp = date.toISOString().replace(/[:.]/g, '-');
    const path = resolve(downloadsDir, `aether-${slug}-${stamp}-${randomUUID()}.md`);
    const content = markdown(title, id, date, turns);
    atomicWrite(path, content, 0o600, true);
    return { path, bytes: Buffer.byteLength(content), turns: turns.length };
  }

  const pendingHistory = new Map<string, Promise<MarkdownTurn[]>>();

  function readConversationHistory(conversationId: string) {
    let logs = pendingHistory.get(conversationId);
    if (!logs) {
      logs = transcriptTurns(brainDir, conversationId, false, [
        transcriptNames[1],
        transcriptNames[0],
      ]).finally(() => pendingHistory.delete(conversationId));
      pendingHistory.set(conversationId, logs);
    }
    return logs;
  }

  async function turnSummaries(input: { conversationId: string }) {
    if (!isTurnSummariesInput(input)) throw new Error('会话 ID 无效');
    const turns = await readConversationHistory(input.conversationId);
    const summaries = turns.map(({ user }) => summarizeConversationTurn(user));
    return { summaries: summaries.some(Boolean) ? summaries : [] };
  }

  async function searchConversation(input: ConversationSearchInput) {
    if (!isConversationSearchInput(input)) throw new Error('会话 ID 或搜索参数无效');
    const { conversationId, query, scope } = input;
    const pattern = conversationSearchPattern(query.trim().replace(/\s+/g, ' '));
    const hits: ConversationSearchHit[] = [];
    for (const [index, { user, replies }] of (
      await readConversationHistory(conversationId)
    ).entries()) {
      const messages = scope === 'user' ? [user] : [user, ...replies];
      for (const [messageIndex, message] of messages.entries()) {
        if (messageIndex === 0 && scope === 'assistant') continue;
        const role = messageIndex === 0 ? '用户' : 'AI';
        const hit = conversationSearchHit(
          normalizeConversationMessageText(message, role),
          pattern,
          index + 1,
          role,
        );
        if (hit) hits.push(hit);
        if (hits.length === CONVERSATION_SEARCH_LIMIT) return { hits };
      }
    }
    return { hits };
  }

  return { detectEditors, openFile, exportMarkdown, searchConversation, turnSummaries };
}
