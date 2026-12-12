import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const outFile = resolve(rootDir, 'dist/sidecar/main.mjs');
  await mkdir(dirname(outFile), { recursive: true });

  await build({
    entryPoints: [resolve(rootDir, 'src/sidecar/main.ts')],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    sourcemap: false,
    logLevel: 'silent',
  });
}

await main();
