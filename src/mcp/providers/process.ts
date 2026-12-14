import { spawn } from 'node:child_process';
import { constants, accessSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

const BASE_ENV = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SYSTEMROOT',
  'APPDATA',
  'LOCALAPPDATA',
];
const PATH_FALLBACK =
  process.platform === 'win32'
    ? 'C:\\Windows\\System32;C:\\Windows'
    : '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin';

export function allowedEnvironment(env = process.env, extra: readonly string[] = []) {
  const result: NodeJS.ProcessEnv = { PATH: PATH_FALLBACK };
  for (const key of [...BASE_ENV, ...extra]) if (env[key] !== undefined) result[key] = env[key];
  return result;
}

export function findExecutable(name: string, env: NodeJS.ProcessEnv) {
  const candidates = isAbsolute(name)
    ? [name]
    : (env.PATH ?? PATH_FALLBACK)
        .split(delimiter)
        .filter(isAbsolute)
        .map((dir) => join(dir, name));
  for (const path of candidates) {
    try {
      accessSync(path, constants.X_OK);
      if (statSync(path).isFile()) return resolve(path);
    } catch {
      // Try the next PATH entry.
    }
  }
  return null;
}

interface ProcessOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs: number;
  idleTimeoutMs?: number;
  maxOutputBytes: number;
  signal?: AbortSignal | undefined;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  code: number | null;
  truncated: boolean;
  status: 'exited' | 'failed' | 'timeout' | 'idle-timeout' | 'aborted';
}

export function runProcess(
  command: string,
  args: string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  return new Promise((resolveResult) => {
    if (options.signal?.aborted) {
      resolveResult({ stdout: '', stderr: '', code: null, truncated: false, status: 'aborted' });
      return;
    }
    const grouped = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: grouped,
      windowsHide: true,
    });
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let code: number | null = null;
    let status: ProcessResult['status'] = 'exited';
    let truncated = false;
    let stopping = false;
    let closed = false;
    let cleaned = false;
    let idle: NodeJS.Timeout | undefined;
    const hard = setTimeout(() => stop('timeout'), options.timeoutMs);

    function signalGroup(signal: NodeJS.Signals) {
      if (!child.pid) return false;
      try {
        return grouped ? process.kill(-child.pid, signal) : child.kill(signal);
      } catch {
        return false;
      }
    }

    function finish() {
      if (!cleaned || !closed) return;
      options.signal?.removeEventListener('abort', abort);
      resolveResult({
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        code,
        truncated,
        status,
      });
    }

    function stop(reason: ProcessResult['status']) {
      if (stopping) return;
      stopping = true;
      status = reason;
      clearTimeout(hard);
      clearTimeout(idle);
      if (signalGroup('SIGTERM')) {
        setTimeout(() => {
          signalGroup('SIGKILL');
          // A descendant may have inherited the pipes.
          child.stdout.destroy();
          child.stderr.destroy();
          cleaned = true;
          finish();
        }, 180);
      } else {
        cleaned = true;
        finish();
      }
    }

    function abort() {
      stop('aborted');
    }

    function activity() {
      if (stopping || !options.idleTimeoutMs) return;
      clearTimeout(idle);
      idle = setTimeout(() => stop('idle-timeout'), options.idleTimeoutMs);
    }

    function keepTail(previous: Buffer, data: Buffer) {
      if (previous.length + data.length <= options.maxOutputBytes)
        return Buffer.concat([previous, data]);
      truncated = true;
      if (data.length >= options.maxOutputBytes)
        return Buffer.from(data.subarray(-options.maxOutputBytes));
      return Buffer.concat([previous.subarray(-(options.maxOutputBytes - data.length)), data]);
    }

    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (data: Buffer) => {
      stdout = keepTail(stdout, data);
      activity();
    });
    child.stderr.on('data', (data: Buffer) => {
      stderr = keepTail(stderr, data);
      activity();
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input);
    child.once('error', () => stop('failed'));
    child.once('exit', (exitCode) => {
      code = exitCode;
      stop('exited');
    });
    child.once('close', () => {
      closed = true;
      finish();
    });
    activity();
  });
}
