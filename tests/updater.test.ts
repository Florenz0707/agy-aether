import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { resolvePaths } from '../src/core/paths.ts';
import { createUpdater } from '../src/core/updater.ts';
import type { UpdaterStatus } from '../src/shared/protocol.ts';
import { compareSemVer, isSemVer, isStableReleaseTag } from '../src/shared/semver.ts';
import { tempDir } from './helpers.ts';

const fromVersion = '1.1.0';
const toVersion = '1.2.0';
const origin = 'https://releases.example.test';
const apiReleases = `${origin}/repos/Florenz0707/agy-aether/releases`;
const webBase = 'https://public.example.test';
const webReleases = `${webBase}/Florenz0707/agy-aether/releases`;
const tar = `agy-aether-v${toVersion}.tar.gz`;
const zip = `agy-aether-v${toVersion}.zip`;
const interval = 12 * 60 * 60 * 1000;

function release(version = toVersion) {
  const tag_name = `v${version}`;
  return {
    tag_name,
    draft: false,
    prerelease: false,
    published_at: '2026-12-27T00:00:00Z',
    html_url: `${origin}/tag/${tag_name}`,
    body: '新增应用内更新',
    assets: [`agy-aether-${tag_name}.tar.gz`, `agy-aether-${tag_name}.zip`, 'SHA256SUMS.txt'].map(
      (name) => ({ name, browser_download_url: `${origin}/download/${name}`, size: null }),
    ),
  };
}

function fixture(t: TestContext) {
  const home = tempDir(t);
  return { home, paths: resolvePaths({}, home) };
}

let packageRoot: string | undefined;
test.after(() => {
  if (packageRoot) rmSync(packageRoot, { recursive: true, force: true });
});

function packageFixture(t: TestContext) {
  const { paths, home } = fixture(t);
  const out = join(home, 'release');
  const archiveRoot = `agy-aether-v${toVersion}`;
  if (!packageRoot) {
    packageRoot = mkdtempSync(join(tmpdir(), 'aether-release-'));
    execFileSync(process.execPath, [
      'scripts/package-release.mjs',
      '--out',
      join(packageRoot, 'release'),
      '--tag',
      `v${toVersion}`,
    ]);
    mkdirSync(join(packageRoot, 'unpacked'));
    execFileSync('tar', [
      '-xzf',
      join(packageRoot, 'release', tar),
      '-C',
      join(packageRoot, 'unpacked'),
    ]);
  }
  cpSync(join(packageRoot, 'release'), out, { recursive: true });
  const previous = join(home, 'previous');
  cpSync(join(packageRoot, 'unpacked'), previous, { recursive: true });
  mkdirSync(dirname(paths.pluginDir), { recursive: true });
  cpSync(join(previous, archiveRoot), paths.pluginDir, { recursive: true });
  writeFileSync(join(paths.pluginDir, 'old-marker'), 'previous install');
  return { paths, out, archiveRoot, previous };
}

function packagedFetch(out: string, tamper = false): typeof fetch {
  return async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/releases/latest')) return Response.json(release());
    const filename = path.split('/').at(-1);
    assert.ok(filename);
    const bytes = readFileSync(join(out, filename));
    if (tamper && filename === tar) bytes[0] = 0;
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Length': String(bytes.length) },
    });
  };
}

test('strict SemVer precedence uses major, minor, patch and prerelease identifiers', () => {
  const sorted = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1',
    '1.10.0',
    '2.0.0',
    '900719925474099129.0.0',
    '900719925474099130.0.0',
  ];
  for (const [index, version] of sorted.entries()) {
    assert.equal(isSemVer(version), true);
    if (index > 0) assert.ok(compareSemVer(sorted[index - 1]!, version) < 0);
  }
  assert.equal(compareSemVer('1.2.0+build.123', '1.2.0+build.456'), 0);
  for (const version of ['01.2.0', '1.2', '1.2.0-01', '1.2.0+', '1.2.0\n']) {
    assert.equal(isSemVer(version), false);
    assert.throws(() => compareSemVer(version, fromVersion), /SemVer/);
  }
  assert.equal(isStableReleaseTag('v1.2.0'), true);
  for (const tag of ['v1.2.0-rc.1', 'v1.2.0+build', 'v1.2.0\n', '1.2.0']) {
    assert.equal(isStableReleaseTag(tag), false);
  }
});

test('requests only the latest stable release with GitHub API headers and persists the 12h cache', async (t) => {
  const { paths } = fixture(t);
  let now = Date.UTC(2026, 11, 28);
  let requests = 0;
  let currentVersion = fromVersion;
  const newest = release('1.10.0');
  const options = {
    platform: 'darwin',
    currentVersion: fromVersion,
    apiBase: origin,
    now: () => now,
    async fetch(input, init) {
      requests++;
      assert.equal(String(input), `${apiReleases}/latest`);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('Accept'), 'application/vnd.github+json');
      assert.equal(headers.get('X-GitHub-Api-Version'), '2022-11-28');
      assert.equal(headers.get('User-Agent'), `agy-aether/${currentVersion}`);
      return Response.json(newest);
    },
  } satisfies Parameters<typeof createUpdater>[1];
  const first = createUpdater(paths, options);
  const result = await first.check();
  assert.equal(result.phase, 'available');
  assert.equal(result.available?.tag, newest.tag_name);
  assert.equal(result.available?.assetName, 'agy-aether-v1.10.0.tar.gz');
  assert.equal(result.lastCheckedAt, now);
  assert.ok(existsSync(paths.updateState));
  now += interval - 1;
  const restarted = createUpdater(paths, options);
  assert.deepEqual(await restarted.check(), result);
  assert.equal(requests, 1);
  assert.equal((await restarted.check({ force: true })).lastCheckedAt, now);
  assert.equal(requests, 2);
  now += interval;
  assert.equal((await restarted.check()).lastCheckedAt, now);
  assert.equal(requests, 3);

  const windows = createUpdater(paths, { ...options, platform: 'win32' });
  assert.equal(
    (await windows.check({ force: true })).available?.assetName,
    'agy-aether-v1.10.0.zip',
  );
  currentVersion = '1.10.0+local';
  const upToDate = createUpdater(paths, { ...options, currentVersion });
  assert.equal((await upToDate.check({ force: true })).phase, 'up-to-date');
});

test('checks only the first release page when latest is missing or ineligible', async (t) => {
  const { paths } = fixture(t);
  for (const latest of [
    new Response(null, { status: 404 }),
    Response.json({ ...release('9.0.0'), assets: [] }),
    Response.json({ ...release('9.0.0-rc.1'), prerelease: true }),
  ]) {
    const requests: string[] = [];
    const updater = createUpdater(paths, {
      apiBase: origin,
      platform: 'darwin',
      currentVersion: fromVersion,
      async fetch(input, init) {
        const url = String(input);
        requests.push(url);
        assert.equal(new Headers(init?.headers).get('User-Agent'), `agy-aether/${fromVersion}`);
        if (url === `${apiReleases}/latest`) return latest;
        assert.equal(url, `${apiReleases}?per_page=20`);
        return Response.json(
          [
            { ...release('9.0.0'), draft: true },
            { ...release('8.0.0'), prerelease: true },
            release('7.0.0-rc.1'),
            release('6.0.0+build'),
            { ...release('5.0.0'), assets: [release().assets[0]] },
            release('1.10.0'),
            release('1.9.0'),
          ],
          { headers: { Link: `<${apiReleases}?page=2>; rel="next"` } },
        );
      },
    });
    const status = await updater.check({ force: true });
    assert.equal(status.available?.tag, 'v1.10.0', status.error ?? '');
    assert.deepEqual(requests, [`${apiReleases}/latest`, `${apiReleases}?per_page=20`]);
  }
});

test('reports up to date when the latest endpoint is missing and the first page has no stable release', async (t) => {
  const { paths } = fixture(t);
  const updater = createUpdater(paths, {
    apiBase: origin,
    currentVersion: fromVersion,
    async fetch(input) {
      if (String(input) === `${apiReleases}/latest`) return new Response(null, { status: 404 });
      assert.equal(String(input), `${apiReleases}?per_page=20`);
      return Response.json([{ ...release('2.0.0-rc.1'), prerelease: true }]);
    },
  });
  assert.equal((await updater.check({ force: true })).phase, 'up-to-date');
});

test('automatic offline/timeout checks are silent and force checks report errors', async (t) => {
  const { paths } = fixture(t);
  const phases: UpdaterStatus['phase'][] = [];
  const deadlines: number[] = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    return timeout(0);
  });
  let offline = false;
  const updater = createUpdater(paths, {
    currentVersion: fromVersion,
    onProgress: (status) => phases.push(status.phase),
    async fetch(_input, init) {
      if (offline) throw new TypeError('offline');
      const signal = init?.signal;
      assert.ok(signal);
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        // Native timeout is unref'ed, as in production.
        setTimeout(() => reject(new Error('expected timeout')), 50);
      });
    },
  });
  const first = await updater.check();
  assert.deepEqual(deadlines, [15_000]);
  assert.equal(first.phase, 'idle');
  assert.equal(first.error, null);
  assert.equal(first.lastCheckedAt, null);
  assert.equal(existsSync(paths.updateState), false);
  assert.deepEqual(phases, ['checking', 'idle']);
  offline = true;
  assert.equal((await updater.check()).error, null);
  offline = false;
  assert.equal((await updater.check({ force: true })).error, '检查更新超时，请稍后重试。');
  offline = true;
  const forced = await updater.check({ force: true });
  assert.equal(forced.phase, 'error');
  assert.match(forced.error ?? '', /网络连接/);
});

test('falls back from API 403 and installs the checksum-verified release discovered by web redirect', async (t) => {
  const { paths, out } = packageFixture(t);
  const helper = join(
    paths.applicationsDir,
    'Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper',
  );
  mkdirSync(dirname(helper), { recursive: true });
  writeFileSync(helper, '', { mode: 0o700 });
  const statuses: UpdaterStatus[] = [];
  const requests: string[] = [];
  const fetchPackage = packagedFetch(out);
  const releaseUrl = `${webReleases}/tag/v${toVersion}`;
  const download = `${webReleases}/download/v${toVersion}`;
  let restarts = 0;
  const updater = createUpdater(paths, {
    apiBase: origin,
    webBase,
    platform: 'darwin',
    currentVersion: fromVersion,
    async fetch(input, init) {
      const url = String(input);
      requests.push(url);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('User-Agent'), `agy-aether/${fromVersion}`);
      if (url === `${apiReleases}/latest`) return new Response(null, { status: 403 });
      assert.equal(headers.get('X-GitHub-Api-Version'), null);
      if (url === `${webReleases}/latest`) {
        assert.equal(init?.redirect, 'manual');
        return Response.redirect(releaseUrl);
      }
      return fetchPackage(input, init);
    },
    onProgress: (status) => statuses.push(status),
    onRestart: () => restarts++,
  });
  const checked = await updater.check();
  assert.equal(checked.phase, 'available', checked.error ?? '');
  assert.deepEqual(checked.available, {
    tag: `v${toVersion}`,
    version: toVersion,
    releaseUrl,
    publishedAt: null,
    notes: '',
    assetName: tar,
    assetUrl: `${download}/${tar}`,
    checksumUrl: `${download}/SHA256SUMS.txt`,
    assetSize: null,
  });
  const installed = await updater.install({ tag: `v${toVersion}` });
  assert.equal(installed.phase, 'restarting', installed.error ?? '');
  assert.deepEqual(requests, [
    `${apiReleases}/latest`,
    `${webReleases}/latest`,
    `${download}/${tar}`,
    `${download}/SHA256SUMS.txt`,
  ]);
  assert.equal(restarts, 1);
  assert.deepEqual(
    [...new Set(statuses.map((status) => status.phase))],
    ['checking', 'available', 'downloading', 'verifying', 'extracting', 'installing', 'restarting'],
  );
  assert.ok(
    statuses.some(
      ({ phase, progress }) =>
        phase === 'downloading' &&
        progress?.percent === 100 &&
        progress.downloadedBytes > 0 &&
        progress.downloadedBytes === progress.totalBytes,
    ),
  );
  assert.equal(existsSync(paths.updateStagingDir), false);
  assert.equal(existsSync(join(paths.pluginDir, 'old-marker')), false);
  assert.equal(readFileSync(join(paths.rollbackDir, 'old-marker'), 'utf8'), 'previous install');
  const hooks = readFileSync(join(paths.pluginDir, 'hooks.json'), 'utf8');
  assert.ok(
    hooks.includes(
      `ELECTRON_RUN_AS_NODE=1 '${helper}' '${join(paths.pluginDir, 'dist/mcp/wakeup-hook.mjs')}'`,
    ),
  );
  const pending = JSON.parse(readFileSync(paths.pendingUpdate, 'utf8'));
  assert.deepEqual(pending, {
    fromVersion,
    toVersion,
    rollbackPath: paths.rollbackDir,
    installedAt: pending.installedAt,
    attempts: 0,
  });

  const next = createUpdater(paths, { currentVersion: toVersion });
  assert.deepEqual(next.prepareStartup(), { rolledBack: false });
  assert.equal(JSON.parse(readFileSync(paths.pendingUpdate, 'utf8')).attempts, 1);
  next.confirmHealthyStartup();
  assert.equal(existsSync(paths.pendingUpdate), false);
  assert.equal(existsSync(paths.rollbackDir), false);
  assert.equal(next.status().available, null);
});

test('handles a final web response after first-page API 429 and selects the Windows asset', async (t) => {
  const { paths } = fixture(t);
  const requests: string[] = [];
  const updater = createUpdater(paths, {
    apiBase: origin,
    webBase,
    platform: 'win32',
    currentVersion: fromVersion,
    async fetch(input) {
      const url = String(input);
      requests.push(url);
      if (url === `${apiReleases}/latest`) return new Response(null, { status: 404 });
      if (url === `${apiReleases}?per_page=20`) return new Response(null, { status: 429 });
      const response = new Response('release page');
      Object.defineProperty(response, 'url', { value: `${webReleases}/tag/v${toVersion}` });
      return response;
    },
  });
  const status = await updater.check({ force: true });
  assert.equal(status.available?.assetUrl, `${webReleases}/download/v${toVersion}/${zip}`);
  assert.deepEqual(requests, [
    `${apiReleases}/latest`,
    `${apiReleases}?per_page=20`,
    `${webReleases}/latest`,
  ]);
});

test('treats web 404, a relative redirect to releases and an older stable tag as up to date', async (t) => {
  const { paths } = fixture(t);
  for (const webResponse of [
    new Response(null, { status: 404 }),
    new Response(null, { status: 302, headers: { Location: './' } }),
    Response.redirect(`${webReleases}/tag/v1.0.0`),
  ]) {
    const updater = createUpdater(paths, {
      apiBase: origin,
      webBase,
      currentVersion: fromVersion,
      async fetch(input) {
        if (String(input) === `${apiReleases}/latest`) return new Response(null, { status: 429 });
        assert.equal(String(input), `${webReleases}/latest`);
        return webResponse;
      },
    });
    const status = await updater.check({ force: true });
    assert.equal(status.phase, 'up-to-date', status.error ?? '');
    assert.equal(status.available, null);
  }
});

test('reports API rate limits only on manual checks when web discovery fails', async (t) => {
  const { paths } = fixture(t);
  for (const webResponse of [
    new Response(null, { status: 403 }),
    Response.redirect(`${webReleases}/tag/v${toVersion}-rc.1`),
    Response.redirect(`${webBase}/other/repo/releases/tag/v${toVersion}`),
    Response.redirect(`${origin}/Florenz0707/agy-aether/releases/tag/v${toVersion}`),
  ]) {
    const requests: string[] = [];
    const updater = createUpdater(paths, {
      apiBase: origin,
      webBase,
      currentVersion: fromVersion,
      async fetch(input) {
        requests.push(String(input));
        if (String(input) === `${apiReleases}/latest`) return new Response(null, { status: 403 });
        assert.equal(String(input), `${webReleases}/latest`);
        return webResponse;
      },
    });
    const automatic = await updater.check();
    assert.equal(automatic.phase, 'idle');
    assert.equal(automatic.error, null);
    const manual = await updater.check({ force: true });
    assert.equal(manual.phase, 'error');
    assert.equal(manual.error, 'GitHub API 请求受限（可能是代理出口 IP 触发限流），请稍后重试。');
    assert.equal(manual.lastCheckedAt, null);
    assert.deepEqual(requests, [
      `${apiReleases}/latest`,
      `${webReleases}/latest`,
      `${apiReleases}/latest`,
      `${webReleases}/latest`,
    ]);
  }
});

test('rejects tampered archive before extraction and preserves the current installation', async (t) => {
  const { paths, out } = packageFixture(t);
  const updater = createUpdater(paths, {
    platform: 'darwin',
    currentVersion: fromVersion,
    fetch: packagedFetch(out, true),
    execFile: async () => assert.fail('checksum failure must precede archive commands'),
  });
  await updater.check();
  const result = await updater.install();
  assert.equal(result.phase, 'error');
  assert.match(result.error ?? '', /SHA-256/);
  assert.equal(existsSync(paths.updateStagingDir), false);
  assert.equal(existsSync(paths.pendingUpdate), false);
  assert.equal(existsSync(join(paths.pluginDir, 'old-marker')), true);
});

test('rejects traversal, absolute and drive paths before calling the extractor', async (t) => {
  const { paths, out, archiveRoot } = packageFixture(t);
  for (const name of [`${archiveRoot}/../outside`, '/outside', 'C:/outside']) {
    const commands: string[] = [];
    const updater = createUpdater(paths, {
      platform: 'darwin',
      currentVersion: fromVersion,
      fetch: packagedFetch(out),
      async execFile(_file, args) {
        commands.push(args[0] ?? '');
        if (args[0] === '-tzf') return { stdout: name + '\n' };
        if (args[0] === '-tvzf')
          return { stdout: `-rw-r--r-- owner group 0 Jan 1 00:00 ${name}\n` };
        assert.fail('unsafe archive must never be extracted');
      },
    });
    await updater.check({ force: true });
    assert.match((await updater.install()).error ?? '', /不安全/);
    assert.deepEqual(commands, ['-tzf', '-tvzf']);
    assert.equal(existsSync(paths.updateStagingDir), false);
    assert.equal(existsSync(paths.pendingUpdate), false);
  }
});

test('rejects a symlink in a real archive with matching checksums', async (t) => {
  const { paths, out, archiveRoot, previous } = packageFixture(t);
  symlinkSync('README.md', join(previous, archiveRoot, 'relative-link'));
  execFileSync('tar', ['-czf', join(out, tar), '-C', previous, archiveRoot]);
  const hash = createHash('sha256')
    .update(readFileSync(join(out, tar)))
    .digest('hex');
  writeFileSync(join(out, 'SHA256SUMS.txt'), `${hash}  ${tar}\n`);
  const updater = createUpdater(paths, {
    platform: 'darwin',
    currentVersion: fromVersion,
    fetch: packagedFetch(out),
  });
  await updater.check();
  assert.match((await updater.install()).error ?? '', /不安全/);
  assert.equal(existsSync(paths.updateStagingDir), false);
  assert.equal(existsSync(paths.rollbackDir), false);
});

test('installs a packaged zip when a release has no tar asset', async (t) => {
  const { paths, out } = packageFixture(t);
  const fetchPackage = packagedFetch(out);
  const updater = createUpdater(paths, {
    platform: 'linux',
    currentVersion: fromVersion,
    fetch: async (input) =>
      String(input).includes('/repos/')
        ? Response.json({
            ...release(),
            assets: release().assets.filter(({ name }) => name !== tar),
          })
        : fetchPackage(input),
  });
  assert.equal((await updater.check()).available?.assetName, zip);
  const result = await updater.install();
  assert.equal(result.phase, 'restarting', result.error ?? '');
  assert.ok(readFileSync(paths.hooks, 'utf8').includes(`'${process.execPath}'`));
});

test('preserves dev installs even if the symlink appears after checking', async (t) => {
  const { paths, home } = fixture(t);
  const target = join(home, 'checkout');
  mkdirSync(target);
  mkdirSync(dirname(paths.pluginDir), { recursive: true });
  const options = { currentVersion: fromVersion, fetch: async () => Response.json(release()) };
  const updater = createUpdater(paths, { ...options, mode: 'installed' });
  await updater.check();
  symlinkSync(target, paths.pluginDir, 'dir');
  for (const service of [updater, createUpdater(paths, options)]) {
    await assert.rejects(service.install(), /开发软链模式/);
    assert.equal(lstatSync(paths.pluginDir).isSymbolicLink(), true);
    assert.equal(existsSync(paths.pendingUpdate), false);
  }
});

for (const failure of ['second startup', 'missing bundle', 'fatal initialization'] as const) {
  test(`restores the previous directory after ${failure}`, async (t) => {
    const { paths, out } = packageFixture(t);
    const updater = createUpdater(paths, {
      currentVersion: fromVersion,
      fetch: packagedFetch(out),
    });
    await updater.check();
    const result = await updater.install();
    assert.equal(result.phase, 'restarting', result.error ?? '');
    const start = () => createUpdater(paths, { currentVersion: toVersion });
    if (failure === 'second startup') assert.equal(start().prepareStartup().rolledBack, false);
    if (failure === 'missing bundle') rmSync(join(paths.pluginDir, 'dist/injected/bundle.js'));
    const next = start();
    if (failure === 'fatal initialization') {
      assert.equal(next.prepareStartup().rolledBack, false);
      assert.equal(next.rollbackPendingUpdate(), true);
    } else {
      assert.equal(next.prepareStartup().rolledBack, true);
    }
    assert.match(next.status().rollbackNotice ?? '', /1\.2\.0.*1\.1\.0/);
    assert.equal(existsSync(paths.pendingUpdate), false);
    assert.equal(existsSync(paths.rollbackDir), false);
    assert.equal(existsSync(join(paths.pluginDir, 'old-marker')), true);
    assert.equal(
      readdirSync(dirname(paths.rollbackDir)).some((name) => name.startsWith('.aether-')),
      false,
    );
    assert.equal(
      createUpdater(paths, { currentVersion: fromVersion }).status().rollbackNotice,
      next.status().rollbackNotice,
    );
  });
}

test('recovers an interrupted swap after the old version was moved to rollback', (t) => {
  const { paths } = packageFixture(t);
  mkdirSync(paths.dataDir, { recursive: true });
  writeFileSync(
    paths.pendingUpdate,
    JSON.stringify({
      fromVersion,
      toVersion,
      rollbackPath: paths.rollbackDir,
      installedAt: Date.now(),
      attempts: 0,
    }),
  );
  renameSync(paths.pluginDir, paths.rollbackDir);
  const updater = createUpdater(paths, { currentVersion: fromVersion });
  assert.equal(updater.prepareStartup().rolledBack, true);
  assert.equal(existsSync(paths.pendingUpdate), false);
  assert.equal(existsSync(join(paths.pluginDir, 'old-marker')), true);
});

test('restores the original directory immediately when the new directory cannot be renamed', async (t) => {
  const { paths, out } = packageFixture(t);
  const original = fs.renameSync;
  let attemptedReplacement = false;
  const rename = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === paths.pluginDir && String(from).includes('aether-incoming-')) {
      attemptedReplacement = true;
      throw new Error('simulated rename failure');
    }
    original(from, to);
  });
  syncBuiltinESMExports();
  t.after(() => {
    rename.mock.restore();
    syncBuiltinESMExports();
  });
  const updater = createUpdater(paths, {
    currentVersion: fromVersion,
    fetch: packagedFetch(out),
    onRestart: () => assert.fail('failed update must not restart'),
  });
  const before = lstatSync(paths.pluginDir).ino;
  await updater.check();
  assert.equal((await updater.install()).phase, 'error');
  assert.equal(attemptedReplacement, true);
  assert.equal(lstatSync(paths.pluginDir).ino, before);
  assert.equal(existsSync(paths.pendingUpdate), false);
  assert.equal(existsSync(paths.rollbackDir), false);
  assert.equal(existsSync(paths.updateStagingDir), false);
});
