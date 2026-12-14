import process from 'node:process';
import { resolve } from 'node:path';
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

const options = targets.map((target) => ({ absWorkingDir: root, bundle: true, ...target }));
if (process.argv.includes('--watch')) {
  const contexts = [];
  const dispose = () => Promise.all(contexts.map((ctx) => ctx.dispose()));
  try {
    for (const target of options) contexts.push(await context(target));
    const stop = async () => {
      await dispose();
      process.exit(0);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await Promise.all(contexts.map((ctx) => ctx.rebuild()));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
  } catch (error) {
    await dispose();
    throw error;
  }
} else {
  await Promise.all(options.map((target) => build(target)));
}
