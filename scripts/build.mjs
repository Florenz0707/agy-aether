import { error, log } from 'node:console';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { build, context } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const targets = [
  {
    entryPoints: ['src/sidecar/main.ts'],
    outfile: 'dist/sidecar/main.mjs',
    platform: 'node',
    format: 'esm',
    target: 'node22',
  },
  {
    entryPoints: ['src/cdp/fork-session.ts'],
    outfile: 'dist/cli/fork-session.mjs',
    platform: 'node',
    format: 'esm',
    target: 'node22',
  },
  ...['server', 'wakeup-hook'].map((name) => ({
    entryPoints: [`src/mcp/${name}.ts`],
    outfile: `dist/mcp/${name}.mjs`,
    platform: 'node',
    format: 'esm',
    target: 'node22',
  })),
  {
    entryPoints: ['src/injected/index.ts'],
    outfile: 'dist/injected/bundle.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
];

function writeOutput({ path, contents }) {
  try {
    if (readFileSync(path).equals(contents)) return false;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, contents, { flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
  return true;
}

function buildOptions(watching = false) {
  return targets.map((target) => ({
    absWorkingDir: root,
    bundle: true,
    write: false,
    ...target,
    plugins: [
      {
        name: 'atomic-output',
        setup(builder) {
          builder.onEnd((result) => {
            if (result.errors.length > 0) return;
            const changed = result.outputFiles.map(writeOutput).some(Boolean);
            if (!watching) return;
            const action =
              target.outfile === 'dist/injected/bundle.js'
                ? 'Renderer hot reload'
                : target.outfile === 'dist/sidecar/main.mjs'
                  ? 'Sidecar restart'
                  : 'MCP/CLI update';
            log(
              `[${new Date().toISOString()}] ${target.outfile} · ${changed ? action : 'unchanged'}`,
            );
          });
        },
      },
    ],
  }));
}

export async function buildAll() {
  await Promise.all(buildOptions().map((target) => build(target)));
}

export async function watchAll() {
  const contexts = [];
  async function dispose() {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
  }
  const stop = () =>
    void dispose().catch((failure) => {
      error(failure);
      process.exitCode = 1;
    });
  try {
    for (const target of buildOptions(true)) contexts.push(await context(target));
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await Promise.all(contexts.map((ctx) => ctx.rebuild()));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    return dispose;
  } catch (error) {
    await dispose();
    throw error;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  if (process.argv.includes('--watch')) await watchAll();
  else await buildAll();
}
