import { execFileSync } from 'node:child_process';
import { error, log } from 'node:console';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const tagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.([1-9]\d*))?$/u;
const channels = new Set(['alpha', 'beta', 'rc']);
const versionFiles = ['package.json', 'plugin.json', 'src/shared/protocol.ts'];
const changelogFile = 'CHANGE.md';

function parseTag(tag) {
  const match = tagPattern.exec(tag);
  if (!match || match[0] !== tag) throw new Error(`无效的版本标签：${tag}`);
  const [, major, minor, patch, channel, number] = match;
  return { major: BigInt(major), minor: BigInt(minor), patch: BigInt(patch), channel, number };
}

export function classifyCommit(message) {
  const [header, ...body] = message.split(/\r?\n/u);
  const conventional = /^([a-z][a-z\d-]*)(?:\([^()]+\))?(!)?: \S/iu.exec(header);
  if (conventional?.[2] || body.some((line) => /^BREAKING[ -]CHANGE:/u.test(line)))
    return 'breaking';
  const type = conventional?.[1].toLowerCase();
  if (type === 'feat' || type === 'fix' || type === 'perf') return type;
  return 'other';
}

export function summarizeCommits(messages) {
  const counts = { breaking: 0, feat: 0, fix: 0, perf: 0, other: 0, total: 0 };
  for (const message of messages) {
    counts[classifyCommit(message)]++;
    counts.total++;
  }
  return counts;
}

function baseVersion({ major, minor, patch }, commits, promote) {
  if (promote) {
    if (major !== 0n) throw new Error('--promote-1.0 仅适用于 0.x 基线版本。');
    return '1.0.0';
  }
  if (major > 0n && commits.breaking > 0) return `${major + 1n}.0.0`;
  if (commits.breaking > 0 || commits.feat > 0) return `${major}.${minor + 1n}.0`;
  return `${major}.${minor}.${patch + 1n}`;
}

function nextPrerelease(base, channel, tags) {
  const prefix = `v${base}-${channel}.`;
  let latest = 0n;
  for (const tag of tags) {
    if (!tag.startsWith(prefix)) continue;
    const match = tagPattern.exec(tag);
    if (match?.[0] !== tag) continue;
    const number = BigInt(match[5]);
    if (number > latest) latest = number;
  }
  return `${base}-${channel}.${latest + 1n}`;
}

export function deriveVersion(fromTag, messages, { pre, promote = false, tags = [] } = {}) {
  const baseline = parseTag(fromTag);
  if (baseline.channel) throw new Error(`定版基线必须是正式版本标签：${fromTag}`);
  if (pre !== undefined && !channels.has(pre)) throw new Error('--pre 必须是 alpha、beta 或 rc。');
  const commits = summarizeCommits(messages);
  if (commits.total === 0) throw new Error(`${fromTag} 之后没有可用于定版的非合并提交。`);
  const base = baseVersion(baseline, commits, promote);
  const version = pre ? nextPrerelease(base, pre, tags) : base;
  return { fromTag, commits, version, tag: `v${version}`, prerelease: pre !== undefined };
}

function readGit(root, args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (cause) {
    throw new Error(`无法读取 Git 历史：${cause.stderr?.trim() || cause.message}`, { cause });
  }
}

function inferRelease(root, { fromTag, pre, promote }) {
  const tags = readGit(root, ['for-each-ref', '--format=%(refname:strip=2)', 'refs/tags'])
    .trim()
    .split('\n');
  let baseline = fromTag;
  if (baseline === undefined) {
    const stableTags = tags.filter(
      (tag) => tagPattern.exec(tag)?.[0] === tag && !tag.includes('-'),
    );
    if (stableTags.length === 0) throw new Error('找不到正式版本标签。');
    baseline = readGit(root, [
      'describe',
      '--tags',
      '--abbrev=0',
      ...stableTags.map((tag) => `--match=${tag}`),
      'refs/heads/main',
    ]).trim();
  } else {
    const parsed = parseTag(baseline);
    if (parsed.channel) throw new Error(`定版基线必须是正式版本标签：${baseline}`);
    if (!tags.includes(baseline)) throw new Error(`找不到基线标签：${baseline}`);
  }
  const history = readGit(root, [
    'log',
    '--no-merges',
    '-z',
    '--format=%B',
    `refs/tags/${baseline}..HEAD`,
    '--',
  ]);
  const messages = history.split('\0').slice(0, -1);
  return { plan: deriveVersion(baseline, messages, { pre, promote, tags }), tags };
}

function changelogSections(source) {
  const sections = [];
  let fence;
  for (const line of source.matchAll(/[^\n]*\n|[^\n]+$/gu)) {
    const text = line[0].replace(/\r?\n$/u, '');
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
    if (fence) {
      if (marker?.[1].startsWith(fence) && marker[2].trim() === '') fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    const heading = /^ {0,3}##[ \t]+(.+)$/u.exec(text);
    if (heading) {
      const previous = sections.at(-1);
      if (previous) previous.end = line.index;
      sections.push({
        title: heading[1].trim(),
        bodyStart: line.index + line[0].length,
        end: source.length,
      });
    }
  }
  return sections;
}

function releaseHeading(section, tag) {
  return section.title === `[${tag}]` || section.title.startsWith(`[${tag}] - `);
}

const separatorPattern = /(?:^|\r?\n)[ \t]*(---+|\*\*\*+|___+)[ \t]*(?:\r?\n[ \t]*)*$/u;

function hasChangelogContent(body) {
  return body
    .replace(/<!--[\s\S]*?-->/gu, '')
    .split(/\r?\n/u)
    .some((line) => {
      const text = line.trim();
      return (
        text.length > 0 &&
        !/^(?:#{1,6}(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$)/u.test(text) &&
        !/^(?:[-+*]|\d+[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/u.test(text)
      );
    });
}

function validateDate(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  )
    throw new Error(`无效的归档日期：${date}。请使用 YYYY-MM-DD。`);
}

export function archiveChangelog(source, tag, date) {
  parseTag(tag);
  validateDate(date);
  const sections = changelogSections(source);
  const unreleased = sections.filter((section) => section.title === '[Unreleased]');
  if (unreleased.length !== 1 || unreleased[0] !== sections[0])
    throw new Error('CHANGE.md 开头必须有一个 ## [Unreleased] 章节。');
  if (sections.some((section) => releaseHeading(section, tag)))
    throw new Error(`CHANGE.md 已有 ${tag} 归档章节。`);
  const { bodyStart, end } = unreleased[0];
  const body = source.slice(bodyStart, end);
  if (!hasChangelogContent(body)) throw new Error('CHANGE.md 的 [Unreleased] 无变更项。');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const separator = separatorPattern.exec(body)?.[1];
  const gap = separator ? `${eol}${separator}${eol}${eol}` : eol;
  return `${source.slice(0, bodyStart)}${gap}## [${tag}] - ${date}${eol}${body}${source.slice(end)}`;
}

function findReleaseSection(source, tag) {
  const found = changelogSections(source).filter((section) => releaseHeading(section, tag));
  if (found.length !== 1) throw new Error(`CHANGE.md 必须有且仅有一个 ## [${tag}] 归档章节。`);
  return found[0];
}

export function releaseNotes(source, tag) {
  parseTag(tag);
  const { bodyStart, end } = findReleaseSection(source, tag);
  const body = source.slice(bodyStart, end).replace(separatorPattern, '').trim();
  if (!hasChangelogContent(body)) throw new Error(`CHANGE.md 的 [${tag}] 归档章节内容为空。`);
  return [
    body,
    '',
    '### 安装与校验',
    '',
    '1. 下载发行压缩包及 `SHA256SUMS.txt`。下载两个压缩包后，可在同一目录运行 `sha256sum -c SHA256SUMS.txt`（macOS 使用 `shasum -a 256 -c SHA256SUMS.txt`）。仅下载一个压缩包时，可单独计算该文件的 SHA-256 并与对应记录比对。',
    '2. 解压后进入 `agy-aether-' +
      tag +
      '/`，运行 `./install.sh`，然后重启 Antigravity。卸载时运行 `./uninstall.sh`。',
  ].join('\n');
}

function readVersionSource(root, name) {
  const path = join(root, name);
  const original = readFileSync(path, 'utf8');
  if (name.endsWith('.json')) {
    let manifest;
    try {
      manifest = JSON.parse(original);
    } catch (cause) {
      throw new Error(`${name} 无法解析为 JSON。`, { cause });
    }
    if (typeof manifest?.version !== 'string') throw new Error(`${name} 缺少字符串 version。`);
    const indent = /\r?\n([ \t]+)"/u.exec(original)?.[1];
    const lineEnding = /\r?\n$/u.exec(original)?.[0] ?? '';
    return {
      name,
      path,
      original,
      version: manifest.version,
      update(version) {
        const next = JSON.stringify({ ...manifest, version }, null, indent);
        return (original.includes('\r\n') ? next.replaceAll('\n', '\r\n') : next) + lineEnding;
      },
    };
  }
  const matches = [
    ...original.matchAll(
      /^([ \t]*export[ \t]+const[ \t]+VERSION[ \t]*=[ \t]*)(["'])([^"'\r\n]+)\2/gmu,
    ),
  ];
  if (matches.length !== 1) throw new Error(`${name} 必须有一个 VERSION 字符串常量。`);
  const match = matches[0];
  const versionStart = match.index + match[1].length + 1;
  const version = match[3];
  return {
    name,
    path,
    original,
    version,
    update: (next) =>
      original.slice(0, versionStart) + next + original.slice(versionStart + version.length),
  };
}

function checkVersions(sources, expected) {
  const mismatches = sources.filter((source) => source.version !== expected);
  if (mismatches.length > 0) {
    const actual = mismatches.map(({ name, version }) => `${name}=${version}`).join('，');
    throw new Error(`版本不一致，期望 ${expected}，实际 ${actual}。`);
  }
}

function replaceReleaseFiles(files) {
  const staged = [];
  const replaced = [];
  try {
    for (const file of files) {
      const stat = lstatSync(file.path);
      if (!stat.isFile()) throw new Error(`${file.path} 必须是常规文件。`);
      const staging = mkdtempSync(join(dirname(file.path), '.aether-release-'));
      const next = join(staging, 'next');
      const previous = join(staging, 'previous');
      staged.push({ ...file, staging, next, previous, retain: false });
      const mode = stat.mode & 0o777;
      writeFileSync(next, file.content, { flag: 'wx', mode });
      writeFileSync(previous, file.original, { flag: 'wx', mode });
      chmodSync(next, mode);
      chmodSync(previous, mode);
    }
    for (const { path, original } of staged) {
      if (readFileSync(path, 'utf8') !== original) throw new Error(`${path} 在定版时发生了变更。`);
    }
    for (const file of staged) {
      renameSync(file.next, file.path);
      replaced.push(file);
    }
  } catch (cause) {
    const retainedBackups = [];
    for (const file of replaced.reverse()) {
      try {
        renameSync(file.previous, file.path);
      } catch {
        file.retain = true;
        retainedBackups.push(file.previous);
      }
    }
    if (retainedBackups.length > 0) {
      throw new Error(
        `定版失败：${cause.message}。无法自动还原的备份：${retainedBackups.join('，')}`,
        { cause },
      );
    }
    throw cause;
  } finally {
    for (const file of staged) {
      if (!file.retain) rmSync(file.staging, { recursive: true, force: true });
    }
  }
}

function prepare(root, plan, date) {
  const lock = join(root, '.aether-release-prepare.lock');
  try {
    mkdirSync(lock);
  } catch (cause) {
    if (cause.code === 'EEXIST') throw new Error(`定版锁目录已存在：${lock}`, { cause });
    throw cause;
  }
  try {
    const path = join(root, changelogFile);
    const original = readFileSync(path, 'utf8');
    const changelog = archiveChangelog(original, plan.tag, date);
    const sources = versionFiles.map((name) => readVersionSource(root, name));
    checkVersions(sources, sources[0].version);
    replaceReleaseFiles([
      ...sources.map((file) => ({ ...file, content: file.update(plan.version) })),
      { path, original, content: changelog },
    ]);
  } finally {
    rmSync(lock, { recursive: true });
  }
}

function verifyTag(root, tag) {
  const parsed = parseTag(tag);
  const version = tag.slice(1);
  checkVersions(
    versionFiles.map((name) => readVersionSource(root, name)),
    version,
  );
  findReleaseSection(readFileSync(join(root, changelogFile), 'utf8'), tag);
  return { tag, version, prerelease: parsed.channel !== undefined };
}

const usage = [
  '用法：node scripts/release.mjs check [--pre alpha|beta|rc] [--promote-1.0] [--from-tag <tag>] [--json]',
  '      node scripts/release.mjs prepare [--pre alpha|beta|rc] [--promote-1.0] [--from-tag <tag>] [--date YYYY-MM-DD]',
  '      node scripts/release.mjs verify-tag <tag>',
  '      node scripts/release.mjs notes <tag>',
].join('\n');

function main([command, ...args], root) {
  if (command === 'verify-tag' || command === 'notes') {
    if (args.length !== 1) throw new Error(usage);
    const [tag] = args;
    return command === 'verify-tag'
      ? JSON.stringify(verifyTag(root, tag))
      : releaseNotes(readFileSync(join(root, changelogFile), 'utf8'), tag);
  }
  if (command !== 'check' && command !== 'prepare') throw new Error(usage);
  const { values } = parseArgs({
    args,
    options: {
      pre: { type: 'string' },
      'promote-1.0': { type: 'boolean' },
      'from-tag': { type: 'string' },
      ...(command === 'check' ? { json: { type: 'boolean' } } : { date: { type: 'string' } }),
    },
  });
  const { plan, tags } = inferRelease(root, {
    fromTag: values['from-tag'],
    pre: values.pre,
    promote: values['promote-1.0'],
  });
  if (command === 'prepare') {
    if (tags.includes(plan.tag)) throw new Error(`版本标签已存在：${plan.tag}`);
    prepare(root, plan, values.date ?? new Date().toISOString().slice(0, 10));
    return [
      `git commit -m "chore(release): ${plan.tag}" -- ${[...versionFiles, changelogFile].join(' ')}`,
      `git tag -a ${plan.tag} -m "Release ${plan.tag}"`,
    ].join('\n');
  }
  if (values.json) return JSON.stringify(plan);
  const { total, breaking, feat, fix, perf, other } = plan.commits;
  return [
    `基线标签：${plan.fromTag}`,
    `非合并提交：${total}（破坏性 ${breaking}，功能 ${feat}，修复 ${fix}，性能 ${perf}，其他 ${other}）`,
    `下个版本：${plan.tag}`,
  ].join('\n');
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  try {
    log(main(process.argv.slice(2), resolve(import.meta.dirname, '..')));
  } catch (cause) {
    error(cause.message);
    process.exitCode = 1;
  }
}
