import { detectHostVersion } from '../core/host-version.ts';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectCdp } from '../cdp/cdp-client.ts';
import { createMacosLauncher } from '../cdp/macos-launcher.ts';
import { discoverTargets } from '../cdp/port-discovery.ts';
import { createTargetFsm, type Handler } from '../cdp/target-fsm.ts';
import { createMascotsStore } from '../core/mascots-store.ts';
import { createAssetsStore } from '../core/assets-store.ts';
import { acquirePidLock, watchFile } from '../core/atomic-fs.ts';
import { createDraftsStore } from '../core/drafts-store.ts';
import { createEditMentionProvider } from '../core/edit-mentions.ts';
import { createConfigStore } from '../core/config-store.ts';
import { createPartitionsStore } from '../core/partitions-store.ts';
import { createKeychainStore } from '../core/keychain.ts';
import { createProvidersStore } from '../core/providers-store.ts';
import { detectClaudeBackend } from '../mcp/providers/claude.ts';
import { detectCodexBackend } from '../mcp/providers/codex.ts';
import { testDirectApiProvider } from '../mcp/providers/direct-api.ts';
import { createWakeupRelayServer, probeWakeupCapability } from '../mcp/wakeup.ts';
import { resolvePaths } from '../core/paths.ts';
import { createUpdater, UpdateError } from '../core/updater.ts';
import { createQuotaClient } from '../core/quota-client.ts';
import { createTranscriptParser } from '../core/transcript-parser.ts';
import { createBranchService } from '../core/branch-service.ts';
import { createGitService } from '../core/git-service.ts';
import { createWorkspaceActions } from '../core/workspace-actions.ts';
import { createWorkersMonitor } from '../core/workers-monitor.ts';
import { DEFAULT_CONFIG, sanitizeConfig, type AetherConfig } from '../shared/config.ts';
import { VERSION, type PushEvent, type RpcRequest } from '../shared/protocol.ts';
import type { QuotaSnapshot, TelemetrySnapshot } from '../shared/telemetry.ts';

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

function readSidecarHash(path: string) {
  const bytes = readFileSync(path);
  if (!bytes.length) throw new Error('Empty Sidecar bundle');
  return createHash('sha256').update(bytes).digest('hex');
}

interface TranscriptSelection {
  conversationId: string | null;
  activating?: boolean;
  current?: { snapshot: TelemetrySnapshot | null; fingerprint: string };
}

interface AttachedTarget {
  cdp: ReturnType<typeof createTargetFsm>;
  selection: TranscriptSelection;
  replayTelemetry?: boolean;
}

const maintenanceFeedbackMs = 400;

function noteTelemetry(selection: TranscriptSelection, snapshot: TelemetrySnapshot | null) {
  const previous = selection.current;
  if (previous?.snapshot === snapshot) return false;
  const fingerprint = JSON.stringify(snapshot);
  selection.current = { snapshot, fingerprint };
  return previous?.fingerprint !== fingerprint;
}

function quotaFingerprint(snapshot: QuotaSnapshot) {
  return JSON.stringify([snapshot.groups, snapshot.offline, snapshot.stale]);
}

export function startSidecar(
  paths = resolvePaths(),
  bundleFile = fileURLToPath(new URL('../injected/bundle.js', import.meta.url)),
  discover = discoverTargets,
  connect = connectCdp,
  quotaOptions: Pick<Parameters<typeof createQuotaClient>[0], 'env' | 'fetch'> = {},
  selfFile = directEntry,
  {
    exit = (code) => process.exit(code),
    forceExitMs = 1500,
  }: {
    exit?: (code: number) => void;
    forceExitMs?: number;
  } = {},
) {
  const release = acquirePidLock(paths.pid);
  const log = logger(paths.log);
  const report = (area: string) => (error: unknown) => {
    const reason = error instanceof Error ? error.name : 'Unknown error';
    log('warn', `${area}: ${reason}`);
  };
  const targets = new Map<string, AttachedTarget>();
  const stops: (() => void)[] = [];
  const maintenanceTimers = new Set<NodeJS.Timeout>();
  let stopped = false;
  let restarting = false;
  let shutdown: Promise<void> | undefined;
  let relay: Promise<Awaited<ReturnType<typeof createWakeupRelayServer>> | void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let hadPort = false;
  let activeUpdater: ReturnType<typeof createUpdater> | undefined;

  function push(event: PushEvent) {
    for (const { cdp } of targets.values()) void cdp.push(event);
  }

  async function detach() {
    const sessions = [...targets.values()];
    targets.clear();
    await Promise.all(sessions.map(({ cdp }) => cdp.teardown()));
  }
  function stop() {
    return (shutdown ??= shutdownSidecar());
  }
  async function shutdownSidecar() {
    stopped = true;
    clearTimeout(timer);
    for (const timer of maintenanceTimers) clearTimeout(timer);
    maintenanceTimers.clear();
    for (const close of stops) close();
    try {
      await activeUpdater?.close();
      await detach();
    } finally {
      await relay?.then((server) => server?.close()).catch(report('Wakeup relay shutdown'));
      log('info', 'Sidecar stopped');
      release();
    }
  }
  function restart() {
    let exited = false;
    function finish() {
      if (exited) return;
      exited = true;
      clearTimeout(watchdog);
      exit(0);
    }
    const watchdog = setTimeout(finish, forceExitMs);
    void stop().catch(report('Sidecar restart')).then(finish);
  }
  function afterFeedback(action: () => void) {
    if (stopped) return;
    // The originating renderer needs time to paint the RPC feedback before teardown.
    const timer = setTimeout(() => {
      maintenanceTimers.delete(timer);
      action();
    }, maintenanceFeedbackMs);
    maintenanceTimers.add(timer);
  }

  try {
    const updater = (activeUpdater = createUpdater(paths, {
      onProgress(data) {
        push({ event: 'updater:progress', data });
      },
      onRestart() {
        if (restarting) return;
        restarting = true;
        afterFeedback(restart);
      },
    }));
    if (updater.prepareStartup().rolledBack) {
      restart();
      return stop;
    }
    const validatingUpdate = existsSync(paths.pendingUpdate);
    const keychain = createKeychainStore({ secretsFile: paths.secrets });
    const providers = createProvidersStore({ providersFile: paths.providers, keychain });
    const selfHash = selfFile && readSidecarHash(selfFile);
    function restartIfChanged() {
      if (restarting || updater.isReplacing()) return true;
      if (!selfFile || readSidecarHash(selfFile) === selfHash) return false;
      restarting = true;
      log('info', 'Sidecar bundle changed, restarting');
      restart();
      return true;
    }

    if (selfFile) {
      stops.push(watchFile(selfFile, restartIfChanged, report('Sidecar bundle')));
    }
    let bundle = readBundle(bundleFile);
    const config = createConfigStore(paths.config, report('Config'), {
      onReloadInvalid() {
        push({
          event: 'runtime:notice',
          data: { tone: 'warning', message: 'config.json 格式有误，已保留当前生效配置' },
        });
      },
    });
    stops.push(config.close);
    const workers = createWorkersMonitor(paths, {
      onUpdate(data) {
        if (!stopped) push({ event: 'subagents:workersUpdated', data });
      },
      onNotice(data) {
        if (!stopped && config.get().enabled) push({ event: 'runtime:notice', data });
      },
      onError: report('External workers'),
    });
    stops.push(workers.close);
    const assets = createAssetsStore(paths.dataDir);
    const mascots = createMascotsStore(paths.mascotsDir);
    stops.push(mascots.close);
    const launcher = createMacosLauncher(paths);
    const transcript = createTranscriptParser(
      paths.brainDir,
      paths.conversationsDir,
      paths.workersDir,
    );
    const git = createGitService();
    const branches = createBranchService(paths.brainDir, paths.conversationsDir);
    const workspace = createWorkspaceActions({
      brainDir: paths.brainDir,
      conversationsDir: paths.conversationsDir,
    });
    const quota = createQuotaClient({ ...quotaOptions, cacheFile: paths.quotaCache });
    const drafts = createDraftsStore(paths.drafts);
    const editMentions = createEditMentionProvider({ home: homedir() });
    const partitions = createPartitionsStore({ path: paths.partitions });
    let previousQuota = quotaFingerprint(quota.get());
    let telemetryEnabled = false;
    let telemetryPolling = false;
    const { mode } = updater.status();
    async function readTelemetry(selection: TranscriptSelection) {
      const id = selection.conversationId ?? (await transcript.latest());
      return id ? transcript.read(id) : null;
    }

    function reloadRenderer(target: AttachedTarget, force = false) {
      // Replace the selection so reads started by the previous renderer cannot publish.
      target.selection = { conversationId: target.selection.conversationId };
      target.replayTelemetry = true;
      void target.cdp.update(bundle, force);
    }

    async function pollTelemetry() {
      if (stopped || telemetryPolling || !telemetryEnabled) return;
      telemetryPolling = true;
      try {
        await Promise.all(
          [...targets.values()].map(async (target) => {
            if (target.cdp.state !== 'ACTIVE' || target.selection.activating) return;
            const { selection } = target;
            const snapshot = await readTelemetry(selection).catch((error: unknown) => {
              report('Telemetry')(error);
              return undefined;
            });
            if (
              snapshot !== undefined &&
              !stopped &&
              telemetryEnabled &&
              target.cdp.state === 'ACTIVE' &&
              selection === target.selection
            ) {
              const changed = noteTelemetry(selection, snapshot);
              if (changed || target.replayTelemetry) {
                target.replayTelemetry = false;
                void target.cdp.push({ event: 'telemetry:updated', data: snapshot });
              }
            }
          }),
        );
      } finally {
        telemetryPolling = false;
      }
    }

    function publishQuota(snapshot: QuotaSnapshot) {
      const fingerprint = quotaFingerprint(snapshot);
      if (!stopped && fingerprint !== previousQuota) {
        previousQuota = fingerprint;
        if (config.get().enabled) push({ event: 'quota:updated', data: snapshot });
      }
      return snapshot;
    }

    async function handle(
      request: RpcRequest,
      target: AttachedTarget,
      afterReply: Parameters<Handler>[1],
    ): ReturnType<Handler> {
      if (stopped || !config.get().enabled) throw new Error('Disabled');
      switch (request.method) {
        case 'mentions:suggest':
          return editMentions.suggest(request.params);
        case 'drafts:get':
          return drafts.get(request.params.key);
        case 'drafts:list':
          return drafts.list(request.params.prefix);
        case 'drafts:save':
          return drafts.save(request.params.key, request.params.text, request.params.reverted);
        case 'drafts:delete':
          return { deleted: drafts.delete(request.params.key) };
        case 'drafts:clear':
          return { cleared: drafts.clear() };
        case 'config:get':
          return config.get();
        case 'config:patch':
          return config.patch(request.params);
        case 'config:reset':
          return config.reset();
        case 'mascots:get':
          return mascots.get();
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
        case 'updater:status':
          return updater.status();
        case 'updater:check':
          return updater.check(request.params);
        case 'updater:install':
          try {
            return await updater.install(request.params);
          } catch (error) {
            if (!(error instanceof UpdateError)) throw error;
            return { ...updater.status(), phase: 'error', progress: null, error: error.message };
          }
        case 'runtime:status':
          return {
            version: VERSION,
            bundleHash: bundle.bundleHash,
            mode,
            circuitOpen: launcher.circuitOpen(),
            hostVersion: await readHostVersion(),
            connected: [...targets.values()].some(({ cdp }) => cdp.state === 'ACTIVE'),
          };
        case 'runtime:reloadRenderer': {
          if (restarting) throw new Error('Sidecar is restarting');
          bundle = readBundle(bundleFile);
          const active = [...targets.values()].filter(({ cdp }) => cdp.state === 'ACTIVE');
          afterReply(() =>
            afterFeedback(() => {
              if (restarting) return;
              for (const target of active) reloadRenderer(target, true);
            }),
          );
          return { reloaded: active.length, bundleHash: bundle.bundleHash };
        }
        case 'runtime:restartSidecar':
          if (!restarting) {
            restarting = true;
            afterReply(() => afterFeedback(restart));
          }
          return { restarting: true };
        case 'telemetry:get':
          return telemetryEnabled ? readTelemetry(target.selection) : null;
        case 'telemetry:setActive': {
          const { conversationId } = request.params;
          const selection: TranscriptSelection = { conversationId, activating: telemetryEnabled };
          target.selection = selection;
          if (!telemetryEnabled) return null;
          try {
            const snapshot = await readTelemetry(selection);
            noteTelemetry(selection, snapshot);
            afterReply(() => {
              selection.activating = false;
            });
            return snapshot;
          } catch (error) {
            selection.activating = false;
            throw error;
          }
        }
        case 'branch:resolveStep':
          return branches.resolveStep(request.params.conversationId, request.params.turnNumber);
        case 'git:status':
          return git.status(request.params.workspacePath, request.params.force);
        case 'git:listBranches':
          return git.listBranches(request.params.workspacePath);
        case 'git:checkout':
          return git.checkout(request.params.workspacePath, request.params.branch);
        case 'workspace:detectEditors':
          return workspace.detectEditors();
        case 'workspace:openFile':
          return workspace.openFile(request.params);
        case 'conversation:exportMarkdown':
          return workspace.exportMarkdown(request.params);
        case 'conversation:search':
          return workspace.searchConversation(request.params);
        case 'conversation:turnSummaries':
          return workspace.turnSummaries(request.params);
        case 'quota:get':
          return quota.get();
        case 'quota:refresh':
          return publishQuota(await quota.refresh());
        case 'quota:report':
          return publishQuota(quota.record(request.params));
        case 'partitions:get':
          return partitions.get();
        case 'partitions:save':
          return partitions.save(request.params);
        case 'subagents:listProviders':
          return providers.list();
        case 'subagents:listWorkers':
          return workers.listWorkers();
        case 'subagents:cancelWorker':
          return workers.cancelWorker(request.params.sessionId);
        case 'subagents:saveProvider':
          return providers.save(request.params);
        case 'subagents:deleteProvider':
          return providers.remove(request.params.id);
        case 'subagents:testProvider': {
          const credentials = await providers.getCredentials(request.params.id);
          if (!credentials) return { ok: false, model: '', latencyMs: 0, message: '供应商不存在' };
          return testDirectApiProvider({
            ...credentials,
            ...(request.params.model !== undefined ? { model: request.params.model } : {}),
          });
        }
        case 'subagents:detectBackends': {
          const [codex, claude] = await Promise.all([detectCodexBackend(), detectClaudeBackend()]);
          return { codex, claude };
        }
        case 'subagents:wakeupStatus': {
          const { enabled, nativeWakeup } = config.get().subagents;
          return probeWakeupCapability(paths, enabled && nativeWakeup);
        }
      }
    }

    function apply(value: AetherConfig) {
      const flags = value.telemetry;
      telemetryEnabled =
        value.enabled &&
        flags.enabled &&
        (flags.showQuota5h ||
          flags.showQuotaWeekly ||
          flags.showContext ||
          flags.showSpeed ||
          flags.showCacheHit ||
          flags.showTurnFooter ||
          flags.showTurnTiming);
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
    stops.push(config.subscribe(apply));
    stops.push(
      partitions.watch((state) => {
        if (!stopped && config.get().enabled) push({ event: 'partitions:updated', data: state });
      }, report('Partitions')),
    );
    stops.push(
      mascots.watch((data) => {
        if (!stopped && config.get().enabled) push({ event: 'assets:mascotsUpdated', data });
      }),
    );
    stops.push(
      assets.watch((event) => {
        const value = config.get();
        if (
          !value.enabled ||
          (event.data.status !== 'symlink' &&
            (event.event === 'assets:cssUpdated'
              ? !value.customCssEnabled
              : !value.customI18nHotReload))
        )
          return;
        push(event);
      }, report('Assets')),
    );
    stops.push(
      watchFile(
        bundleFile,
        () => {
          if (restartIfChanged()) return;
          const next = readBundle(bundleFile);
          if (next.bundleHash === bundle.bundleHash) return;
          bundle = next;
          log('info', 'Injected bundle changed');
          for (const target of targets.values()) reloadRenderer(target);
        },
        report('Bundle'),
      ),
    );

    let hostVersionCache:
      | { port: number | undefined; expires: number; result: ReturnType<typeof detectHostVersion> }
      | undefined;
    function readHostVersion() {
      const endpoint = targets.keys().next().value;
      const url = endpoint && URL.parse(endpoint);
      const port = url ? Number(url.port || 80) : undefined;
      if (
        hostVersionCache &&
        hostVersionCache.port === port &&
        hostVersionCache.expires > Date.now()
      )
        return hostVersionCache.result;
      const result = detectHostVersion(port === undefined ? {} : { port });
      hostVersionCache = { port, result, expires: Date.now() + 30_000 };
      return result;
    }

    let loggedRelaunchSkip = false;
    let healthyTimer: NodeJS.Timeout | undefined;
    function confirmStartup() {
      if (!healthyTimer || stopped) return;
      clearTimeout(healthyTimer);
      healthyTimer = undefined;
      try {
        updater.confirmHealthyStartup();
      } catch (error) {
        report('Update health confirmation')(error);
      }
    }

    async function poll() {
      try {
        if (!config.get().enabled) return;
        void pollTelemetry().catch(report('Telemetry'));
        const list = await discover(paths.portFile).catch(async () => {
          if (!stopped && !hadPort && !validatingUpdate) {
            const { enabled, runtime } = config.get();
            if (await launcher.maybeRelaunch(enabled && runtime.autoRelaunchWithDebugPort, false)) {
              log('info', 'Requested macOS relaunch');
            } else if (!loggedRelaunchSkip) {
              const reason = launcher.lastSkipReason();
              if (reason) {
                log('info', `Skipped macOS relaunch (${reason})`);
                loggedRelaunchSkip = true;
              }
            }
          }
          log('debug', 'Waiting for CDP');
          return null;
        });
        if (!list || stopped || !config.get().enabled) return;
        if (!hadPort) {
          launcher.recordConnected();
          log('info', 'CDP available');
        }
        hadPort = true;
        const live = new Set(list.map((target) => target.webSocketDebuggerUrl));
        for (const [url, { cdp }] of targets) {
          if (!live.has(url)) {
            targets.delete(url);
            void cdp.teardown();
          }
        }
        for (const target of list) {
          const url = target.webSocketDebuggerUrl;
          let session = targets.get(url);
          if (!session) {
            const attached: AttachedTarget = {
              selection: { conversationId: null },
              cdp: createTargetFsm(
                target,
                connect,
                (request, afterReply) => handle(request, attached, afterReply),
                report('CDP target'),
                (message) => log('info', message),
              ),
            };
            targets.set(url, attached);
            session = attached;
          }
          if (session.cdp.state === 'DISCONNECTED') {
            session.selection = { conversationId: null };
            void session.cdp.attach(bundle);
          } else if (session.cdp.state === 'ACTIVE') {
            confirmStartup();
          }
        }
      } catch (error) {
        report('CDP discovery')(error);
      } finally {
        if (!stopped) timer = setTimeout(poll, 1500);
      }
    }
    relay = createWakeupRelayServer(paths).catch(report('Wakeup relay startup'));
    log('info', `Starting agy-aether v${VERSION} (${mode})`);
    if (validatingUpdate) {
      // A disabled plugin or a host without CDP can still complete Sidecar initialization.
      healthyTimer = setTimeout(confirmStartup, 3000);
      stops.push(() => clearTimeout(healthyTimer));
    }
    const updateTimer = setTimeout(() => {
      const value = config.get();
      if (value.enabled && value.runtime.autoCheckUpdates && !restarting)
        void updater.check().catch(report('Update check'));
    }, 15_000);
    stops.push(() => clearTimeout(updateTimer));
    void poll();
    return stop;
  } catch (error) {
    try {
      if (activeUpdater?.rollbackPendingUpdate()) {
        report('Startup failed, restored previous version')(error);
        restart();
        return stop;
      }
    } catch (rollbackError) {
      report('Update rollback failed')(rollbackError);
    }
    for (const close of stops) close();
    release();
    throw error;
  }
}

function getDirectEntry() {
  const entry = process.argv[1];
  if (!entry) return;
  try {
    if (realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry)) return resolve(entry);
  } catch {
    return;
  }
}

const directEntry = getDirectEntry();
if (directEntry) {
  function shutdown() {
    return stop();
  }
  // The startup log may prompt the host to send a signal immediately.
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const stop = startSidecar();
}
