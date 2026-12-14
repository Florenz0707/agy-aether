import { execFile } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { atomicWrite, hasCode } from './atomic-fs.ts';
import { isApiKey } from '../shared/subagents.ts';

const SECURITY = '/usr/bin/security';
const ITEM_NOT_FOUND = 44;

export type RunSecurity = (
  argv: readonly string[],
  input?: string,
) => SecurityResult | Promise<SecurityResult>;

interface SecurityResult {
  status: number | null;
  stdout?: string;
}

interface KeychainOptions {
  secretsFile: string;
  serviceName?: string;
  platform?: NodeJS.Platform;
  runSecurity?: RunSecurity;
}

export interface KeychainStore {
  getSecret(account: string): Promise<string | null>;
  setSecret(account: string, secret: string): Promise<void>;
  deleteSecret(account: string): Promise<void>;
  hasSecret(account: string): Promise<boolean>;
}

function runSecurityCommand(argv: readonly string[], input?: string) {
  return new Promise<SecurityResult>((resolve) => {
    const child = execFile(
      SECURITY,
      [...argv],
      {
        encoding: 'utf8',
        timeout: 3000,
        maxBuffer: 65536,
        killSignal: 'SIGKILL',
      },
      (error, stdout) => {
        resolve({
          status: error ? (typeof error.code === 'number' ? error.code : null) : 0,
          stdout,
        });
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
  });
}

function safeIdentifier(value: string) {
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(value)) throw new Error('Invalid credential identifier');
}

export function createKeychainStore({
  secretsFile,
  serviceName = 'app.agy-aether.subagent',
  platform = process.platform,
  runSecurity = runSecurityCommand,
}: KeychainOptions): KeychainStore {
  safeIdentifier(serviceName);
  const pending = new Map<string, Promise<void>>();

  function update(account: string, action: () => Promise<void>) {
    const operation = (pending.get(account) ?? Promise.resolve()).then(action);
    const settled = operation.then(
      () => undefined,
      () => undefined,
    );
    pending.set(account, settled);
    void settled.then(() => {
      if (pending.get(account) === settled) pending.delete(account);
    });
    return operation;
  }

  function readFallback(): Map<string, string | null> {
    try {
      const fd = openSync(
        secretsFile,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const info = fstatSync(fd);
        if (
          !info.isFile() ||
          info.size > 1024 * 1024 ||
          (platform !== 'win32' && (info.mode & 0o077) !== 0) ||
          (process.getuid && info.uid !== process.getuid())
        )
          throw new Error('Invalid credential file');
        const raw: unknown = JSON.parse(readFileSync(fd, 'utf8'));
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          throw new Error('Invalid credential file');
        const entries = new Map<string, string | null>();
        for (const [account, secret] of Object.entries(raw)) {
          safeIdentifier(account);
          if (secret !== null && (!isApiKey(secret) || !secret.trim()))
            throw new Error('Invalid credential file');
          entries.set(account, secret);
        }
        return entries;
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return new Map();
      throw new Error('Cannot read private credential file');
    }
  }

  function writeFallback(entries: Map<string, string | null>) {
    try {
      atomicWrite(secretsFile, JSON.stringify(Object.fromEntries(entries)) + '\n', 0o600);
    } catch {
      throw new Error('Cannot write private credential file');
    }
  }

  async function security(argv: string[], input?: string) {
    if (platform !== 'darwin') return null;
    try {
      return await runSecurity(argv, input);
    } catch {
      return null;
    }
  }

  async function keychainSecret(account: string) {
    const result = await security([
      'find-generic-password',
      '-s',
      serviceName,
      '-a',
      account,
      '-w',
    ]);
    if (result?.status !== 0) return null;
    const secret = result.stdout?.replace(/\r?\n$/, '');
    return isApiKey(secret) && secret.trim() ? secret : null;
  }

  async function get(account: string) {
    safeIdentifier(account);
    await pending.get(account);
    const fallback = readFallback();
    // A failed Keychain update or delete overrides an older Keychain entry.
    return fallback.has(account) ? (fallback.get(account) ?? null) : keychainSecret(account);
  }

  return {
    async getSecret(account) {
      return get(account);
    },
    async hasSecret(account) {
      return (await get(account)) !== null;
    },
    async setSecret(account, secret) {
      safeIdentifier(account);
      if (!isApiKey(secret) || !secret.trim()) throw new Error('Invalid API key');
      return update(account, async () => {
        const hex = Buffer.from(secret, 'utf8').toString('hex');
        const input =
          'add-generic-password -U -s "' + serviceName + '" -a "' + account + '" -X ' + hex + '\n';
        const result = await security(['-i'], input);
        // Interactive security can exit successfully even when a command failed.
        const stored = result?.status === 0 && (await keychainSecret(account)) === secret;
        const fallback = readFallback();
        if (stored) {
          if (fallback.delete(account)) writeFallback(fallback);
        } else {
          fallback.set(account, secret);
          writeFallback(fallback);
        }
      });
    },
    async deleteSecret(account) {
      safeIdentifier(account);
      return update(account, async () => {
        const result = await security([
          'delete-generic-password',
          '-s',
          serviceName,
          '-a',
          account,
        ]);
        const fallback = readFallback();
        if (platform !== 'darwin' || result?.status === 0 || result?.status === ITEM_NOT_FOUND) {
          if (fallback.delete(account)) writeFallback(fallback);
        } else {
          fallback.set(account, null);
          writeFallback(fallback);
        }
      });
    },
  };
}
