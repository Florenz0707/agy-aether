import { log } from 'node:console';
import { accessSync, constants, existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { discoverTargets } from '../src/cdp/port-discovery.ts';
import { createKeychainStore } from '../src/core/keychain.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { createProvidersStore } from '../src/core/providers-store.ts';
import { detectClaudeBackend } from '../src/mcp/providers/claude.ts';
import { detectCodexBackend } from '../src/mcp/providers/codex.ts';

const { dataDir, portFile, pluginDir, hooks, providers, secrets } = resolvePaths();
const [major, minor] = process.versions.node.split('.').map(Number);
const supported = major > 22 || (major === 22 && minor >= 13);
log(`Node ${process.version} — ${supported ? 'OK' : 'requires >= 22.13.0'}`);
if (!supported) process.exitCode = 2;
log(`Plugin: ${pluginDir} (${existsSync(pluginDir) ? 'present' : 'not installed'})`);
function checkConfig(path, validate) {
  if (!existsSync(path)) return 'missing';
  try {
    return validate(JSON.parse(readFileSync(path, 'utf8'))) ? 'configured' : 'invalid';
  } catch {
    return 'invalid or unreadable';
  }
}

function checkBundle(path) {
  try {
    const file = lstatSync(join(pluginDir, path), { throwIfNoEntry: false });
    if (!file) return 'missing';
    return file.isFile() && file.size > 0 ? 'present' : 'invalid';
  } catch {
    return 'unreadable';
  }
}

const mcpConfig = checkConfig(join(pluginDir, 'mcp_config.json'), (value) => {
  const server = value?.mcpServers?.aether;
  return (
    server?.command === 'node' &&
    Array.isArray(server.args) &&
    server.args.length === 1 &&
    server.args[0] === './dist/mcp/server.mjs' &&
    server.env?.NODE_USE_ENV_PROXY === '0'
  );
});
const hookConfig = checkConfig(hooks, (value) => {
  const entry = value?.['agy-aether/external-wakeup'];
  return (
    entry?.enabled === true &&
    Array.isArray(entry.PreToolUse) &&
    entry.PreToolUse.some(
      (rule) =>
        Array.isArray(rule?.hooks) &&
        rule.hooks.some(
          (hook) =>
            hook?.type === 'command' &&
            typeof hook.command === 'string' &&
            hook.command.includes('dist/mcp/wakeup-hook.mjs') &&
            hook.timeout === 5,
        ),
    )
  );
});
log(`MCP: config ${mcpConfig}, server bundle ${checkBundle('dist/mcp/server.mjs')}`);
log(`Hook: config ${hookConfig}, wakeup bundle ${checkBundle('dist/mcp/wakeup-hook.mjs')}`);

const keychain = createKeychainStore({ secretsFile: secrets });
const [providerList, codex, claude] = await Promise.allSettled([
  createProvidersStore({ providersFile: providers, keychain }).list(),
  detectCodexBackend(),
  detectClaudeBackend(),
]);
if (providerList.status === 'fulfilled') {
  const entries = providerList.value;
  log(
    `Providers: ${entries.length} configured, ${entries.filter((entry) => entry.hasApiKey).length} with credentials`,
  );
} else log('Providers: unable to read provider or credential store');

const systemKeychain = process.platform === 'darwin' && existsSync('/usr/bin/security');
let fallback = 'absent';
try {
  const file = lstatSync(secrets, { throwIfNoEntry: false });
  if (file)
    fallback =
      file.isFile() &&
      (process.platform === 'win32' || (file.mode & 0o077) === 0) &&
      (!process.getuid || file.uid === process.getuid())
        ? 'private file present'
        : 'invalid file or permissions';
} catch {
  fallback = 'unreadable';
}
log(
  `Keychain: ${systemKeychain ? 'macOS security available' : 'file-backed'}, fallback ${fallback}`,
);
for (const [label, status] of [
  ['Codex CLI', codex],
  ['Claude CLI', claude],
]) {
  log(
    `${label}: ${status.status === 'fulfilled' && status.value.available ? 'available' : 'unavailable'}`,
  );
}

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
