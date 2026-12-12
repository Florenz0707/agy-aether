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

// The helper must survive the host quitting and taking its sidecar with it.
const restart = `tell application id "com.google.antigravity" to quit
repeat 100 times
  if application id "com.google.antigravity" is not running then
    do shell script "/usr/bin/${openApp}"
    return
  end if
  delay 0.2
end repeat`;

function runDetached(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function hostCommand() {
  return execFileSync('ps', ['-ax', '-o', 'command='], {
    encoding: 'utf8',
    timeout: 2000,
    maxBuffer: 8 * 1024 * 1024,
  })
    .split('\n')
    .find((line) => /^\s*\/\S*\/Antigravity\.app\/Contents\/MacOS\/Antigravity(?:\s|$)/.test(line));
}

export function createMacosLauncher(options: {
  applicationsDir: string;
  relaunch: string;
  platform?: NodeJS.Platform;
  now?: () => number;
  hostCommand?: () => string | undefined;
  run?: (command: string, args: string[]) => Promise<void>;
}) {
  const supported = (options.platform ?? process.platform) === 'darwin';
  const path = join(options.applicationsDir, 'Antigravity (Aether).app');
  const now = options.now ?? Date.now;
  const started = now();
  let attempted = false;
  function circuitOpen() {
    try {
      const last = JSON.parse(readFileSync(options.relaunch, 'utf8')).lastRelaunch;
      return !Number.isFinite(last) || now() - last < COOLDOWN_MS;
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
      if (
        !supported ||
        !enabled ||
        portAvailable ||
        attempted ||
        now() - started < GRACE_MS ||
        circuitOpen()
      )
        return false;
      const command = (options.hostCommand ?? hostCommand)();
      if (!command || /(?:^|\s)--remote-debugging-port(?:=|\s|$)/.test(command)) return false;
      atomicWrite(options.relaunch, JSON.stringify({ lastRelaunch: now() }) + '\n');
      attempted = true;
      await (options.run ?? runDetached)('/usr/bin/osascript', ['-e', restart]);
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
