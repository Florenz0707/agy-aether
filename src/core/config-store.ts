import { readFileSync } from 'node:fs';
import { sanitizeConfig, type AetherConfig } from '../shared/config.ts';
import type { ConfigPatch } from '../shared/protocol.ts';
import { atomicWrite, createIfMissing, hasCode, watchFile } from './atomic-fs.ts';

function serialize(config: AetherConfig) {
  return JSON.stringify(config, null, 2) + '\n';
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
      const merged = { ...config, ...patch };
      for (const key of [
        'fonts',
        'effects',
        'mascot',
        'telemetry',
        'workflow',
        'subagents',
        'runtime',
      ] as const) {
        Object.assign(merged, { [key]: { ...config[key], ...patch[key] } });
      }
      return save(merged);
    },
    reset: () => save(null),
    subscribe(listener: (value: AetherConfig) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close,
  };
}
