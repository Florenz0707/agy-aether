import { readFileSync } from 'node:fs';
import { isRecord } from '../shared/protocol.ts';

export interface Target {
  id: string;
  type: 'page';
  url: string;
  title: string;
  webSocketDebuggerUrl: string;
}

export function parseDevToolsActivePort(text: string) {
  const first = text.split(/\r?\n/, 1)[0]?.trim();
  if (!first || !/^\d{1,5}$/.test(first)) return null;
  const port = Number(first);
  return port > 0 && port <= 65535 ? port : null;
}

function loopback(host: string) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(host);
}

export function isEligibleTarget(target: { type: string; url: string; title?: string }) {
  if (target.type !== 'page') return false;
  try {
    const url = new URL(target.url);
    const title = target.title ?? '';
    if (
      url.username ||
      url.password ||
      /launchpad|plugin:|\/(devtools|viewer|sandbox|stream|api)(?:[/?#.]|$)/i.test(
        decodeURIComponent(url.href),
      ) ||
      /launchpad|^plugin:|^devtools/i.test(title)
    )
      return false;
    if (url.protocol === 'vscode-file:' || url.protocol === 'app:') return true;
    if (url.protocol === 'antigravity:') return ['app', 'main', 'localhost'].includes(url.hostname);
    if (url.protocol === 'file:')
      return /\/Antigravity(?:\.app)?\/.*\/(index|workbench)\.html$/i.test(
        decodeURIComponent(url.pathname),
      );
    if (!loopback(url.hostname)) return false;
    const branded = /\bAntigravity\b/i.test(title);
    if (url.protocol === 'http:') return branded;
    return (
      url.protocol === 'https:' && (branded || !title || /^127\.0\.0\.1(?::\d+)?$/.test(title))
    );
  } catch {
    return false;
  }
}

export async function discoverTargets(path: string, request = fetch) {
  const port = parseDevToolsActivePort(readFileSync(path, 'utf8'));
  if (!port) throw new Error('Invalid DevToolsActivePort');
  const response = await request(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('CDP probe failed');
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new Error('Invalid CDP target list');
  const targets: Target[] = [];
  for (const item of list) {
    if (
      !isRecord(item) ||
      item.type !== 'page' ||
      typeof item.url !== 'string' ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.webSocketDebuggerUrl !== 'string'
    )
      continue;
    const target: Target = {
      id: item.id,
      type: 'page',
      url: item.url,
      title: typeof item.title === 'string' ? item.title : '',
      webSocketDebuggerUrl: item.webSocketDebuggerUrl,
    };
    if (!isEligibleTarget(target)) continue;
    const ws = URL.parse(target.webSocketDebuggerUrl);
    if (
      ws?.protocol !== 'ws:' ||
      !loopback(ws.hostname) ||
      ws.username ||
      ws.password ||
      Number(ws.port || 80) !== port ||
      ws.pathname !== '/devtools/page/' + target.id
    )
      continue;
    targets.push(target);
  }
  return targets;
}
