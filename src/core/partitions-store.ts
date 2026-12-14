import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isRecord } from '../shared/protocol.ts';
import {
  EMPTY_PARTITIONS,
  isSafePartitionKey,
  MAX_PRISM_JSON_BYTES,
  type PrismMigrationResult,
  type PrismMigrationStatus,
  type ProjectPartition,
  type ProjectPartitionsState,
} from '../shared/telemetry.ts';
import { atomicWrite, hasCode, watchFile } from './atomic-fs.ts';

function readJson(
  path: string,
): { status: 'ready'; value: unknown } | { status: 'missing' | 'invalid' | 'unreadable' } {
  try {
    const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(file);
      if (!stat.isFile()) return { status: 'unreadable' };
      if (stat.size > MAX_PRISM_JSON_BYTES) return { status: 'invalid' };
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const count = readSync(file, bytes, offset, bytes.length - offset, offset);
        if (!count) return { status: 'invalid' };
        offset += count;
      }
      const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { status: 'ready', value: JSON.parse(json) };
    } catch (error) {
      return {
        status:
          error instanceof SyntaxError || error instanceof TypeError ? 'invalid' : 'unreadable',
      };
    } finally {
      closeSync(file);
    }
  } catch (error) {
    return {
      status: hasCode(error, 'ENOENT') || hasCode(error, 'ENOTDIR') ? 'missing' : 'unreadable',
    };
  }
}

function partitionName(value: unknown) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length <= 128 && isSafePartitionKey(name) ? name : null;
}

function sanitize(raw: unknown, prism = false): ProjectPartitionsState {
  if (!isRecord(raw)) return structuredClone(EMPTY_PARTITIONS);
  const partitions = new Map<string, ProjectPartition>();
  const aliases = new Map<string, string>();
  const inlineProjects = new Map<string, string>();
  const source = raw.partitions;
  if (Array.isArray(source) || (prism && isRecord(source))) {
    for (const [key, entry] of Object.entries(source)) {
      if (!isSafePartitionKey(key)) continue;
      const details = isRecord(entry) ? entry : {};
      const name = partitionName(details.name ?? (prism ? (details.label ?? entry) : undefined));
      const id = details.id ?? (prism ? (Array.isArray(source) ? name : key) : undefined);
      if (name && isSafePartitionKey(id) && !partitions.has(id)) {
        partitions.set(id, {
          id,
          name,
          collapsed: details.collapsed === true || (prism && details.expanded === false),
        });
        if (prism) {
          aliases.set(name, id);
          if (!Array.isArray(source)) aliases.set(key, id);
          if (Array.isArray(details.projects)) {
            for (const project of details.projects) {
              const key = isRecord(project)
                ? (project.projectId ?? project.id ?? project.projectPath ?? project.path)
                : project;
              if (isSafePartitionKey(key) && !inlineProjects.has(key)) inlineProjects.set(key, id);
            }
          }
        }
      }
    }
  }

  if (isRecord(raw.projectToPartition)) {
    for (const [project, id] of Object.entries(raw.projectToPartition)) {
      if (!isSafePartitionKey(project) || !isSafePartitionKey(id)) continue;
      const target = partitions.has(id) ? id : aliases.get(id);
      if (target) inlineProjects.set(project, target);
    }
  }
  const rawExpanded = raw.expandedProjects;
  const expanded = Array.isArray(rawExpanded)
    ? rawExpanded
    : prism && isRecord(rawExpanded)
      ? Object.keys(rawExpanded).filter((key) => rawExpanded[key] === true)
      : [];
  return {
    partitions: [...partitions.values()],
    projectToPartition: Object.fromEntries(inlineProjects),
    expandedProjects: [...new Set(expanded.filter(isSafePartitionKey))],
  };
}

const prismWrappers = ['projectPartitions', 'sidebar', 'partitionState', 'data', 'state'];

function ownValue(value: Record<string, unknown>, keys: string[], fallback?: unknown) {
  const key = keys.find((key) => Object.hasOwn(value, key));
  return key === undefined ? fallback : value[key];
}

function parsePrism(value: unknown): ProjectPartitionsState | null {
  if (!isRecord(value)) return null;
  const pending: { value: Record<string, unknown>; assignments?: unknown; expanded?: unknown }[] = [
    { value },
  ];
  for (let index = 0; index < pending.length; index++) {
    const candidate = pending[index];
    if (!candidate) continue;
    const entry = candidate.value;
    const assignments = ownValue(
      entry,
      ['projectToPartition', 'assignments', 'projectMap', 'projectGroups'],
      candidate.assignments,
    );
    const expanded = ownValue(entry, ['expandedProjects', 'expanded'], candidate.expanded);
    const nestedGroups = ownValue(entry, ['projectPartitions']);
    const partitions = ownValue(
      entry,
      ['partitions', 'groups', 'folders'],
      Array.isArray(nestedGroups) ? nestedGroups : undefined,
    );
    if (partitions !== undefined) {
      if (
        (!Array.isArray(partitions) && !isRecord(partitions)) ||
        (assignments !== undefined && !isRecord(assignments)) ||
        (expanded !== undefined && !Array.isArray(expanded) && !isRecord(expanded))
      )
        return null;
      const state = sanitize(
        { partitions, projectToPartition: assignments, expandedProjects: expanded },
        true,
      );
      return state.partitions.length || !Object.keys(partitions).length ? state : null;
    }
    for (const key of prismWrappers) {
      const nested = Object.hasOwn(entry, key) ? entry[key] : undefined;
      if (isRecord(nested)) pending.push({ value: nested, assignments, expanded });
    }
  }
  return null;
}

function discoverPrism(
  paths: readonly string[],
):
  | { status: 'available'; state: ProjectPartitionsState; sourcePath: string }
  | { status: 'invalid' | 'unreadable'; sourcePath: string }
  | { status: 'missing'; sourcePath: null } {
  for (const sourcePath of paths) {
    const file = readJson(sourcePath);
    if (file.status === 'missing') continue;
    if (file.status !== 'ready') return { status: file.status, sourcePath };
    const state = parsePrism(file.value);
    return state ? { status: 'available', state, sourcePath } : { status: 'invalid', sourcePath };
  }
  return { status: 'missing', sourcePath: null };
}

function serialize(state: ProjectPartitionsState) {
  return JSON.stringify(state, null, 2) + '\n';
}

export function createPartitionsStore({
  path,
  prismPath,
}: {
  path: string;
  prismPath: string | readonly string[];
}) {
  const prismPaths = typeof prismPath === 'string' ? [prismPath] : [...prismPath];
  const listeners = new Set<(value: ProjectPartitionsState) => void>();
  let current = structuredClone(EMPTY_PARTITIONS);

  function load() {
    const file = readJson(path);
    if (file.status === 'missing') return structuredClone(EMPTY_PARTITIONS);
    if (file.status !== 'ready' || !isRecord(file.value) || !Array.isArray(file.value.partitions))
      throw new Error('Invalid project partitions file');
    return sanitize(file.value);
  }

  try {
    current = load();
  } catch {
    // The watcher and any explicit edits remain available after a corrupt file.
  }

  function update(next: ProjectPartitionsState) {
    if (serialize(next) !== serialize(current)) {
      current = next;
      for (const listener of listeners) listener(structuredClone(current));
    }
    return structuredClone(current);
  }

  function sourceIsDestination(source: string) {
    if (resolve(path) === resolve(source)) return true;
    try {
      if (
        join(realpathSync(dirname(path)), basename(path)) ===
        join(realpathSync(dirname(source)), basename(source))
      )
        return true;
    } catch (error) {
      if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTDIR')) throw error;
    }
    try {
      return realpathSync(path) === realpathSync(source);
    } catch (error) {
      if (hasCode(error, 'ENOENT') || hasCode(error, 'ENOTDIR') || hasCode(error, 'ELOOP'))
        return false;
      throw error;
    }
  }

  function save(raw: unknown) {
    if (prismPaths.some(sourceIsDestination))
      throw new Error('Project partitions file overlaps Prism source');
    const next = sanitize(raw);
    const json = serialize(next);
    if (Buffer.byteLength(json) > MAX_PRISM_JSON_BYTES)
      throw new Error('Project partitions file too large');
    atomicWrite(path, json);
    return update(next);
  }

  function mergeFromPrism(source: ProjectPartitionsState | null): PrismMigrationResult {
    const base = load();
    if (!source) return { state: update(base), importedPartitions: 0, importedProjects: 0 };
    const byId = new Map(base.partitions.map((partition) => [partition.id, partition]));
    const byName = new Map(base.partitions.map((partition) => [partition.name, partition.id]));
    const aliases = new Map<string, string>();
    let importedPartitions = 0;
    let importedProjects = 0;

    for (const partition of source.partitions) {
      const existing = byName.get(partition.name);
      if (existing) {
        aliases.set(partition.id, existing);
        continue;
      }
      let id = partition.id;
      let suffix = 0;
      while (byId.has(id)) id = `${partition.id.slice(0, 4000)}-prism-${++suffix}`;
      byId.set(id, { ...partition, id });
      byName.set(partition.name, id);
      aliases.set(partition.id, id);
      importedPartitions++;
    }
    const assignments = new Map(Object.entries(base.projectToPartition));
    for (const [project, sourcePartition] of Object.entries(source.projectToPartition)) {
      const target = aliases.get(sourcePartition);
      if (target && !assignments.has(project)) {
        assignments.set(project, target);
        importedProjects++;
      }
    }
    const next: ProjectPartitionsState = {
      partitions: [...byId.values()],
      projectToPartition: Object.fromEntries(assignments),
      expandedProjects: [...new Set([...base.expandedProjects, ...source.expandedProjects])],
    };
    const state = serialize(next) === serialize(base) ? update(base) : save(next);
    return { state, importedPartitions, importedProjects };
  }

  return {
    get: () => structuredClone(current),
    save,
    watch(onChange: (value: ProjectPartitionsState) => void, onError = (_error: unknown) => {}) {
      listeners.add(onChange);
      const stop = watchFile(path, () => update(load()), onError);
      return () => {
        listeners.delete(onChange);
        stop();
      };
    },
    getPrismMigrationStatus(): PrismMigrationStatus {
      const source = discoverPrism(prismPaths);
      return {
        status: source.status,
        sourcePath: source.sourcePath,
        partitionCount: source.status === 'available' ? source.state.partitions.length : 0,
        projectCount:
          source.status === 'available' ? Object.keys(source.state.projectToPartition).length : 0,
      };
    },
    migrateFromPrism(): PrismMigrationResult {
      const source = discoverPrism(prismPaths);
      return mergeFromPrism(source.status === 'available' ? source.state : null);
    },
    importPrismJson(content: string): PrismMigrationResult {
      if (Buffer.byteLength(content) > MAX_PRISM_JSON_BYTES)
        throw new Error('Prism JSON file too large');
      const value: unknown = JSON.parse(content.replace(/^\uFEFF/, ''));
      const state = parsePrism(value);
      if (!state) throw new Error('Invalid Prism partitions JSON');
      return mergeFromPrism(state);
    },
  };
}
