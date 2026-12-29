import {
  MODULE_BREAKER_THRESHOLD,
  MODULE_BREAKER_WINDOW_MS,
  sanitizeModuleError,
  type ModuleHealthEntry,
  type RendererModuleId,
} from '../shared/compat.ts';
import type { RendererContext, RendererModule, RendererState } from './index.ts';

export function createRendererSupervisor(
  modules: ReadonlyMap<RendererModuleId, RendererModule>,
  warn: () => void,
  now = Date.now,
) {
  const entries = [...modules].map(([id, module]) => ({
    module,
    health: { id, status: 'disabled', errorCount: 0 } as ModuleHealthEntry,
    errors: [] as number[],
    mounted: false,
  }));
  let warned = false;
  let active = false;
  let rendering = false;

  function attempt(entry: (typeof entries)[number], run: () => void, cleanup = true) {
    try {
      run();
      return true;
    } catch (error) {
      const time = now();
      const recent = entry.errors.filter((stamp) => stamp > time - MODULE_BREAKER_WINDOW_MS);
      recent.push(time);
      entry.errors = recent;
      entry.health.errorCount = recent.length;
      if (recent.length >= MODULE_BREAKER_THRESHOLD && entry.health.status === 'healthy') {
        entry.health.status = 'degraded';
        entry.health.degradedReason = sanitizeModuleError(error);
        entry.health.degradedAt = time;
        entry.mounted = false;
        if (cleanup) attempt(entry, () => entry.module.unmount(), false);
        if (!warned) {
          warned = true;
          try {
            warn();
          } catch {
            // Notification failure cannot interrupt the remaining modules.
          }
        }
      }
      return false;
    }
  }

  return {
    getModuleHealth(): readonly ModuleHealthEntry[] {
      const time = now();
      return entries.map(({ health, errors }) => ({
        ...health,
        ...(health.status === 'healthy'
          ? { errorCount: errors.filter((stamp) => stamp > time - MODULE_BREAKER_WINDOW_MS).length }
          : {}),
      }));
    },
    render(state: RendererState, context: RendererContext) {
      if (rendering) return;
      rendering = true;
      try {
        if (!active) {
          active = true;
          for (const entry of entries) {
            entry.errors = [];
            entry.health = { id: entry.health.id, status: 'healthy', errorCount: 0 };
          }
        }
        for (const entry of entries) {
          if (entry.health.status === 'degraded') continue;
          if (entry.mounted) attempt(entry, () => entry.module.update(state));
          else {
            entry.mounted = attempt(entry, () => entry.module.mount(state, context));
            if (!entry.mounted && entry.health.status === 'healthy')
              attempt(entry, () => entry.module.unmount(), false);
          }
        }
      } finally {
        rendering = false;
      }
    },
    disable() {
      if (!active) return;
      active = false;
      for (const entry of entries.slice().reverse()) {
        if (entry.mounted) attempt(entry, () => entry.module.unmount(), false);
        entry.mounted = false;
        entry.health = { id: entry.health.id, status: 'disabled', errorCount: 0 };
      }
    },
  };
}
