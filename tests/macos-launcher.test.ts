import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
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
  assert.equal(first.lastSkipReason(), null);
  assert.equal(hostChecks, 0);
  assert.equal(await first.maybeRelaunch(true, false), false);
  assert.equal(first.lastSkipReason(), 'host-not-found');
  assert.equal(hostChecks, 1);
  command = 'Antigravity';
  assert.equal(await first.maybeRelaunch(true, false), false);
  assert.equal(first.lastSkipReason(), 'host-not-found');
  assert.equal(hostChecks, 1);

  for (const flag of ['--remote-debugging-port=0', '--remote-debugging-port 9222']) {
    const client = make();
    time += 6000;
    command = `/Applications/Antigravity.app/Contents/MacOS/Antigravity ${flag}`;
    assert.equal(await client.maybeRelaunch(true, false), false);
    assert.equal(client.lastSkipReason(), 'already-has-debug-port');
    command = 'Antigravity';
    assert.equal(await client.maybeRelaunch(true, false), false);
  }
  assert.equal(hostChecks, 3);
  assert.equal(calls, 0);
  assert.equal(existsSync(paths.relaunch), false);
});

function relaunchFixture(t: TestContext) {
  const paths = resolvePaths({}, tempDir(t), 'darwin');
  const clock = { time: 0 };
  const run = t.mock.fn(async () => {});
  const make = (lsAddress?: string) =>
    createMacosLauncher({
      ...paths,
      env: lsAddress === undefined ? {} : { ANTIGRAVITY_LS_ADDRESS: lsAddress },
      platform: 'darwin',
      now: () => clock.time,
      hostCommand: () => 'Antigravity',
      run,
    });
  const state = (): unknown => JSON.parse(readFileSync(paths.relaunch, 'utf8'));
  return { paths, clock, run, make, state };
}

test('a second cold start can relaunch after 20 seconds and opens the circuit for five minutes', async (t) => {
  const { clock, run, make, state } = relaunchFixture(t);
  const first = make('127.0.0.1:1000');
  clock.time = 6000;
  assert.equal(await first.maybeRelaunch(true, false), true);
  assert.equal(first.lastSkipReason(), null);
  assert.deepEqual(state(), {
    lastRelaunch: clock.time,
    consecutiveFailures: 1,
    lastLsAddress: '127.0.0.1:1000',
  });

  const debounced = make('127.0.0.1:2000');
  const second = make('127.0.0.1:2000');
  clock.time += 19_999;
  assert.equal(debounced.circuitOpen(), false);
  assert.equal(await debounced.maybeRelaunch(true, false), false);
  assert.equal(debounced.lastSkipReason(), 'cooldown');
  clock.time++;
  assert.equal(await debounced.maybeRelaunch(true, false), false);
  assert.equal(debounced.lastSkipReason(), 'cooldown');
  assert.equal(await second.maybeRelaunch(true, false), true);
  assert.deepEqual(state(), {
    lastRelaunch: clock.time,
    consecutiveFailures: 2,
    lastLsAddress: '127.0.0.1:2000',
  });
  assert.equal(run.mock.callCount(), 2);

  const blocked = make('127.0.0.1:3000');
  const retry = make('127.0.0.1:3000');
  clock.time += 6000;
  assert.equal(blocked.circuitOpen(), true);
  assert.equal(await blocked.maybeRelaunch(true, false), false);
  assert.equal(blocked.lastSkipReason(), 'circuit-open');
  clock.time += 293_999;
  assert.equal(blocked.circuitOpen(), true);
  clock.time++;
  assert.equal(blocked.circuitOpen(), false);
  assert.equal(await blocked.maybeRelaunch(true, false), false);
  assert.equal(await retry.maybeRelaunch(true, false), true);
  assert.equal(retry.circuitOpen(), false);
  assert.deepEqual(state(), {
    lastRelaunch: clock.time,
    consecutiveFailures: 1,
    lastLsAddress: '127.0.0.1:3000',
  });
  assert.equal(run.mock.callCount(), 3);
});

test('the same LS session stays blocked even after the cooldown and circuit expire', async (t) => {
  const { paths, clock, run, make } = relaunchFixture(t);
  const lsAddress = '127.0.0.1:1000';
  clock.time = 6000;
  atomicWrite(
    paths.relaunch,
    JSON.stringify({ lastRelaunch: clock.time, consecutiveFailures: 2, lastLsAddress: lsAddress }),
  );
  const duringCircuit = make(lsAddress);
  clock.time += 6000;
  assert.equal(duringCircuit.circuitOpen(), true);
  assert.equal(await duringCircuit.maybeRelaunch(true, false), false);
  assert.equal(duringCircuit.lastSkipReason(), 'same-session');
  clock.time += 300_001;
  const afterCircuit = make(lsAddress);
  clock.time += 6000;
  assert.equal(afterCircuit.circuitOpen(), false);
  assert.equal(await afterCircuit.maybeRelaunch(true, false), false);
  assert.equal(afterCircuit.lastSkipReason(), 'same-session');
  assert.equal(run.mock.callCount(), 0);
});

test('CDP connection clears short cooldown and circuit state, and skips redundant writes', async (t) => {
  const { paths, clock, run, make, state } = relaunchFixture(t);
  const first = make('127.0.0.1:1000');
  first.recordConnected();
  assert.equal(existsSync(paths.relaunch), false);
  clock.time = 6000;
  assert.equal(await first.maybeRelaunch(true, false), true);

  first.recordConnected();
  const cleared = { lastRelaunch: 0, consecutiveFailures: 0 };
  assert.deepEqual(state(), cleared);
  const { ino } = statSync(paths.relaunch);
  first.recordConnected();
  assert.equal(statSync(paths.relaunch).ino, ino);

  const second = make('127.0.0.1:1000');
  clock.time += 6000;
  assert.equal(await second.maybeRelaunch(true, false), true);
  assert.deepEqual(state(), {
    lastRelaunch: clock.time,
    consecutiveFailures: 1,
    lastLsAddress: '127.0.0.1:1000',
  });

  atomicWrite(paths.relaunch, JSON.stringify({ lastRelaunch: clock.time, consecutiveFailures: 2 }));
  assert.equal(second.circuitOpen(), true);
  second.recordConnected();
  assert.equal(second.circuitOpen(), false);
  assert.deepEqual(state(), cleared);
  const afterConnection = make();
  clock.time += 6000;
  assert.equal(await afterConnection.maybeRelaunch(true, false), true);
  assert.deepEqual(state(), { lastRelaunch: clock.time, consecutiveFailures: 1 });
  assert.equal(run.mock.callCount(), 3);
});

test('legacy relaunch state counts as one failure', async (t) => {
  const { paths, clock, make, state } = relaunchFixture(t);
  clock.time = 6000;
  atomicWrite(paths.relaunch, JSON.stringify({ lastRelaunch: clock.time }));
  const early = make();
  const late = make();
  clock.time += 6000;
  assert.equal(early.circuitOpen(), false);
  assert.equal(await early.maybeRelaunch(true, false), false);
  assert.equal(early.lastSkipReason(), 'cooldown');
  clock.time += 14_001;
  assert.equal(await late.maybeRelaunch(true, false), true);
  assert.equal(late.circuitOpen(), true);
  assert.deepEqual(state(), { lastRelaunch: clock.time, consecutiveFailures: 2 });
});

test('damaged or unreadable relaunch state opens the circuit and a connection can repair it', async (t) => {
  const { paths, clock, run, make, state } = relaunchFixture(t);
  for (const damaged of [
    'invalid',
    'null',
    '{}',
    '{"lastRelaunch":21,"consecutiveFailures":"1"}',
  ]) {
    atomicWrite(paths.relaunch, damaged);
    const launcher = make();
    clock.time += 6000;
    assert.equal(launcher.circuitOpen(), true);
    assert.equal(await launcher.maybeRelaunch(true, false), false);
    assert.equal(launcher.lastSkipReason(), 'circuit-open');
    launcher.recordConnected();
    assert.equal(launcher.circuitOpen(), false);
    assert.deepEqual(state(), { lastRelaunch: 0, consecutiveFailures: 0 });
  }

  rmSync(paths.relaunch);
  mkdirSync(paths.relaunch);
  const unreadable = make();
  clock.time += 6000;
  assert.equal(unreadable.circuitOpen(), true);
  assert.equal(await unreadable.maybeRelaunch(true, false), false);
  assert.equal(unreadable.lastSkipReason(), 'circuit-open');
  assert.doesNotThrow(() => unreadable.recordConnected());
  assert.equal(unreadable.circuitOpen(), true);
  assert.equal(run.mock.callCount(), 0);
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
          /checks="\$2"\s+while \[ "\$checks" -gt 0 \] && \[ -n "\$\(bundle_pids "\$1"\)" \]; do\s+\/bin\/sleep "\$3"/,
        );
        assert.match(
          shell,
          /pids=\$\(bundle_pids main\)\s+if \[ -n "\$pids" \]; then kill -TERM \$pids \|\| true; fi\s+wait_for_bundle main 40 0\.25\s+if \[ -n "\$\(bundle_pids all\)" \]; then\s+wait_for_bundle all 4 0\.25/,
        );
        assert.match(
          shell,
          /pids=\$\(bundle_pids all\)\s+if \[ -n "\$pids" \]; then\s+kill -TERM \$pids \|\| true\s+wait_for_bundle all 4 0\.25/,
        );
        assert.match(
          shell,
          /pids=\$\(bundle_pids all\)\s+if \[ -n "\$pids" \]; then\s+kill -KILL \$pids \|\| true\s+wait_for_bundle all 15 0\.2/,
        );
        assert.match(
          shell,
          /sleep 0\.5\s+unset AETHER_RELAUNCH_TARGET AETHER_RELAUNCH_LOG\s+\/usr\/bin\/open -a "\$target" --args --remote-debugging-port=0 >\/dev\/null 2>&1/,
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
