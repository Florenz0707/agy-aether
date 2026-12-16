import assert from 'node:assert/strict';
import { existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createAssetsStore, MAX_ASSET_BYTES } from '../src/core/assets-store.ts';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import type { PushEvent } from '../src/shared/protocol.ts';
import { fail, settleWatch, tempDir, until } from './helpers.ts';

test('CSS template is lazy and preserves user edits up to the byte limit', (t) => {
  const dir = tempDir(t);
  const assets = createAssetsStore(dir);
  const { path } = assets.get().customCss;
  assert.ok(!existsSync(path));
  assets.enableCss();
  assert.match(assets.get().customCss.content, /^\/\*/);
  const css = '字'.repeat(Math.floor(MAX_ASSET_BYTES / 3)) + 'xx';
  atomicWrite(path, css);
  assets.enableCss();
  assert.equal(assets.get().customCss.content, css);
  atomicWrite(path, css + '!');
  assert.deepEqual(assets.get().customCss, {
    path,
    bytes: MAX_ASSET_BYTES + 1,
    status: 'tooLarge',
    content: '',
  });
});

test('rejects bad dictionaries without overwriting them, reloads external edits', async (t) => {
  const assets = createAssetsStore(tempDir(t));
  const { path } = assets.get().customI18n;
  for (const value of ['{', 'null', '[]', '{"a":1}', '{"__proto__":"x"}']) {
    atomicWrite(path, value);
    assert.equal(assets.get().customI18n.status, 'invalid');
    assert.deepEqual(assets.get().customI18n.content, {});
  }
  const events: PushEvent[] = [];
  const stop = assets.watch((e) => events.push(e), fail);
  t.after(stop);
  await settleWatch();
  assets.enableCss();
  atomicWrite(path, '{"Hello":"你好"}');
  await until(
    () =>
      events.some((e) => e.event === 'assets:cssUpdated') &&
      events.some((e) => e.event === 'assets:i18nUpdated'),
  );
  assert.deepEqual(assets.get().customI18n.content, { Hello: '你好' });
});

test('macOS file open/reveal uses fixed argument paths, font fallback deduplicates', async (t) => {
  const dir = tempDir(t);
  const calls: string[][] = [];
  const assets = createAssetsStore(dir, {
    platform: 'darwin',
    fontDirs: [join(dir, 'Fonts'), join(dir, 'missing')],
    run: async (cmd, args) => {
      calls.push([cmd, ...args]);
    },
  });
  for (const file of ['Test.otf', 'more/Test.ttf', 'more/中文.TTC', 'skip.txt'])
    atomicWrite(join(dir, 'Fonts', file), '');
  assert.deepEqual(assets.listFonts(), ['Test', '中文']);
  await assets.open({ target: 'customI18n', action: 'open' });
  await assets.open({ target: 'dataDir', action: 'reveal' });
  assert.deepEqual(calls, [
    ['open', join(dir, 'custom-i18n.json')],
    ['open', '-R', dir],
  ]);
  assert.equal(assets.get().customI18n.status, 'ready');
  const events: PushEvent[] = [];
  t.after(assets.watch((event) => events.push(event), fail));
  symlinkSync(dir, join(dir, 'custom.css'));
  assert.equal(assets.get().customCss.status, 'symlink');
  await assert.rejects(assets.open({ target: 'customCss', action: 'open' }), /Unsafe file/);
  await until(() =>
    events.some((event) => event.event === 'assets:cssUpdated' && event.data.status === 'symlink'),
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(createAssetsStore(dir, { platform: 'linux' }).listFonts(), []);
});

test('asset watches hold transient empty CSS and invalid JSON until the save completes', async (t) => {
  const dir = tempDir(t);
  const css = join(dir, 'custom.css');
  const i18n = join(dir, 'custom-i18n.json');
  atomicWrite(css, 'body {}');
  atomicWrite(i18n, '{}');
  const events: PushEvent[] = [];
  t.after(createAssetsStore(dir).watch((event) => events.push(event), fail));
  writeFileSync(css, '');
  writeFileSync(i18n, '{');
  await settleWatch(165);
  assert.equal(events.length, 0);
  writeFileSync(css, 'body { color: red }');
  writeFileSync(i18n, '{"Hello":"你好"}');
  await until(() => events.length >= 2);
  assert.ok(
    events.every(
      (event) =>
        (event.event === 'assets:cssUpdated' || event.event === 'assets:i18nUpdated') &&
        event.data.status === 'ready' &&
        event.data.bytes > 0,
    ),
  );
});
