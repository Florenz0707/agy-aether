import { spawn } from 'node:child_process';
import { constants, accessSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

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
  onSpawn?: ((pid: number) => void) | undefined;
  onOutput?: ((chunk: string, stream: 'stdout' | 'stderr') => void) | undefined;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  code: number | null;
  truncated: boolean;
  status: 'exited' | 'failed' | 'timeout' | 'idle-timeout' | 'aborted';
}

function createTail(limit: number) {
  let chunks: Buffer[] = [];
  let head = 0;
  let totalBytes = 0;
  let truncated = false;
  const empty = Buffer.alloc(0);

  return {
    append(data: Buffer) {
      if (data.length === 0) return;
      if (data.length > limit) {
        truncated = true;
        chunks = limit === 0 ? [] : [Buffer.from(data.subarray(-limit))];
        head = 0;
        totalBytes = limit;
        return;
      }
      chunks.push(data);
      totalBytes += data.length;
      while (totalBytes > limit) {
        const first = chunks[head];
        if (!first) break;
        truncated = true;
        const excess = totalBytes - limit;
        if (first.length > excess) {
          chunks[head] = first.subarray(excess);
          totalBytes = limit;
        } else {
          totalBytes -= first.length;
          chunks[head++] = empty;
        }
      }
      if (head >= 32 && head * 2 >= chunks.length) {
        chunks = chunks.slice(head);
        head = 0;
      }
    },
    finish() {
      const output = Buffer.concat(chunks, totalBytes).toString();
      chunks = [];
      return { output, truncated };
    },
  };
}

const processKills = new Set<() => void>();

export function killActiveProcessGroups() {
  for (const kill of processKills) kill();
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
    const stdout = createTail(options.maxOutputBytes);
    const stderr = createTail(options.maxOutputBytes);
    const stdoutDecoder = options.onOutput ? new StringDecoder('utf8') : undefined;
    const stderrDecoder = options.onOutput ? new StringDecoder('utf8') : undefined;
    let code: number | null = null;
    let status: ProcessResult['status'] = 'exited';
    let stopping = false;
    let exited = false;
    let finished = false;
    let idle: NodeJS.Timeout | undefined;
    let escalation: NodeJS.Timeout | undefined;
    const hard = setTimeout(() => stop('timeout'), options.timeoutMs);
    processKills.add(kill);

    function signalGroup(signal: NodeJS.Signals) {
      const pid = child.pid;
      if (!pid) return;
      if (grouped) {
        try {
          process.kill(-pid, signal);
          return;
        } catch {
          // Fall back to the child if its process group could not be reached.
        }
      }
      if (exited) return;
      try {
        process.kill(pid, signal);
      } catch {
        // The child may already have exited.
      }
    }

    function kill() {
      signalGroup('SIGKILL');
    }

    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(hard);
      clearTimeout(idle);
      clearTimeout(escalation);
      processKills.delete(kill);
      options.signal?.removeEventListener('abort', abort);
      child.stdout.off('data', onStdout);
      child.stderr.off('data', onStderr);
      reportOutput(stdoutDecoder?.end(), 'stdout');
      reportOutput(stderrDecoder?.end(), 'stderr');
      const out = stdout.finish();
      const err = stderr.finish();
      resolveResult({
        stdout: out.output,
        stderr: err.output,
        code,
        truncated: out.truncated || err.truncated,
        status,
      });
    }

    function closePipes() {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }

    function stop(reason: ProcessResult['status']) {
      if (finished || stopping) return;
      stopping = true;
      status = reason;
      clearTimeout(hard);
      clearTimeout(idle);
      signalGroup('SIGTERM');
      escalation = setTimeout(() => {
        kill();
        // Descendants may have inherited the pipes.
        finish();
        closePipes();
      }, 180);
    }

    function abort() {
      stop('aborted');
    }

    function activity() {
      if (stopping || !options.idleTimeoutMs) return;
      clearTimeout(idle);
      idle = setTimeout(() => stop('idle-timeout'), options.idleTimeoutMs);
    }

    function onStdout(data: Buffer) {
      stdout.append(data);
      activity();
      reportOutput(stdoutDecoder?.write(data), 'stdout');
    }

    function onStderr(data: Buffer) {
      stderr.append(data);
      activity();
      reportOutput(stderrDecoder?.write(data), 'stderr');
    }

    function reportOutput(chunk: string | undefined, stream: 'stdout' | 'stderr') {
      if (!chunk) return;
      try {
        options.onOutput?.(chunk, stream);
      } catch {
        // Progress reporting must not affect subprocess execution.
      }
    }

    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', onStdout);
    child.stderr.on('data', onStderr);
    child.once('spawn', () => {
      if (!child.pid || finished) return;
      try {
        options.onSpawn?.(child.pid);
      } catch {
        // Diagnostics must not affect subprocess execution.
      }
    });
    child.once('error', () => {
      if (finished) return;
      if (status === 'exited') status = 'failed';
      kill();
      finish();
      closePipes();
    });
    child.once('exit', (exitCode) => {
      exited = true;
      code = exitCode;
      stop('exited');
    });
    child.once('close', (exitCode) => {
      if (finished) return;
      exited = true;
      code = exitCode;
      // The group can still contain descendants that closed their copies of the pipes.
      if (escalation !== undefined) kill();
      finish();
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input);
    activity();
  });
}
