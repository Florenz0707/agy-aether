import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { dirname, isAbsolute, join, matchesGlob, relative, sep } from 'node:path';
import { atomicWrite, hasCode } from '../../core/atomic-fs.ts';
import { isRecord } from '../../shared/protocol.ts';
import type { SubagentPermission } from '../../shared/subagents.ts';
import { allowedEnvironment, findExecutable, runProcess } from './process.ts';

const MAX_TEXT_BYTES = 64 * 1024;
const MAX_EDIT_BYTES = 1024 * 1024;
const MAX_RESULTS = 200;
const MAX_VISITED = 20_000;
const WORKSPACE_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin';

interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: 'string' } | { type: 'array'; items: { type: 'string' } }>;
    required: string[];
    additionalProperties: false;
  };
}

function defineTool(
  name: string,
  description: string,
  required: string[],
  optional: string[] = [],
): ToolDefinition {
  return {
    name,
    description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(
        [...required, ...optional].map((key) => [
          key,
          key === 'args' ? { type: 'array', items: { type: 'string' } } : { type: 'string' },
        ]),
      ),
      required,
      additionalProperties: false,
    },
  };
}

const readTools = [
  defineTool(
    'list_dir',
    'List a workspace directory. The default path is the workspace root.',
    [],
    ['path'],
  ),
  defineTool(
    'glob_files',
    'Find files matching a glob relative to path. The default path is the workspace root.',
    ['pattern'],
    ['path'],
  ),
  defineTool(
    'search_files',
    'Find lines containing literal text, optionally by glob. The default path is the workspace root.',
    ['query'],
    ['path', 'pattern'],
  ),
  defineTool('read_file', 'Read a UTF-8 workspace file (truncated after 64 KiB).', ['path']),
];
const writeTools = [
  defineTool(
    'edit_file',
    'Replace exactly one occurrence of oldText with newText in a workspace file.',
    ['path', 'oldText', 'newText'],
  ),
  defineTool(
    'write_file',
    'Write UTF-8 content to a file inside an existing workspace directory.',
    ['path', 'content'],
  ),
  defineTool(
    'run_command',
    'Run an executable inside the workspace sandbox with an array of arguments.',
    ['command'],
    ['args'],
  ),
];

function pathParts(path: string) {
  if (
    isAbsolute(path) ||
    /^[a-z]:/i.test(path) ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').includes('..')
  )
    throw new Error('Path must stay inside the workspace');
  return path.split('/').filter((part) => part && part !== '.');
}

function inside(root: string, path: string) {
  const suffix = relative(root, path);
  return suffix !== '..' && !suffix.startsWith('..' + sep) && !isAbsolute(suffix);
}

function readText(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw new Error('Expected a regular workspace file');
    const buffer = Buffer.alloc(Math.min(info.size, limit + 1));
    let offset = 0;
    while (offset < buffer.length) {
      const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!bytes) break;
      offset += bytes;
    }
    const content = buffer.subarray(0, Math.min(offset, limit));
    if (content.includes(0)) throw new Error('Expected a UTF-8 text file');
    return { text: content.toString('utf8'), truncated: offset > limit };
  } finally {
    closeSync(fd);
  }
}

function commandArguments(command: string, args: string[], cwd: string) {
  if (process.platform === 'darwin') {
    const scope = '(subpath ' + JSON.stringify(cwd) + ')';
    const system = [
      '/bin',
      '/usr',
      '/System',
      '/Library/Apple',
      '/opt/homebrew',
      '/dev',
      '/private/var/db/dyld',
    ];
    const readable = [
      scope,
      '(literal "/")',
      ...system.map((path) => '(subpath ' + JSON.stringify(path) + ')'),
    ].join(' ');
    const profile = [
      '(version 1)',
      '(deny default)',
      '(allow process-fork process-exec sysctl-read file-map-executable file-read-metadata)',
      '(allow file-read* ' + readable + ')',
      '(allow file-write* ' + scope + ' (literal "/dev/null"))',
    ].join('\n');
    return { command: '/usr/bin/sandbox-exec', args: ['-p', profile, '--', command, ...args] };
  }
  const sandbox =
    process.platform === 'linux' ? findExecutable('bwrap', { PATH: '/usr/bin:/bin' }) : null;
  if (!sandbox) throw new Error('Workspace command sandbox is unavailable');
  const bindings = ['/usr', '/bin', '/lib', '/lib64', '/opt'].flatMap((path) => {
    try {
      lstatSync(path);
      return ['--ro-bind', path, path];
    } catch {
      return [];
    }
  });
  const program = inside(cwd, command) ? '/workspace/' + relative(cwd, command) : command;
  return {
    command: sandbox,
    args: [
      '--unshare-all',
      '--die-with-parent',
      '--new-session',
      ...bindings,
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--bind',
      cwd,
      '/workspace',
      '--setenv',
      'HOME',
      '/workspace',
      '--setenv',
      'TMPDIR',
      '/workspace',
      '--chdir',
      '/workspace',
      '--',
      program,
      ...args,
    ],
  };
}

type WorkspacePermission = Exclude<SubagentPermission, 'full-access'>;

export function createWorkspaceTools({
  cwd,
  permission,
  commandTimeoutMs = 20_000,
  signal,
}: {
  cwd: string;
  permission: SubagentPermission;
  commandTimeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
}) {
  if (permission !== 'read-only' && permission !== 'workspace-write')
    throw new Error('Invalid Direct-API workspace permission');
  const root = realpathSync(cwd);
  if (!lstatSync(root).isDirectory()) throw new Error('Invalid workspace directory');
  const touched = new Set<string>();

  function workspacePath(input: string, newFile = false) {
    const parts = pathParts(input);
    let current = root;
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      try {
        const stat = lstatSync(current);
        if (stat.isSymbolicLink())
          throw new Error('Symbolic links are unavailable in workspace tools');
      } catch (error) {
        if (newFile && index === parts.length - 1 && hasCode(error, 'ENOENT')) {
          if (!inside(root, realpathSync(dirname(current))))
            throw new Error('Path outside workspace');
          return current;
        }
        throw error;
      }
    }
    const canonical = realpathSync(current);
    if (!inside(root, canonical)) throw new Error('Path outside workspace');
    return canonical;
  }

  function visit(start: string, deep: boolean, fn: (path: string, stat: Stats) => boolean) {
    let visited = 0;
    function walk(dir: string): boolean {
      const directory = opendirSync(workspacePath(relative(root, dir).split(sep).join('/')));
      try {
        for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
          if (++visited > MAX_VISITED) return false;
          if (entry.isSymbolicLink()) continue;
          const path = join(dir, entry.name);
          const stat = lstatSync(path);
          if (stat.isSymbolicLink()) continue;
          if (!fn(path, stat)) return false;
          if (deep && stat.isDirectory() && !walk(path)) return false;
        }
        return true;
      } finally {
        directory.closeSync();
      }
    }
    return walk(start);
  }

  function save(path: string, content: string) {
    if (Buffer.byteLength(content) > MAX_EDIT_BYTES) throw new Error('File exceeds write limit');
    let mode = 0o600;
    try {
      const previous = lstatSync(path);
      if (!previous.isFile() || previous.nlink !== 1)
        throw new Error('Expected a regular workspace file');
      mode = previous.mode & 0o777;
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
    }
    const name = relative(root, path).split(sep).join('/');
    atomicWrite(workspacePath(name, true), content, mode);
    touched.add(name);
    return JSON.stringify({ path: name, bytes: Buffer.byteLength(content) });
  }

  function snapshot() {
    const files = new Map<string, string>();
    visit(root, true, (path, stat) => {
      if (stat.isFile())
        files.set(
          relative(root, path),
          [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':'),
        );
      return true;
    });
    return files;
  }

  async function executeCommand(command: string, args: string[]) {
    const env = allowedEnvironment({ PATH: WORKSPACE_PATH, HOME: root, TMPDIR: root, LANG: 'C' });
    const executable = findExecutable(
      command.includes('/') ? workspacePath(command) : command,
      env,
    );
    if (!executable) throw new Error('Workspace command unavailable');
    const sandbox = commandArguments(executable, args, root);
    const before = snapshot();
    const result = await runProcess(sandbox.command, sandbox.args, {
      cwd: root,
      env,
      timeoutMs: commandTimeoutMs,
      maxOutputBytes: MAX_TEXT_BYTES,
      signal,
    });
    const after = snapshot();
    for (const name of new Set([...before.keys(), ...after.keys()]))
      if (before.get(name) !== after.get(name)) touched.add(name.split(sep).join('/'));
    return {
      ok: result.status === 'exited' && result.code === 0,
      output: JSON.stringify({
        status: result.status,
        exitCode: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        truncated: result.truncated,
      }),
    };
  }

  function scan(name: string, args: Record<string, unknown>) {
    const start = workspacePath(stringArg(args, 'path', '.'));
    const pattern = stringArg(args, 'pattern', '**/*');
    pathParts(pattern);
    if (pattern.length > 256) throw new Error('Glob pattern is too long');
    const query = name === 'search_files' ? stringArg(args, 'query') : '';
    if (name === 'search_files' && (!query || query.length > 2048))
      throw new Error('Invalid search text');
    const results: unknown[] = [];
    let searched = 0;
    const complete = visit(start, name !== 'list_dir', (path, stat) => {
      const pathName = relative(root, path).split(sep).join('/');
      if (name === 'list_dir') results.push({ path: pathName, directory: stat.isDirectory() });
      if (
        name !== 'list_dir' &&
        stat.isFile() &&
        stat.nlink === 1 &&
        matchesGlob(relative(start, path).split(sep).join('/'), pattern)
      ) {
        if (name === 'glob_files') results.push(pathName);
        else {
          if ((searched += Math.min(stat.size, MAX_TEXT_BYTES)) > 8 * 1024 * 1024) return false;
          try {
            const { text } = readText(workspacePath(pathName), MAX_TEXT_BYTES);
            for (const [index, line] of text.split('\n').entries()) {
              if (line.includes(query))
                results.push({ path: pathName, line: index + 1, text: line.slice(0, 500) });
              if (results.length >= MAX_RESULTS) return false;
            }
          } catch {
            // The file may be binary or have disappeared since it was visited.
          }
        }
      }
      return results.length < MAX_RESULTS;
    });
    return JSON.stringify({ results, truncated: !complete });
  }

  return {
    definitions: workspaceToolDefinitions(permission),
    touchedFiles: () => [...touched].sort(),
    async execute(name: string, args: unknown): Promise<{ ok: boolean; output: string }> {
      try {
        if (signal?.aborted) throw new Error('Workspace operation cancelled');
        if (!workspaceToolDefinitions(permission).some((tool) => tool.name === name))
          throw new Error('Tool is unavailable under the workspace permission');
        if (!isRecord(args)) throw new Error('Expected a tool arguments object');
        let output: string;
        switch (name) {
          case 'list_dir':
          case 'glob_files':
          case 'search_files':
            output = scan(name, args);
            break;
          case 'read_file':
            output = JSON.stringify(
              readText(workspacePath(stringArg(args, 'path')), MAX_TEXT_BYTES),
            );
            break;
          case 'edit_file': {
            const path = workspacePath(stringArg(args, 'path'));
            const { text, truncated } = readText(path, MAX_EDIT_BYTES);
            const oldText = stringArg(args, 'oldText');
            const offset = text.indexOf(oldText);
            if (truncated || !oldText || offset < 0 || offset !== text.lastIndexOf(oldText))
              throw new Error('Edit requires one exact match in a file within the edit limit');
            output = save(
              path,
              text.slice(0, offset) +
                stringArg(args, 'newText') +
                text.slice(offset + oldText.length),
            );
            break;
          }
          case 'write_file':
            output = save(workspacePath(stringArg(args, 'path'), true), stringArg(args, 'content'));
            break;
          case 'run_command': {
            const argv: unknown = args.args ?? [];
            if (
              !Array.isArray(argv) ||
              argv.length > 128 ||
              !argv.every(
                (arg): arg is string =>
                  typeof arg === 'string' && arg.length <= 8192 && !arg.includes('\0'),
              )
            )
              throw new Error('Invalid command arguments');
            return await executeCommand(stringArg(args, 'command'), argv);
          }
          default:
            throw new Error('Unknown workspace tool');
        }
        return { ok: true, output };
      } catch (error) {
        const message =
          error instanceof Error && !('code' in error)
            ? error.message
            : 'Workspace operation failed';
        return { ok: false, output: message };
      }
    },
  };
}

function stringArg(args: Record<string, unknown>, name: string, fallback?: string) {
  const value = args[name] ?? fallback;
  if (typeof value !== 'string') throw new Error('Missing tool parameter: ' + name);
  return value;
}

export function workspaceToolDefinitions(permission: WorkspacePermission) {
  return permission === 'workspace-write' ? [...readTools, ...writeTools] : [...readTools];
}
