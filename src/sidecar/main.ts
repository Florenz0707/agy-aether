import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, sanitizeConfig, type AetherConfig } from '../shared/config.ts';

export interface AetherRuntimeInfo {
  name: 'agy-aether';
  version: string;
  config: AetherConfig;
}

export function createAetherRuntimeInfo(rawConfig?: unknown): AetherRuntimeInfo {
  return {
    name: 'agy-aether',
    version: '0.1.0',
    config: rawConfig === undefined ? structuredClone(DEFAULT_CONFIG) : sanitizeConfig(rawConfig),
  };
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const info = createAetherRuntimeInfo();
  console.log(`[agy-aether] sidecar bootstrap ready (v${info.version})`);
}
