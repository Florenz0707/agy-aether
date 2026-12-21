import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  watch as watchDirectory,
  type BigIntStats,
  type FSWatcher,
} from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import {
  isSafeMascotAssetPath,
  isSafeMascotPackId,
  MAX_MASCOT_PACK_BYTES,
  validateMascotManifest,
  type MascotPacksSnapshot,
} from '../shared/mascot-pack.ts';

const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function imageType(path: string, bytes: Buffer) {
  switch (extname(path).toLowerCase()) {
    case '.png':
      if (bytes.subarray(0, 8).equals(pngHeader)) return 'png';
      break;
    case '.gif':
      if (/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'gif';
      break;
    case '.webp':
      if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
        return 'webp';
      break;
  }
  throw new Error(`图片格式与扩展名不匹配（${path}）`);
}

function identity(stat: BigIntStats) {
  return `${stat.dev}:${stat.ino}`;
}

function signature(stat: BigIntStats | undefined) {
  if (stat) return `${identity(stat)}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function scanPacks(dir: string) {
  const snapshot: MascotPacksSnapshot = { dir, packs: [], errors: [] };
  const entries = new Map<string, string | undefined>();
  const directories = new Map<string, string>();

  function inspect(path: string) {
    entries.set(path, undefined);
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    entries.set(path, signature(stat));
    return stat;
  }

  function recordDirectory(path: string, stat: BigIntStats | undefined) {
    if (!stat?.isDirectory()) throw new Error('精灵包路径须为真实目录');
    directories.set(path, identity(stat));
  }

  function verifyParents(parents: string[]) {
    for (const parent of parents) {
      const stat = lstatSync(parent, { bigint: true });
      if (!stat.isDirectory() || identity(stat) !== directories.get(parent))
        throw new Error('精灵包目录已被替换');
    }
  }

  function readFile(parents: string[], path: string, budget: number) {
    verifyParents(parents);
    const name = basename(path);
    const expected = inspect(path);
    if (!expected?.isFile()) throw new Error(`文件不存在或并非普通文件（${name}）`);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd, { bigint: true });
      verifyParents(parents);
      if (!stat.isFile() || signature(stat) !== signature(expected))
        throw new Error(`文件正在保存（${name}）`);
      if (stat.size > BigInt(budget)) throw new Error('单个精灵包不得超过 2 MiB');
      const bytes = Buffer.alloc(Number(stat.size));
      let offset = 0;
      while (offset < bytes.length) {
        const read = readSync(fd, bytes, offset, bytes.length - offset, null);
        if (read === 0) break;
        offset += read;
      }
      if (offset !== bytes.length || signature(stat) !== signature(fstatSync(fd, { bigint: true })))
        throw new Error(`文件正在保存（${name}）`);
      return bytes;
    } finally {
      closeSync(fd);
    }
  }

  function load(id: string, folder: string) {
    const raw = readFile([dir, folder], join(folder, 'manifest.json'), MAX_MASCOT_PACK_BYTES);
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    } catch {
      throw new Error('manifest.json 不是有效的 UTF-8 JSON');
    }
    const manifest = validateMascotManifest(value);
    if (!manifest || (manifest.id !== undefined && manifest.id !== id))
      throw new Error('manifest.json 格式无效或 ID 与目录名不一致');
    const paths =
      manifest.kind === 'spritesheet' ? [manifest.image] : Object.values(manifest.states);
    let budget = MAX_MASCOT_PACK_BYTES - raw.length;
    const assets: Record<string, string> = {};
    for (const path of new Set(paths)) {
      if (!isSafeMascotAssetPath(path)) throw new Error('图片路径无效');
      const parentDirs = [dir, folder];
      const segments = path.split('/');
      const file = segments.pop();
      if (!file) throw new Error('图片路径无效');
      let current = folder;
      for (const segment of segments) {
        verifyParents(parentDirs);
        current = join(current, segment);
        recordDirectory(current, inspect(current));
        parentDirs.push(current);
      }
      const bytes = readFile(parentDirs, join(current, file), budget);
      const format = imageType(path, bytes);
      if (manifest.kind === 'spritesheet' ? format !== 'png' : format === 'png')
        throw new Error(`精灵包类型与图片格式不匹配（${path}）`);
      assets[path] = `data:image/${format};base64,${bytes.toString('base64')}`;
      budget -= bytes.length;
    }
    snapshot.packs.push({ id, manifest, assets });
  }

  function problem(id: string, error: unknown) {
    snapshot.errors.push(`${id}：${error instanceof Error ? error.message : '无法读取精灵包'}`);
  }

  try {
    const stat = inspect(dir);
    if (!stat) return { snapshot, entries, directories };
    recordDirectory(dir, stat);
    const names = readdirSync(dir).filter(isSafeMascotPackId).sort();
    verifyParents([dir]);
    for (const id of names) {
      const folder = join(dir, id);
      try {
        verifyParents([dir]);
        const child = inspect(folder);
        if (child?.isFile()) continue;
        recordDirectory(folder, child);
        load(id, folder);
      } catch (error) {
        problem(id, error);
      }
    }
  } catch (error) {
    problem('mascots', error);
  }

  return { snapshot, entries, directories };
}

function sameSnapshot(previous: MascotPacksSnapshot, next: MascotPacksSnapshot) {
  return JSON.stringify(previous) === JSON.stringify(next);
}

export function createMascotsStore(dir: string) {
  const subscribers = new Set<(snapshot: MascotPacksSnapshot) => void>();
  const watchers = new Map<string, { watcher: FSWatcher; identity: string }>();
  const parentDir = dirname(dir);
  let timer: NodeJS.Timeout | undefined;
  let interval: NodeJS.Timeout | undefined;
  let current: ReturnType<typeof scanPacks> | undefined;
  let published: MascotPacksSnapshot | undefined;
  let closed = false;

  function reconcile() {
    const wanted = new Map(current?.directories);
    try {
      const stat = lstatSync(parentDir, { bigint: true });
      if (stat.isDirectory()) wanted.set(parentDir, identity(stat));
    } catch {
      // A later poll can resume watching once the directory exists.
    }
    for (const [path, entry] of watchers) {
      if (wanted.get(path) === entry.identity) continue;
      entry.watcher.close();
      watchers.delete(path);
    }
    for (const [path, expected] of wanted) {
      if (watchers.has(path)) continue;
      try {
        const stat = lstatSync(path, { bigint: true });
        if (!stat.isDirectory() || identity(stat) !== expected) continue;
        const watcher = watchDirectory(path, (_, file) => {
          if (path !== parentDir || !file || file === basename(dir)) schedule();
        });
        watcher.on('error', () => {
          if (watchers.get(path)?.watcher !== watcher) return;
          watcher.close();
          watchers.delete(path);
        });
        watchers.set(path, { watcher, identity: expected });
      } catch {
        // Signature polling stays active when native watchers are unavailable.
      }
    }
  }

  function refresh(attempt = 0) {
    if (!interval) return;
    current = scanPacks(dir);
    reconcile();
    const { snapshot } = current;
    if (snapshot.errors.length && attempt < 2) {
      timer = setTimeout(refresh, 60, attempt + 1);
      return;
    }
    timer = undefined;
    if (published && sameSnapshot(published, snapshot)) return;
    published = snapshot;
    for (const subscriber of subscribers) subscriber(snapshot);
  }

  function schedule() {
    if (!interval) return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 90);
  }

  function poll() {
    if (!current) return;
    for (const [path, expected] of current.entries) {
      try {
        if (signature(lstatSync(path, { bigint: true, throwIfNoEntry: false })) === expected)
          continue;
      } catch {
        if (expected === undefined) continue;
      }
      if (!timer) schedule();
      return;
    }
    reconcile();
  }

  function stop() {
    clearTimeout(timer);
    clearInterval(interval);
    timer = undefined;
    interval = undefined;
    for (const { watcher } of watchers.values()) watcher.close();
    watchers.clear();
    current = undefined;
    published = undefined;
  }

  return {
    get(): MascotPacksSnapshot {
      return scanPacks(dir).snapshot;
    },
    watch(subscriber: (snapshot: MascotPacksSnapshot) => void) {
      if (closed) return () => {};
      subscribers.add(subscriber);
      if (!interval) {
        current = scanPacks(dir);
        published = current.snapshot;
        interval = setInterval(poll, 1000);
        reconcile();
        poll();
      }
      return () => {
        subscribers.delete(subscriber);
        if (!subscribers.size) stop();
      };
    },
    close() {
      closed = true;
      subscribers.clear();
      stop();
    },
  };
}
