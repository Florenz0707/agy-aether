import assert from 'node:assert/strict';
import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createDraftsStore } from '../src/core/drafts-store.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { DRAFT_MAX_BYTES } from '../src/shared/protocol.ts';

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'aether-drafts-'));
  const path = resolvePaths({ AGY_AETHER_DATA_DIR: directory }).drafts;
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let now = 1_800_000_000_000;
  return {
    directory,
    path,
    store: createDraftsStore(path, () => now),
    tick(ms = 1) {
      now += ms;
    },
  };
}

test('atomically replaces a private drafts.json and reads through a fresh store', (t) => {
  const { path, directory, store } = fixture(t);
  assert.equal(path, join(directory, 'drafts.json'));
  const first = store.save('composer:chat', 'initial');
  assert.ok(first);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  chmodSync(path, 0o644);
  assert.deepEqual(store.get('composer:chat'), first);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const original = openSync(path, 'r');
  t.after(() => closeSync(original));
  const next = store.save('composer:chat', 'updated');
  assert.notEqual(statSync(path).ino, fstatSync(original).ino);
  assert.match(readFileSync(original, 'utf8'), /initial/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(directory), ['drafts.json']);
  assert.deepEqual(createDraftsStore(path, () => first.updatedAt).get('composer:chat'), next);
  const withdrawn = store.save('edit:chat:2', 'failed resend', true);
  assert.equal(withdrawn?.reverted, true);
  assert.deepEqual(createDraftsStore(path, () => first.updatedAt).get('edit:chat:2'), withdrawn);
});

test('keeps the 50 most recently updated drafts and refreshes recency on save', (t) => {
  const { store, tick } = fixture(t);
  for (let index = 0; index < 50; index++) {
    store.save(`composer:chat-${index}`, String(index));
    tick();
  }
  store.save('composer:chat-0', 'recent');
  store.save('composer:chat-50', 'latest');
  const drafts = store.list();
  assert.equal(drafts.length, 50);
  assert.deepEqual(
    drafts.slice(0, 2).map(({ key }) => key),
    ['composer:chat-50', 'composer:chat-0'],
  );
  assert.equal(store.get('composer:chat-1'), null);
});

test('purges expired drafts from disk on reads after the seven-day boundary', (t) => {
  const { path, store, tick } = fixture(t);
  store.save('composer:old', 'old');
  tick(7 * 24 * 60 * 60 * 1000);
  assert.ok(store.get('composer:old'));
  store.save('composer:new', 'recent');
  tick();
  assert.equal(store.get('composer:old'), null);
  assert.doesNotMatch(readFileSync(path, 'utf8'), /composer:old/);
  assert.equal(store.list().length, 1);
});

test('enforces UTF-8 size without leaking content and deletes blank drafts', (t) => {
  const { store } = fixture(t);
  const max = '🦀'.repeat(DRAFT_MAX_BYTES / 4);
  assert.equal(store.save('composer:chat', max)?.text, max);
  assert.throws(() => store.save('composer:chat', `private-draft-${max}`), {
    message: 'Draft exceeds the size limit',
  });
  assert.equal(store.get('composer:chat')?.text, max);
  assert.equal(store.save('composer:chat', ' \t\n'), null);
  assert.equal(store.get('composer:chat'), null);
  store.save('composer:chat', 'rewritten');
  assert.equal(store.save('composer:chat', ''), null);
  assert.equal(store.list().length, 0);
});

test('quarantines broken JSON or entries, reads record-form data, filters prefixes and clears', (t) => {
  const { path, directory, store, tick } = fixture(t);
  for (const broken of ['{ secret draft', '{"version":1,"drafts":{"edit:secret:0":{"text":7}}}']) {
    writeFileSync(path, broken);
    assert.deepEqual(store.list(), []);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { version: 1, drafts: [] });
  }
  const quarantined = readdirSync(directory).filter((name) =>
    name.startsWith('drafts.json.corrupt-'),
  );
  assert.equal(quarantined.length, 2);
  for (const name of quarantined) assert.equal(statSync(join(directory, name)).mode & 0o777, 0o600);

  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      drafts: {
        'composer:chat': { text: 'composer draft', updatedAt: 1_800_000_000_000 },
        'edit:chat:1': { text: 'edit draft', updatedAt: 1_800_000_000_000 },
      },
    }),
  );
  tick();
  store.save('edit:chat:2', 'newer draft');
  assert.deepEqual(
    store.list('edit:chat:').map(({ key }) => key),
    ['edit:chat:2', 'edit:chat:1'],
  );
  assert.equal(store.delete('edit:other:2'), false);
  assert.equal(store.delete('edit:chat:2'), true);
  assert.equal(store.clear(), 2);
  assert.equal(store.clear(), 0);
  assert.deepEqual(store.list(), []);
});
