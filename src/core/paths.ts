import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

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
  const prismPluginFile = join(
    home,
    '.gemini',
    'config',
    'plugins',
    'obsidian-prism',
    'project-partitions.json',
  );
  const prismPartitions = resolve(env.AGY_AETHER_PRISM_PARTITIONS_FILE || prismPluginFile);
  const pluginDir = join(home, '.gemini', 'config', 'plugins', 'agy-aether');
  return {
    dataDir,
    pluginDir,
    hooks: join(pluginDir, 'hooks.json'),
    portFile: resolve(
      env.AGY_AETHER_DEVTOOLS_PORT_FILE || join(support, 'Antigravity', 'DevToolsActivePort'),
    ),
    config: join(dataDir, 'config.json'),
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
    prismPartitions,
    prismPartitionsCandidates: env.AGY_AETHER_PRISM_PARTITIONS_FILE
      ? [prismPartitions]
      : [
          prismPartitions,
          resolve(home, '.gemini', 'config', 'obsidian-prism-sidebar.json'),
          resolve(
            home,
            '.gemini',
            'antigravity',
            'sidecar_data',
            'obsidian-prism',
            'project-partitions.json',
          ),
        ],
    pid: join(dataDir, 'sidecar.pid'),
    log: join(dataDir, 'sidecar.log'),
    relaunch: join(dataDir, '.relaunch-state.json'),
    applicationsDir: join(home, 'Applications'),
  };
}
