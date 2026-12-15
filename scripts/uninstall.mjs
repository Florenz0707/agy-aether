import { error, log } from 'node:console';
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import process from 'node:process';

const usage = `用法：pnpm run uninstall:local [--purge-data] [--purge-launcher]
      ./uninstall.sh [--purge-data] [--purge-launcher]
默认仅卸载 Agy Aether 插件，保留个人数据和启动器。
  --purge-data      同时清理 Agy Aether 个人数据
  --purge-launcher  同时清理 Antigravity (Aether).app 启动器
  --help            显示此帮助`;

const homeFolders = new Set([
  'desktop',
  'documents',
  'downloads',
  'library',
  'movies',
  'music',
  'pictures',
  'public',
]);

function isInside(path, base) {
  const remainder = relative(base, path);
  return (
    remainder !== '' &&
    remainder !== '..' &&
    !remainder.startsWith(`..${sep}`) &&
    !isAbsolute(remainder)
  );
}

function validateTarget(path, base) {
  if (!isInside(path, base)) throw new Error(`无法安全删除此路径：${path}`);
  const parts = relative(base, path).split(sep);
  let current = base;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) return;
    if (index === parts.length - 1 && entry.isSymbolicLink()) return entry;
    if (!entry.isDirectory()) throw new Error(`路径包含目录之外的条目：${current}`);
    if (index === parts.length - 1) return entry;
  }
}

function isAetherData(path) {
  try {
    const configFile = join(path, 'config.json');
    const entry = lstatSync(configFile, { throwIfNoEntry: false });
    if (!entry?.isFile() || entry.size > 64 * 1024) return false;
    const config = JSON.parse(readFileSync(configFile, 'utf8'));
    return (
      Number.isInteger(config?.configVersion) &&
      typeof config.customI18nHotReload === 'boolean' &&
      typeof config.workflow?.projectPartitions === 'boolean'
    );
  } catch {
    return false;
  }
}

function validateCustomData(path, home, physicalHome) {
  const roots = [home, resolve(tmpdir())];
  // macOS also provides /tmp as a system alias, independent of the per-user TMPDIR.
  if (process.platform === 'darwin') roots.push('/tmp');
  if (roots.includes(path)) throw new Error(`无法安全删除数据目录：${path}`);
  const base = roots.find((root) => isInside(path, root)) ?? parse(path).root;
  const physicalBase = base === home ? physicalHome : realpathSync(base);
  const target = join(physicalBase, relative(base, path));
  const protectedPaths = [
    physicalHome,
    resolve(import.meta.dirname, '..'),
    join(physicalHome, '.gemini', 'config'),
    join(physicalHome, '.gemini', 'antigravity', 'sidecar_data'),
    join(physicalHome, 'Applications'),
  ];
  if (
    protectedPaths.some(
      (protectedPath) => target === protectedPath || isInside(protectedPath, target),
    ) ||
    homeFolders.has(relative(physicalHome, target).toLowerCase()) ||
    isInside(target, join(physicalHome, '.gemini', 'config')) ||
    isInside(target, join(physicalHome, 'Applications')) ||
    target
      .split(sep)
      .some((part) => ['agy-powertools', 'obsidian-prism'].includes(part.toLowerCase()))
  )
    throw new Error(`无法安全删除数据目录：${path}`);

  const entry = validateTarget(target, physicalBase);
  if (entry && (!entry.isDirectory() || !isAetherData(target)))
    throw new Error(`无法确认此目录专用于 Agy Aether 数据：${path}`);
  return target;
}

export function uninstall({
  purgeData = false,
  purgeLauncher = false,
  home = homedir(),
  env = process.env,
} = {}) {
  if (!isAbsolute(home) || resolve(home) === parse(home).root)
    throw new Error('无法确认用户主目录');
  home = resolve(home);
  const physicalHome = realpathSync(home);
  if (physicalHome === parse(physicalHome).root) throw new Error('无法确认用户主目录');

  const destination = join(physicalHome, '.gemini', 'config', 'plugins', 'agy-aether');
  const destinations = [destination];
  validateTarget(destination, physicalHome);
  if (purgeData) {
    // Plain Node 22.13 cannot import the TypeScript resolvePaths module without a flag.
    const defaultData = join(home, '.gemini', 'antigravity', 'sidecar_data', 'agy-aether');
    const dataDir = resolve(env.AGY_AETHER_DATA_DIR || defaultData);
    if (dataDir === defaultData) {
      const target = join(physicalHome, relative(home, defaultData));
      validateTarget(target, physicalHome);
      destinations.push(target);
    } else destinations.push(validateCustomData(dataDir, home, physicalHome));
  }
  if (purgeLauncher) {
    const launcher = join(physicalHome, 'Applications', 'Antigravity (Aether).app');
    validateTarget(launcher, physicalHome);
    destinations.push(launcher);
  }
  // Preflight every requested destination so an unsafe optional path leaves the plugin intact.
  for (const target of destinations) rmSync(target, { recursive: true, force: true });
}

function main(args) {
  const flags = new Set(args);
  const unknown = args.find((arg) => !['--purge-data', '--purge-launcher', '--help'].includes(arg));
  if (unknown !== undefined) {
    error(`未知参数：${unknown}\n${usage}`);
    return 2;
  }
  if (flags.has('--help')) {
    log(usage);
    return 0;
  }
  const purgeData = flags.has('--purge-data');
  try {
    uninstall({ purgeData, purgeLauncher: flags.has('--purge-launcher') });
    log(`Agy Aether 卸载完成。${purgeData ? '' : '已保留个人数据。'}请重启 Antigravity。`);
    return 0;
  } catch (cause) {
    error(`卸载失败：${cause.message}`);
    return 1;
  }
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === import.meta.filename
)
  process.exitCode = main(process.argv.slice(2));
