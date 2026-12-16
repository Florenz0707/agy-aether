import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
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

test('overwrite install and dev handoff send SIGTERM only to the verified Sidecar', async (t) => {
  const home = tempDir(t);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    AGY_AETHER_DATA_DIR: join(home, 'runtime override'),
  };
  const paths = resolvePaths(env, home);
  const run = (script: string) =>
    execFileSync(process.execPath, [script], { env, encoding: 'utf8' });
  const install = 'scripts/install.mjs';
  const sidecarEntry = '../../dist/sidecar/main.mjs';
  const commandsPath = join(home, 'process-commands.json');
  const commands: Record<number, string> = {};
  // The workspace sandbox may deny process introspection. Keep the real children and
  // signals, and supply deterministic ps output when the system command is unavailable.
  if (spawnSync('/bin/ps', ['-p', String(process.pid), '-o', 'command=']).status !== 0) {
    const bin = join(home, 'bin');
    mkdirSync(bin);
    env.PATH = bin + delimiter + (env.PATH ?? '');
    writeFileSync(
      join(bin, 'ps'),
      '#!' +
        process.execPath +
        '\n' +
        `const commands = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(commandsPath)}, 'utf8'));\n` +
        'const command = commands[process.argv[4]];\n' +
        'if (command) console.log(command); else process.exitCode = 1;\n',
      { mode: 0o700 },
    );
  }
  function record(pid: number, ...args: string[]) {
    commands[pid] = [process.execPath, ...args].join(' ');
    writeFileSync(commandsPath, JSON.stringify(commands));
  }
  async function startInstalled() {
    const child = spawn(process.execPath, [sidecarEntry], {
      env,
      cwd: join(paths.pluginDir, 'sidecars/aether'),
      stdio: 'ignore',
    });
    const exit = once(child, 'exit');
    t.after(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    });
    assert.ok(child.pid);
    record(child.pid, sidecarEntry);
    await until(
      () => existsSync(paths.pid) && Number(readFileSync(paths.pid, 'utf8')) === child.pid,
    );
    return { child, exit };
  }

  run(install);
  atomicWrite(paths.config, '{"enabled":false}');
  const previous = await startInstalled();
  assert.match(run(install), new RegExp(`PID ${previous.child.pid}, SIGTERM`));
  assert.deepEqual(await previous.exit, [0, null]);
  assert.equal(existsSync(paths.pid), false);

  const outputs = [
    'dist/injected/bundle.js',
    'dist/sidecar/main.mjs',
    'dist/cli/fork-session.mjs',
    'dist/mcp/server.mjs',
    'dist/mcp/wakeup-hook.mjs',
  ];
  const signatures = () =>
    outputs.map((file) => {
      const { ino, mtimeMs } = statSync(file);
      return { ino, mtimeMs };
    });
  const before = signatures();
  const installed = await startInstalled();
  assert.match(run('scripts/dev.mjs'), new RegExp(`PID ${installed.child.pid}, SIGTERM`));
  assert.deepEqual(await installed.exit, [0, null]);
  assert.deepEqual(signatures(), before);
  assert.equal(realpathSync(paths.pluginDir), realpathSync(resolve('.')));

  const unrelatedEntry = join(home, 'unrelated.mjs');
  writeFileSync(unrelatedEntry, 'setInterval(() => {}, 1000);\n');
  const unrelated = spawn(process.execPath, [unrelatedEntry, sidecarEntry], { stdio: 'ignore' });
  t.after(() => unrelated.kill());
  assert.ok(unrelated.pid);
  record(unrelated.pid, unrelatedEntry, sidecarEntry);
  atomicWrite(paths.pid, String(unrelated.pid));
  assert.doesNotMatch(run(install), /Requested Sidecar restart/);
  assert.equal(process.kill(unrelated.pid, 0), true);
});

function markDirectory(path: string) {
  mkdirSync(path, { recursive: true });
  const marker = join(path, 'keep.txt');
  writeFileSync(marker, 'keep');
  return marker;
}

function uninstallFixture(home: string) {
  mkdirSync(home);
  const paths = resolvePaths({}, home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AGY_AETHER_DATA_DIR: paths.dataDir };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/uninstall.mjs', ...args], { env, encoding: 'utf8' });
  return { paths, env, run };
}

test('uninstall preserves data by default and purges data and the launcher independently', (t) => {
  const { paths, run } = uninstallFixture(join(tempDir(t), 'home'));
  const plugin = markDirectory(paths.pluginDir);
  const data = markDirectory(paths.dataDir);
  const launcher = join(paths.applicationsDir, 'Antigravity (Aether).app');
  const aetherLauncher = markDirectory(launcher);
  const originalLauncher = markDirectory(join(paths.applicationsDir, 'Antigravity.app'));
  const siblingMarkers = ['agy-powertools', 'obsidian-prism'].map((name) =>
    markDirectory(join(dirname(paths.pluginDir), name)),
  );

  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--purge-data[\s\S]*--purge-launcher/);
  const unknown = run('--unknown', '--purge-data', '--purge-launcher');
  assert.equal(unknown.status, 2, unknown.stderr);
  assert.equal(readFileSync(plugin, 'utf8'), 'keep');
  assert.equal(readFileSync(data, 'utf8'), 'keep');
  assert.equal(readFileSync(aetherLauncher, 'utf8'), 'keep');

  const removed = run();
  assert.equal(removed.status, 0, removed.stderr);
  assert.ok(!existsSync(paths.pluginDir));
  assert.equal(readFileSync(data, 'utf8'), 'keep');
  assert.equal(readFileSync(aetherLauncher, 'utf8'), 'keep');

  const purged = run('--purge-data');
  assert.equal(purged.status, 0, purged.stderr);
  assert.ok(!existsSync(paths.dataDir));
  assert.equal(readFileSync(aetherLauncher, 'utf8'), 'keep');

  markDirectory(paths.dataDir);
  const removedLauncher = run('--purge-launcher');
  assert.equal(removedLauncher.status, 0, removedLauncher.stderr);
  assert.ok(!existsSync(launcher));
  for (const marker of [data, originalLauncher, ...siblingMarkers])
    assert.equal(readFileSync(marker, 'utf8'), 'keep');
});

test('uninstall removes only the plugin symlink and rejects symlinked ancestor directories', (t) => {
  const root = tempDir(t);
  const { paths, run } = uninstallFixture(join(root, 'home'));
  const plugins = dirname(paths.pluginDir);
  const neighbor = join(plugins, 'obsidian-prism');
  const marker = markDirectory(neighbor);
  symlinkSync(neighbor, paths.pluginDir, 'dir');
  assert.ok(lstatSync(paths.pluginDir).isSymbolicLink());
  const removed = run();
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(lstatSync(paths.pluginDir, { throwIfNoEntry: false }), undefined);
  assert.equal(readFileSync(marker, 'utf8'), 'keep');

  symlinkSync(join(root, 'missing'), paths.pluginDir, 'dir');
  const removedDangling = run();
  assert.equal(removedDangling.status, 0, removedDangling.stderr);
  assert.equal(lstatSync(paths.pluginDir, { throwIfNoEntry: false }), undefined);

  const other = join(root, 'unrelated');
  const unrelatedLauncher = markDirectory(join(other, 'Antigravity (Aether).app'));
  symlinkSync(other, paths.applicationsDir, 'dir');
  const plugin = markDirectory(paths.pluginDir);
  const rejected = run('--purge-launcher');
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(readFileSync(unrelatedLauncher, 'utf8'), 'keep');
  assert.equal(readFileSync(plugin, 'utf8'), 'keep');

  const redirected = uninstallFixture(join(root, 'redirected-home'));
  const targetMarker = markDirectory(join(other, 'agy-aether'));
  const redirectedPlugins = dirname(redirected.paths.pluginDir);
  mkdirSync(dirname(redirectedPlugins), { recursive: true });
  symlinkSync(other, redirectedPlugins, 'dir');
  const refused = redirected.run();
  assert.equal(refused.status, 1, refused.stderr);
  assert.equal(readFileSync(targetMarker, 'utf8'), 'keep');
});

test('purge honors dedicated Aether data overrides and preserves unrelated directories', (t) => {
  const root = tempDir(t);
  const home = join(root, 'home');
  const { paths, env } = uninstallFixture(home);
  let dataRoot = root;
  if (process.platform === 'darwin') {
    dataRoot = mkdtempSync('/tmp/aether-cli-');
    t.after(() => rmSync(dataRoot, { recursive: true, force: true }));
  }
  const dataDir = resolvePaths(
    { AGY_AETHER_DATA_DIR: join(dataRoot, 'aether-data') },
    home,
  ).dataDir;
  const defaultMarker = markDirectory(paths.dataDir);
  const plugin = markDirectory(paths.pluginDir);
  const neighbor = join(dirname(paths.pluginDir), 'agy-powertools');
  const neighborMarker = markDirectory(neighbor);
  const sidecarData = dirname(paths.dataDir);
  const otherData = markDirectory(join(sidecarData, 'obsidian-prism'));
  writeFileSync(join(sidecarData, 'config.json'), JSON.stringify(DEFAULT_CONFIG));
  const unrelated = join(home, 'Documents');
  const document = markDirectory(unrelated);
  writeFileSync(join(unrelated, 'config.json'), JSON.stringify(DEFAULT_CONFIG));
  for (const rejectedPath of [dirname(home), neighbor, sidecarData, unrelated]) {
    const rejected = spawnSync(process.execPath, ['scripts/uninstall.mjs', '--purge-data'], {
      env: { ...env, AGY_AETHER_DATA_DIR: rejectedPath },
      encoding: 'utf8',
    });
    assert.equal(rejected.status, 1, rejected.stderr);
    for (const marker of [defaultMarker, plugin, neighborMarker, otherData, document])
      assert.equal(readFileSync(marker, 'utf8'), 'keep');
  }

  mkdirSync(dataDir);
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify(DEFAULT_CONFIG));
  writeFileSync(join(dataDir, 'custom.css'), '');
  writeFileSync(join(dataDir, 'export.json'), '{}');
  const purged = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { uninstall } from './scripts/uninstall.mjs'; uninstall({ purgeData: true });",
    ],
    { env: { ...env, AGY_AETHER_DATA_DIR: dataDir }, encoding: 'utf8' },
  );
  assert.equal(purged.status, 0, purged.stderr);
  assert.ok(!existsSync(dataDir));
  assert.ok(!existsSync(paths.pluginDir));
  assert.equal(readFileSync(defaultMarker, 'utf8'), 'keep');
  assert.equal(readFileSync(neighborMarker, 'utf8'), 'keep');
});

test('shell installers are executable, provide help and delegate from the repository root', (t) => {
  if (process.platform === 'win32') return;
  const root = tempDir(t);
  const { paths, env } = uninstallFixture(join(root, 'home'));
  const shellEnv = {
    ...env,
    PATH: [root, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter),
    AETHER_TEST_PNPM_CALL: join(root, 'pnpm-call'),
  };
  writeFileSync(
    join(root, 'pnpm'),
    '#!/bin/sh\nprintf "%s\\n" "$PWD" "$@" > "$AETHER_TEST_PNPM_CALL"\n',
    { mode: 0o755 },
  );
  function shell(file: string, ...args: string[]) {
    return spawnSync(resolve(file), args, { cwd: root, env: shellEnv, encoding: 'utf8' });
  }
  for (const file of ['install.sh', 'uninstall.sh']) {
    accessSync(resolve(file), constants.X_OK);
    const check = shell(file, '--help');
    assert.equal(check.status, 0, check.stderr);
    assert.match(check.stdout, /用法/);
  }
  const rejected = shell('install.sh', '--unknown');
  assert.equal(rejected.status, 2, rejected.stderr);
  const installed = shell('install.sh');
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(
    readFileSync(shellEnv.AETHER_TEST_PNPM_CALL, 'utf8'),
    `${realpathSync(resolve('.'))}\nrun\ninstall:local\n`,
  );
  assert.match(installed.stdout, /重启 Antigravity/);

  markDirectory(paths.pluginDir);
  markDirectory(paths.dataDir);
  const launcher = join(paths.applicationsDir, 'Antigravity (Aether).app');
  markDirectory(launcher);
  const removed = shell('uninstall.sh', '--purge-data', '--purge-launcher');
  assert.equal(removed.status, 0, removed.stderr);
  for (const path of [paths.pluginDir, paths.dataDir, launcher]) assert.ok(!existsSync(path));
});
