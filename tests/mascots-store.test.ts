import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createMascotsStore } from '../src/core/mascots-store.ts';
import {
  isMascotPacksSnapshot,
  MAX_MASCOT_PACK_BYTES,
  type MascotPacksSnapshot,
} from '../src/shared/mascot-pack.ts';
import { settleWatch, tempDir, until } from './helpers.ts';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ZkAAAAASUVORK5CYII=',
  'base64',
);
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const webp = Buffer.from(
  'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==',
  'base64',
);

const sheet = {
  kind: 'spritesheet',
  name: '像素猫',
  image: 'art/sheet.PNG',
  frameWidth: 1,
  frameHeight: 1,
  states: { idle: { row: 0, frames: 1 } },
};
const animated = {
  kind: 'gif',
  name: '水母',
  states: { idle: 'idle.gif', walk: 'walk.webp', typing: 'walk.webp', resting: 'idle.gif' },
};

function pack(dir: string, name: string, manifest: unknown, assets: Record<string, Buffer> = {}) {
  const folder = join(dir, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest));
  for (const [path, bytes] of Object.entries(assets)) {
    const segments = path.split('/');
    segments.pop();
    mkdirSync(join(folder, ...segments), { recursive: true });
    writeFileSync(join(folder, path), bytes);
  }
  return folder;
}

test('loads PNG sheets and GIF/WebP states as typed data URLs', (t) => {
  const dir = join(tempDir(t), 'mascots');
  const store = createMascotsStore(dir);
  assert.deepEqual(store.get(), { dir, packs: [], errors: [] });
  pack(dir, 'cat', sheet, { [sheet.image]: png });
  pack(dir, 'jellyfish', animated, { 'idle.gif': gif, 'walk.webp': webp });
  const snapshot = store.get();
  assert.ok(isMascotPacksSnapshot(snapshot));
  assert.deepEqual(snapshot, {
    dir,
    packs: [
      {
        id: 'cat',
        manifest: sheet,
        assets: { [sheet.image]: `data:image/png;base64,${png.toString('base64')}` },
      },
      {
        id: 'jellyfish',
        manifest: animated,
        assets: {
          'idle.gif': `data:image/gif;base64,${gif.toString('base64')}`,
          'walk.webp': `data:image/webp;base64,${webp.toString('base64')}`,
        },
      },
    ],
    errors: [],
  });
});

test('enforces an aggregate 2 MiB package budget including the manifest', (t) => {
  const dir = tempDir(t);
  const exactManifest = {
    kind: 'gif',
    name: 'Exact',
    states: { idle: 'same.gif', thinking: 'same.gif' },
  };
  const exact = Buffer.alloc(
    MAX_MASCOT_PACK_BYTES - Buffer.byteLength(JSON.stringify(exactManifest)),
  );
  gif.copy(exact);
  pack(dir, 'exact', exactManifest, { 'same.gif': exact });
  const large = Buffer.alloc(MAX_MASCOT_PACK_BYTES / 2);
  gif.copy(large);
  pack(
    dir,
    'oversized',
    {
      ...exactManifest,
      states: { idle: 'one.gif', thinking: 'two.gif' },
    },
    { 'one.gif': large, 'two.gif': large },
  );
  const { packs, errors } = createMascotsStore(dir).get();
  assert.deepEqual(
    packs.map(({ id }) => id),
    ['exact'],
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /oversized.*2 MiB/);
});

test('rejects invalid manifests, paths, image headers and symlinks without dropping valid packs', (t) => {
  const home = tempDir(t);
  const dir = join(home, 'mascots');
  const good = pack(dir, 'good', sheet, { [sheet.image]: png });
  const invalid = pack(dir, 'invalid', null);
  writeFileSync(join(invalid, 'manifest.json'), '{');
  pack(dir, 'wrong-id', { ...sheet, id: 'other' }, { [sheet.image]: png });
  pack(dir, 'traversal', { ...sheet, image: '../good/art/sheet.PNG' });
  pack(dir, 'extension', { ...sheet, image: 'sheet.svg' }, { 'sheet.svg': png });
  pack(dir, 'magic', sheet, { [sheet.image]: gif });
  const linkedFile = pack(dir, 'linked-file', { ...sheet, image: 'linked.png' });
  symlinkSync(join(good, sheet.image), join(linkedFile, 'linked.png'), 'file');
  const linkedManifest = pack(dir, 'linked-manifest', sheet);
  renameSync(join(linkedManifest, 'manifest.json'), join(linkedManifest, 'previous.json'));
  symlinkSync(join(good, 'manifest.json'), join(linkedManifest, 'manifest.json'), 'file');
  symlinkSync(good, join(dir, 'linked-pack'), 'dir');
  const linkedNested = pack(dir, 'linked-nested', sheet);
  symlinkSync(join(good, 'art'), join(linkedNested, 'art'), 'dir');
  const store = createMascotsStore(dir);
  const { packs, errors } = store.get();
  assert.deepEqual(
    packs.map(({ id }) => id),
    ['good'],
  );
  assert.deepEqual(
    errors.map((item) => item.split('：')[0]),
    [
      'extension',
      'invalid',
      'linked-file',
      'linked-manifest',
      'linked-nested',
      'linked-pack',
      'magic',
      'traversal',
      'wrong-id',
    ],
  );
  const rootLink = join(home, 'linked-root');
  symlinkSync(dir, rootLink, 'dir');
  const linkedSnapshot = createMascotsStore(rootLink).get();
  assert.equal(linkedSnapshot.packs.length, 0);
  assert.equal(linkedSnapshot.errors.length, 1);
});

test('publishes new, edited, deleted and replaced packages and releases its watches on close', async (t) => {
  const home = tempDir(t);
  const dir = join(home, 'mascots');
  const store = createMascotsStore(dir);
  const events: MascotPacksSnapshot[] = [];
  const stop = store.watch((snapshot) => events.push(snapshot));
  t.after(() => store.close());
  const cat = pack(dir, 'cat', sheet, { [sheet.image]: png });
  await until(() => events.at(-1)?.packs[0]?.id === 'cat');
  const beforeEdit = events.length;
  writeFileSync(join(cat, 'manifest.json'), '{');
  await settleWatch(120);
  assert.equal(events.length, beforeEdit);
  writeFileSync(join(cat, 'manifest.json'), JSON.stringify({ ...sheet, name: '小猫' }));
  await until(() => events.at(-1)?.packs[0]?.manifest.name === '小猫');
  writeFileSync(join(cat, sheet.image), Buffer.concat([png, Buffer.from([1])]));
  await until(
    () =>
      events.at(-1)?.packs[0]?.assets[sheet.image] !==
      `data:image/png;base64,${png.toString('base64')}`,
  );
  renameSync(cat, join(home, 'moved'));
  await until(() => events.at(-1)?.packs.length === 0);
  renameSync(dir, join(home, 'old-root'));
  pack(dir, 'fish', animated, { 'idle.gif': gif, 'walk.webp': webp });
  await until(() => events.at(-1)?.packs[0]?.id === 'fish');

  const last = events.length;
  pack(dir, 'late', sheet, { [sheet.image]: png });
  store.close();
  stop();
  await settleWatch(1100);
  assert.equal(events.length, last);
});
