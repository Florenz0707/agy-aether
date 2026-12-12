import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createMacosLauncher } from '../src/cdp/macos-launcher.ts';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { tempDir } from './helpers.ts';

test('cold start respects grace, config, running host, CDP and persisted circuit breaker', async (t) => {
  const paths = resolvePaths({}, tempDir(t), 'darwin');
  let time = 0;
  let command: string | undefined;
  const calls: string[][] = [];
  const make = () =>
    createMacosLauncher({
      ...paths,
      platform: 'darwin',
      now: () => time,
      hostCommand: () => command,
      run: async (cmd, args) => {
        calls.push([cmd, ...args]);
      },
    });
  const first = make();
  time = 5999;
  command = 'Antigravity';
  assert.equal(await first.maybeRelaunch(true, false), false);
  time++;
  assert.equal(await first.maybeRelaunch(false, false), false);
  assert.equal(await first.maybeRelaunch(true, true), false);
  command = undefined;
  assert.equal(await first.maybeRelaunch(true, false), false);
  command = 'Antigravity --remote-debugging-port=0';
  assert.equal(await first.maybeRelaunch(true, false), false);
  command = 'Antigravity';
  assert.equal(await first.maybeRelaunch(true, false), true);
  assert.equal(calls.length, 1);
  assert.match(
    calls[0]?.join(' ') ?? '',
    /quit[\s\S]*open -a Antigravity.app --args --remote-debugging-port=0/,
  );
  const second = make();
  time += 299999;
  assert.ok(second.circuitOpen());
  assert.equal(await second.maybeRelaunch(true, false), false);
  time++;
  assert.equal(await first.maybeRelaunch(true, false), false);
  assert.equal(await second.maybeRelaunch(true, false), true);
  assert.equal(calls.length, 2);
  atomicWrite(paths.relaunch, 'invalid');
  assert.ok(make().circuitOpen());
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
