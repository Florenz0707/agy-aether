import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectCdp } from '../cdp/cdp-client.ts';
import { createMacosLauncher } from '../cdp/macos-launcher.ts';
import { discoverTargets } from '../cdp/port-discovery.ts';
import { createTargetFsm, type Handler } from '../cdp/target-fsm.ts';
import { createAssetsStore } from '../core/assets-store.ts';
import { acquirePidLock, watchFile } from '../core/atomic-fs.ts';
import { createConfigStore } from '../core/config-store.ts';
import { resolvePaths } from '../core/paths.ts';
import { DEFAULT_CONFIG, sanitizeConfig, type AetherConfig } from '../shared/config.ts';
import { VERSION, type PushEvent } from '../shared/protocol.ts';

export interface AetherRuntimeInfo {
  name: 'agy-aether';
  version: string;
  config: AetherConfig;
}

export function createAetherRuntimeInfo(rawConfig?: unknown): AetherRuntimeInfo {
  return {
    name: 'agy-aether',
    version: VERSION,
    config: rawConfig === undefined ? structuredClone(DEFAULT_CONFIG) : sanitizeConfig(rawConfig),
  };
}

function logger(path: string) {
  const levels = ['debug', 'info', 'warn', 'error'];
  const limit = levels.indexOf(process.env.AGY_AETHER_LOG_LEVEL ?? 'info');
  return (level: 'debug' | 'info' | 'warn' | 'error', message: string) => {
    if (levels.indexOf(level) < (limit < 0 ? 1 : limit)) return;
    const line = `${new Date().toISOString()} [${level}] ${message}\n`;
    try {
      appendFileSync(path, line, { mode: 0o600 });
    } catch {
      process.stderr.write(line);
    }
  };
}

function readBundle(path: string) {
  const code = readFileSync(path, 'utf8');
  if (!code.trim()) throw new Error('Empty injected bundle');
  return { code, bundleHash: createHash('sha256').update(code).digest('hex') };
}

export function startSidecar(
  paths = resolvePaths(),
  bundleFile = fileURLToPath(new URL('../injected/bundle.js', import.meta.url)),
  discover = discoverTargets,
  connect = connectCdp,
) {
  const release = acquirePidLock(paths.pid);
  const log = logger(paths.log);
  const report = (area: string) => (error: unknown) => {
    const reason = error instanceof Error ? error.name : 'Unknown error';
    log('warn', `${area}: ${reason}`);
  };
  const targets = new Map<string, ReturnType<typeof createTargetFsm>>();
  const stops: (() => void)[] = [];
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let hadPort = false;

  async function detach() {
    const sessions = [...targets.values()];
    targets.clear();
    await Promise.all(sessions.map((target) => target.teardown()));
  }
  async function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const close of stops) close();
    try {
      await detach();
    } finally {
      log('info', 'Sidecar stopped');
      release();
    }
  }
  try {
    let bundle = readBundle(bundleFile);
    const config = createConfigStore(paths.config, report('Config'));
    stops.push(config.close);
    const assets = createAssetsStore(paths.dataDir);
    const launcher = createMacosLauncher(paths);
    const mode = lstatSync(paths.pluginDir, { throwIfNoEntry: false })?.isSymbolicLink()
      ? 'dev'
      : 'installed';
    const handle: Handler = async (request) => {
      if (stopped || !config.get().enabled) throw new Error('Disabled');
      switch (request.method) {
        case 'config:get':
          return config.get();
        case 'config:patch':
          return config.patch(request.params);
        case 'config:reset':
          return config.reset();
        case 'assets:get':
          return assets.get();
        case 'assets:open':
          return assets.open(request.params);
        case 'fonts:listSystem':
          return assets.listFonts();
        case 'launcher:status':
          return launcher.status();
        case 'launcher:create':
          return launcher.create();
        case 'launcher:remove':
          return launcher.remove();
        case 'runtime:status':
          return {
            version: VERSION,
            mode,
            circuitOpen: launcher.circuitOpen(),
            connected: [...targets.values()].some((t) => t.state === 'ACTIVE'),
          };
      }
    };

    function push(event: PushEvent) {
      for (const target of targets.values()) void target.push(event);
    }
    function apply(value: AetherConfig) {
      if (!value.enabled) {
        setImmediate(() => {
          if (!config.get().enabled) void detach();
        });
        return;
      }
      if (value.customCssEnabled) {
        try {
          assets.enableCss();
        } catch (error) {
          report('CSS template')(error);
        }
      }
      push({ event: 'config:updated', data: value });
    }
    apply(config.get());
    config.subscribe(apply);
    stops.push(
      assets.watch((event) => {
        const value = config.get();
        if (
          !value.enabled ||
          (event.event === 'assets:cssUpdated'
            ? !value.customCssEnabled
            : !value.customI18nHotReload)
        )
          return;
        push(event);
      }, report('Assets')),
    );
    stops.push(
      watchFile(
        bundleFile,
        () => {
          const next = readBundle(bundleFile);
          if (next.bundleHash === bundle.bundleHash) return;
          bundle = next;
          log('info', 'Injected bundle changed');
          for (const target of targets.values()) void target.update(bundle);
        },
        report('Bundle'),
      ),
    );

    async function poll() {
      try {
        if (!config.get().enabled) return;
        const list = await discover(paths.portFile).catch(async () => {
          if (!stopped && !hadPort) {
            const { enabled, runtime } = config.get();
            if (await launcher.maybeRelaunch(enabled && runtime.autoRelaunchWithDebugPort, false))
              log('info', 'Requested macOS relaunch');
          }
          log('debug', 'Waiting for CDP');
          return null;
        });
        if (!list || stopped || !config.get().enabled) return;
        if (!hadPort) log('info', 'CDP available');
        hadPort = true;
        const live = new Set(list.map((target) => target.webSocketDebuggerUrl));
        for (const [url, session] of targets) {
          if (!live.has(url)) {
            targets.delete(url);
            void session.teardown();
          }
        }
        for (const target of list) {
          const url = target.webSocketDebuggerUrl;
          let session = targets.get(url);
          if (!session) {
            session = createTargetFsm(target, connect, handle, report('CDP target'));
            targets.set(url, session);
          }
          if (session.state === 'DISCONNECTED') void session.attach(bundle);
        }
      } catch (error) {
        report('CDP discovery')(error);
      } finally {
        if (!stopped) timer = setTimeout(poll, 1500);
      }
    }
    log('info', `Starting agy-aether v${VERSION} (${mode})`);
    void poll();
    return stop;
  } catch (error) {
    for (const close of stops) close();
    release();
    throw error;
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const stop = startSidecar();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
