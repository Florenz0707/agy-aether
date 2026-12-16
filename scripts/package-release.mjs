import { execFileSync } from 'node:child_process';
import { error, log } from 'node:console';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const projectRoot = resolve(import.meta.dirname, '..');
const number = '(?:0|[1-9][0-9]*)';
const prerelease = `(?:${number}|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)`;
const archiveTag = new RegExp(
  `^v${number}\\.${number}\\.${number}(?:-${prerelease}(?:\\.${prerelease})*)?$`,
);

const builtFiles = [
  'dist/sidecar/main.mjs',
  'dist/injected/bundle.js',
  'dist/cli/fork-session.mjs',
  'dist/mcp/server.mjs',
  'dist/mcp/wakeup-hook.mjs',
];
const packageFiles = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'CHANGE.md',
  'sidecars/aether/sidecar.json',
  'skills/branch-session/SKILL.md',
  'skills/external-subagent/SKILL.md',
  'scripts/install.mjs',
  'scripts/uninstall.mjs',
  ...builtFiles,
];

const installOptions = `if [ "$#" -eq 1 ] && [ "$1" = '--help' ]; then
  printf '%s\\n' '用法：./install.sh' '安装 Agy Aether 预构建发行包。'
  exit 0
fi
if [ "$#" -ne 0 ]; then
  printf '未知参数：%s\\n请使用 ./install.sh --help 查看用法。\\n' "$1" >&2
  exit 2
fi
`;

function packageWrapper(operation) {
  return `#!/bin/sh
set -eu

${operation === 'install' ? installOptions : ''}
case "$0" in
  */*) package_dir="\${0%/*}/" ;;
  *) package_dir='.' ;;
esac
package_dir=$(CDPATH='' cd -- "$package_dir" && pwd -P)
script="$package_dir/scripts/${operation}.mjs"
version_check='const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1);'

if command -v node >/dev/null 2>&1 && node -e "$version_check" >/dev/null 2>&1; then
  exec node "$script" "$@"
fi

if [ "$(uname -s 2>/dev/null)" = 'Darwin' ]; then
  for applications in "\${HOME:-}/Applications" /Applications; do
    helper="$applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper"
    if [ -x "$helper" ] && ELECTRON_RUN_AS_NODE=1 "$helper" -e "$version_check" >/dev/null 2>&1; then
      ELECTRON_RUN_AS_NODE=1 exec "$helper" "$script" "$@"
    fi
  done
fi

printf '%s\\n' '找不到可用的 Node.js 22.13 或更高版本，也无法使用 Antigravity 自带的运行时。' >&2
exit 1
`;
}

export function checksumManifest(assets) {
  return Object.keys(assets)
    .sort()
    .map((name) => `${createHash('sha256').update(assets[name]).digest('hex')}  ${name}\n`)
    .join('');
}

export function packageRelease({ root = projectRoot, out = join(root, 'release-dist'), tag } = {}) {
  const releaseTag =
    tag ?? `v${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}`;
  if (archiveTag.exec(releaseTag)?.[0] !== releaseTag)
    throw new Error(`无效的发行包标签：${releaseTag}`);
  if (!out) throw new Error('--out 必须指定输出目录。');

  const missingFiles = builtFiles.filter(
    (file) => !statSync(join(root, file), { throwIfNoEntry: false })?.isFile(),
  );
  if (missingFiles.length > 0) throw new Error(`缺少预构建产物：${missingFiles.join('、')}`);

  const directory = `agy-aether-${releaseTag}`;
  const tarName = `${directory}.tar.gz`;
  const zipName = `${directory}.zip`;
  const checksumName = 'SHA256SUMS.txt';
  const filenames = [tarName, zipName, checksumName];
  const output = resolve(out);
  mkdirSync(output, { recursive: true });
  const staging = mkdtempSync(join(output, '.aether-package-'));

  try {
    for (const file of packageFiles) {
      const target = join(staging, directory, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(root, file), target);
    }
    for (const operation of ['install', 'uninstall']) {
      const filename = join(staging, directory, `${operation}.sh`);
      writeFileSync(filename, packageWrapper(operation));
      chmodSync(filename, 0o755);
    }

    const env = { ...process.env, COPYFILE_DISABLE: '1' };
    execFileSync('tar', ['-czf', tarName, directory], { cwd: staging, env });
    execFileSync('zip', ['-rq', zipName, directory], { cwd: staging });
    writeFileSync(
      join(staging, checksumName),
      checksumManifest({
        [tarName]: readFileSync(join(staging, tarName)),
        [zipName]: readFileSync(join(staging, zipName)),
      }),
    );

    for (const name of filenames) renameSync(join(staging, name), join(output, name));
    return filenames.map((name) => join(output, name));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function main(args) {
  const { values } = parseArgs({
    args,
    options: { out: { type: 'string' }, tag: { type: 'string' } },
  });
  for (const file of packageRelease({ out: values.out, tag: values.tag })) log(file);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === import.meta.filename
) {
  try {
    main(process.argv.slice(2));
  } catch (cause) {
    error(`打包失败：${cause.message}`);
    process.exitCode = 1;
  }
}
