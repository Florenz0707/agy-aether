import { readFileSync } from 'node:fs';
import {
  isApiKey,
  isProviderMetadata,
  isSafeProviderId,
  redactSensitiveText,
  type DirectApiProvider,
  type ProviderMetadata,
  type SaveDirectApiProviderInput,
} from '../shared/subagents.ts';
import { atomicWrite, hasCode } from './atomic-fs.ts';
import type { KeychainStore } from './keychain.ts';

function metadata(value: ProviderMetadata): ProviderMetadata {
  const { id, name, protocol, baseUrl, models, defaultModel, enabled } = value;
  return { id, name, protocol, baseUrl, models: [...models], defaultModel, enabled };
}

export function createProvidersStore({
  providersFile,
  keychain,
}: {
  providersFile: string;
  keychain: KeychainStore;
}) {
  let pending = Promise.resolve();
  function serialize<T>(action: () => Promise<T>): Promise<T> {
    const next = pending.then(action);
    pending = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function read(): ProviderMetadata[] {
    try {
      const value: unknown = JSON.parse(readFileSync(providersFile, 'utf8'));
      if (
        !Array.isArray(value) ||
        !value.every(isProviderMetadata) ||
        new Set(value.map(({ id }) => id)).size !== value.length
      )
        throw new Error('Invalid providers');
      return value.map(metadata);
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return [];
      throw new Error('Cannot read Direct-API providers');
    }
  }

  function write(entries: ProviderMetadata[]) {
    try {
      atomicWrite(providersFile, JSON.stringify(entries, null, 2) + '\n', 0o600);
    } catch {
      throw new Error('Cannot write Direct-API providers');
    }
  }

  async function withKey(provider: ProviderMetadata): Promise<DirectApiProvider> {
    return { ...provider, hasApiKey: await keychain.hasSecret(provider.id) };
  }

  return {
    list: () => serialize(() => Promise.all(read().map(withKey))),
    get: (id: string) =>
      serialize(async () => {
        const provider = read().find((entry) => entry.id === id);
        return provider ? withKey(provider) : null;
      }),
    getSecret: (id: string) =>
      serialize(async () =>
        read().some((entry) => entry.id === id) ? keychain.getSecret(id) : null,
      ),
    getCredentials: (id: string) =>
      serialize(async () => {
        const provider = read().find((entry) => entry.id === id);
        return provider ? { provider, apiKey: await keychain.getSecret(id) } : null;
      }),
    save: (input: SaveDirectApiProviderInput) =>
      serialize(async () => {
        if (
          !isProviderMetadata(input) ||
          (input.apiKey !== undefined && !isApiKey(input.apiKey)) ||
          (input.clearApiKey !== undefined && typeof input.clearApiKey !== 'boolean')
        )
          throw new Error('Invalid Direct-API provider');
        const provider = metadata(input);
        const secret = input.apiKey?.trim();
        if (secret && input.clearApiKey) throw new Error('Conflicting API key updates');
        const previous = await keychain.getSecret(provider.id);
        const fields = [provider.id, provider.name, provider.baseUrl, ...provider.models];
        const secrets = [secret, previous].filter((value): value is string => !!value);
        if (fields.some((field) => redactSensitiveText(field, secrets) !== field))
          throw new Error('Provider metadata contains credential material');
        const entries = read();
        const index = entries.findIndex((entry) => entry.id === provider.id);
        if (index < 0) entries.push(provider);
        else entries[index] = provider;
        if (secret) await keychain.setSecret(provider.id, secret);
        if (input.clearApiKey) await keychain.deleteSecret(provider.id);
        try {
          write(entries);
        } catch (error) {
          if (secret || input.clearApiKey) {
            if (previous) await keychain.setSecret(provider.id, previous);
            else await keychain.deleteSecret(provider.id);
          }
          throw error;
        }
        return { ...provider, hasApiKey: !!(secret || (!input.clearApiKey && previous)) };
      }),
    remove: (id: string) =>
      serialize(async () => {
        if (!isSafeProviderId(id)) throw new Error('Invalid Direct-API provider ID');
        const entries = read();
        const remaining = entries.filter((entry) => entry.id !== id);
        const previous = await keychain.getSecret(id);
        await keychain.deleteSecret(id);
        if (remaining.length !== entries.length) {
          try {
            write(remaining);
          } catch (error) {
            if (previous) await keychain.setSecret(id, previous);
            throw error;
          }
        }
        return Promise.all(remaining.map(withKey));
      }),
    exportSafe: () => serialize(async () => read()),
  };
}
