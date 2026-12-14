import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { tempDir, until } from './helpers.ts';

test('local install, dev symlink, offline diagnostics and graceful sidecar exit', async (t) => {
  const home = join(tempDir(t), "user's home");
  mkdirSync(home);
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
  if (process.platform === 'darwin') {
    const helper = join(
      home,
      'Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper',
    );
    mkdirSync(dirname(helper), { recursive: true });
    writeFileSync(
      helper,
      '#!/bin/sh\n[ "$ELECTRON_RUN_AS_NODE" = 1 ] || exit 1\nexec "$TEST_NODE" "$@"\n',
      {
        mode: 0o700,
      },
    );
  }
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
  const mcp = JSON.parse(readFileSync(join(paths.pluginDir, 'mcp_config.json'), 'utf8'));
  assert.deepEqual(mcp, {
    mcpServers: {
      aether: {
        command: 'node',
        args: ['./dist/mcp/server.mjs'],
        env: { NODE_USE_ENV_PROXY: '0' },
      },
    },
  });
  assert.ok(existsSync(join(paths.pluginDir, 'dist/mcp/server.mjs')));
  const hooks = JSON.parse(readFileSync(paths.hooks, 'utf8'));
  const wake = hooks['agy-aether/external-wakeup'];
  assert.equal(wake.enabled, true);
  const [
    {
      matcher,
      hooks: [{ command, timeout }],
    },
  ] = wake.PreToolUse;
  const match = new RegExp(matcher);
  assert.equal(match.test('mcp_agy-aether_aether_worker_run'), true);
  assert.equal(match.test('external_wait_workers'), false);
  assert.equal(timeout, 5);
  assert.equal(command.startsWith('ELECTRON_RUN_AS_NODE=1 '), process.platform === 'darwin');
  if (process.platform !== 'win32') {
    const output = execFileSync('/bin/sh', ['-c', command], {
      cwd: home,
      env: { ...env, TEST_NODE: process.execPath },
      input: '{"toolName":"external_worker_run"}',
      encoding: 'utf8',
    });
    assert.equal(output, '{"decision":"allow"}\n');
    assert.ok(!existsSync(paths.wakeupDir));
  }
  const workerSkill = 'skills/external-subagent/SKILL.md';
  const workerInstructions = readFileSync(join(paths.pluginDir, workerSkill), 'utf8');
  assert.equal(workerInstructions, readFileSync(workerSkill, 'utf8'));
  assert.match(workerInstructions, /^---\nname: external-subagent\n/);
  assert.match(workerInstructions, /schedule_fallback/);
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
  assert.match(check.stdout, /MCP: config configured, server bundle present/);
  assert.match(check.stdout, /Hook: config configured, wakeup bundle present/);
  assert.match(check.stdout, /Providers: 0 configured, 0 with credentials/);
  assert.match(check.stdout, /Keychain: .*fallback absent/);
  assert.match(check.stdout, /Codex CLI: (?:un)?available/);
  assert.match(check.stdout, /Claude CLI: (?:un)?available/);
  atomicWrite(paths.config, '{"enabled":false}');
  const child = spawn(process.execPath, manifest.args, { env, cwd: sidecar, stdio: 'ignore' });
  const exit = once(child, 'exit');
  t.after(() => {
    if (child.exitCode === null && !child.killed) child.kill();
  });
  const relay = join(paths.wakeupDir, 'relay.json');
  await until(
    () =>
      existsSync(relay) ||
      (existsSync(paths.log) && readFileSync(paths.log, 'utf8').includes('Wakeup relay startup')),
  );
  child.kill('SIGTERM');
  assert.deepEqual(await exit, [0, null]);
  assert.ok(!existsSync(paths.pid));
  assert.ok(!existsSync(relay));
});
