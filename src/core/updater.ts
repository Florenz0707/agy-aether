import { execFile as execChild } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  createWriteStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  VERSION,
  isRecord,
  isUpdateReleaseInfo,
  type UpdateReleaseInfo,
  type UpdaterPhase,
  type UpdaterStatus,
} from '../shared/protocol.ts';
import { compareSemVer, isSemVer, isStableReleaseTag } from '../shared/semver.ts';
import { atomicWrite, hasCode } from './atomic-fs.ts';
import type { resolvePaths } from './paths.ts';

const CHECK_INTERVAL = 12 * 60 * 60 * 1000;
const NETWORK_TIMEOUT = 15_000;
const REPOSITORY_PATH = '/Florenz0707/agy-aether';
const API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};
const CHECKSUM_NAME = 'SHA256SUMS.txt';
const requiredFiles = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'sidecars/aether/sidecar.json',
  'dist/sidecar/main.mjs',
  'dist/injected/bundle.js',
  'dist/cli/fork-session.mjs',
  'dist/mcp/server.mjs',
  'dist/mcp/wakeup-hook.mjs',
  'skills/branch-session/SKILL.md',
  'skills/external-subagent/SKILL.md',
];

type Paths = ReturnType<typeof resolvePaths>;
type Run = (
  file: string,
  args: string[],
  options: {
    cwd: string;
    encoding: 'utf8';
    env: NodeJS.ProcessEnv;
    maxBuffer: number;
    timeout: number;
    signal: AbortSignal;
  },
) => Promise<{ stdout: string }>;

interface UpdaterOptions {
  fetch?: typeof fetch;
  apiBase?: string;
  webBase?: string;
  execFile?: Run;
  now?: () => number;
  platform?: NodeJS.Platform;
  currentVersion?: string;
  mode?: UpdaterStatus['mode'];
  onProgress?: (status: UpdaterStatus) => void;
  onRestart?: () => void;
}

interface PendingUpdate {
  fromVersion: string;
  toVersion: string;
  rollbackPath: string;
  installedAt: number;
  attempts: number;
}

export class UpdateError extends Error {}

class GitHubHttpError extends UpdateError {
  readonly status: number;

  constructor(status: number) {
    super(`GitHub 请求失败（HTTP ${status}）。`);
    this.status = status;
  }
}

async function requireOk(response: Response) {
  if (!response.ok) {
    await response.body?.cancel();
    throw new GitHubHttpError(response.status);
  }
  return response;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readCache(path: string): Record<string, unknown> {
  try {
    const value = readJson(path);
    if (isRecord(value)) return value;
  } catch {
    // The cache is optional and can be recreated on the next successful check.
  }
  return {};
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function releaseInfo(value: unknown, platform: NodeJS.Platform) {
  if (
    !isRecord(value) ||
    value.draft !== false ||
    value.prerelease !== false ||
    !isStableReleaseTag(value.tag_name) ||
    !Array.isArray(value.assets)
  )
    return null;
  const tag = value.tag_name;
  const assets = value.assets.filter(isRecord);
  const file = `agy-aether-${tag}`;
  const zip = assets.find(({ name }) => name === `${file}.zip`);
  const asset =
    platform === 'win32' ? zip : (assets.find(({ name }) => name === `${file}.tar.gz`) ?? zip);
  const checksum = assets.find(({ name }) => name === CHECKSUM_NAME);
  const release = {
    tag,
    version: tag.slice(1),
    publishedAt: value.published_at ?? null,
    releaseUrl: value.html_url,
    notes: typeof value.body === 'string' ? value.body.trim().slice(0, 3000) : '',
    assetName: asset?.name,
    assetUrl: asset?.browser_download_url,
    checksumUrl: checksum?.browser_download_url,
    assetSize: asset?.size ?? null,
  };
  return isUpdateReleaseInfo(release) ? release : null;
}

function validateArchive(paths: string, details: string, root: string, zipInfo: boolean) {
  const names = paths.replace(/\r?\n$/, '').split(/\r?\n/);
  const listing = details.replace(/\r?\n$/, '').split(/\r?\n/);
  const entries = zipInfo
    ? listing.filter((entry) => /^[^\s]{7,10}\s+\d+\.\d+\s/.test(entry))
    : listing;
  if (
    names.length !== entries.length ||
    (zipInfo && !listing[1]?.endsWith(`number of entries: ${names.length}`))
  )
    throw new UpdateError('更新包的归档条目无法安全识别。');

  const seen = new Set<string>();
  for (const [index, name] of names.entries()) {
    const path = name.replace(/\/$/, '');
    const parts = path.split('/');
    const key = path.toLowerCase();
    const entry = entries[index];
    if (
      parts[0] !== root ||
      parts.some(
        (part) =>
          !/^[A-Za-z0-9_.-]+$/.test(part) ||
          part.endsWith('.') ||
          /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part),
      ) ||
      seen.has(key) ||
      !entry?.endsWith(` ${name}`) ||
      !(entry.startsWith('-') || entry.startsWith('d'))
    )
      throw new UpdateError('更新包包含不安全的归档路径、链接或特殊文件。');
    seen.add(key);
  }
}

function validateTree(path: string) {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) validateTree(join(path, entry));
  } else if (!stat.isFile() || stat.nlink !== 1) {
    throw new UpdateError('更新包包含不安全的链接或特殊文件。');
  }
}

function hasRequiredFiles(root: string) {
  return (
    lstatSync(root, { throwIfNoEntry: false })?.isDirectory() &&
    requiredFiles.every((file) => {
      // lstat of a file follows symlinks in its parent directories.
      let directory = dirname(join(root, file));
      while (directory !== root) {
        if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return false;
        directory = dirname(directory);
      }
      const stat = lstatSync(join(root, file), { throwIfNoEntry: false });
      return stat?.isFile() && stat.size > 0;
    })
  );
}

function shellQuote(path: string) {
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

function rewriteHooks(staged: string, paths: Paths, platform: NodeJS.Platform) {
  const path = join(staged, 'hooks.json');
  const hooks = readJson(path);
  const wakeup = isRecord(hooks) && hooks['agy-aether/external-wakeup'];
  const rules = isRecord(wakeup) && wakeup.PreToolUse;
  const rule = Array.isArray(rules) && rules[0];
  const actions = isRecord(rule) && rule.hooks;
  const action = Array.isArray(actions) && actions[0];
  if (!isRecord(action) || action.type !== 'command' || typeof action.command !== 'string')
    throw new UpdateError('更新包的 PreToolUse 配置无效。');

  let helper: string | undefined;
  if (platform === 'darwin') {
    for (const apps of [paths.applicationsDir, '/Applications']) {
      const executable = join(
        apps,
        'Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper',
      );
      try {
        accessSync(executable, constants.X_OK);
        helper = executable;
        break;
      } catch {
        // Try the next location, then fall back to the Sidecar runtime.
      }
    }
  }
  const hook = join(paths.pluginDir, 'dist/mcp/wakeup-hook.mjs');
  action.command =
    platform === 'win32'
      ? `"${process.execPath}" "${hook}"`
      : `${helper ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}${shellQuote(helper ?? process.execPath)} ${shellQuote(hook)}`;
  atomicWrite(path, JSON.stringify(hooks, null, 2) + '\n');
}

function clean(path: string) {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Temporary data must not prevent recovery or a committed update from restarting.
  }
}

export function createUpdater(
  paths: Paths,
  {
    fetch = globalThis.fetch,
    apiBase = 'https://api.github.com',
    webBase = 'https://github.com',
    execFile = promisify(execChild),
    now = Date.now,
    platform = process.platform,
    currentVersion = VERSION,
    mode,
    onProgress,
    onRestart,
  }: UpdaterOptions = {},
) {
  const shutdown = new AbortController();
  const cached = readCache(paths.updateState);
  const lastCheckedAt =
    isTimestamp(cached.lastCheckedAt) && cached.lastCheckedAt <= now()
      ? cached.lastCheckedAt
      : null;
  const available =
    isUpdateReleaseInfo(cached.available) &&
    compareSemVer(cached.available.version, currentVersion) > 0
      ? cached.available
      : null;
  let state: UpdaterStatus = {
    currentVersion,
    mode:
      mode ??
      (lstatSync(paths.pluginDir, { throwIfNoEntry: false })?.isSymbolicLink()
        ? 'dev'
        : 'installed'),
    phase: available ? 'available' : lastCheckedAt === null ? 'idle' : 'up-to-date',
    lastCheckedAt,
    available,
    progress: null,
    error: null,
    rollbackNotice: typeof cached.rollbackNotice === 'string' ? cached.rollbackNotice : null,
  };
  let checking: Promise<UpdaterStatus> | undefined;
  let manualCheck = false;
  let installing: Promise<UpdaterStatus> | undefined;
  let replacing = false;

  function update(patch: Partial<UpdaterStatus>) {
    state = { ...state, ...patch };
    if (!shutdown.signal.aborted) onProgress?.(state);
    return state;
  }

  function persist(snapshot = state) {
    const { lastCheckedAt, available, rollbackNotice } = snapshot;
    atomicWrite(paths.updateState, JSON.stringify({ lastCheckedAt, available, rollbackNotice }));
  }

  function signal(timeout: number) {
    return AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeout)]);
  }

  function request(
    url: string,
    signal: AbortSignal,
    headers: Record<string, string>,
    redirect: RequestRedirect = 'follow',
  ) {
    return fetch(url, {
      signal,
      redirect,
      headers: { ...headers, 'User-Agent': `agy-aether/${currentVersion}` },
    });
  }

  async function findApiRelease(timeout: AbortSignal) {
    const url = `${apiBase.replace(/\/$/, '')}/repos${REPOSITORY_PATH}/releases`;
    const latest = await request(`${url}/latest`, timeout, API_HEADERS);
    if (latest.status === 404) {
      await latest.body?.cancel();
    } else {
      const candidate = releaseInfo(await (await requireOk(latest)).json(), platform);
      if (candidate) return candidate;
    }

    const firstPage = await request(`${url}?per_page=20`, timeout, API_HEADERS);
    if (latest.status === 404 && firstPage.status === 404) {
      await firstPage.body?.cancel();
      return null;
    }
    const releases: unknown = await (await requireOk(firstPage)).json();
    if (!Array.isArray(releases)) throw new UpdateError('GitHub 返回了无效的发行列表。');
    let best: UpdateReleaseInfo | null = null;
    for (const release of releases) {
      const candidate = releaseInfo(release, platform);
      if (candidate && (!best || compareSemVer(candidate.version, best.version) > 0))
        best = candidate;
    }
    return best;
  }

  async function findWebRelease(timeout: AbortSignal) {
    const releases = new URL(`${webBase.replace(/\/$/, '')}${REPOSITORY_PATH}/releases`);
    const latest = `${releases.href}/latest`;
    const response = await request(latest, timeout, { Accept: 'text/html' }, 'manual');
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (response.status === 404) return null;
    const redirected = [301, 302, 303, 307, 308].includes(response.status);
    const target = URL.parse(location ?? (response.status === 200 ? response.url : ''), latest);
    if (!(redirected || response.status === 200) || target?.origin !== releases.origin)
      throw new UpdateError('GitHub 返回了无效的发行页面。');
    if (target.pathname.replace(/\/$/, '') === releases.pathname) return null;

    const tagPath = `${releases.pathname}/tag/`;
    const tag = target.pathname.startsWith(tagPath) ? target.pathname.slice(tagPath.length) : '';
    if (!isStableReleaseTag(tag)) throw new UpdateError('GitHub 返回了无效的发行标签。');
    const assetName = `agy-aether-${tag}.${platform === 'win32' ? 'zip' : 'tar.gz'}`;
    const download = `${releases.href}/download/${tag}`;
    const release = {
      tag,
      version: tag.slice(1),
      publishedAt: null,
      releaseUrl: `${releases.href}/tag/${tag}`,
      notes: '',
      assetName,
      assetUrl: `${download}/${assetName}`,
      checksumUrl: `${download}/${CHECKSUM_NAME}`,
      assetSize: null,
    };
    if (!isUpdateReleaseInfo(release)) throw new UpdateError('GitHub 返回了无效的发行页面。');
    return release;
  }

  async function findRelease(timeout: AbortSignal) {
    try {
      return await findApiRelease(timeout);
    } catch (error) {
      if (!(error instanceof GitHubHttpError) || (error.status !== 403 && error.status !== 429))
        throw error;
      try {
        return await findWebRelease(timeout);
      } catch {
        throw new UpdateError('GitHub API 请求受限（可能是代理出口 IP 触发限流），请稍后重试。');
      }
    }
  }

  async function checkRemote() {
    const previous = state;
    update({ phase: 'checking', progress: null, error: null });
    try {
      const release = await findRelease(signal(NETWORK_TIMEOUT));
      const latest = release && compareSemVer(release.version, currentVersion) > 0 ? release : null;
      const next: UpdaterStatus = {
        ...state,
        phase: latest ? 'available' : 'up-to-date',
        available: latest,
        lastCheckedAt: now(),
      };
      persist(next);
      return update(next);
    } catch (error) {
      return update(
        manualCheck && !shutdown.signal.aborted
          ? {
              ...previous,
              phase: 'error',
              progress: null,
              error:
                error instanceof UpdateError
                  ? error.message
                  : error instanceof Error && error.name === 'TimeoutError'
                    ? '检查更新超时，请稍后重试。'
                    : '检查更新失败，请确认网络连接后重试。',
            }
          : previous,
      );
    }
  }

  function check({ force = false } = {}) {
    if (installing || replacing || shutdown.signal.aborted) return Promise.resolve(state);
    if (checking) {
      manualCheck ||= force;
      return checking;
    }
    if (!force && state.lastCheckedAt !== null && now() - state.lastCheckedAt < CHECK_INTERVAL)
      return Promise.resolve(state);
    manualCheck = force;
    checking = checkRemote().finally(() => {
      checking = undefined;
    });
    return checking;
  }

  function pending() {
    let value: unknown;
    try {
      value = readJson(paths.pendingUpdate);
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null;
      throw error;
    }
    if (
      !isRecord(value) ||
      value.rollbackPath !== paths.rollbackDir ||
      !isSemVer(value.fromVersion) ||
      !isSemVer(value.toVersion) ||
      !isTimestamp(value.attempts) ||
      !isTimestamp(value.installedAt)
    )
      throw new UpdateError('待验证更新记录无效。');
    return {
      fromVersion: value.fromVersion,
      toVersion: value.toVersion,
      rollbackPath: value.rollbackPath,
      attempts: value.attempts,
      installedAt: value.installedAt,
    } satisfies PendingUpdate;
  }

  function writePending(value: PendingUpdate) {
    atomicWrite(paths.pendingUpdate, JSON.stringify(value));
  }

  function ensureInstalled() {
    const installed = lstatSync(paths.pluginDir, { throwIfNoEntry: false });
    if (state.mode === 'dev' || installed?.isSymbolicLink())
      throw new UpdateError('开发软链模式仅支持检查更新，请从 Release 页面获取发行包。');
    if (!installed?.isDirectory()) throw new UpdateError('未找到可更新的插件安装目录。');
  }

  function replace(staged: string, release: UpdateReleaseInfo) {
    ensureInstalled();
    if (pending()) throw new UpdateError('上一次更新仍在验证，请等待后台服务就绪。');
    rmSync(paths.rollbackDir, { recursive: true, force: true });
    writePending({
      fromVersion: currentVersion,
      toVersion: release.version,
      rollbackPath: paths.rollbackDir,
      installedAt: now(),
      attempts: 0,
    });
    let backedUp = false;
    try {
      renameSync(paths.pluginDir, paths.rollbackDir);
      backedUp = true;
      renameSync(staged, paths.pluginDir);
    } catch (error) {
      if (backedUp) renameSync(paths.rollbackDir, paths.pluginDir);
      rmSync(paths.pendingUpdate, { force: true });
      throw error;
    }
  }

  async function performInstall(release: UpdateReleaseInfo) {
    let staging: string | undefined;
    let incoming: string | undefined;
    let downloadedBytes = 0;
    let totalBytes = release.assetSize;
    function progress(phase: UpdaterPhase, message: string, finished = false) {
      const percent = finished
        ? 100
        : totalBytes
          ? Math.min(100, (downloadedBytes / totalBytes) * 100)
          : null;
      return update({
        phase,
        error: null,
        progress: { phase, message, downloadedBytes, totalBytes, percent },
      });
    }
    try {
      progress('downloading', '正在下载更新包…');
      mkdirSync(paths.updateStagingDir, { recursive: true, mode: 0o700 });
      if (!lstatSync(paths.updateStagingDir).isDirectory())
        throw new UpdateError('更新暂存路径无效。');
      staging = mkdtempSync(join(paths.updateStagingDir, 'download-'));
      const archive = join(staging, release.assetName);
      const downloadSignal = signal(120_000);
      const response = await requireOk(
        await request(release.assetUrl, downloadSignal, { Accept: 'application/octet-stream' }),
      );
      if (!response.body) throw new UpdateError('更新包下载内容为空。');
      if (totalBytes === null && !response.headers.has('content-encoding')) {
        const length = response.headers.get('content-length');
        if (length && isTimestamp(Number(length))) totalBytes = Number(length);
      }
      const hash = createHash('sha256');
      let lastPush = now();
      const reader = response.body.getReader();
      async function* download() {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            hash.update(value);
            downloadedBytes += value.length;
            const timestamp = now();
            if (timestamp - lastPush >= 200) {
              lastPush = timestamp;
              progress('downloading', '正在下载更新包…');
            }
            yield value;
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      }
      await pipeline(download(), createWriteStream(archive, { flags: 'wx', mode: 0o600 }), {
        signal: downloadSignal,
      });
      progress('downloading', '更新包下载完成。', true);
      progress('verifying', '正在校验 SHA-256…', true);
      const checksums = await requireOk(
        await request(release.checksumUrl, signal(NETWORK_TIMEOUT), { Accept: 'text/plain' }),
      );
      const matches = (await checksums.text()).split(/\r?\n/).flatMap((line) => {
        const match = /^([a-fA-F0-9]{64})[ \t]+\*?([^\r\n]+)$/.exec(line);
        return match?.[2] === release.assetName && match[1] ? [match[1].toLowerCase()] : [];
      });
      if (matches.length !== 1 || matches[0] !== hash.digest('hex'))
        throw new UpdateError('更新包 SHA-256 校验失败，请重新检查更新。');

      progress('extracting', '正在检查并解压更新包…', true);
      // Extract on the plugin volume even when the configured data directory is elsewhere.
      incoming = mkdtempSync(join(dirname(paths.rollbackDir), '.aether-incoming-'));
      const archiveRoot = `agy-aether-${release.tag}`;
      const zip = release.assetName.endsWith('.zip');
      const unzip = zip && platform !== 'win32';
      const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C', COPYFILE_DISABLE: '1' };
      for (const key of ['TAR_OPTIONS', 'UNZIP', 'UNZIPOPT', 'ZIPINFO', 'ZIPINFOOPT'])
        delete env[key];
      const args = {
        cwd: incoming,
        encoding: 'utf8' as const,
        env,
        maxBuffer: 1024 * 1024,
        timeout: 30_000,
        signal: shutdown.signal,
      };
      const command = unzip ? 'unzip' : 'tar';
      const { stdout: names } = await execFile(
        command,
        unzip ? ['-Z1', archive] : [zip ? '-tf' : '-tzf', archive],
        args,
      );
      const { stdout: details } = await execFile(
        command,
        unzip ? ['-Z', '-l', archive] : [zip ? '-tvf' : '-tvzf', archive],
        args,
      );
      validateArchive(names, details, archiveRoot, unzip);
      await execFile(
        command,
        unzip
          ? ['-q', archive]
          : ['--no-same-owner', '--no-same-permissions', zip ? '-xf' : '-xzf', archive],
        args,
      );
      validateTree(incoming);
      const staged = join(incoming, archiveRoot);
      if (!hasRequiredFiles(staged)) throw new UpdateError('更新包缺少必需的插件文件。');
      rewriteHooks(staged, paths, platform);
      await execFile(process.execPath, ['--check', join(staged, 'dist/sidecar/main.mjs')], {
        ...args,
        env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      });

      shutdown.signal.throwIfAborted();
      replacing = true;
      progress('installing', '正在切换插件版本…', true);
      replace(staged, release);
    } catch (error) {
      replacing = false;
      return update({
        phase: 'error',
        progress: null,
        error: error instanceof UpdateError ? error.message : '安装更新失败，请重试。',
      });
    } finally {
      if (incoming) clean(incoming);
      if (staging) clean(staging);
      try {
        if (staging) rmdirSync(paths.updateStagingDir);
      } catch {
        // The reserved staging directory can be reused on the next attempt.
      }
    }
    const result = progress('restarting', '更新已安装，后台服务正在重启…', true);
    onRestart?.();
    return result;
  }

  async function install({ tag }: { tag?: string } = {}) {
    ensureInstalled();
    if (installing) {
      if (tag && state.available?.tag !== tag)
        throw new UpdateError('待安装版本已变更，请重新检查更新。');
      return installing;
    }
    if (checking || replacing || shutdown.signal.aborted)
      throw new UpdateError('后台正在处理更新，请稍后重试。');
    const release = state.available;
    if (!release || (tag && tag !== release.tag))
      throw new UpdateError('待安装版本已变更，请重新检查更新。');
    installing = performInstall(release).finally(() => {
      installing = undefined;
    });
    return installing;
  }

  function rollbackPendingUpdate() {
    const updateRecord = pending();
    if (!updateRecord) return false;
    const backup = lstatSync(paths.rollbackDir, { throwIfNoEntry: false });
    if (!backup && hasRequiredFiles(paths.pluginDir)) {
      // The first rename did not happen, or the backup was already restored.
      rmSync(paths.pendingUpdate, { force: true });
      return false;
    }
    if (!backup?.isDirectory() || !hasRequiredFiles(paths.rollbackDir))
      throw new UpdateError('无法恢复上一版本，回滚备份不完整。');
    const installed = lstatSync(paths.pluginDir, { throwIfNoEntry: false });
    if (installed && !installed.isDirectory())
      throw new UpdateError('插件安装路径已变更，无法自动回滚。');
    const scratch = mkdtempSync(join(dirname(paths.rollbackDir), '.aether-failed-'));
    const failed = join(scratch, 'failed');
    try {
      if (installed) renameSync(paths.pluginDir, failed);
      try {
        renameSync(paths.rollbackDir, paths.pluginDir);
      } catch (error) {
        if (installed) renameSync(failed, paths.pluginDir);
        throw error;
      }
    } finally {
      if (lstatSync(paths.pluginDir, { throwIfNoEntry: false })?.isDirectory()) clean(scratch);
    }
    rmSync(paths.pendingUpdate, { force: true });
    const rollbackNotice = `版本 ${updateRecord.toVersion} 启动失败，已自动恢复到 ${updateRecord.fromVersion}。`;
    update({ rollbackNotice });
    try {
      persist();
    } catch {
      // The restored plugin can still start when the optional cache cannot be written.
    }
    return true;
  }

  return {
    status: () => state,
    check,
    install,
    isReplacing: () => replacing,
    prepareStartup() {
      const record = pending();
      if (!record) return { rolledBack: false };
      if (
        currentVersion !== record.toVersion ||
        record.attempts >= 1 ||
        !hasRequiredFiles(paths.pluginDir) ||
        !hasRequiredFiles(paths.rollbackDir)
      )
        return { rolledBack: rollbackPendingUpdate() };
      writePending({ ...record, attempts: record.attempts + 1 });
      return { rolledBack: false };
    },
    confirmHealthyStartup() {
      const record = pending();
      if (!record || record.toVersion !== currentVersion || record.attempts !== 1) return;
      rmSync(paths.pendingUpdate, { force: true });
      clean(paths.rollbackDir);
      if (state.rollbackNotice) {
        update({ rollbackNotice: null });
        try {
          persist();
        } catch {
          // Health confirmation has already been committed.
        }
      }
    },
    rollbackPendingUpdate,
    async close() {
      shutdown.abort();
      await Promise.allSettled([checking, installing]);
    },
  };
}
