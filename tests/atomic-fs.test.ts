import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { acquirePidLock, atomicWrite, watchFile } from '../src/core/atomic-fs.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { fail, settleWatch, tempDir, until } from './helpers.ts';

test('paths respect overrides and use platform data locations', (t) => {
  const home = tempDir(t);
  const port = join(home, 'override');
  assert.equal(
    resolvePaths({ AGY_AETHER_DATA_DIR: home, AGY_AETHER_DEVTOOLS_PORT_FILE: port }, home).portFile,
    port,
  );
  assert.equal(resolvePaths({ AGY_AETHER_DATA_DIR: home }, home).config, join(home, 'config.json'));
  assert.equal(
    resolvePaths({}, home, 'darwin').portFile,
    join(home, 'Library/Application Support/Antigravity/DevToolsActivePort'),
  );
  assert.equal(
    resolvePaths({ XDG_CONFIG_HOME: home }, home, 'linux').portFile,
    join(home, 'Antigravity/DevToolsActivePort'),
  );
});

test('concurrent atomic replacements leave complete private files and no temp files', async (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'data');
  const source = new URL('../src/core/atomic-fs.ts', import.meta.url).href;
  const data = ['a', 'b', 'c'].map((letter) => letter.repeat(16384));
  await Promise.all(
    data.map(async (value) => {
      const code = `import {atomicWrite} from '${source}'; for(let i=0;i<10;i++) atomicWrite(${JSON.stringify(path)},${JSON.stringify(value)});`;
      const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(code)));
      assert.deepEqual(await once(worker, 'exit'), [0]);
    }),
  );
  assert.ok(data.includes(readFileSync(path, 'utf8')));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ['data']);
  assert.throws(() => atomicWrite(dir, 'invalid'));
});

test('PID lock rejects duplicate, recovers stale pid and only releases its owner', (t) => {
  const path = join(tempDir(t), 'sidecar.pid');
  const release = acquirePidLock(path);
  assert.throws(() => acquirePidLock(path), /already running/);
  writeFileSync(path, '9876');
  release();
  assert.equal(readFileSync(path, 'utf8'), '9876');
  assert.throws(() => acquirePidLock(path, (pid) => pid === 9876));
  const unlock = acquirePidLock(path, () => false);
  unlock();
  unlock();
  acquirePidLock(path)();
});

test('watch survives renames and coalesces bursts', async (t) => {
  const path = join(tempDir(t), 'watched');
  const seen: string[] = [];
  const stop = watchFile(path, () => seen.push(readFileSync(path, 'utf8')), fail);
  t.after(stop);
  await settleWatch();
  atomicWrite(path, 'one');
  atomicWrite(path, 'two');
  await until(() => seen.length > 0);
  atomicWrite(path, 'three');
  await until(() => seen.length > 1);
  assert.deepEqual(seen, ['two', 'three']);
});
