import assert from 'node:assert/strict';
import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { tempDir } from './helpers.ts';

type CommitKind = 'breaking' | 'feat' | 'fix' | 'perf' | 'other';
type CommitCounts = Record<CommitKind | 'total', number>;
interface ReleasePlan {
  fromTag: string;
  commits: CommitCounts;
  version: string;
  tag: string;
  prerelease: boolean;
}

const releaseModule = new URL('../scripts/release.mjs', import.meta.url).href;
const { classifyCommit, deriveVersion } = (await import(releaseModule)) as {
  classifyCommit(message: string): CommitKind;
  deriveVersion(
    fromTag: string,
    messages: string[],
    options?: { pre?: string; promote?: boolean; tags?: string[] },
  ): ReleasePlan;
};

const projectRoot = resolve(import.meta.dirname, '..');
const versionFiles = ['package.json', 'plugin.json', 'src/shared/protocol.ts', 'CHANGE.md'];
const emptyUnreleased = '# Changelog\n\n## [Unreleased]\n\n';
const changelog =
  emptyUnreleased +
  '### 新增\n\n- 发布测试条目。\n\n### 修复\n\n- 保留第二条更新。\n\n' +
  '---\n\n## [v0.1.0] - 2026-12-15\n\n- 旧版本条目。\n';

function output(result: SpawnSyncReturns<string>) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function fails(result: SpawnSyncReturns<string>, message: RegExp, status?: number) {
  assert.ifError(result.error);
  assert.notEqual(result.status, null);
  assert.notEqual(result.status, 0);
  if (status !== undefined) assert.equal(result.status, status);
  assert.match(result.stderr, message);
}

function writeFixture(root: string, file: string, content: string, mode = 0o644) {
  const filename = join(root, file);
  mkdirSync(dirname(filename), { recursive: true });
  writeFileSync(filename, content, { mode });
  return filename;
}

function releaseFixture(t: TestContext) {
  const root = tempDir(t);
  mkdirSync(join(root, 'scripts'));
  copyFileSync(join(projectRoot, 'scripts/release.mjs'), join(root, 'scripts/release.mjs'));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, env, encoding: 'utf8' });
  const release = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/release.mjs', ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  const snapshot = () => versionFiles.map(read);
  const commit = (...messages: string[]) =>
    git('commit', '--allow-empty', ...messages.flatMap((message) => ['-m', message]));
  git('init', '--quiet', '--initial-branch=main', '--template=');
  git('config', 'user.name', 'Release test');
  git('config', 'user.email', 'release-test@example.invalid');
  commit('chore: initial commit');
  git('tag', 'v0.0.9');
  writeFixture(root, 'package.json', '{\n  "name": "agy-aether",\n  "version": "0.1.0"\n}\n');
  writeFixture(root, 'plugin.json', '{\n  "version": "0.1.0",\n  "name": "agy-aether"\n}\n');
  writeFixture(root, 'src/shared/protocol.ts', "export const VERSION = '0.1.0';\n");
  writeFixture(root, 'CHANGE.md', changelog);
  git('add', '.');
  commit('chore(release): v0.1.0');
  git('tag', '-a', 'v0.1.0', '-m', 'Release v0.1.0');
  return { root, git, commit, release, read, snapshot };
}

test('classifies conventional commit subjects and both body/footer breaking markers', () => {
  const cases: [string, CommitKind][] = [
    ['feat: introduce a feature', 'feat'],
    ['feat(ui,mcp): introduce more features', 'feat'],
    ['fix(ui): correct behavior', 'fix'],
    ['perf: reduce overhead', 'perf'],
    ['refactor!: make a breaking change', 'breaking'],
    ['ci(windows)!: make a breaking change', 'breaking'],
    ['chore: pipeline\n\nBREAKING CHANGE: requires an updated setup\n\nRefs: #12', 'breaking'],
    ['fix: old interface\r\n\r\nDescription.\r\n\r\nBREAKING-CHANGE: remove an option', 'breaking'],
    ['fix: mention BREAKING CHANGE: inline', 'fix'],
    ['feat(no-space):subject', 'other'],
    ['chore: maintenance', 'other'],
    ['ordinary commit subject', 'other'],
  ];
  for (const [message, expected] of cases) {
    assert.equal(classifyCommit(message), expected, message);
  }
});

test('derives one SemVer step using the highest commit classification', () => {
  const cases: [string, string[], string][] = [
    ['v0.9.9', ['fix: bug', 'perf: fewer calls', 'docs: update'], '0.9.10'],
    ['v0.9.9', ['feat: first', 'feat: second', 'fix: bug'], '0.10.0'],
    ['v0.9.9', ['feat: add', 'fix!: break'], '0.10.0'],
    ['v0.0.0', ['chore: maintenance'], '0.0.1'],
    ['v1.8.9', ['fix: bug', 'perf: fewer calls'], '1.8.10'],
    ['v1.8.9', ['fix: bug', 'feat: first', 'feat: second'], '1.9.0'],
    ['v1.8.9', ['feat: first', 'refactor: config\n\nBREAKING CHANGE: remove field'], '2.0.0'],
    ['v9007199254740993.0.0', ['refactor!: break'], '9007199254740994.0.0'],
    ['v1.0.9007199254740993', ['fix: bug'], '1.0.9007199254740994'],
  ];
  for (const [base, messages, expected] of cases) {
    const plan = deriveVersion(base, messages);
    assert.equal(plan.version, expected, base);
    assert.equal(plan.tag, 'v' + expected);
    assert.equal(plan.prerelease, false);
  }

  const messages = ['feat: first', 'fix!: break'];
  assert.equal(deriveVersion('v0.9.9', messages, { promote: true }).version, '1.0.0');
  assert.throws(() => deriveVersion('v1.8.9', messages, { promote: true }));
  assert.throws(() => deriveVersion('v0.9.9', []));
  assert.throws(() => deriveVersion('v01.0.0', messages));
  assert.throws(() => deriveVersion('v0.9.9', messages, { pre: 'preview' }));
});

test('increments each prerelease channel independently for the derived version', () => {
  const messages = ['feat: first'];
  for (const pre of ['alpha', 'beta', 'rc']) {
    const first = deriveVersion('v1.8.9', messages, { pre });
    assert.equal(first.tag, 'v1.9.0-' + pre + '.1');
    assert.equal(first.prerelease, true);
    const next = deriveVersion('v1.8.9', messages, {
      pre,
      tags: [
        first.tag,
        'v1.9.0-' + pre + '.10',
        'v1.9.0-' + pre + '.2',
        'v1.9.0-' + pre + '.099',
        'v1.9.0-' + pre + '.100.extra',
        'v1.10.0-' + pre + '.90',
      ],
    });
    assert.equal(next.version, '1.9.0-' + pre + '.11');
  }
  assert.equal(
    deriveVersion('v0.9.9', messages, {
      pre: 'rc',
      promote: true,
      tags: ['v1.0.0-beta.8', 'v1.0.0-rc.9007199254740993'],
    }).version,
    '1.0.0-rc.9007199254740994',
  );
});

test('release check ignores merge commits and searches from the latest formal tag on main', (t) => {
  const { git, commit, release, snapshot } = releaseFixture(t);
  const before = snapshot();
  fails(release('check', '--json'), /提交/);
  commit('fix: correct behavior');
  git('tag', 'v00.2.0');
  git('tag', 'v0.2.0-beta.4');
  git('tag', 'v0.2.0-beta.099');
  git('switch', '--quiet', '-c', 'topic');
  commit('feat(ui): add progress');
  git('switch', '--quiet', 'main');
  git('merge', '--quiet', '--no-ff', 'topic', '-m', 'feat!: merge marker');
  git('switch', '--quiet', '-c', 'release-check');
  commit('perf: reduce overhead');
  git('tag', 'v99.0.0');

  assert.deepEqual(JSON.parse(output(release('check', '--pre', 'beta', '--json'))), {
    fromTag: 'v0.1.0',
    commits: { breaking: 0, feat: 1, fix: 1, perf: 1, other: 0, total: 3 },
    version: '0.2.0-beta.5',
    tag: 'v0.2.0-beta.5',
    prerelease: true,
  });
  const explicit = JSON.parse(
    output(release('check', '--from-tag', 'v0.0.9', '--json')),
  ) as ReleasePlan;
  assert.equal(explicit.fromTag, 'v0.0.9');
  assert.equal(explicit.commits.other, 1);
  assert.equal(explicit.version, '0.1.0');
  fails(release('check', '--from-tag', 'v0.0.8', '--json'), /v0\.0\.8/);
  fails(release('check', '--pre', 'preview'), /preview|alpha/);
  assert.deepEqual(snapshot(), before);
});

test('prepare syncs three version sources and archives a nonempty release with notes', (t) => {
  const { git, commit, release, read } = releaseFixture(t);
  commit('feat: ship a feature');
  const head = git('rev-parse', 'HEAD');
  const tags = git('tag', '--list');
  const tag = 'v0.2.0-rc.1';
  const commands = output(release('prepare', '--pre', 'rc', '--date', '2028-02-29'));
  assert.match(commands, /git commit [^\n]*chore\(release\): v0\.2\.0-rc\.1/);
  assert.match(commands, /git tag -a v0\.2\.0-rc\.1/);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('tag', '--list'), tags);
  assert.deepEqual(JSON.parse(read('package.json')), { name: 'agy-aether', version: '0.2.0-rc.1' });
  assert.deepEqual(JSON.parse(read('plugin.json')), { name: 'agy-aether', version: '0.2.0-rc.1' });
  assert.equal(read('src/shared/protocol.ts'), "export const VERSION = '0.2.0-rc.1';\n");
  const latestChange = read('CHANGE.md');
  assert.match(latestChange, /## \[Unreleased\]\s*(?:---\s*)?## \[v0\.2\.0-rc\.1\] - 2028-02-29/);
  assert.match(latestChange, /### 新增\n\n- 发布测试条目。\n\n### 修复\n\n- 保留第二条更新。/);
  assert.match(latestChange, /---\n\n## \[v0\.1\.0\] - 2026-12-15\n\n- 旧版本条目。/);
  assert.deepEqual(JSON.parse(output(release('verify-tag', tag))), {
    tag,
    version: '0.2.0-rc.1',
    prerelease: true,
  });
  const notes = output(release('notes', tag));
  assert.match(notes, /- 发布测试条目。/);
  assert.match(notes, /- 保留第二条更新。/);
  assert.match(notes, /安装/);
  assert.match(notes, /\.\/install\.sh/);
  assert.match(notes, /SHA256SUMS\.txt/);
  assert.doesNotMatch(notes, /旧版本条目|## \[Unreleased\]/);
});

test('prepare, verify-tag and notes reject invalid release inputs', (t) => {
  const { root, commit, release, snapshot } = releaseFixture(t);
  commit('fix: correct behavior');
  assert.deepEqual(JSON.parse(output(release('verify-tag', 'v0.1.0'))), {
    tag: 'v0.1.0',
    version: '0.1.0',
    prerelease: false,
  });
  const before = snapshot();
  fails(release('prepare', '--date', '2026-02-29'), /2026-02-29|日期/);
  assert.deepEqual(snapshot(), before);

  writeFixture(root, 'CHANGE.md', emptyUnreleased + '### 修复\n\n---\n\n## [v0.1.0]\n');
  const empty = snapshot();
  fails(release('prepare', '--date', '2026-12-16'), /Unreleased/);
  assert.deepEqual(snapshot(), empty);
  fails(release('notes', 'v0.1.0'), /v0\.1\.0/);
  fails(release('notes', 'v0.1.1'), /v0\.1\.1/);

  writeFixture(root, 'CHANGE.md', emptyUnreleased + '- 待发布条目。\n');
  fails(release('verify-tag', 'v0.1.0'), /CHANGE\.md|v0\.1\.0/);
  for (const invalid of [
    '0.1.0',
    'v00.1.0',
    'v0.01.0',
    'v0.1.0-rc.0',
    'v0.1.0-ci.1',
    'v0.1.0+42',
  ]) {
    fails(release('verify-tag', invalid), /tag|标签|SemVer/i);
  }

  writeFixture(root, 'CHANGE.md', changelog);
  writeFixture(root, 'plugin.json', '{ "version": "0.1.1" }\n');
  fails(release('verify-tag', 'v0.1.0'), /plugin\.json/);

  writeFixture(root, 'src/shared/protocol.ts', 'export const NO_VERSION = true;\n');
  const malformed = snapshot();
  fails(release('prepare', '--date', '2026-12-16'), /protocol\.ts|VERSION/);
  assert.deepEqual(snapshot(), malformed);
});

const packagedFiles = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'CHANGE.md',
  'sidecars/aether/sidecar.json',
  'skills/branch-session/SKILL.md',
  'skills/external-subagent/SKILL.md',
  'dist/sidecar/main.mjs',
  'dist/injected/bundle.js',
  'dist/cli/fork-session.mjs',
  'dist/mcp/server.mjs',
  'dist/mcp/wakeup-hook.mjs',
  'scripts/install.mjs',
  'scripts/uninstall.mjs',
];
const packageScript = join(projectRoot, 'scripts/package-release.mjs');
const helperFile =
  'Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper';

function installerFixture(sandbox: string, packageRoot: string) {
  const home = join(sandbox, "release tester's home");
  const bin = join(sandbox, 'release test bin');
  const installed = join(home, '.gemini/config/plugins/agy-aether');
  const dataDir = join(home, '.gemini/antigravity/sidecar_data/agy-aether');
  mkdirSync(home);
  mkdirSync(bin);
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    PATH: bin,
    AGY_AETHER_DATA_DIR: dataDir,
    ELECTRON_RUN_AS_NODE: '',
    RELEASE_TEST_NODE: process.execPath,
    RELEASE_TEST_HELPER_LOG: join(sandbox, 'helper.log'),
  };
  const run = (script: 'install' | 'uninstall', ...args: string[]) =>
    spawnSync(join(packageRoot, script + '.sh'), args, { cwd: sandbox, env, encoding: 'utf8' });
  return { home, bin, installed, dataDir, env, run };
}

function shimUname(bin: string, result: 'Darwin' | 'Linux') {
  writeFixture(bin, 'uname', "#!/bin/sh\nprintf '%s\\n' " + result + '\n', 0o755);
}

function shimHelper(home: string) {
  writeFixture(
    home,
    helperFile,
    '#!/bin/sh\n' +
      '[ "$ELECTRON_RUN_AS_NODE" = 1 ] || exit 97\n' +
      'printf "%s\\n" "$1" >> "$RELEASE_TEST_HELPER_LOG"\n' +
      'exec "$RELEASE_TEST_NODE" "$@"\n',
    0o755,
  );
}

test('package CLI writes both complete archives and a sorted SHA256 manifest', (t) => {
  const sandbox = tempDir(t);
  const tag = 'v0.0.0-ci.1';
  const prefix = 'agy-aether-' + tag;
  const outName = 'release output';
  const out = join(sandbox, outName);
  output(
    spawnSync(process.execPath, [packageScript, '--out', outName, '--tag', tag], {
      cwd: sandbox,
      encoding: 'utf8',
    }),
  );

  const archives = [prefix + '.tar.gz', prefix + '.zip'];
  assert.deepEqual(readdirSync(out).sort(), ['SHA256SUMS.txt', ...archives].sort());
  const checksum = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8');
  assert.equal(
    checksum,
    archives
      .map((filename) => {
        const hash = createHash('sha256')
          .update(readFileSync(join(out, filename)))
          .digest('hex');
        return hash + '  ' + filename + '\n';
      })
      .join(''),
  );
  const expected = [...packagedFiles, 'install.sh', 'uninstall.sh']
    .map((filename) => prefix + '/' + filename)
    .sort();
  const tar = join(out, prefix + '.tar.gz');
  const zip = join(out, prefix + '.zip');
  assert.deepEqual(
    execFileSync('tar', ['-tzf', tar], { encoding: 'utf8' })
      .split('\n')
      .filter((file) => file && !file.endsWith('/'))
      .sort(),
    expected,
  );
  assert.deepEqual(
    execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .filter((file) => file && !file.endsWith('/'))
      .sort(),
    expected,
  );
  const tarDir = join(sandbox, 'extracted tar');
  const zipDir = join(sandbox, 'extracted zip');
  mkdirSync(tarDir);
  mkdirSync(zipDir);
  execFileSync('tar', ['-xzf', tar, '-C', tarDir]);
  execFileSync('unzip', ['-q', zip, '-d', zipDir]);
  for (const archiveDir of [tarDir, zipDir]) {
    for (const script of ['install.sh', 'uninstall.sh']) {
      assert.equal(statSync(join(archiveDir, prefix, script)).mode & 0o777, 0o755);
    }
  }

  const { home, bin, installed, dataDir, env, run } = installerFixture(
    sandbox,
    join(tarDir, prefix),
  );
  symlinkSync(process.execPath, join(bin, 'node'));
  shimUname(bin, 'Darwin');
  shimHelper(home);
  assert.match(output(run('install', '--help')), /用法/);
  fails(run('install', '--unknown'), /未知参数/, 2);
  assert.equal(existsSync(installed), false);
  output(run('install'));
  assert.equal(existsSync(env.RELEASE_TEST_HELPER_LOG), false, 'system Node should take priority');
  for (const file of packagedFiles.filter((file) => file.startsWith('dist/'))) {
    assert.equal(existsSync(join(installed, file)), true, file);
  }
  const data = writeFixture(dataDir, 'keep.txt', 'personal data\n');
  const launcher = writeFixture(
    home,
    'Applications/Antigravity (Aether).app/keep.txt',
    'launcher\n',
  );
  assert.match(output(run('uninstall', '--help')), /--purge-data/);
  fails(run('uninstall', '--unknown'), /未知参数/, 2);
  assert.equal(existsSync(installed), true);
  output(run('uninstall'));
  assert.equal(existsSync(installed), false);
  assert.equal(existsSync(data), true);
  assert.equal(existsSync(launcher), true);

  const fallback = installerFixture(tarDir, join(zipDir, prefix));
  assert.equal(existsSync(join(fallback.bin, 'node')), false);
  shimUname(fallback.bin, 'Linux');
  output(fallback.run('install', '--help'));
  fails(fallback.run('install'), /Node\.js|Node/, 1);
  shimUname(fallback.bin, 'Darwin');
  shimHelper(fallback.home);
  output(fallback.run('install'));
  assert.equal(existsSync(join(fallback.installed, 'dist/sidecar/main.mjs')), true);
  writeFixture(
    fallback.bin,
    'node',
    '#!/bin/sh\n' +
      '[ "$1" = -e ] || exit 98\n' +
      'exec "$RELEASE_TEST_NODE" -e \'Object.defineProperty(process.versions, "node", { value: "22.12.0" }); eval(process.argv[1]);\' "$2"\n',
    0o755,
  );
  const fallbackData = writeFixture(fallback.dataDir, 'remove.txt', 'personal data\n');
  const fallbackLauncher = writeFixture(
    fallback.home,
    'Applications/Antigravity (Aether).app/remove.txt',
    'launcher\n',
  );
  output(fallback.run('uninstall', '--purge-data', '--purge-launcher'));
  assert.equal(existsSync(fallback.installed), false);
  assert.equal(existsSync(fallbackData), false);
  assert.equal(existsSync(fallbackLauncher), false);
  assert.deepEqual(
    readFileSync(fallback.env.RELEASE_TEST_HELPER_LOG, 'utf8')
      .trimEnd()
      .split('\n')
      .map((argument) => argument.split('/').at(-1)),
    ['-e', 'install.mjs', '-e', 'uninstall.mjs'],
  );
});

test('packaging defaults to the manifest tag and rejects a missing build or unsafe tag', (t) => {
  const root = tempDir(t);
  mkdirSync(join(root, 'scripts'));
  const script = join(root, 'scripts/package-release.mjs');
  copyFileSync(packageScript, script);
  writeFixture(root, 'package.json', '{"version":"1.2.3"}\n');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });

  fails(run('--tag', '../v1.2.3'), /tag|标签/i);
  fails(run(), /dist\//);
  assert.equal(existsSync(join(root, 'release-dist', 'SHA256SUMS.txt')), false);
  for (const file of packagedFiles) {
    writeFixture(root, file, 'fixture for ' + file + '\n');
  }
  output(run());
  assert.deepEqual(readdirSync(join(root, 'release-dist')).sort(), [
    'SHA256SUMS.txt',
    'agy-aether-v1.2.3.tar.gz',
    'agy-aether-v1.2.3.zip',
  ]);
});
