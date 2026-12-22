import { readFileSync } from 'node:fs';
import { sanitizeConfig, type AetherConfig } from '../shared/config.ts';
import type { ConfigPatch } from '../shared/protocol.ts';
import { atomicWrite, createIfMissing, hasCode, watchFile } from './atomic-fs.ts';

function serialize(config: AetherConfig) {
  return JSON.stringify(config, null, 2) + '\n';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function mergePatch(base: object, patch: object): Record<string, unknown> {
  const current: Record<string, unknown> = { ...base };
  const entries: [string, unknown][] = Object.entries(patch);
  return Object.fromEntries([
    ...Object.entries(current),
    ...entries.map(([key, value]) => {
      const previous = Object.hasOwn(current, key) ? current[key] : undefined;
      return [
        key,
        isPlainObject(previous) && isPlainObject(value) ? mergePatch(previous, value) : value,
      ];
    }),
  ]);
}

export function createConfigStore(
  path: string,
  onError: (error: unknown) => void,
  { onReloadInvalid }: { onReloadInvalid?: (error: unknown) => void } = {},
) {
  function read() {
    return sanitizeConfig(JSON.parse(readFileSync(path, 'utf8')));
  }

  function loadInitial() {
    try {
      return read();
    } catch (error) {
      if (hasCode(error, 'ENOENT')) createIfMissing(path, serialize(sanitizeConfig(null)));
      else onError(error);
      return sanitizeConfig(null);
    }
  }
  let config = loadInitial();
  const listeners = new Set<(value: AetherConfig) => void>();
  function update(next: AetherConfig) {
    if (serialize(next) !== serialize(config)) {
      config = next;
      for (const listener of listeners) listener(structuredClone(config));
    }
    return structuredClone(config);
  }
  function save(raw: unknown) {
    const next = sanitizeConfig(raw);
    atomicWrite(path, serialize(next));
    return update(next);
  }
  const close = watchFile(
    path,
    () => update(read()),
    (error) => {
      onError(error);
      onReloadInvalid?.(error);
    },
  );
  return {
    get: () => structuredClone(config),
    patch(patch: ConfigPatch) {
      return save(mergePatch(config, patch));
    },
    reset: () => save(null),
    subscribe(listener: (value: AetherConfig) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close,
  };
}
