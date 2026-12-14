import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { log } from 'node:console';

const root = resolve(import.meta.dirname, '..');
const config = join(homedir(), '.gemini', 'config');
const plugins = join(config, 'plugins');
const destination = join(plugins, 'agy-aether');

export function install(dev) {
  mkdirSync(plugins, { recursive: true });
  const current = lstatSync(destination, { throwIfNoEntry: false });
  if (
    dev &&
    current?.isSymbolicLink() &&
    existsSync(destination) &&
    realpathSync(destination) === root
  )
    return;
  if (current && !current.isSymbolicLink() && !current.isDirectory())
    throw new Error('Plugin path occupied');
  const staging = mkdtempSync(join(config, '.aether-'));
  const next = join(staging, 'next');
  const previous = join(staging, 'previous');
  let retainPrevious = false;
  try {
    if (dev) symlinkSync(root, next, 'dir');
    else {
      mkdirSync(next);
      for (const file of [
        'plugin.json',
        'sidecars/aether/sidecar.json',
        'dist/sidecar/main.mjs',
        'dist/injected/bundle.js',
        'dist/cli/fork-session.mjs',
        'skills/branch-session/SKILL.md',
      ]) {
        const target = join(next, file);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(join(root, file), target);
      }
    }
    if (current) renameSync(destination, previous);
    try {
      renameSync(next, destination);
    } catch (error) {
      if (current) {
        retainPrevious = true;
        renameSync(previous, destination);
        retainPrevious = false;
      }
      throw error;
    }
    log(`${dev ? 'Linked' : 'Installed'} ${destination}`);
  } finally {
    if (retainPrevious) log(`Previous install retained at ${previous}`);
    else rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) install(false);
