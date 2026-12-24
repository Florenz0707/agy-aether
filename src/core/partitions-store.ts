import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { isRecord } from '../shared/protocol.ts';
import {
  EMPTY_PARTITIONS,
  isSafePartitionKey,
  type ProjectPartition,
  type ProjectPartitionsState,
} from '../shared/telemetry.ts';
import { atomicWrite, hasCode, watchFile } from './atomic-fs.ts';

const MAX_PARTITIONS_JSON_BYTES = 1024 * 1024;

function readJson(
  path: string,
): { status: 'ready'; value: unknown } | { status: 'missing' | 'invalid' | 'unreadable' } {
  try {
    const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(file);
      if (!stat.isFile()) return { status: 'unreadable' };
      if (stat.size > MAX_PARTITIONS_JSON_BYTES) return { status: 'invalid' };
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

function sanitize(raw: unknown): ProjectPartitionsState {
  if (!isRecord(raw)) return structuredClone(EMPTY_PARTITIONS);
  const partitions = new Map<string, ProjectPartition>();
  const assignments = new Map<string, string>();
  const source = raw.partitions;
  if (Array.isArray(source)) {
    for (const [key, entry] of Object.entries(source)) {
      if (!isSafePartitionKey(key)) continue;
      const details = isRecord(entry) ? entry : {};
      const name = partitionName(details.name);
      const id = details.id;
      if (name && isSafePartitionKey(id) && !partitions.has(id)) {
        partitions.set(id, {
          id,
          name,
          collapsed: details.collapsed === true,
        });
      }
    }
  }

  if (isRecord(raw.projectToPartition)) {
    for (const [project, id] of Object.entries(raw.projectToPartition)) {
      if (!isSafePartitionKey(project) || !isSafePartitionKey(id)) continue;
      if (partitions.has(id)) assignments.set(project, id);
    }
  }
  const rawExpanded = raw.expandedProjects;
  const expanded = Array.isArray(rawExpanded) ? rawExpanded : [];
  return {
    partitions: [...partitions.values()],
    projectToPartition: Object.fromEntries(assignments),
    expandedProjects: [...new Set(expanded.filter(isSafePartitionKey))],
  };
}

function serialize(state: ProjectPartitionsState) {
  return JSON.stringify(state, null, 2) + '\n';
}

export function createPartitionsStore({ path }: { path: string }) {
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

  function save(raw: unknown) {
    const next = sanitize(raw);
    const json = serialize(next);
    if (Buffer.byteLength(json) > MAX_PARTITIONS_JSON_BYTES)
      throw new Error('Project partitions file too large');
    atomicWrite(path, json);
    return update(next);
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
  };
}
