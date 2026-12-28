import assert from 'node:assert/strict';
import test from 'node:test';
import { detectHostVersion } from '../src/core/host-version.ts';
import { createBridge } from '../src/injected/bridge.ts';
import type { RendererContext, RendererModule, RendererState } from '../src/injected/index.ts';
import { createRendererSupervisor } from '../src/injected/renderer-supervisor.ts';
import { createToastManager } from '../src/injected/ui-kit.ts';
import {
  evaluateHostCompatibility,
  parseHostVersion,
  RENDERER_MODULE_IDS,
  sanitizeModuleError,
  UNKNOWN_HOST_VERSION,
  VERIFIED_HOST_RANGE,
  type RendererModuleId,
} from '../src/shared/compat.ts';
import { DEFAULT_CONFIG } from '../src/shared/config.ts';
import { isHostVersionInfo } from '../src/shared/protocol.ts';
import { EMPTY_QUOTA } from '../src/shared/telemetry.ts';
import { rendererDom } from './renderer-dom-stub.ts';

test('classifies verified host versions with strict SemVer boundaries', () => {
  for (const input of [
    null,
    '2.43.x',
    '2.43',
    '02.43.0',
    '2.43.01',
    '2.43.0-01',
    '2.43.0\n',
    '2.43.0_foo',
    '/tmp/2.43.0',
  ])
    assert.equal(parseHostVersion(input), null);
  for (const input of ['2.34.999', '2.35.0-beta.2', '1.42.0'])
    assert.equal(evaluateHostCompatibility(input), 'unsupported-older');
  for (const input of ['2.35.0+build.01', '2.42.0', '2.43.123', '2.43.1-rc.1'])
    assert.equal(evaluateHostCompatibility(input), 'verified');
  for (const input of ['2.44.0', '2.44.0-rc.1', '3.0.0'])
    assert.equal(evaluateHostCompatibility(input), 'unverified-newer');
  assert.equal(evaluateHostCompatibility('Chrome/132.0'), 'unknown');
  assert.equal(isHostVersionInfo(UNKNOWN_HOST_VERSION), true);
  assert.equal(isHostVersionInfo({ ...UNKNOWN_HOST_VERSION, path: '/Users/hidden' }), false);
  assert.equal(
    isHostVersionInfo({
      ...UNKNOWN_HOST_VERSION,
      verifiedRange: { ...VERIFIED_HOST_RANGE, path: '/Users/hidden' },
    }),
    false,
  );
  assert.equal(isHostVersionInfo({ ...UNKNOWN_HOST_VERSION, source: 'plist' }), false);
  assert.equal(isHostVersionInfo({ ...UNKNOWN_HOST_VERSION, version: '/Users/hidden' }), false);
});

test('prefers the running macOS bundle version and falls back to CDP Antigravity identity', async () => {
  const reads: string[] = [];
  const info = await detectHostVersion({
    platform: 'darwin',
    runningApp: async () => '/Applications/Preview/Antigravity.app',
    readPlist: async (path) => {
      reads.push(path);
      return '<plist><dict><key>CFBundleVersion</key><string>99</string><key>CFBundleShortVersionString</key>\n<string>2.43.7</string></dict></plist>';
    },
    port: 9222,
    readCdpVersion: async () => assert.fail('plist should win'),
  });
  assert.deepEqual(reads, ['/Applications/Preview/Antigravity.app/Contents/Info.plist']);
  assert.deepEqual(info, {
    version: '2.43.7',
    source: 'plist',
    compatibility: 'verified',
    verifiedRange: VERIFIED_HOST_RANGE,
  });
  for (const payload of [
    { Browser: 'Antigravity/2.44.0' },
    {
      Browser: 'Chrome/132.0.6000.1',
      'User-Agent': 'Mozilla/5.0 (Desktop) Antigravity/2.44.0 Electron/40.1.1',
    },
  ]) {
    assert.deepEqual(
      await detectHostVersion({
        platform: 'darwin',
        port: 9111,
        runningApp: async () => {
          throw new Error('ps unavailable');
        },
        readPlist: async () => {
          throw new Error('unreadable');
        },
        readCdpVersion: async (url) => {
          assert.equal(url, 'http://127.0.0.1:9111/json/version');
          return payload;
        },
      }),
      {
        version: '2.44.0',
        source: 'cdp',
        compatibility: 'unverified-newer',
        verifiedRange: VERIFIED_HOST_RANGE,
      },
    );
  }
  assert.equal(
    await detectHostVersion({
      platform: 'linux',
      port: 9111,
      readCdpVersion: async () => {
        throw new Error('offline');
      },
    }),
    UNKNOWN_HOST_VERSION,
  );
  assert.equal(
    await detectHostVersion({
      platform: 'linux',
      port: 9111,
      readCdpVersion: async () => ({ Browser: 'Chrome/132.0.6000.1' }),
    }),
    UNKNOWN_HOST_VERSION,
  );
});

test('isolates lifecycle failures, expires old errors, and announces degradation once', (t) => {
  assert.ok(RENDERER_MODULE_IDS.includes('chat-reading-ux'));
  assert.ok(RENDERER_MODULE_IDS.includes('git-branch-bar'));
  assert.equal(new Set(RENDERER_MODULE_IDS).size, 19);
  const dom = rendererDom();
  const bridge = createBridge({ crypto });
  const notices = createToastManager(dom.document);
  t.after(() => {
    bridge.dispose();
    notices.destroy();
  });
  const state: RendererState = { config: DEFAULT_CONFIG, assets: {} };
  const context: RendererContext = {
    document: dom.document,
    bridge,
    listFonts: async () => [],
    refreshAssets: async () => {},
    refreshQuota: async () => EMPTY_QUOTA,
    getModuleHealth: () => supervisor.getModuleHealth(),
  };
  const residue = dom.doc.createElement('div');
  const calls = { update: 0, sibling: 0, cleanup: 0, warning: 0, retry: 0 };
  const modules = new Map<RendererModuleId, RendererModule>([
    [
      'chat-reading-ux',
      {
        mount() {
          dom.doc.body.append(residue);
        },
        update() {
          calls.update++;
          throw new Error('Style failed at "/Users/alice/Private Work/a.ts"');
        },
        unmount() {
          calls.cleanup++;
          residue.remove();
          throw new Error('Cleanup also failed');
        },
      },
    ],
    [
      'settings',
      {
        mount() {
          calls.retry++;
          throw new Error('Settings unavailable');
        },
        update() {
          assert.fail('an unmounted module cannot be updated');
        },
        unmount() {},
      },
    ],
    [
      'i18n',
      {
        mount() {},
        update() {
          calls.sibling++;
        },
        unmount() {},
      },
    ],
  ]);
  let now = 0;
  const supervisor = createRendererSupervisor(
    modules,
    () => {
      calls.warning++;
      notices.show({ message: '部分界面增强模块已自动降级，可在设置中查看状态', tone: 'warning' });
    },
    () => now,
  );
  simulator(0);
  simulator(1);
  assert.equal(calls.sibling, 1);
  assert.equal(calls.cleanup, 0);
  assert.equal(context.getModuleHealth()[0]?.status, 'healthy');
  simulator(2);
  simulator(10_001);
  simulator(10_002);
  assert.equal(context.getModuleHealth()[0]?.errorCount, 2);
  assert.equal(context.getModuleHealth()[1]?.status, 'degraded');
  simulator(10_003);
  const health = context.getModuleHealth()[0];
  assert.equal(health?.status, 'degraded');
  assert.equal(health?.degradedAt, 10_003);
  assert.equal(health?.degradedReason, 'Style failed at [路径]');
  assert.equal(residue.isConnected, false);
  assert.equal(calls.cleanup, 1);
  assert.equal(calls.warning, 1);
  assert.equal(dom.doc.querySelectorAll('.aether-toast').length, 1);
  assert.equal(dom.doc.querySelector('.aether-toast')?.getAttribute('data-tone'), 'warning');
  simulator(10_004);
  assert.equal(calls.update, 5);
  assert.equal(calls.sibling, 6);
  supervisor.disable();
  assert.ok(context.getModuleHealth().every(({ status }) => status === 'disabled'));
  simulator(10_005);
  assert.equal(residue.isConnected, true);
  supervisor.disable();
  assert.equal(residue.isConnected, false);
  assert.ok(sanitizeModuleError('x'.repeat(500)).length <= 120);
  assert.doesNotMatch(
    sanitizeModuleError(String.raw`Cannot read C:\Users\private\file.txt or file:///tmp/foo`),
    /Users|private|tmp/,
  );

  function simulator(time: number) {
    now = time;
    supervisor.render(state, context);
  }
});
