import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export function tempDir(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'aether-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function fail(error: unknown): never {
  throw error;
}

export async function settleWatch(ms = 50) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function until(check: () => boolean, timeoutMs = 4000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting for update');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
