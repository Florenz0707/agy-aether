import { execFileSync } from 'node:child_process';
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { log } from 'node:console';

const root = resolve(import.meta.dirname, '..');
const config = join(homedir(), '.gemini', 'config');
const plugins = join(config, 'plugins');
const destination = join(plugins, 'agy-aether');

function findAntigravityHelper() {
  if (process.platform !== 'darwin') return null;
  for (const directory of [join(homedir(), 'Applications'), '/Applications']) {
    const helper = join(
      directory,
      'Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper',
    );
    try {
      accessSync(helper, constants.X_OK);
      return helper;
    } catch {
      // Try the next installation location.
    }
  }
  return null;
}

function shellQuote(path) {
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

function installHooks(staging) {
  const hooks = JSON.parse(readFileSync(join(root, 'hooks.json'), 'utf8'));
  const helper = findAntigravityHelper();
  const node = (helper ? 'ELECTRON_RUN_AS_NODE=1 ' : '') + shellQuote(helper ?? process.execPath);
  hooks['agy-aether/external-wakeup'].PreToolUse[0].hooks[0].command =
    node + ' ' + shellQuote(join(destination, 'dist/mcp/wakeup-hook.mjs'));
  writeFileSync(join(staging, 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n', {
    flag: 'wx',
  });
}

function notifySidecar() {
  const dataDir =
    process.env.AGY_AETHER_DATA_DIR ||
    join(homedir(), '.gemini', 'antigravity', 'sidecar_data', 'agy-aether');
  let pid;
  try {
    pid = Number(readFileSync(resolve(dataDir, 'sidecar.pid'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return;
  // Keep command validation in sync with core/atomic-fs.ts. Signaling requires a verified PID.
  try {
    process.kill(pid, 0);
    const command = execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const args = command
      .trim()
      .match(
        /^(?:\/.*\/)?(?:node(?:js|\d+)?|agy-node|Antigravity Helper)(?:\s+--[\w-]+(?:=\S+)?)*\s+(?!-)(.+)$/,
      )?.[1];
    const script = args?.match(/^["']?(.+?\.(?:[cm]?[jt]s))["']?(?:\s|$)/)?.[1];
    if (script === undefined || !/(?:^|\/)sidecar\/main\.(?:mjs|ts)$/.test(script)) return;
  } catch {
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
    log(`Requested Sidecar restart (PID ${pid}, SIGTERM)`);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

export function install(dev) {
  mkdirSync(plugins, { recursive: true });
  const current = lstatSync(destination, { throwIfNoEntry: false });
  if (
    dev &&
    current?.isSymbolicLink() &&
    existsSync(destination) &&
    realpathSync(destination) === root
  )
    return;
  if (current && !current.isSymbolicLink() && !current.isDirectory())
    throw new Error('Plugin path occupied');
  const staging = mkdtempSync(join(config, '.aether-'));
  const next = join(staging, 'next');
  const previous = join(staging, 'previous');
  let retainPrevious = false;
  try {
    if (dev) symlinkSync(root, next, 'dir');
    else {
      mkdirSync(next);
      for (const file of [
        'plugin.json',
        'mcp_config.json',
        'sidecars/aether/sidecar.json',
        'dist/sidecar/main.mjs',
        'dist/injected/bundle.js',
        'dist/cli/fork-session.mjs',
        'dist/mcp/server.mjs',
        'dist/mcp/wakeup-hook.mjs',
        'skills/branch-session/SKILL.md',
        'skills/external-subagent/SKILL.md',
      ]) {
        const target = join(next, file);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(join(root, file), target);
      }
      installHooks(next);
    }
    if (current) renameSync(destination, previous);
    try {
      renameSync(next, destination);
    } catch (error) {
      if (current) {
        retainPrevious = true;
        renameSync(previous, destination);
        retainPrevious = false;
      }
      throw error;
    }
    log(`${dev ? 'Linked' : 'Installed'} ${destination}`);
  } finally {
    if (retainPrevious) log(`Previous install retained at ${previous}`);
    else rmSync(staging, { recursive: true, force: true });
  }
  notifySidecar();
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) install(false);
