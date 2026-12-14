import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { tempDir, until } from './helpers.ts';

test('local install, dev symlink, offline diagnostics and graceful sidecar exit', async (t) => {
  const home = tempDir(t);
  const paths = resolvePaths({}, home);
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    AGY_AETHER_DATA_DIR: paths.dataDir,
    AGY_AETHER_DEVTOOLS_PORT_FILE: join(home, 'no-port'),
  };
  const run = (...args: string[]) =>
    execFileSync(process.execPath, args, { env, encoding: 'utf8' });
  assert.equal(run('-p', 'require("node:os").homedir()').trim(), home);
  run('scripts/install.mjs');
  const sidecar = join(paths.pluginDir, 'sidecars/aether');
  const manifest = JSON.parse(readFileSync(join(sidecar, 'sidecar.json'), 'utf8'));
  assert.equal('has_web_ui' in manifest, false);
  assert.equal(manifest.command, 'node');
  assert.equal(manifest.display_name, 'Agy Aether');
  assert.ok(manifest.description);
  assert.equal(manifest.restart_policy, 'always');
  assert.deepEqual(manifest.env, { NODE_USE_ENV_PROXY: '0' });
  assert.deepEqual(manifest.args, ['../../dist/sidecar/main.mjs']);
  assert.ok(existsSync(join(paths.pluginDir, 'dist/injected/bundle.js')));
  const forkCli = 'dist/cli/fork-session.mjs';
  assert.match(run(forkCli, '--help'), /--list/);
  assert.match(run(join(paths.pluginDir, forkCli), '--help'), /--turn/);
  const branchSkill = 'skills/branch-session/SKILL.md';
  const skill = readFileSync(join(paths.pluginDir, branchSkill), 'utf8');
  assert.equal(skill, readFileSync(branchSkill, 'utf8'));
  assert.match(skill, /^---\nname: branch-session\n/);
  assert.match(skill, /dist\/cli\/fork-session\.mjs[^\n]+--list/);
  assert.match(skill, /dist\/cli\/fork-session\.mjs[^\n]+--turn/);
  run('scripts/install.mjs');
  const config = join(home, '.gemini', 'config');
  assert.deepEqual(readdirSync(config), ['plugins']);
  run(
    '--input-type=module',
    '-e',
    "import { install } from './scripts/install.mjs'; install(true)",
  );
  assert.equal(realpathSync(paths.pluginDir), realpathSync(resolve('.')));
  assert.deepEqual(readdirSync(config), ['plugins']);
  run('scripts/install.mjs');
  assert.deepEqual(readdirSync(config), ['plugins']);
  assert.notEqual(realpathSync(paths.pluginDir), realpathSync(resolve('.')));
  const check = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/doctor.mjs'], {
    env,
    encoding: 'utf8',
  });
  assert.equal(check.status, 1);
  assert.match(check.stdout, /CDP: .*unavailable/);
  atomicWrite(paths.config, '{"enabled":false}');
  const child = spawn(process.execPath, manifest.args, { env, cwd: sidecar, stdio: 'ignore' });
  const exit = once(child, 'exit');
  t.after(() => {
    if (child.exitCode === null && !child.killed) child.kill();
  });
  await until(() => existsSync(paths.log));
  child.kill('SIGTERM');
  assert.deepEqual(await exit, [0, null]);
  assert.ok(!existsSync(paths.pid));
});
