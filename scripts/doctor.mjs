import { log } from 'node:console';
import { accessSync, constants, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { discoverTargets } from '../src/cdp/port-discovery.ts';
import { resolvePaths } from '../src/core/paths.ts';

const { dataDir, portFile, pluginDir } = resolvePaths();
const [major, minor] = process.versions.node.split('.').map(Number);
const supported = major > 22 || (major === 22 && minor >= 13);
log(`Node ${process.version} — ${supported ? 'OK' : 'requires >= 22.13.0'}`);
if (!supported) process.exitCode = 2;
log(`Plugin: ${pluginDir} (${existsSync(pluginDir) ? 'present' : 'not installed'})`);
for (const name of ['agy-powertools', 'obsidian-prism']) {
  log(
    `${name}: ${existsSync(join(dirname(pluginDir), name)) ? 'present, disable in Plugins to avoid conflicts' : 'absent'}`,
  );
}
try {
  let parent = dataDir;
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  accessSync(parent, constants.W_OK | constants.X_OK);
  log(`Data: ${dataDir} (${parent === dataDir ? 'writable' : 'not created, parent writable'})`);
} catch {
  log(`Data: ${dataDir} (not writable)`);
  process.exitCode = 2;
}
try {
  const targets = await discoverTargets(portFile);
  log(`CDP: ${portFile} (reachable, ${targets.length} eligible windows)`);
} catch {
  log(`CDP: ${portFile} (unavailable, start Antigravity with --remote-debugging-port=0)`);
  process.exitCode ||= 1;
}
