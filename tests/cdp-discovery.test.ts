import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import {
  discoverTargets,
  isEligibleTarget,
  parseDevToolsActivePort,
} from '../src/cdp/port-discovery.ts';
import { atomicWrite } from '../src/core/atomic-fs.ts';
import { tempDir } from './helpers.ts';

test('parse numeric port from first line only', () => {
  assert.equal(parseDevToolsActivePort(' 9222\r\n/devtools/browser/abc'), 9222);
  assert.equal(parseDevToolsActivePort('65535'), 65535);
  for (const value of ['', '\n9222', '1.2', '0', '65536', '-1', '9222xyz', '0x12'])
    assert.equal(parseDevToolsActivePort(value), null);
});

test('only Antigravity main pages are eligible', () => {
  const base = 'http://127.0.0.1:4123/';
  for (const url of [
    base,
    'https://localhost:9000/chat/1',
    'antigravity://app/index.html',
    'file:///Applications/Antigravity.app/Contents/Resources/app.asar/index.html',
  ])
    assert.ok(isEligibleTarget({ url, type: 'page', title: 'Antigravity' }), url);
  for (const title of ['Local preview', 'plugin:Antigravity', 'Antigravity Launchpad']) {
    assert.ok(!isEligibleTarget({ url: base, type: 'page', title }));
  }
  for (const url of [
    'garbage',
    'devtools://devtools',
    'plugin:abc',
    'https://example.org',
    'http://localhost.evil/',
    'file:///tmp/index.html',
    ...['launchpad', 'viewer', 'sandbox/1', 'stream?key', 'api/v1', '%76iewer', 'plugin:foo'].map(
      (p) => base + p,
    ),
  ])
    assert.ok(!isEligibleTarget({ url, type: 'page', title: 'Antigravity' }), url);
  assert.ok(!isEligibleTarget({ url: base, type: 'worker' }));
});

test('Desktop schemes and HTTPS loopback accept unbranded windows but keep exclusions', () => {
  const page = (url: string, title = '') => isEligibleTarget({ type: 'page', url, title });
  const https = 'https://127.0.0.1:12345/';
  for (const title of ['', '127.0.0.1', '127.0.0.1:12345']) {
    assert.ok(page(https, title));
    assert.ok(!page('http://127.0.0.1:12345/', title));
    assert.ok(!page('https://example.org/', title));
  }
  for (const title of ['Local preview', '127.0.0.1.evil', '127.0.0.1:abc']) {
    assert.ok(!page(https, title));
  }
  for (const base of ['vscode-file://vscode-app/', 'app://main/', https]) {
    assert.ok(page(base + 'index.html'));
    for (const path of [
      'launchpad',
      'plugin:foo',
      'devtools/',
      'viewer',
      'sandbox',
      'stream',
      'api/v1',
    ]) {
      assert.ok(!page(base + path), base + path);
    }
    for (const title of ['Launchpad', 'plugin:foo', 'DevTools']) assert.ok(!page(base, title));
  }
});

test('probe filters malformed targets and sockets outside the discovered loopback port', async (t) => {
  const path = join(tempDir(t), 'DevToolsActivePort');
  atomicWrite(path, '9222\n/devtools/browser/abc');
  const target = {
    type: 'page',
    id: 'a',
    title: 'Antigravity',
    url: 'http://localhost:5000/',
    webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/a',
  };
  const result = await discoverTargets(path, async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:9222/json/list');
    assert.equal(options?.redirect, 'error');
    return Response.json([
      null,
      target,
      { ...target, id: 'b' },
      { ...target, url: 'plugin:demo' },
      ...['remote.test:9222', 'localhost:22'].map((host) => ({
        ...target,
        webSocketDebuggerUrl: 'ws://' + host + '/devtools/page/a',
      })),
    ]);
  });
  assert.deepEqual(result, [target]);
  await assert.rejects(discoverTargets(path, async () => new Response(null, { status: 503 })));
  await assert.rejects(discoverTargets(path, async () => Response.json({})));
});
