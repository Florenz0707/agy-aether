import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export function resolvePaths(env = process.env, home = homedir(), platform = process.platform) {
  const support =
    platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : platform === 'win32'
        ? env.APPDATA || join(home, 'AppData', 'Roaming')
        : env.XDG_CONFIG_HOME || join(home, '.config');
  const dataDir = resolve(
    env.AGY_AETHER_DATA_DIR || join(home, '.gemini', 'antigravity', 'sidecar_data', 'agy-aether'),
  );
  const pluginDir = join(home, '.gemini', 'config', 'plugins', 'agy-aether');
  return {
    dataDir,
    pluginDir,
    updateState: join(dataDir, 'update-state.json'),
    updateStagingDir: join(dataDir, '.update-staging'),
    pendingUpdate: join(dataDir, '.pending-update.json'),
    rollbackDir: join(dirname(dirname(pluginDir)), '.aether-rollback'),
    hooks: join(pluginDir, 'hooks.json'),
    portFile: resolve(
      env.AGY_AETHER_DEVTOOLS_PORT_FILE || join(support, 'Antigravity', 'DevToolsActivePort'),
    ),
    config: join(dataDir, 'config.json'),
    drafts: join(dataDir, 'drafts.json'),
    mascotsDir: join(dataDir, 'mascots'),
    providers: join(dataDir, 'providers.json'),
    secrets: join(dataDir, 'secrets.json'),
    workersDir: join(dataDir, 'workers'),
    mcpLog: join(dataDir, 'mcp-diagnostics.log'),
    wakeupDir: join(dataDir, 'wakeup'),
    partitions: join(dataDir, 'project-partitions.json'),
    quotaCache: join(dataDir, 'quota-cache.json'),
    brainDir: resolve(env.AGY_AETHER_BRAIN_DIR || join(home, '.gemini', 'antigravity', 'brain')),
    conversationsDir: resolve(
      env.AGY_AETHER_CONVERSATIONS_DIR || join(home, '.gemini', 'antigravity', 'conversations'),
    ),
    pid: join(dataDir, 'sidecar.pid'),
    log: join(dataDir, 'sidecar.log'),
    relaunch: join(dataDir, '.relaunch-state.json'),
    applicationsDir: join(home, 'Applications'),
  };
}
