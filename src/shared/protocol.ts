import { sanitizeConfig, type AetherConfig } from './config.ts';

export const VERSION = '0.1.0';
export const BINDING = '__aetherBridge';

export type ConfigPatch = {
  [K in Exclude<keyof AetherConfig, 'configVersion'>]?: AetherConfig[K] extends object
    ? Partial<AetherConfig[K]>
    : AetherConfig[K];
};

export interface Asset<T> {
  path: string;
  bytes: number;
  status: 'ready' | 'missing' | 'invalid' | 'tooLarge' | 'unreadable';
  content: T;
}
export interface Assets {
  dataDir: string;
  customCss: Asset<string>;
  customI18n: Asset<Record<string, string>>;
}
export interface AssetAction {
  target: keyof Assets;
  action: 'open' | 'reveal';
}
export interface LauncherStatus {
  supported: boolean;
  path: string;
  installed: boolean;
}
export interface RuntimeStatus {
  version: string;
  connected: boolean;
  circuitOpen: boolean;
  mode: 'dev' | 'installed';
}

export interface RpcResults {
  'config:get': AetherConfig;
  'config:patch': AetherConfig;
  'config:reset': AetherConfig;
  'assets:get': Assets;
  'assets:open': null;
  'fonts:listSystem': string[];
  'launcher:status': LauncherStatus;
  'launcher:create': LauncherStatus;
  'launcher:remove': LauncherStatus;
  'runtime:status': RuntimeStatus;
}

type Params = { 'config:patch': ConfigPatch; 'assets:open': AssetAction };
type Method = keyof RpcResults;
type Id = string | number;
export type RpcRequest = {
  [M in Method]: { id: Id; method: M } & (M extends keyof Params
    ? { params: Params[M] }
    : { params?: never });
}[Method];
export type RpcResponse<M extends Method = Method> = { id: Id } & (
  { ok: true; result: RpcResults[M] } | { ok: false; error: string }
);
export type PushEvent =
  | { event: 'config:updated'; data: AetherConfig }
  | { event: 'assets:cssUpdated'; data: Assets['customCss'] }
  | { event: 'assets:i18nUpdated'; data: Assets['customI18n'] }
  | { event: 'runtime:teardown' };
export type Downstream = RpcResponse | PushEvent;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function matchesPatch(value: unknown, sanitized: Record<string, unknown>): boolean {
  return (
    isRecord(value) &&
    Object.entries(value).every(([key, entry]) => {
      if (key === 'configVersion' || !Object.hasOwn(sanitized, key)) return false;
      const field = sanitized[key];
      if (isRecord(field)) return matchesPatch(entry, field);
      if (typeof field === 'number') return Number.isFinite(entry);
      if (typeof entry === 'string') return entry.trim() === field;
      return entry === field;
    })
  );
}

export function decodeRequest(payload: string): RpcRequest | null {
  let request: unknown;
  try {
    request = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isRecord(request)) return null;
  const { id, method, params } = request;
  if ((typeof id !== 'string' || !id) && !(typeof id === 'number' && Number.isSafeInteger(id)))
    return null;
  switch (method) {
    case 'config:patch':
      if (!matchesPatch(params, { ...sanitizeConfig(params) })) return null;
      return { id, method, params: params as ConfigPatch };
    case 'assets:open': {
      if (!isRecord(params)) return null;
      const { target, action } = params;
      if (target !== 'dataDir' && target !== 'customCss' && target !== 'customI18n') return null;
      if (action !== 'open' && action !== 'reveal') return null;
      return { id, method, params: { target, action } };
    }
    case 'config:get':
    case 'config:reset':
    case 'assets:get':
    case 'fonts:listSystem':
    case 'launcher:status':
    case 'launcher:create':
    case 'launcher:remove':
    case 'runtime:status':
      return params === undefined ? { id, method } : null;
    default:
      return null;
  }
}

export function dispatchExpression(message: Downstream): string {
  return `window.__aether?.dispatch(JSON.parse(${JSON.stringify(JSON.stringify(message))}))`;
}
