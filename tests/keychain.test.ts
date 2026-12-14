import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createKeychainStore, type RunSecurity } from '../src/core/keychain.ts';
import { redactSensitiveText } from '../src/shared/subagents.ts';
import { tempDir } from './helpers.ts';

test('macOS stores through security stdin and never places the API key in argv', async (t) => {
  const secretsFile = join(tempDir(t), 'secrets.json');
  const key = 'example "key" & special\\value';
  const calls: { args: readonly string[]; input?: string }[] = [];
  let stored: string | null = null;
  const runSecurity: RunSecurity = (args, input) => {
    calls.push({ args, ...(input ? { input } : {}) });
    if (args[0] === '-i' && input) {
      const hex = /-X ([0-9a-f]+)\n$/.exec(input)?.[1] ?? '';
      stored = Buffer.from(hex, 'hex').toString('utf8');
      return { status: 0 };
    }
    if (args[0] === 'delete-generic-password') {
      stored = null;
      return { status: 0 };
    }
    return stored ? { status: 0, stdout: stored + '\n' } : { status: 44 };
  };
  const store = createKeychainStore({ secretsFile, platform: 'darwin', runSecurity });
  assert.equal(await store.getSecret('example'), null);
  await store.setSecret('example', key);
  assert.equal(await store.hasSecret('example'), true);
  assert.equal(await store.getSecret('example'), key);
  await store.deleteSecret('example');
  assert.equal(await store.hasSecret('example'), false);
  assert.ok(
    calls.some(
      ({ args, input }) => args.join() === '-i' && input?.includes('app.agy-aether.subagent'),
    ),
  );
  assert.ok(
    calls.every(({ args, input }) => !JSON.stringify(args).includes(key) && !input?.includes(key)),
  );
  assert.equal(existsSync(secretsFile), false);
});

test('file fallback is atomic and private and blocks stale Keychain entries', async (t) => {
  const dir = tempDir(t);
  const secretsFile = join(dir, 'secrets.json');
  let available = false;
  const runSecurity: RunSecurity = (args) =>
    available && args[0] === 'find-generic-password'
      ? { status: 0, stdout: 'stale-key\n' }
      : { status: 1 };
  const store = createKeychainStore({ secretsFile, platform: 'darwin', runSecurity });
  await store.setSecret('account', 'fresh-private-key');
  assert.equal(statSync(secretsFile).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(secretsFile, 'utf8')).account, 'fresh-private-key');
  assert.deepEqual(readdirSync(dir), ['secrets.json']);
  available = true;
  assert.equal(await store.getSecret('account'), 'fresh-private-key');
  await store.deleteSecret('account');
  assert.equal(await store.getSecret('account'), null);
  assert.equal(readFileSync(secretsFile, 'utf8').includes('fresh-private-key'), false);
  const fileOnly = createKeychainStore({ secretsFile, platform: 'linux', runSecurity });
  await fileOnly.setSecret('file-only', 'fallback');
  await fileOnly.deleteSecret('file-only');
  assert.equal(await fileOnly.hasSecret('file-only'), false);
});

test('redaction removes HTTP credentials, common tokens, and explicit key forms', () => {
  const key = 'example + secret';
  const raw =
    'Bearer bearer123 sk-sample_token AIzaTEST999 api_key=query-secret key="quoted secret" ' +
    key +
    ' ' +
    encodeURIComponent(key);
  const clean = redactSensitiveText(raw, [key]);
  for (const value of [
    'bearer123',
    'sk-sample_token',
    'AIzaTEST999',
    'query-secret',
    'quoted secret',
    key,
    encodeURIComponent(key),
  ])
    assert.ok(!clean.includes(value));
});

test('file fallback rejects other-user permissions and malformed credential storage', async (t) => {
  const dir = tempDir(t);
  const secretsFile = join(dir, 'secrets.json');
  const { chmodSync, writeFileSync } = await import('node:fs');
  writeFileSync(secretsFile, '{"example":"sensitive-test-value"}', { mode: 0o600 });
  chmodSync(secretsFile, 0o644);
  const store = createKeychainStore({ secretsFile, platform: 'linux' });
  await assert.rejects(store.getSecret('example'), /Cannot read private credential file/);
  chmodSync(secretsFile, 0o600);
  writeFileSync(secretsFile, '{"example":invalid-sensitive-test-value}');
  await assert.rejects(
    store.getSecret('example'),
    (error: Error) => error.message === 'Cannot read private credential file',
  );
});

test('interleaved Security failures preserve updates for different fallback accounts', async (t) => {
  const secretsFile = join(tempDir(t), 'secrets.json');
  const store = createKeychainStore({
    secretsFile,
    platform: 'darwin',
    async runSecurity() {
      await new Promise((resolve) => setImmediate(resolve));
      return { status: 1 };
    },
  });
  await Promise.all([store.setSecret('one', 'private-one'), store.setSecret('two', 'private-two')]);
  const remove = store.deleteSecret('one');
  const write = store.setSecret('one', 'private-new');
  assert.equal(await store.getSecret('one'), 'private-new');
  await Promise.all([remove, write]);
  assert.equal(await store.getSecret('two'), 'private-two');
});
