import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { createPartitionsStore } from '../src/core/partitions-store.ts';
import { resolvePaths } from '../src/core/paths.ts';
import { EMPTY_PARTITIONS, type ProjectPartitionsState } from '../src/shared/telemetry.ts';
import { settleWatch, tempDir, until } from './helpers.ts';

function storeIn(dir: string) {
  const path = join(dir, 'project-partitions.json');
  return { path, store: createPartitionsStore({ path }) };
}

const existing: ProjectPartitionsState = {
  partitions: [{ id: 'p1', name: 'Local', collapsed: true }],
  projectToPartition: { '/local/project': 'p1' },
  expandedProjects: ['/local/project'],
};

test('M2 paths derive safe defaults from the data directory and allow explicit input overrides', (t) => {
  const home = tempDir(t);
  const data = join(home, 'data');
  const defaults = resolvePaths({ AGY_AETHER_DATA_DIR: data }, home);
  assert.equal(defaults.partitions, join(data, 'project-partitions.json'));
  assert.equal(defaults.quotaCache, join(data, 'quota-cache.json'));
  assert.equal(defaults.brainDir, join(home, '.gemini', 'antigravity', 'brain'));
  const brain = join(home, 'test-brain');
  const overridden = resolvePaths({ AGY_AETHER_BRAIN_DIR: brain }, home);
  assert.equal(overridden.brainDir, brain);
  assert.equal(
    overridden.partitions,
    join(home, '.gemini', 'antigravity', 'sidecar_data', 'agy-aether', 'project-partitions.json'),
  );
});

test('partitions saves sanitized JSON atomically and does not expose mutable store state', (t) => {
  const dir = tempDir(t);
  const { path, store } = storeIn(dir);
  assert.deepEqual(store.get(), EMPTY_PARTITIONS);
  const raw: unknown = JSON.parse(`{
    "partitions": [
      {"id":"safe","name":" Triminfo ","collapsed":true},
      {"id":"safe","name":"Duplicate"},
      {"id":"constructor","name":"Bad"},
      {"id":"bad","name":" "}
    ],
    "projectToPartition": {
      "__proto__":"safe",
      "constructor":"safe",
      "prototype":"safe",
      "dangling":"absent",
      "unsafe":"__proto__",
      "/开发/项目":"safe",
      "path":"safe"
    },
    "expandedProjects": ["path","path","constructor","/未分区项目"]
  }`);
  const value = store.save(raw);
  const expected = {
    partitions: [{ id: 'safe', name: 'Triminfo', collapsed: true }],
    projectToPartition: { '/开发/项目': 'safe', path: 'safe' },
    expandedProjects: ['path', '/未分区项目'],
  };
  assert.deepEqual(value, expected);
  value.partitions[0]!.name = 'edited in memory';
  assert.deepEqual(store.get(), expected);
  assert.equal(readFileSync(path, 'utf8'), JSON.stringify(expected, null, 2) + '\n');
  assert.deepEqual(readdirSync(dir), ['project-partitions.json']);
  assert.deepEqual(createPartitionsStore({ path }).get(), expected);
});

test('partitions watches atomic replacement, debounces and preserves current state on corrupt data', async (t) => {
  const { path, store } = storeIn(tempDir(t));
  const states: ProjectPartitionsState[] = [];
  const errors: unknown[] = [];
  const stop = store.watch(
    (state) => states.push(state),
    (error) => errors.push(error),
  );
  t.after(stop);
  store.save(existing);
  await settleWatch(200);
  assert.deepEqual(states, [existing]);

  atomicWrite(path, JSON.stringify({ ...existing, expandedProjects: ['first'] }));
  atomicWrite(path, JSON.stringify({ ...existing, expandedProjects: ['latest'] }));
  await until(() => states.length === 2);
  assert.deepEqual(states[1]?.expandedProjects, ['latest']);

  atomicWrite(path, '{');
  await until(() => errors.length === 1);
  assert.deepEqual(store.get().expandedProjects, ['latest']);

  stop();
  atomicWrite(path, JSON.stringify(EMPTY_PARTITIONS));
  await settleWatch(200);
  assert.equal(states.length, 2);
});
