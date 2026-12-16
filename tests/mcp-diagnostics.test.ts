import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createMcpDiagnostics } from '../src/mcp/diagnostics.ts';
import { tempDir } from './helpers.ts';

const MAX_LOG_BYTES = 1024 * 1024;

test('MCP diagnostics records only event fields and rotates private logs at the byte limit', async (t) => {
  const path = join(tempDir(t), 'mcp-diagnostics.log');
  const diagnostics = createMcpDiagnostics(path);
  const oldLine = '{"event":"previous"}\n';
  const previous = oldLine.repeat(Math.floor(MAX_LOG_BYTES / oldLine.length));
  writeFileSync(path, previous, { mode: 0o644 });
  const metrics = {
    sessionId: 'worker-1',
    kind: 'codex',
    childPid: 1234,
    status: 'completed',
    durationMs: 80,
    activeWorkers: 1,
    prompt: 'private prompt',
    output: 'private output',
    apiKey: 'private key',
  } as const;
  diagnostics.worker('worker_finish', metrics);
  diagnostics.server('server_stop');
  await diagnostics.flush();

  const log = readFileSync(path, 'utf8');
  assert.doesNotMatch(log, /private prompt|private output|private key/);
  const events = log
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    events.map(({ event }) => event),
    ['worker_finish', 'server_stop'],
  );
  assert.equal(events[0]?.sessionId, 'worker-1');
  assert.equal(events[0]?.childPid, 1234);
  assert.equal(events[1]?.pid, process.pid);
  assert.equal(readFileSync(path + '.prev', 'utf8'), previous);
  for (const file of [path, path + '.prev']) {
    const info = statSync(file);
    assert.equal(info.mode & 0o777, 0o600);
    assert.ok(info.size <= MAX_LOG_BYTES);
  }

  // An oversized legacy file must not become an oversized rotated file.
  writeFileSync(path, previous + previous);
  diagnostics.server('server_start');
  await diagnostics.flush();
  const prior = readFileSync(path + '.prev', 'utf8');
  assert.match(prior, /^(?:\{"event":"previous"\}\n)+$/);
  assert.ok(Buffer.byteLength(prior) <= MAX_LOG_BYTES);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).event, 'server_start');
});

test('diagnostics absorbs filesystem failures without rejecting flush', async (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'mcp-diagnostics.log');
  mkdirSync(path);
  const diagnostics = createMcpDiagnostics(path);
  diagnostics.server('server_start');
  await assert.doesNotReject(diagnostics.flush());
  assert.equal(statSync(path).isDirectory(), true);
});
