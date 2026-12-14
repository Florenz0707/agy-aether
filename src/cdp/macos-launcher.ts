import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { atomicWrite, hasCode } from '../core/atomic-fs.ts';
import type { LauncherStatus } from '../shared/protocol.ts';

const GRACE_MS = 6000;
const COOLDOWN_MS = 300000;
const DEFAULT_APP = '/Applications/Antigravity.app';
const MAIN_COMMAND = /^(\/[^\n]*?\/Antigravity\.app)\/Contents\/MacOS\/Antigravity(?:\s|$)/;
const guiExcludedEnv = new Set([
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'NODE_USE_ENV_PROXY',
  'NODE_PATH',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_CSRF_TOKEN',
  'ANTIGRAVITY_AGENTAPI_EXE',
  'ANTIGRAVITY_SOURCE_METADATA',
  'ANTIGRAVITY_NODE_PATH',
]);
const openApp = 'open -a Antigravity.app --args --remote-debugging-port=0';
const script = `#!/bin/sh\nexec /usr/bin/${openApp}\n`;
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.agy-aether.launcher</string>
<key>CFBundleName</key><string>Antigravity (Aether)</string>
<key>CFBundleExecutable</key><string>aether</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
`;

// Let launchd adopt the worker before Antigravity shuts down the sidecar tree.
const restart = `trap "" HUP TERM
(
  target="$AETHER_RELAUNCH_TARGET"
  log="$AETHER_RELAUNCH_LOG"
  while kill -0 "$$" 2>/dev/null; do /bin/sleep 0.1; done

  bundle_pids() {
    /bin/ps -axww -o pid=,comm= | /usr/bin/awk -v scope="$1" '
      BEGIN { contents = ENVIRON["AETHER_RELAUNCH_TARGET"] "/Contents/" }
      {
        pid = $1
        sub(/^[[:blank:]]*[0-9]+[[:blank:]]+/, "")
        if (scope == "main" ? $0 == contents "MacOS/Antigravity" : index($0, contents) == 1)
          print pid
      }'
  }

  wait_for_bundle() {
    checks="$1"
    while [ "$checks" -gt 0 ] && [ -n "$(bundle_pids all)" ]; do
      /bin/sleep "$2"
      checks=$((checks - 1))
    done
  }

  pids=$(bundle_pids main)
  if [ -n "$pids" ]; then kill -TERM $pids || true; fi
  wait_for_bundle 40 0.25

  pids=$(bundle_pids all)
  if [ -n "$pids" ]; then
    kill -TERM $pids || true
    wait_for_bundle 8 0.25
    pids=$(bundle_pids all)
    if [ -n "$pids" ]; then
      kill -KILL $pids || true
      wait_for_bundle 15 0.2
    fi
  fi
  /bin/sleep 1.0
  unset AETHER_RELAUNCH_TARGET AETHER_RELAUNCH_LOG
  /usr/bin/open -a "$target" --args --remote-debugging-port=0 >/dev/null 2>&1
  open_status=$?
  if [ "$open_status" -ne 0 ] && [ -n "$log" ]; then
    printf '%s [warn] /usr/bin/open failed (exit %s)\\n' "$(/bin/date -u '+%Y-%m-%dT%H:%M:%SZ')" "$open_status" >>"$log"
  fi
) </dev/null >/dev/null 2>&1 &`;

export function cleanGuiEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned = { ...env };
  for (const key of Object.keys(cleaned)) {
    const name = key.toUpperCase();
    if (
      guiExcludedEnv.has(name) ||
      name.startsWith('ANTIGRAVITY_SIDECAR_') ||
      name.startsWith('AETHER_RELAUNCH_')
    )
      delete cleaned[key];
  }
  return cleaned;
}

function runDetached(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', env });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function hostCommand() {
  return execFileSync('/bin/ps', ['-axww', '-o', 'command='], {
    encoding: 'utf8',
    timeout: 2000,
    maxBuffer: 8 * 1024 * 1024,
  })
    .split('\n')
    .map((line) => line.trimStart())
    .find((line) => MAIN_COMMAND.test(line));
}

export function createMacosLauncher(options: {
  applicationsDir: string;
  relaunch: string;
  env?: NodeJS.ProcessEnv;
  log?: string;
  platform?: NodeJS.Platform;
  now?: () => number;
  hostCommand?: () => string | undefined;
  run?: (command: string, args: string[], env?: NodeJS.ProcessEnv) => Promise<void>;
}) {
  const supported = (options.platform ?? process.platform) === 'darwin';
  const path = join(options.applicationsDir, 'Antigravity (Aether).app');
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const started = now();
  let attempted = false;
  function circuitOpen() {
    try {
      const { lastRelaunch, lastLsAddress } = JSON.parse(readFileSync(options.relaunch, 'utf8'));
      const lsAddress = env.ANTIGRAVITY_LS_ADDRESS;
      return (
        !Number.isFinite(lastRelaunch) ||
        now() - lastRelaunch < COOLDOWN_MS ||
        (Boolean(lsAddress) && lastLsAddress === lsAddress)
      );
    } catch (error) {
      return !hasCode(error, 'ENOENT');
    }
  }
  function status(): LauncherStatus {
    const installed =
      supported &&
      existsSync(path) &&
      lstatSync(path).isDirectory() &&
      existsSync(join(path, 'Contents', 'MacOS', 'aether')) &&
      existsSync(join(path, 'Contents', 'Info.plist'));
    return { supported, path, installed };
  }
  function ensureSupported() {
    if (!supported) throw new Error('Requires macOS');
  }
  return {
    status,
    circuitOpen,
    async maybeRelaunch(enabled: boolean, portAvailable: boolean) {
      if (!supported || !enabled || portAvailable || attempted || now() - started < GRACE_MS)
        return false;
      attempted = true;
      if (circuitOpen()) return false;
      const command = (options.hostCommand ?? hostCommand)();
      if (!command || /(?:^|\s)--remote-debugging-port(?:=|\s|$)/.test(command)) return false;
      const target = MAIN_COMMAND.exec(command)?.[1] ?? DEFAULT_APP;
      const lsAddress = env.ANTIGRAVITY_LS_ADDRESS;
      const relaunch = { lastRelaunch: now(), ...(lsAddress ? { lastLsAddress: lsAddress } : {}) };
      atomicWrite(options.relaunch, JSON.stringify(relaunch) + '\n');
      await (options.run ?? runDetached)('/bin/sh', ['-c', restart], {
        ...cleanGuiEnv(env),
        AETHER_RELAUNCH_TARGET: target,
        ...(options.log === undefined ? {} : { AETHER_RELAUNCH_LOG: options.log }),
      });
      return true;
    },
    create() {
      ensureSupported();
      if (status().installed) return status();
      if (existsSync(path)) throw new Error('Launcher path occupied');
      mkdirSync(options.applicationsDir, { recursive: true });
      const temp = mkdtempSync(join(options.applicationsDir, '.aether-'));
      try {
        atomicWrite(join(temp, 'Contents', 'Info.plist'), plist, 0o644);
        atomicWrite(join(temp, 'Contents', 'MacOS', 'aether'), script, 0o755);
        renameSync(temp, path);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
      return status();
    },
    remove() {
      ensureSupported();
      if (!existsSync(path)) return status();
      const contents = join(path, 'Contents');
      const bin = join(contents, 'MacOS');
      const info = join(contents, 'Info.plist');
      const executable = join(bin, 'aether');
      if (
        !status().installed ||
        !lstatSync(contents).isDirectory() ||
        !lstatSync(bin).isDirectory() ||
        !lstatSync(info).isFile() ||
        !lstatSync(executable).isFile() ||
        readdirSync(path).length !== 1 ||
        readdirSync(contents).length !== 2 ||
        readdirSync(bin).length !== 1 ||
        readFileSync(info, 'utf8') !== plist ||
        readFileSync(executable, 'utf8') !== script
      )
        throw new Error('Unrecognized launcher');
      rmSync(executable);
      rmSync(info);
      for (const dir of [bin, contents, path]) rmdirSync(dir);
      return status();
    },
  };
}
