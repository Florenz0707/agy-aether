import { execFile } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, parse } from 'node:path';
import { promisify } from 'node:util';
import {
  isRecord,
  type Asset,
  type AssetAction,
  type Assets,
  type PushEvent,
} from '../shared/protocol.ts';
import { createIfMissing, hasCode, watchFile } from './atomic-fs.ts';

export const MAX_ASSET_BYTES = 512 * 1024;
const templates = {
  customCss: '/* Agy Aether — 在此添加自定义样式，保存后自动生效。 */\n',
  customI18n: '{}\n',
};

function readAsset<T>(path: string, empty: T, decode: (text: string) => T): Asset<T> {
  const asset: Asset<T> = { path, bytes: 0, status: 'unreadable', content: empty };
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return asset;
      asset.bytes = stat.size;
      if (stat.size > MAX_ASSET_BYTES) return { ...asset, status: 'tooLarge' };
      const bytes = Buffer.alloc(stat.size);
      if (readSync(fd, bytes) !== stat.size) return asset;
      try {
        return {
          ...asset,
          status: 'ready',
          content: decode(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        };
      } catch {
        return { ...asset, status: 'invalid' };
      }
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (hasCode(error, 'ENOENT')) asset.status = 'missing';
    return asset;
  }
}

function dictionary(text: string) {
  const value: unknown = JSON.parse(text);
  if (
    !isRecord(value) ||
    Object.entries(value).some(
      ([key, translation]) =>
        ['__proto__', 'prototype', 'constructor'].includes(key) || typeof translation !== 'string',
    )
  ) {
    throw new Error('Invalid dictionary');
  }
  return value as Record<string, string>;
}

export function createAssetsStore(
  dataDir: string,
  options: {
    platform?: NodeJS.Platform;
    run?: (command: string, args: string[]) => Promise<unknown>;
    fontDirs?: string[];
  } = {},
) {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? promisify(execFile);
  const files = {
    dataDir,
    customCss: join(dataDir, 'custom.css'),
    customI18n: join(dataDir, 'custom-i18n.json'),
  };
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const css = () => readAsset(files.customCss, '', (text) => text);
  const i18n = () => readAsset(files.customI18n, {}, dictionary);
  return {
    get(): Assets {
      return { dataDir, customCss: css(), customI18n: i18n() };
    },
    enableCss() {
      createIfMissing(files.customCss, templates.customCss);
    },
    watch(push: (event: PushEvent) => void, onError: (error: unknown) => void) {
      const stopCss = watchFile(
        files.customCss,
        () => push({ event: 'assets:cssUpdated', data: css() }),
        onError,
      );
      const stopI18n = watchFile(
        files.customI18n,
        () => push({ event: 'assets:i18nUpdated', data: i18n() }),
        onError,
      );
      return () => {
        stopCss();
        stopI18n();
      };
    },
    async open({ target, action }: AssetAction) {
      if (platform !== 'darwin') throw new Error('Requires macOS');
      if (target !== 'dataDir') {
        createIfMissing(files[target], templates[target]);
        if ((target === 'customCss' ? css() : i18n()).status === 'unreadable')
          throw new Error('Unsafe file');
      }
      await run('open', action === 'reveal' ? ['-R', files[target]] : [files[target]]);
      return null;
    },
    listFonts() {
      if (platform !== 'darwin') return [];
      const fonts = new Set<string>();
      for (const dir of options.fontDirs ?? [
        '/System/Library/Fonts',
        '/Library/Fonts',
        join(homedir(), 'Library', 'Fonts'),
      ]) {
        try {
          for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
            if (file.isFile() && /\.(ttf|otf|ttc|otc)$/i.test(file.name))
              fonts.add(parse(file.name).name);
          }
        } catch {
          /* Missing or inaccessible font directories are optional. */
        }
      }
      return [...fonts].sort();
    },
  };
}
