import process from 'node:process';
import { buildAll, watchAll } from './build.mjs';
import { install } from './install.mjs';

await buildAll();
install(true);
if (process.argv.includes('--watch')) await watchAll();
