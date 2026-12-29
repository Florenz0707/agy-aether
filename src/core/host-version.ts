import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  evaluateHostCompatibility,
  UNKNOWN_HOST_VERSION,
  VERIFIED_HOST_RANGE,
  type HostVersionInfo,
} from '../shared/compat.ts';

interface HostVersionOptions {
  platform?: NodeJS.Platform;
  port?: number;
  runningApp?: () => Promise<string | undefined>;
  readPlist?: (path: string) => Promise<string>;
  readCdpVersion?: (url: string) => Promise<unknown>;
}

function runningApp(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-axww', '-o', 'command='], { timeout: 1000 }, (error, output) => {
      resolve(
        error
          ? undefined
          : /^\s*(\/[^\n]*\/Antigravity\.app)\/Contents\/MacOS\/[^\s]+/m.exec(output)?.[1],
      );
    });
  });
}

async function readCdpVersion(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(1200), redirect: 'error' });
  return response.ok ? response.json() : null;
}

function versionInfo(
  version: string | undefined,
  source: 'plist' | 'cdp',
): HostVersionInfo | undefined {
  const compatibility = evaluateHostCompatibility(version);
  if (version && compatibility !== 'unknown')
    return { version, source, compatibility, verifiedRange: VERIFIED_HOST_RANGE };
}

export async function detectHostVersion(
  options: HostVersionOptions = {},
): Promise<HostVersionInfo> {
  if ((options.platform ?? process.platform) === 'darwin') {
    let app: string | undefined;
    try {
      app = await (options.runningApp ?? runningApp)();
    } catch {
      // The default installation is still available to probe.
    }
    for (const path of new Set([app, '/Applications/Antigravity.app'])) {
      if (!path) continue;
      try {
        const plist = await (options.readPlist ?? ((file) => readFile(file, 'utf8')))(
          join(path, 'Contents', 'Info.plist'),
        );
        const version =
          /<key>\s*CFBundleShortVersionString\s*<\/key>\s*<string>\s*([^<]*?)\s*<\/string>/.exec(
            plist,
          )?.[1];
        const info = versionInfo(version, 'plist');
        if (info) return info;
      } catch {
        // Try the next installation or the active CDP endpoint.
      }
    }
  }
  const { port } = options;
  if (port !== undefined && Number.isInteger(port) && port > 0 && port <= 65_535) {
    try {
      const payload = await (options.readCdpVersion ?? readCdpVersion)(
        `http://127.0.0.1:${port}/json/version`,
      );
      if (typeof payload === 'object' && payload !== null) {
        for (const key of ['Browser', 'User-Agent']) {
          const value: unknown = Reflect.get(payload, key);
          if (typeof value !== 'string') continue;
          const version = /(?:^|\s|\()Antigravity[/ ]([^\s;)]+)/i.exec(value)?.[1];
          const info = versionInfo(version, 'cdp');
          if (info) return info;
        }
      }
    } catch {
      // CDP can restart or be unavailable.
    }
  }
  return UNKNOWN_HOST_VERSION;
}
