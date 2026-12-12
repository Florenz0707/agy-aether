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
  return {
    dataDir,
    pluginDir: join(home, '.gemini', 'config', 'plugins', 'agy-aether'),
    portFile: resolve(
      env.AGY_AETHER_DEVTOOLS_PORT_FILE || join(support, 'Antigravity', 'DevToolsActivePort'),
    ),
    config: join(dataDir, 'config.json'),
    pid: join(dataDir, 'sidecar.pid'),
    log: join(dataDir, 'sidecar.log'),
    relaunch: join(dataDir, '.relaunch-state.json'),
    applicationsDir: join(home, 'Applications'),
  };
}
