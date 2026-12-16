import { isRecord } from '../shared/protocol.ts';
import type { Transport } from './cdp-client.ts';

const anchors = ['createFileRoute', 'createLazyFileRoute'] as const;
const timeoutMs = 5000;
const cleanupMs = 400;
export type NativeMenuHookResult = {
  hooked: boolean;
  detail?: string;
  reason:
    | 'ok'
    | 'already_hooked'
    | 'direct_proxy'
    | 'anchor_missing'
    | 'binding_missing'
    | 'pause_timeout'
    | 'replace_failed'
    | 'error';
};
const inFlight = new WeakMap<
  Transport,
  { contextId: number; result: Promise<NativeMenuHookResult> }
>();
let nextProbe = 0;

type Anchor = (typeof anchors)[number];
type Send = Transport['send'];
type ScopeType = 'closure' | 'script';
interface MenuBinding {
  scopeType: ScopeType;
  scopeIndex: number;
  variableName: string;
  detail: string;
}

const directProxy = 'globalThis.electronNative?.showContextMenu?.__aetherNativeMenuProxy === true';
const alreadyHooked = 'globalThis.__aetherNativeMenuHooked === true';
const prepareTrampoline = `function (...scopes) {
  let original;
  let binding;
  for (let index = 0; index < scopes.length; index += 2) {
    const scope = scopes[index];
    const bindings = scope && typeof scope === 'object' && 'object' in scope &&
      scope.object && typeof scope.object === 'object' ? scope.object : scope;
    if (!bindings || typeof bindings !== 'object') continue;
    for (const name of Object.keys(bindings)) {
      const fn = Object.getOwnPropertyDescriptor(bindings, name)?.value;
      if (typeof fn !== 'function' || fn === original) continue;
      const source = Function.prototype.toString.call(fn);
      if (source.length >= 600 || !source.includes('showContextMenu') ||
          !source.includes('Failed to display native context menu')) continue;
      if (original) return;
      original = fn;
      const kind = source.startsWith('async function') ? 'async function' :
        source.startsWith('function') ? 'function' : 'callable';
      const arity = Object.getOwnPropertyDescriptor(fn, 'length')?.value;
      binding = {
        variableName: name, scopeType: scopes[index + 1], scopeIndex: index / 2,
        detail: Number.isSafeInteger(arity) && arity >= 0 ? kind + '(arity=' + arity + ')' : kind
      };
    }
  }
  if (!binding) return;
  globalThis.__aetherNativeMenuOriginal = original;
  globalThis.__aetherNativeMenuTrampoline = function (...args) {
    try {
      const translate = globalThis.__aetherNativeMenuTranslate;
      if (${alreadyHooked} && !(${directProxy}) && typeof translate === 'function') {
        const index = args.findIndex(arg => Array.isArray(arg) ||
          (arg && typeof arg === 'object' &&
            (Array.isArray(arg.items) || Array.isArray(arg.menu) || Array.isArray(arg.template))));
        if (index >= 0) args[index] = translate(args[index]);
      }
    } catch {}
    return Reflect.apply(original, this, args);
  };
  return binding;
}`;

function records(value: unknown) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function remoteId(value: unknown) {
  return isRecord(value) && typeof value.objectId === 'string' ? value.objectId : undefined;
}

function propertyValue(value: unknown, name: string) {
  return records(value).find((property) => property.name === name)?.value;
}

function breakpointLocation(value: unknown) {
  if (!isRecord(value) || !isRecord(value.value)) return;
  const { scriptId, lineNumber, columnNumber } = value.value;
  if (
    typeof scriptId === 'string' &&
    typeof lineNumber === 'number' &&
    typeof columnNumber === 'number'
  )
    return { scriptId, lineNumber, columnNumber };
}

async function inspectAnchor(send: Send, objectId: string) {
  const { internalProperties } = await send('Runtime.getProperties', {
    objectId,
    ownProperties: false,
    generatePreview: false,
  });
  const location = breakpointLocation(propertyValue(internalProperties, '[[FunctionLocation]]'));
  const scopesId = remoteId(propertyValue(internalProperties, '[[Scopes]]'));
  if (!location || !scopesId) return;
  const scopes = await send('Runtime.getProperties', {
    objectId: scopesId,
    ownProperties: true,
    generatePreview: false,
  });
  const args = records(scopes.result).flatMap(({ name, value }) => {
    if (typeof name !== 'string' || !/^\d+$/.test(name) || !isRecord(value)) return [];
    const scopeId = remoteId(value);
    const scopeType =
      typeof value.description === 'string'
        ? /^(Closure|Script)\b/i.exec(value.description)?.[0]?.toLowerCase()
        : undefined;
    if (!scopeId || !scopeType) return [];
    return [{ objectId: scopeId }, { value: scopeType }];
  });
  if (!args.length) return;
  return { location, args };
}

async function findMenuBinding(
  send: Send,
  objectId: string,
  args: NonNullable<Awaited<ReturnType<typeof inspectAnchor>>>['args'],
): Promise<MenuBinding | undefined> {
  // Remote scope handles can be passed into V8 without serializing any closure properties.
  const { result } = await send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: prepareTrampoline,
    arguments: args,
    returnByValue: true,
    silent: true,
  });
  if (!isRecord(result) || !isRecord(result.value)) return;
  const { variableName, scopeType, scopeIndex, detail } = result.value;
  if (
    typeof variableName === 'string' &&
    (scopeType === 'closure' || scopeType === 'script') &&
    typeof scopeIndex === 'number' &&
    Number.isInteger(scopeIndex) &&
    scopeIndex >= 0 &&
    scopeIndex * 2 < args.length &&
    typeof detail === 'string' &&
    detail.length <= 48 &&
    /^(?:async function|function|callable)(?:\(arity=\d+\))?$/.test(detail)
  )
    return { variableName, scopeType, scopeIndex, detail };
}

function pausedFrame(params: Record<string, unknown>, scriptId: string) {
  const frame = records(params.callFrames)[0];
  if (
    frame &&
    typeof frame.callFrameId === 'string' &&
    isRecord(frame.location) &&
    frame.location.scriptId === scriptId
  ) {
    return {
      callFrameId: frame.callFrameId,
      scopes: Array.isArray(frame.scopeChain) ? frame.scopeChain : [],
    };
  }
}

async function replaceBinding(
  send: Send,
  { callFrameId, scopes }: NonNullable<ReturnType<typeof pausedFrame>>,
  { variableName, scopeType, scopeIndex, detail }: MenuBinding,
  anchorId: string,
  trampolineId: string,
) {
  const identifier = /^[A-Za-z_$][\w$]*$/.test(variableName);
  const name = identifier ? variableName.slice(0, 48) : '<unavailable>';
  const candidates = scopes.flatMap((scope: unknown, scopeNumber) => {
    if (!isRecord(scope) || (scope.type !== 'closure' && scope.type !== 'script')) return [];
    const objectId = remoteId(scope.object);
    return objectId ? [{ scopeNumber, objectId, preferred: scope.type === scopeType }] : [];
  });
  async function matches(objectId: string, target: 'Original' | 'Trampoline', wrapped = false) {
    const { result } = await send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: `function (name, wrapped) {
        const expected = globalThis.__aetherNativeMenu${target};
        return typeof expected === 'function' &&
          Object.getOwnPropertyDescriptor(wrapped ? this.object : this, name)?.value === expected;
      }`,
      arguments: [{ value: variableName }, { value: wrapped }],
      returnByValue: true,
      silent: true,
    });
    return isRecord(result) && result.value === true;
  }
  candidates.sort((a, b) => Number(b.preferred) - Number(a.preferred));
  for (const { scopeNumber, objectId } of candidates) {
    try {
      if (!(await matches(objectId, 'Original'))) continue;
      await send('Debugger.setVariableValue', {
        callFrameId,
        scopeNumber,
        variableName,
        newValue: { objectId: trampolineId },
      });
      if (await matches(objectId, 'Trampoline'))
        return `var=${name}, scope=${scopeNumber}, method=setVar, sig=${detail}`;
      // V8 may keep paused scope objects as snapshots. Reinspect the anchor's matching scope.
      const fresh = await inspectAnchor(send, anchorId);
      const freshScopeId = remoteId(fresh?.args[scopeIndex * 2]);
      if (freshScopeId && (await matches(freshScopeId, 'Trampoline', true)))
        return `var=${name}, scope=${scopeNumber}, method=setVar, sig=${detail}`;
    } catch {
      // The anchor can have several scopes of the same type.
    }
  }
  if (!identifier) return;
  try {
    const { result } = await send('Debugger.evaluateOnCallFrame', {
      callFrameId,
      expression: `${variableName} === globalThis.__aetherNativeMenuOriginal &&
        (${variableName} = globalThis.__aetherNativeMenuTrampoline,
         ${variableName} === globalThis.__aetherNativeMenuTrampoline)`,
      returnByValue: true,
      silent: true,
    });
    if (isRecord(result) && result.value === true)
      return `var=${name}, scope=frame, method=eval, sig=${detail}`;
  } catch {
    // Some bindings cannot be assigned from the paused frame.
  }
}

async function probe(
  socket: Transport,
  contextId: number,
  started: number,
): Promise<NativeMenuHookResult> {
  const probeMs = timeoutMs - cleanupMs - (performance.now() - started);
  if (probeMs <= 0) return { hooked: false, reason: 'error' };
  const objectGroup = `aether-native-menu-${contextId}-${++nextProbe}`;
  const timeout = new Error('Native menu hook expired');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(timeout);
    }, probeMs);
  });
  const send: Send = (method, params) =>
    expired ? Promise.reject(timeout) : Promise.race([socket.send(method, params), deadline]);
  const evaluate = (expression: string) =>
    send('Runtime.evaluate', { expression, contextId, objectGroup, silent: true });

  let debuggerRequested = false;
  let trampolineRequested = false;
  let breakpointId: string | undefined;
  let removeListener: (() => void) | undefined;
  let waitingForPause = false;
  let detail: string | undefined;
  let marked = false;

  async function attempt(): Promise<NativeMenuHookResult['reason']> {
    let foundAnchor = false;
    for (const anchor of anchors) {
      const { result } = await evaluate(`(${alreadyHooked}) ? 'already_hooked' :
        (${directProxy}) ? 'direct_proxy' : globalThis.${anchor}`);
      if (!isRecord(result)) continue;
      if (result.value === 'already_hooked' || result.value === 'direct_proxy') return result.value;
      const objectId = remoteId(result);
      if (!objectId || result.type !== 'function') continue;
      foundAnchor = true;
      const inspected = await inspectAnchor(send, objectId);
      if (!inspected) continue;
      trampolineRequested = true;
      const binding = await findMenuBinding(send, objectId, inspected.args);
      if (!binding) continue;
      return await replaceAtBreakpoint(anchor, objectId, inspected.location, binding);
    }
    return foundAnchor ? 'binding_missing' : 'anchor_missing';
  }

  async function replaceAtBreakpoint(
    anchor: Anchor,
    anchorId: string,
    location: NonNullable<ReturnType<typeof breakpointLocation>>,
    binding: MenuBinding,
  ): Promise<NativeMenuHookResult['reason']> {
    const trampoline = await send('Runtime.evaluate', {
      expression: 'globalThis.__aetherNativeMenuTrampoline',
      contextId,
      objectGroup,
      returnByValue: false,
      silent: true,
    });
    const trampolineId = remoteId(trampoline.result);
    if (!trampolineId) return 'error';

    debuggerRequested = true;
    await send('Debugger.enable', { maxScriptsCacheSize: 1 });
    const breakpoint = await send('Debugger.setBreakpoint', { location });
    if (typeof breakpoint.breakpointId !== 'string') return 'error';
    breakpointId = breakpoint.breakpointId;
    const hit = breakpointId;
    const paused = new Promise<ReturnType<typeof pausedFrame>>((resolve) => {
      removeListener = socket.on('Debugger.paused', (params) => {
        if (Array.isArray(params.hitBreakpoints) && params.hitBreakpoints.includes(hit))
          resolve(pausedFrame(params, location.scriptId));
      });
    });
    // Runtime.evaluate completes after the breakpoint resumes.
    waitingForPause = true;
    const trigger = evaluate(`void globalThis.${anchor}('/__aether_menu_probe')`);
    const frame = await Promise.race([paused, trigger.then(() => undefined)]);
    waitingForPause = false;
    if (!frame) return 'pause_timeout';
    detail = await replaceBinding(send, frame, binding, anchorId, trampolineId);
    return detail ? 'ok' : 'replace_failed';
  }

  let reason: NativeMenuHookResult['reason'];
  try {
    reason = await attempt();
  } catch (error) {
    reason = waitingForPause && error === timeout ? 'pause_timeout' : 'error';
  } finally {
    clearTimeout(timer);
    removeListener?.();
    const cleanup = (method: string, params?: Record<string, unknown>) =>
      Promise.resolve().then(() => socket.send(method, params));
    const pending: Promise<unknown>[] = [];
    if (debuggerRequested) {
      if (breakpointId) pending.push(cleanup('Debugger.removeBreakpoint', { breakpointId }));
      pending.push(cleanup('Debugger.resume'), cleanup('Debugger.disable'));
    }
    const finalize = detail
      ? 'globalThis.__aetherNativeMenuHooked = true'
      : trampolineRequested
        ? 'delete globalThis.__aetherNativeMenuTrampoline'
        : '';
    pending.push(
      cleanup('Runtime.evaluate', {
        contextId,
        returnByValue: true,
        silent: true,
        expression: `delete globalThis.__aetherNativeMenuOriginal; ${finalize}`,
      }).then(({ result }) => {
        marked = isRecord(result) && result.value === true;
      }),
    );
    pending.push(cleanup('Runtime.releaseObjectGroup', { objectGroup }));
    const remaining = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, Math.max(0, timeoutMs - (performance.now() - started)));
    });
    await Promise.race([Promise.allSettled(pending), remaining]);
    clearTimeout(timer);
  }
  if (reason === 'ok' && !marked) reason = 'error';
  return {
    hooked: reason === 'ok' || reason === 'already_hooked' || reason === 'direct_proxy',
    reason,
    ...(reason === 'ok' && detail ? { detail } : {}),
  };
}

export function installNativeMenuHook(
  socket: Transport,
  contextId: number,
): Promise<NativeMenuHookResult> {
  const active = inFlight.get(socket);
  if (active?.contextId === contextId) return active.result;
  const started = performance.now();
  const result = (
    active
      ? active.result.then(() => probe(socket, contextId, started))
      : probe(socket, contextId, started)
  )
    .catch((): NativeMenuHookResult => ({ hooked: false, reason: 'error' }))
    .finally(() => {
      if (inFlight.get(socket)?.result === result) inFlight.delete(socket);
    });
  inFlight.set(socket, { contextId, result });
  return result;
}
