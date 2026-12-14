import { homedir } from 'node:os';
import {
  clampPermission,
  isSafeModel,
  redactSensitiveText,
  type CliBackendStatus,
  type ReasoningEffort,
  type SubagentPermission,
} from '../../shared/subagents.ts';
import { allowedEnvironment, findExecutable, runProcess } from './process.ts';

export interface CliBackendOptions {
  command?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
}

export interface CliRunOptions extends CliBackendOptions {
  cwd: string;
  prompt: string;
  model?: string;
  effort?: ReasoningEffort;
  permission?: SubagentPermission;
  permissionCeiling?: SubagentPermission;
  sessionId?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface CliRunResult {
  text: string;
  sessionId: string | null;
  durationMs: number;
  permission: SubagentPermission;
}

const CLI_VARS = {
  codex: ['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'SSL_CERT_FILE'],
  claude: [
    'CLAUDE_CONFIG_DIR',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'SSL_CERT_FILE',
  ],
};

export function cliEnvironment(kind: CliBackendStatus['kind'], options: CliBackendOptions) {
  const env = allowedEnvironment(options.env, CLI_VARS[kind]);
  if (options.home) {
    env.HOME = options.home;
    env.USERPROFILE = options.home;
  }
  return env;
}

function redactCli(text: string, env: NodeJS.ProcessEnv) {
  const secrets = Object.entries(env)
    .filter(([key]) => /(?:KEY|TOKEN)$/.test(key))
    .map(([, value]) => value ?? '');
  return redactSensitiveText(text, secrets);
}

export async function detectCli(
  kind: CliBackendStatus['kind'],
  options: CliBackendOptions,
  modelInfo: { defaultModel: string | null; models: string[] },
): Promise<CliBackendStatus> {
  const env = cliEnvironment(kind, options);
  const command = findExecutable(options.command ?? kind, env);
  let version: string | null = null;
  if (command) {
    const result = await runProcess(command, ['--version'], {
      cwd: options.home ?? env.HOME ?? homedir(),
      env,
      timeoutMs: 3000,
      maxOutputBytes: 4096,
    });
    if (result.status === 'exited' && result.code === 0)
      version =
        redactCli((result.stdout || result.stderr).trim().split('\n')[0] ?? '', env) || null;
  }
  return { kind, command, version, available: version !== null, ...modelInfo };
}

export function cliPermission(
  kind: CliBackendStatus['kind'],
  options: CliRunOptions,
  worker: boolean,
) {
  const ceiling = options.permissionCeiling ?? 'workspace-write';
  return clampPermission(
    options.permission ?? (worker ? 'workspace-write' : 'read-only'),
    ceiling,
    kind,
  );
}

export async function invokeCli(
  kind: CliBackendStatus['kind'],
  options: CliRunOptions,
  args: string[],
  permission: SubagentPermission,
  parse: (raw: string) => { text: string; sessionId: string | null },
): Promise<CliRunResult> {
  if (options.model !== undefined && !isSafeModel(options.model))
    throw new Error('Invalid CLI model');
  const start = Date.now();
  const env = cliEnvironment(kind, options);
  const command = findExecutable(options.command ?? kind, env);
  if (!command) throw new Error(kind + ' CLI unavailable');
  const result = await runProcess(command, args, {
    cwd: options.cwd,
    env,
    input: options.prompt,
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? 300_000,
    idleTimeoutMs: options.idleTimeoutMs ?? 120_000,
    maxOutputBytes: 2 * 1024 * 1024,
  });
  if (result.status !== 'exited') throw new Error(kind + ' CLI ' + result.status);
  if (result.code !== 0)
    throw new Error(
      kind +
        ' CLI failed' +
        (result.stderr.trim() ? ': ' + redactCli(result.stderr, env).trim().slice(-1024) : ''),
    );
  const parsed = parse(result.stdout);
  return {
    text: redactCli(parsed.text, env),
    sessionId:
      parsed.sessionId && /^[\w-]{1,256}$/.test(parsed.sessionId)
        ? parsed.sessionId
        : (options.sessionId ?? null),
    durationMs: Date.now() - start,
    permission,
  };
}

export function checkSessionId(id: string | undefined) {
  if (id !== undefined && !/^[a-zA-Z0-9][\w-]{0,255}$/.test(id))
    throw new Error('Invalid CLI session identifier');
}

export function cliEvents(raw: string): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = [];
  for (const line of raw.trim().split('\n')) {
    try {
      const event: unknown = JSON.parse(line);
      if (event && typeof event === 'object' && !Array.isArray(event))
        events.push(event as Record<string, unknown>);
    } catch {
      // Ignore text outside the CLI's JSON event stream.
    }
  }
  return events;
}
