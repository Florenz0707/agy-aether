import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { cleanGuiEnv, createMacosLauncher } from '../src/cdp/macos-launcher.ts';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { tempDir } from './helpers.ts';

test('only evaluates an eligible cold start once, even if there is no host to restart', async (t) => {
  const paths = resolvePaths({}, tempDir(t), 'darwin');
  let time = 0;
  let command: string | undefined;
  let calls = 0;
  let hostChecks = 0;
  const make = () =>
    createMacosLauncher({
      ...paths,
      env: {},
      platform: 'darwin',
      now: () => time,
      hostCommand: () => {
        hostChecks++;
        return command;
      },
      run: async () => {
        calls++;
      },
    });
  const first = make();
  time = 5999;
  assert.equal(await first.maybeRelaunch(true, false), false);
  time++;
  assert.equal(await first.maybeRelaunch(false, false), false);
  assert.equal(await first.maybeRelaunch(true, true), false);
  assert.equal(hostChecks, 0);
  assert.equal(await first.maybeRelaunch(true, false), false);
  assert.equal(hostChecks, 1);
  command = 'Antigravity';
  assert.equal(await first.maybeRelaunch(true, false), false);
  assert.equal(hostChecks, 1);

  for (const flag of ['--remote-debugging-port=0', '--remote-debugging-port 9222']) {
    const client = make();
    time += 6000;
    command = `/Applications/Antigravity.app/Contents/MacOS/Antigravity ${flag}`;
    assert.equal(await client.maybeRelaunch(true, false), false);
    command = 'Antigravity';
    assert.equal(await client.maybeRelaunch(true, false), false);
  }
  assert.equal(hostChecks, 3);
  assert.equal(calls, 0);
  assert.equal(existsSync(paths.relaunch), false);
});

test('a Sidecar skipped during cooldown needs a fresh instance to evaluate after cooldown', async (t) => {
  const paths = resolvePaths({}, tempDir(t), 'darwin');
  let time = 0;
  let calls = 0;
  const make = () =>
    createMacosLauncher({
      ...paths,
      env: {},
      platform: 'darwin',
      now: () => time,
      hostCommand: () => 'Antigravity',
      run: async () => {
        calls++;
      },
    });
  const first = make();
  time = 6000;
  assert.equal(await first.maybeRelaunch(true, false), true);
  assert.deepEqual(JSON.parse(readFileSync(paths.relaunch, 'utf8')), { lastRelaunch: time });

  const blocked = make();
  time += 6000;
  assert.equal(blocked.circuitOpen(), true);
  assert.equal(await blocked.maybeRelaunch(true, false), false);
  time = 306000;
  assert.equal(blocked.circuitOpen(), false);
  assert.equal(await blocked.maybeRelaunch(true, false), false);
  assert.equal(await first.maybeRelaunch(true, false), false);
  assert.equal(calls, 1);

  const fresh = make();
  time += 5999;
  assert.equal(await fresh.maybeRelaunch(true, false), false);
  time++;
  assert.equal(await fresh.maybeRelaunch(true, false), true);
  assert.equal(calls, 2);
  atomicWrite(paths.relaunch, 'invalid');
  assert.ok(make().circuitOpen());
});

test('a Sidecar hot restart in the same Antigravity session stays blocked after cooldown', async (t) => {
  const paths = resolvePaths({}, tempDir(t), 'darwin');
  let time = 0;
  let calls = 0;
  const make = (lsAddress: string) =>
    createMacosLauncher({
      ...paths,
      env: { ANTIGRAVITY_LS_ADDRESS: lsAddress },
      platform: 'darwin',
      now: () => time,
      hostCommand: () => 'Antigravity',
      run: async () => {
        calls++;
      },
    });
  const first = make('127.0.0.1:1000');
  time = 6000;
  assert.equal(await first.maybeRelaunch(true, false), true);
  assert.deepEqual(JSON.parse(readFileSync(paths.relaunch, 'utf8')), {
    lastRelaunch: time,
    lastLsAddress: '127.0.0.1:1000',
  });

  time += 300001;
  const sameSession = make('127.0.0.1:1000');
  const differentSession = make('127.0.0.1:2000');
  time += 6000;
  assert.equal(await sameSession.maybeRelaunch(true, false), false);
  assert.equal(calls, 1);
  assert.equal(await differentSession.maybeRelaunch(true, false), true);
  time += 300000;
  assert.equal(await sameSession.maybeRelaunch(true, false), false);
  assert.equal(calls, 2);
});

const guiEnv = {
  HOME: '/Users/example',
  PATH: '/usr/bin:/bin',
  LANG: 'en_US.UTF-8',
  ANTIGRAVITY_SIDECARLESS: 'preserved',
  NODE_OPTIONS_EXTRA: 'preserved',
};
const sidecarEnv = {
  ...guiEnv,
  electron_run_as_node: '1',
  NODE_OPTIONS: '--enable-source-maps',
  Node_Use_Env_Proxy: '1',
  NODE_PATH: '/sidecar/node_modules',
  ANTIGRAVITY_SIDECAR_DATA: '/sidecar/data',
  antigravity_sidecar_config: '/sidecar/config',
  ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1000',
  ANTIGRAVITY_CSRF_TOKEN: 'fixture-token',
  Antigravity_Agentapi_Exe: '/sidecar/agentapi',
  ANTIGRAVITY_SOURCE_METADATA: 'fixture-metadata',
  ANTIGRAVITY_NODE_PATH: '/sidecar/node',
  AETHER_RELAUNCH_TARGET: 'stale target',
  aether_relaunch_log: 'stale log',
};

test('cleanGuiEnv strips Sidecar variables case-insensitively and preserves the input', () => {
  const env = { ...sidecarEnv };
  const cleaned = cleanGuiEnv(env);
  assert.deepEqual(cleaned, guiEnv);
  assert.deepEqual(env, sidecarEnv);
});

test('cold start passes the running bundle path only in the detached shell environment', async (t) => {
  const defaultApp = '/Applications/Antigravity.app';
  const customApp = '/Users/foo/Work Apps/$(example) "local"\\backup/Antigravity.app';
  for (const [hostCommand, target, withLog] of [
    [`${defaultApp}/Contents/MacOS/Antigravity`, defaultApp, true],
    [`${customApp}/Contents/MacOS/Antigravity --other-flag`, customApp, true],
    [`${customApp}/Contents/MacOS/AntigravityHelper`, defaultApp, false],
  ] as const) {
    const paths = resolvePaths({}, tempDir(t), 'darwin');
    let time = 0;
    const launcher = createMacosLauncher({
      applicationsDir: paths.applicationsDir,
      relaunch: paths.relaunch,
      ...(withLog ? { log: paths.log } : {}),
      env: sidecarEnv,
      platform: 'darwin',
      now: () => time,
      hostCommand: () => hostCommand,
      run: async (command, [flag, shell], env) => {
        assert.equal(command, '/bin/sh');
        assert.equal(flag, '-c');
        assert.deepEqual(env, {
          ...guiEnv,
          AETHER_RELAUNCH_TARGET: target,
          ...(withLog ? { AETHER_RELAUNCH_LOG: paths.log } : {}),
        });
        assert.ok(shell);
        assert.ok(!shell.includes(defaultApp));
        assert.ok(!shell.includes(customApp));
        assert.match(shell, /^trap "" HUP TERM\n\(\n[\s\S]*\n\) <\/dev\/null >\/dev\/null 2>&1 &$/);
        assert.match(shell, /target="\$AETHER_RELAUNCH_TARGET"/);
        assert.match(shell, /log="\$AETHER_RELAUNCH_LOG"/);
        assert.match(
          shell,
          /bundle_pids main\)[\s\S]*kill -TERM \$pids[\s\S]*wait_for_bundle 40 0\.25/,
        );
        assert.match(
          shell,
          /bundle_pids all\)[\s\S]*kill -TERM \$pids[\s\S]*wait_for_bundle 8 0\.25/,
        );
        assert.match(shell, /kill -KILL \$pids[\s\S]*wait_for_bundle 15 0\.2/);
        assert.match(
          shell,
          /sleep 1\.0\s+unset AETHER_RELAUNCH_TARGET AETHER_RELAUNCH_LOG\s+\/usr\/bin\/open -a "\$target" --args --remote-debugging-port=0/,
        );
        assert.match(
          shell,
          /open_status=\$\?\s+if \[ "\$open_status" -ne 0 \] && \[ -n "\$log" \]/,
        );
        assert.match(shell, /\[warn\].*\/bin\/date .*>>"\$log"/);
      },
    });
    time = 6000;
    assert.equal(await launcher.maybeRelaunch(true, false), true);
  }
});

test('shortcut is executable, idempotent, and removal protects foreign contents', (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const launcher = createMacosLauncher({ ...paths, platform: 'darwin' });
  assert.equal(launcher.status().installed, false);
  const { path } = launcher.create();
  assert.equal(launcher.create().installed, true);
  const script = join(path, 'Contents/MacOS/aether');
  assert.ok(statSync(script).mode & 0o100);
  assert.match(readFileSync(script, 'utf8'), /--remote-debugging-port=0/);
  assert.equal(launcher.remove().installed, false);
  assert.ok(!existsSync(path));
  launcher.remove();
  launcher.create();
  atomicWrite(script, 'user script');
  assert.throws(() => launcher.remove(), /Unrecognized/);
  assert.equal(readFileSync(script, 'utf8'), 'user script');
  assert.throws(() => createMacosLauncher({ ...paths, platform: 'linux' }).create(), /macOS/);
});
