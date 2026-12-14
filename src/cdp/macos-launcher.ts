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
import { isRecord, type LauncherStatus } from '../shared/protocol.ts';

const GRACE_MS = 6000;
const SHORT_COOLDOWN_MS = 20_000;
const CIRCUIT_COOLDOWN_MS = 300_000;
const MAX_CONSECUTIVE_FAILURES = 2;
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
    checks="$2"
    while [ "$checks" -gt 0 ] && [ -n "$(bundle_pids "$1")" ]; do
      /bin/sleep "$3"
      checks=$((checks - 1))
    done
  }

  pids=$(bundle_pids main)
  if [ -n "$pids" ]; then kill -TERM $pids || true; fi
  wait_for_bundle main 40 0.25

  if [ -n "$(bundle_pids all)" ]; then
    wait_for_bundle all 4 0.25
    pids=$(bundle_pids all)
    if [ -n "$pids" ]; then
      kill -TERM $pids || true
      wait_for_bundle all 4 0.25
      pids=$(bundle_pids all)
      if [ -n "$pids" ]; then
        kill -KILL $pids || true
        wait_for_bundle all 15 0.2
      fi
    fi
  fi
  /bin/sleep 0.5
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

type RelaunchSkipReason =
  'same-session' | 'circuit-open' | 'cooldown' | 'host-not-found' | 'already-has-debug-port';

function readRelaunchState(path: string) {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isRecord(value)) return null;
    const { lastRelaunch, consecutiveFailures, lastLsAddress } = value;
    if (typeof lastRelaunch !== 'number' || !Number.isFinite(lastRelaunch) || lastRelaunch < 0)
      return null;
    const failures =
      consecutiveFailures === undefined ? Number(lastRelaunch > 0) : consecutiveFailures;
    if (typeof failures !== 'number' || !Number.isSafeInteger(failures) || failures < 0)
      return null;
    if (lastLsAddress !== undefined && typeof lastLsAddress !== 'string') return null;
    return { lastRelaunch, consecutiveFailures: failures, lastLsAddress };
  } catch (error) {
    return hasCode(error, 'ENOENT') ? undefined : null;
  }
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
  let skipReason: RelaunchSkipReason | null = null;

  function skip(reason: RelaunchSkipReason) {
    skipReason = reason;
    return false;
  }

  function circuitOpen() {
    const state = readRelaunchState(options.relaunch);
    return (
      state === null ||
      (state !== undefined &&
        state.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES &&
        now() - state.lastRelaunch < CIRCUIT_COOLDOWN_MS)
    );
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
    lastSkipReason: () => skipReason,
    recordConnected() {
      const state = readRelaunchState(options.relaunch);
      if (
        state === undefined ||
        (state?.lastRelaunch === 0 &&
          state.consecutiveFailures === 0 &&
          state.lastLsAddress === undefined)
      )
        return;
      try {
        atomicWrite(
          options.relaunch,
          JSON.stringify({ lastRelaunch: 0, consecutiveFailures: 0 }) + '\n',
        );
      } catch {
        // The CDP connection is usable even when the state cannot be reset.
      }
    },
    async maybeRelaunch(enabled: boolean, portAvailable: boolean) {
      if (!supported || !enabled || portAvailable || attempted) return false;
      const time = now();
      if (time - started < GRACE_MS) return false;
      attempted = true;
      const state = readRelaunchState(options.relaunch);
      const lsAddress = env.ANTIGRAVITY_LS_ADDRESS;
      if (lsAddress && state?.lastLsAddress === lsAddress) return skip('same-session');
      if (state === null) return skip('circuit-open');
      const lastRelaunch = state?.lastRelaunch ?? 0;
      const previousCount = state?.consecutiveFailures ?? 0;
      const elapsed = time - lastRelaunch;
      const reachedFailureLimit = previousCount >= MAX_CONSECUTIVE_FAILURES;
      if (reachedFailureLimit && elapsed < CIRCUIT_COOLDOWN_MS) return skip('circuit-open');
      if (lastRelaunch > 0 && elapsed < SHORT_COOLDOWN_MS) return skip('cooldown');
      const command = (options.hostCommand ?? hostCommand)();
      if (!command) return skip('host-not-found');
      if (/(?:^|\s)--remote-debugging-port(?:=|\s|$)/.test(command))
        return skip('already-has-debug-port');
      const target = MAIN_COMMAND.exec(command)?.[1] ?? DEFAULT_APP;
      const relaunch = {
        lastRelaunch: time,
        consecutiveFailures: reachedFailureLimit ? 1 : previousCount + 1,
        ...(lsAddress ? { lastLsAddress: lsAddress } : {}),
      };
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
