import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createKeychainStore } from '../src/core/keychain.ts';
import { createProvidersStore } from '../src/core/providers-store.ts';
import type { SaveDirectApiProviderInput } from '../src/shared/subagents.ts';
import { tempDir } from './helpers.ts';

const provider: SaveDirectApiProviderInput = {
  id: 'provider-demo',
  name: 'Provider Demo',
  protocol: 'openai-responses',
  baseUrl: 'https://example.invalid/v1',
  models: ['Model-A', 'Model-B'],
  defaultModel: 'Model-A',
  enabled: true,
};

test('provider CRUD persists metadata, tracks credentials, and exports only metadata', async (t) => {
  const dir = tempDir(t);
  const providersFile = join(dir, 'providers.json');
  const keychain = createKeychainStore({
    secretsFile: join(dir, 'secrets.json'),
    platform: 'linux',
  });
  const store = createProvidersStore({ providersFile, keychain });
  const apiKey = 'fixture-private-api-key';
  const saved = await store.save({ ...provider, apiKey });
  assert.deepEqual(saved, { ...provider, hasApiKey: true });
  assert.deepEqual(await store.list(), [saved]);
  assert.deepEqual(await store.get(provider.id), saved);
  assert.equal(await store.getSecret(provider.id), apiKey);
  assert.equal(readFileSync(providersFile, 'utf8').includes(apiKey), false);
  assert.deepEqual(JSON.parse(readFileSync(providersFile, 'utf8')), [provider]);
  assert.deepEqual(await store.exportSafe(), [provider]);
  assert.equal((await store.save({ ...provider, name: 'Edited', apiKey: '' })).hasApiKey, true);
  assert.equal((await store.save({ ...provider, clearApiKey: true })).hasApiKey, false);
  assert.equal(await store.getSecret(provider.id), null);
  await store.save({ ...provider, apiKey });
  assert.deepEqual(await store.remove(provider.id), []);
  assert.equal(await store.get(provider.id), null);
  assert.equal(await keychain.hasSecret(provider.id), false);
});

test('provider validation rejects path IDs, credentials in URLs and metadata, and invalid models', async (t) => {
  const dir = tempDir(t);
  const keychain = createKeychainStore({
    secretsFile: join(dir, 'secrets.json'),
    platform: 'linux',
  });
  const store = createProvidersStore({ providersFile: join(dir, 'providers.json'), keychain });
  for (const invalid of [
    { id: '../provider' },
    { id: 'codex' },
    { id: '' },
    { name: ' ' },
    { baseUrl: 'file:///tmp/example' },
    { baseUrl: 'https://foo:password@example.invalid/v1' },
    { baseUrl: 'https://example.invalid/v1?key=secret' },
    { baseUrl: 'https://example.invalid/v 1' },
    { models: [] },
    { models: ['Model-A', 'Model-A'] },
    { defaultModel: 'missing' },
    { apiKey: 'fixture-security-key', name: 'fixture-security-key' },
    { apiKey: 'fixture-security-key', clearApiKey: true },
  ])
    await assert.rejects(store.save({ ...provider, ...invalid }), /provider|key|credential/i);
  assert.deepEqual(await store.list(), []);
});
