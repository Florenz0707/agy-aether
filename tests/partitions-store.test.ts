import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { createPartitionsStore } from '../src/core/partitions-store.ts';
import { resolvePaths } from '../src/core/paths.ts';
import {
  EMPTY_PARTITIONS,
  MAX_PRISM_JSON_BYTES,
  type ProjectPartitionsState,
} from '../src/shared/telemetry.ts';
import { settleWatch, tempDir, until } from './helpers.ts';

function storeIn(dir: string) {
  const path = join(dir, 'project-partitions.json');
  const prismPath = join(dir, 'prism-partitions.json');
  return { path, prismPath, store: createPartitionsStore({ path, prismPath }) };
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
  assert.equal(
    defaults.prismPartitions,
    join(home, '.gemini', 'config', 'plugins', 'obsidian-prism', 'project-partitions.json'),
  );
  assert.deepEqual(defaults.prismPartitionsCandidates, [
    defaults.prismPartitions,
    join(home, '.gemini', 'config', 'obsidian-prism-sidebar.json'),
    join(
      home,
      '.gemini',
      'antigravity',
      'sidecar_data',
      'obsidian-prism',
      'project-partitions.json',
    ),
  ]);
  const brain = join(home, 'test-brain');
  const prism = join(home, 'test-prism.json');
  const overridden = resolvePaths(
    { AGY_AETHER_BRAIN_DIR: brain, AGY_AETHER_PRISM_PARTITIONS_FILE: prism },
    home,
  );
  assert.equal(overridden.brainDir, brain);
  assert.equal(overridden.prismPartitions, prism);
  assert.deepEqual(overridden.prismPartitionsCandidates, [prism]);
});

test('partitions saves sanitized JSON atomically and does not expose mutable store state', (t) => {
  const dir = tempDir(t);
  const { path, prismPath, store } = storeIn(dir);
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
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), expected);
  assert.deepEqual(readdirSync(dir), ['project-partitions.json']);
  assert.deepEqual(createPartitionsStore({ path, prismPath }).get(), expected);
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

test('Prism inspection and migration merge local and existing groups without touching the source', (t) => {
  const { prismPath, store } = storeIn(tempDir(t));
  store.save(existing);
  const source = JSON.stringify({
    partitions: [
      { id: 'p1', name: 'triminfo', expanded: false },
      { id: 'remote-local', name: 'Local', collapsed: false },
      'personal',
    ],
    projectToPartition: {
      '/local/project': 'p1',
      '/source/project': 'p1',
      '/source/other': 'remote-local',
      '/source/personal': 'personal',
      dangling: 'missing',
    },
    expandedProjects: { '/source/project': true, '/ignored': false },
  });
  writeFileSync(prismPath, source);
  assert.deepEqual(store.getPrismMigrationStatus(), {
    status: 'available',
    sourcePath: prismPath,
    partitionCount: 3,
    projectCount: 4,
  });
  const result = store.migrateFromPrism();
  assert.equal(result.importedPartitions, 2);
  assert.equal(result.importedProjects, 3);
  assert.deepEqual(result.state, {
    partitions: [
      existing.partitions[0],
      { id: 'p1-prism-1', name: 'triminfo', collapsed: true },
      { id: 'personal', name: 'personal', collapsed: false },
    ],
    projectToPartition: {
      '/local/project': 'p1',
      '/source/project': 'p1-prism-1',
      '/source/other': 'p1',
      '/source/personal': 'personal',
    },
    expandedProjects: ['/local/project', '/source/project'],
  });
  assert.deepEqual(store.migrateFromPrism(), {
    state: result.state,
    importedPartitions: 0,
    importedProjects: 0,
  });
  assert.equal(readFileSync(prismPath, 'utf8'), source);
});

test('Prism reports missing, corrupt and symlinked sources without changing local data', (t) => {
  const root = tempDir(t);
  const { path, prismPath, store } = storeIn(root);
  writeFileSync(join(root, 'valid.json'), JSON.stringify(existing));
  assert.deepEqual(store.getPrismMigrationStatus(), {
    status: 'missing',
    sourcePath: null,
    partitionCount: 0,
    projectCount: 0,
  });
  assert.deepEqual(store.migrateFromPrism(), {
    state: EMPTY_PARTITIONS,
    importedPartitions: 0,
    importedProjects: 0,
  });
  assert.equal(existsSync(path), false);

  symlinkSync(join(root, 'valid.json'), prismPath);
  assert.equal(store.getPrismMigrationStatus().status, 'unreadable');
  assert.equal(store.getPrismMigrationStatus().sourcePath, prismPath);
  assert.deepEqual(store.migrateFromPrism().state, EMPTY_PARTITIONS);
  assert.equal(existsSync(path), false);

  const corruptPath = join(root, 'corrupt.json');
  writeFileSync(corruptPath, '{"partitions":[{}]}');
  const corrupt = createPartitionsStore({ path, prismPath: corruptPath });
  assert.equal(corrupt.getPrismMigrationStatus().status, 'invalid');
});

test('partitions rejects any destination alias to the Prism source even when it is missing', (t) => {
  const root = tempDir(t);
  const sourceDir = join(root, 'prism');
  const alias = join(root, 'alias');
  mkdirSync(sourceDir);
  symlinkSync(sourceDir, alias, 'dir');
  const prismPath = join(sourceDir, 'project-partitions.json');
  const store = createPartitionsStore({
    path: join(alias, 'project-partitions.json'),
    prismPath: [join(root, 'other.json'), prismPath],
  });
  assert.throws(() => store.save(existing), /overlaps Prism source/);
  assert.equal(existsSync(prismPath), false);
  const source = JSON.stringify(existing);
  writeFileSync(prismPath, source);
  assert.throws(() => store.save(EMPTY_PARTITIONS), /overlaps Prism source/);
  assert.equal(readFileSync(prismPath, 'utf8'), source);
});

test('Prism discovery skips missing candidates and reports the first existing source', (t) => {
  const paths = resolvePaths({}, tempDir(t));
  const fallback = join(paths.pluginDir, '..', '..', 'obsidian-prism-sidebar.json');
  const last = paths.prismPartitionsCandidates.at(-1);
  assert.ok(last);
  atomicWrite(last, JSON.stringify(existing));
  const store = createPartitionsStore({
    path: paths.partitions,
    prismPath: paths.prismPartitionsCandidates,
  });
  assert.equal(store.getPrismMigrationStatus().sourcePath, last);
  atomicWrite(fallback, JSON.stringify({ sidebar: { groups: ['retained'] } }));
  assert.deepEqual(store.getPrismMigrationStatus(), {
    status: 'available',
    sourcePath: fallback,
    partitionCount: 1,
    projectCount: 0,
  });
  assert.deepEqual(store.migrateFromPrism().state.partitions, [
    { id: 'retained', name: 'retained', collapsed: false },
  ]);
  atomicWrite(paths.prismPartitions, '{');
  assert.deepEqual(store.getPrismMigrationStatus(), {
    status: 'invalid',
    sourcePath: paths.prismPartitions,
    partitionCount: 0,
    projectCount: 0,
  });
});

test('Prism JSON import shares safe nested alias parsing with migration and remains idempotent', (t) => {
  const { prismPath, store } = storeIn(tempDir(t));
  store.save(existing);
  const content = `{
    "sidebar": { "partitionState": { "data": {
      "state": { "projectPartitions": {
        "folders": {
          "workspace": {"id":"source-id","name":"Workspace","expanded":false,"projects":["inline","explicit","__proto__",{"projectId":"object"}]},
          "local": "Local",
          "__proto__": {"name":"unsafe","projects":["bad"]}
        },
        "projectGroups":{"explicit":"local","mapped":"workspace","/local/project":"workspace","constructor":"workspace"}
      } },
      "expanded":{"inline":true,"object":true,"constructor":true,"ignored":false}
    } } }
  }`;
  writeFileSync(prismPath, content);
  assert.equal(store.getPrismMigrationStatus().projectCount, 5);
  const imported = store.importPrismJson(`\uFEFF${content}`);
  assert.deepEqual(imported, {
    state: {
      partitions: [existing.partitions[0], { id: 'source-id', name: 'Workspace', collapsed: true }],
      projectToPartition: {
        '/local/project': 'p1',
        inline: 'source-id',
        explicit: 'p1',
        object: 'source-id',
        mapped: 'source-id',
      },
      expandedProjects: ['/local/project', 'inline', 'object'],
    },
    importedPartitions: 1,
    importedProjects: 4,
  });
  const noChanges = { state: imported.state, importedPartitions: 0, importedProjects: 0 };
  assert.deepEqual(store.importPrismJson(content), noChanges);
  assert.deepEqual(store.migrateFromPrism(), noChanges);
  assert.throws(() => store.importPrismJson('{'));
  assert.throws(() => store.importPrismJson('{"folders":[]}INVALID'));
  assert.throws(() => store.importPrismJson('{"unrelated":true}'), /Invalid Prism/);
  assert.throws(() => store.importPrismJson('界'.repeat(MAX_PRISM_JSON_BYTES)), /too large/);
  assert.deepEqual(store.get(), imported.state);
  assert.equal(readFileSync(prismPath, 'utf8'), content);
});
