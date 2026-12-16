import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import type { Transport } from '../src/cdp/cdp-client.ts';
import { installNativeMenuHook } from '../src/cdp/native-menu-hook.ts';
import { localizeNativeMenuItems } from '../src/injected/i18n-engine.ts';

const contextId = 4;
const location = { scriptId: '22', lineNumber: 68, columnNumber: 16 };
const breakpointId = 'menu-probe';
const callFrameId = 'anchor-frame';
const label = 'Rename';
const localized = '重命名';
const menu = [{ label }];
const setVarDetail = 'var=e, scope=3, method=setVar, sig=function(arity=0)';

function remoteFunction(objectId: string, description: string) {
  return { type: 'function', objectId, description };
}

const originalSource =
  'function e(...args) { const signature = "showContextMenu: Failed to display native context menu"; return capture(this, args, signature); }';

class MenuTransport implements Transport {
  calls: { method: string; params: Record<string, unknown> }[] = [];
  listeners = new Map<string, (params: Record<string, unknown>) => void>();
  menuCalls: { owner: unknown; args: unknown[] }[] = [];
  original = (owner: unknown, args: unknown[]) => {
    this.menuCalls.push({ owner, args: Array.from(args) });
    return 42;
  };
  bridge = Object.freeze({
    showContextMenu: function (this: unknown, ...args: unknown[]) {
      return [this, ...args];
    },
  });
  globals = {
    electronNative: this.bridge,
    createFileRoute: (() => {}) as (() => void) | undefined,
    createLazyFileRoute: (() => {}) as (() => void) | undefined,
    capture: this.original,
    e: undefined as unknown,
    __aetherNativeMenuHooked: false,
    __aetherNativeMenuTranslate: (items: unknown) =>
      localizeNativeMenuItems(items, (value) => (value === label ? localized : value)),
    __aetherNativeMenuTrampoline: undefined as ((...args: unknown[]) => unknown) | undefined,
  };
  realm = createContext(this.globals);
  shadow = () => 'shadow';
  innerScope = { e: this.shadow as unknown };
  outerScope = { e: undefined as unknown };
  replace: ((...args: unknown[]) => unknown) | undefined;
  finishTrigger?: () => void;
  mode:
    | 'success'
    | 'missing'
    | 'ambiguous'
    | 'lazy'
    | 'fallback'
    | 'snapshot'
    | 'no-write'
    | 'set-error'
    | 'enable-error'
    | 'no-pause' = 'success';

  on(method: string, listener: (params: Record<string, unknown>) => void) {
    this.listeners.set(method, listener);
    return () => this.listeners.delete(method);
  }

  async send(method: string, params: Record<string, unknown> = {}) {
    this.calls.push({ method, params });
    switch (method) {
      case 'Runtime.evaluate': {
        assert.equal(params.contextId, contextId);
        assert.equal(typeof params.expression, 'string');
        const expression = String(params.expression);
        if (expression.includes("('/__aether_menu_probe')")) {
          if (this.mode === 'lazy') assert.match(expression, /createLazyFileRoute/);
          if (this.mode !== 'no-pause') {
            const listener = this.listeners.get('Debugger.paused');
            listener?.({ hitBreakpoints: ['an-unrelated-breakpoint'] });
            listener?.({
              hitBreakpoints: [breakpointId],
              callFrames: [
                {
                  callFrameId,
                  location,
                  scopeChain: [
                    { type: 'block' },
                    { type: 'local' },
                    { type: 'closure', object: { objectId: 'inner-scope' } },
                    { type: 'closure', object: { objectId: 'outer-scope' } },
                    { type: 'script' },
                  ],
                },
              ],
            });
          }
          await new Promise<void>((resolve) => {
            this.finishTrigger = resolve;
          });
          return {};
        }
        const value: unknown = runInContext(expression, this.realm);
        if (typeof value === 'function') {
          if (expression === 'globalThis.__aetherNativeMenuTrampoline') {
            assert.equal(params.returnByValue, false);
            assert.equal(params.silent, true);
            return { result: remoteFunction('trampoline', 'trampoline') };
          }
          const anchor = expression.includes('createLazyFileRoute') ? 'lazy-anchor' : 'anchor';
          if (this.mode === 'lazy' && anchor === 'anchor') return { result: { type: 'undefined' } };
          return { result: remoteFunction(anchor, 'createFileRoute') };
        }
        return { result: { value } };
      }
      case 'Runtime.getProperties': {
        assert.equal(params.generatePreview, false);
        if (params.objectId === 'anchor' || params.objectId === 'lazy-anchor') {
          assert.equal(params.ownProperties, false);
          return {
            internalProperties: [
              { name: '[[FunctionLocation]]', value: { value: location } },
              { name: '[[Scopes]]', value: { objectId: 'scopes' } },
            ],
          };
        }
        if (params.objectId === 'scopes') {
          assert.equal(params.ownProperties, true);
          return {
            result: [
              {
                name: '0',
                value: {
                  subtype: 'internal#scope',
                  description: 'Closure (routes)',
                  objectId: 'closure',
                },
              },
              {
                name: '1',
                value: { subtype: 'internal#scope', description: 'Script', objectId: 'script' },
              },
              { name: '2', value: { description: 'Global', objectId: 'global' } },
            ],
          };
        }
        assert.fail(`Unexpected property expansion of ${String(params.objectId)}`);
        break;
      }
      case 'Runtime.callFunctionOn': {
        assert.equal(params.returnByValue, true);
        assert.equal(params.silent, true);
        const declaration = String(params.functionDeclaration);
        if (params.objectId !== 'anchor' && params.objectId !== 'lazy-anchor') {
          const check = runInContext(`(${declaration})`, this.realm) as (
            this: unknown,
            name: string,
            wrapped: boolean,
          ) => unknown;
          const scope =
            params.objectId === 'inner-scope'
              ? this.innerScope
              : params.objectId === 'outer-scope'
                ? this.outerScope
                : { object: { e: this.replace } };
          const wrapped = params.objectId === 'closure';
          assert.deepEqual(params.arguments, [{ value: 'e' }, { value: wrapped }]);
          return { result: { value: check.call(scope, 'e', wrapped) } };
        }
        assert.deepEqual(params.arguments, [
          { objectId: 'closure' },
          { value: 'closure' },
          { objectId: 'script' },
          { value: 'script' },
        ]);
        const prepare = runInContext(`(${declaration})`, this.realm) as (
          ...args: unknown[]
        ) => unknown;
        const original: unknown = runInContext(`(${originalSource})`, this.realm);
        const large: unknown = runInContext(
          `(${originalSource.replace('return', ' '.repeat(600) + 'return')})`,
          this.realm,
        );
        const object = Object.defineProperty(
          this.mode === 'missing' ? { large } : { large, e: original },
          'getter',
          { enumerable: true, get: () => assert.fail('Should not read binding through a getter') },
        );
        this.outerScope.e = original;
        this.globals.e = this.mode === 'fallback' ? original : this.shadow;
        const alias: unknown =
          this.mode === 'ambiguous' ? runInContext(`(${originalSource})`, this.realm) : original;
        const value = prepare(
          { type: 'closure', name: 'routes', object },
          'closure',
          { type: 'script', name: '', object: this.mode === 'missing' ? {} : { alias } },
          'script',
        );
        if (value !== undefined) {
          assert.deepEqual(JSON.parse(JSON.stringify(value)), {
            variableName: 'e',
            scopeType: 'closure',
            scopeIndex: 0,
            detail: 'function(arity=0)',
          });
          assert.ok(JSON.stringify(value).length < 100);
          assert.equal(typeof this.globals.__aetherNativeMenuTrampoline, 'function');
          assert.equal(runInContext('globalThis.__aetherNativeMenuOriginal', this.realm), original);
        }
        return { result: { value } };
      }
      case 'Debugger.enable':
        assert.deepEqual(params, { maxScriptsCacheSize: 1 });
        if (this.mode === 'enable-error') throw new Error('Debugger.enable failed');
        return {};
      case 'Debugger.setBreakpoint':
        assert.deepEqual(params, { location });
        return { breakpointId };
      case 'Debugger.setVariableValue': {
        if (this.mode === 'fallback' || this.mode === 'set-error')
          throw new Error('fixture could not update binding');
        if (params.scopeNumber === 2) {
          this.innerScope.e = this.globals.__aetherNativeMenuTrampoline;
          return {};
        }
        assert.equal(params.scopeNumber, 3);
        if (this.mode === 'no-write') return {};
        this.replace = this.globals.__aetherNativeMenuTrampoline;
        if (this.mode !== 'snapshot') this.outerScope.e = this.replace;
        return {};
      }
      case 'Debugger.evaluateOnCallFrame': {
        assert.equal(params.callFrameId, callFrameId);
        assert.equal(params.returnByValue, true);
        const value: unknown = runInContext(String(params.expression), this.realm);
        if (value === true) {
          assert.equal(this.globals.e, this.globals.__aetherNativeMenuTrampoline);
          this.replace = this.globals.__aetherNativeMenuTrampoline;
        }
        return { result: { value } };
      }
      case 'Debugger.removeBreakpoint':
        assert.deepEqual(params, { breakpointId });
        return {};
      case 'Debugger.resume':
        this.finishTrigger?.();
        return {};
      case 'Debugger.disable':
      case 'Runtime.releaseObjectGroup':
        return {};
      default:
        throw new Error(`Unexpected command ${method}`);
    }
  }

  close() {}
}

function debugCommands(socket: MenuTransport) {
  return socket.calls
    .filter(({ method }) => method.startsWith('Debugger.'))
    .map(({ method }) => method);
}

test('skips the shadowed inner binding and updates only the outer closure', async () => {
  const socket = new MenuTransport();
  const first = installNativeMenuHook(socket, contextId);
  assert.equal(installNativeMenuHook(socket, contextId), first);
  assert.deepEqual(await first, { hooked: true, reason: 'ok', detail: setVarDetail });
  assert.equal(socket.innerScope.e, socket.shadow);
  assert.equal(socket.outerScope.e, socket.replace);
  assert.equal(Object.hasOwn(socket.globals, '__aetherNativeMenuOriginal'), false);
  assert.deepEqual(debugCommands(socket), [
    'Debugger.enable',
    'Debugger.setBreakpoint',
    'Debugger.setVariableValue',
    'Debugger.removeBreakpoint',
    'Debugger.resume',
    'Debugger.disable',
  ]);
  assert.deepEqual(
    socket.calls
      .filter(({ method }) => method === 'Debugger.setVariableValue')
      .map(({ params }) => params),
    [
      {
        scopeNumber: 3,
        callFrameId,
        variableName: 'e',
        newValue: { objectId: 'trampoline' },
      },
    ],
  );
  assert.deepEqual(
    socket.calls
      .filter(({ method }) => method === 'Runtime.getProperties')
      .map(({ params }) => params.objectId),
    ['anchor', 'scopes'],
  );
  assert.equal(socket.listeners.has('Debugger.paused'), false);
  const group = socket.calls.find(({ method }) => method === 'Runtime.evaluate')?.params
    .objectGroup;
  assert.equal(typeof group, 'string');
  assert.deepEqual(socket.calls.at(-1), {
    method: 'Runtime.releaseObjectGroup',
    params: { objectGroup: group },
  });
  assert.ok(socket.globals.__aetherNativeMenuHooked);
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: true,
    reason: 'already_hooked',
  });
  assert.equal(debugCommands(socket).filter((method) => method === 'Debugger.enable').length, 1);

  const receiver = {};
  assert.equal(socket.replace?.call(receiver, menu, 9), 42);
  const translatedCall = socket.menuCalls.at(-1);
  assert.equal(translatedCall?.owner, receiver);
  assert.deepEqual(JSON.parse(JSON.stringify(translatedCall?.args)), [[{ label: localized }], 9]);
  for (const field of ['items', 'menu', 'template']) {
    assert.equal(socket.replace?.call(receiver, { [field]: menu }, menu), 42);
    assert.deepEqual(socket.menuCalls.at(-1)?.args, [{ [field]: [{ label: localized }] }, menu]);
    assert.equal(socket.menuCalls.at(-1)?.args[1], menu);
  }
  const options = { x: 4 };
  assert.equal(socket.replace?.call(receiver, options, menu), 42);
  assert.deepEqual(socket.menuCalls.at(-1)?.args, [options, [{ label: localized }]]);
  assert.equal(socket.menuCalls.at(-1)?.args[0], options);
  socket.globals.__aetherNativeMenuTranslate = () => {
    throw new Error('fixture override');
  };
  assert.equal(socket.replace?.call(receiver, menu, 9), 42);
  assert.equal(socket.menuCalls.at(-1)?.args[0], menu);
  assert.equal(socket.replace?.call(receiver), 42);
  assert.deepEqual(JSON.parse(JSON.stringify(socket.menuCalls.at(-1)?.args)), []);
});

test('reinspects the anchor when the paused scope still contains the original snapshot', async () => {
  const socket = new MenuTransport();
  socket.mode = 'snapshot';
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: true,
    reason: 'ok',
    detail: setVarDetail,
  });
  assert.notEqual(socket.outerScope.e, socket.replace);
  assert.equal(socket.calls.filter(({ method }) => method === 'Runtime.getProperties').length, 4);
});

test('reports failure when the acknowledged scope write leaves the original binding in place', async () => {
  const socket = new MenuTransport();
  socket.mode = 'no-write';
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: false,
    reason: 'replace_failed',
  });
  assert.equal(socket.globals.__aetherNativeMenuHooked, false);
  assert.equal(socket.globals.e, socket.shadow);
  assert.equal(Object.hasOwn(socket.globals, '__aetherNativeMenuOriginal'), false);
});

test('skips debug work when the renderer directly proxies menus', async () => {
  const socket = new MenuTransport();
  const showContextMenu = Object.assign(() => [], { __aetherNativeMenuProxy: true });
  socket.globals.electronNative = { showContextMenu };
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: true,
    reason: 'direct_proxy',
  });
  assert.deepEqual(debugCommands(socket), []);
  assert.deepEqual(
    socket.calls.map(({ method }) => method),
    ['Runtime.evaluate', 'Runtime.evaluate', 'Runtime.releaseObjectGroup'],
  );
});

test('falls back to createLazyFileRoute and reports missing anchors and bindings', async () => {
  const socket = new MenuTransport();
  socket.mode = 'lazy';
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: true,
    reason: 'ok',
    detail: setVarDetail,
  });
  const noAnchor = new MenuTransport();
  noAnchor.globals.createFileRoute = undefined;
  noAnchor.globals.createLazyFileRoute = undefined;
  assert.deepEqual(await installNativeMenuHook(noAnchor, contextId), {
    hooked: false,
    reason: 'anchor_missing',
  });
  for (const mode of ['missing', 'ambiguous'] as const) {
    const absent = new MenuTransport();
    absent.mode = mode;
    assert.deepEqual(await installNativeMenuHook(absent, contextId), {
      hooked: false,
      reason: 'binding_missing',
    });
    assert.deepEqual(debugCommands(absent), []);
    assert.equal(absent.calls.at(-1)?.method, 'Runtime.releaseObjectGroup');
    assert.equal(absent.globals.__aetherNativeMenuHooked, false);
  }
});

test('assigns through the paused frame when the resolved binding is the original', async () => {
  const socket = new MenuTransport();
  socket.mode = 'fallback';
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: true,
    reason: 'ok',
    detail: 'var=e, scope=frame, method=eval, sig=function(arity=0)',
  });
  assert.deepEqual(debugCommands(socket).slice(2, 4), [
    'Debugger.setVariableValue',
    'Debugger.evaluateOnCallFrame',
  ]);
  assert.equal(socket.replace?.(menu), 42);
  assert.deepEqual(JSON.parse(JSON.stringify(socket.menuCalls.at(-1)?.args)), [
    [{ label: localized }],
  ]);
});

test('sends debugger cleanup even when Debugger.enable rejects', async () => {
  const socket = new MenuTransport();
  socket.mode = 'enable-error';
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: false,
    reason: 'error',
  });
  assert.deepEqual(debugCommands(socket), [
    'Debugger.enable',
    'Debugger.resume',
    'Debugger.disable',
  ]);
  assert.equal(socket.globals.__aetherNativeMenuTrampoline, undefined);
  assert.equal(Object.hasOwn(socket.globals, '__aetherNativeMenuOriginal'), false);
});

test('clears the breakpoint, listener, debugger and object group after variable replacement fails', async () => {
  const socket = new MenuTransport();
  socket.mode = 'set-error';
  assert.deepEqual(await installNativeMenuHook(socket, contextId), {
    hooked: false,
    reason: 'replace_failed',
  });
  assert.deepEqual(debugCommands(socket).slice(-3), [
    'Debugger.removeBreakpoint',
    'Debugger.resume',
    'Debugger.disable',
  ]);
  assert.equal(socket.calls.at(-1)?.method, 'Runtime.releaseObjectGroup');
  assert.equal(socket.globals.__aetherNativeMenuHooked, false);
  assert.equal(socket.globals.__aetherNativeMenuTrampoline, undefined);
  assert.equal(socket.globals.e, socket.shadow);
  assert.equal(Object.hasOwn(socket.globals, '__aetherNativeMenuOriginal'), false);
  assert.equal(socket.listeners.has('Debugger.paused'), false);
});

test('expires a probe awaiting its pause and still sends debugger cleanup commands', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const socket = new MenuTransport();
  socket.mode = 'no-pause';
  const outcome = installNativeMenuHook(socket, contextId);
  while (!socket.finishTrigger) await Promise.resolve();
  t.mock.timers.tick(4600);
  assert.deepEqual(await outcome, { hooked: false, reason: 'pause_timeout' });
  assert.deepEqual(debugCommands(socket).slice(-3), [
    'Debugger.removeBreakpoint',
    'Debugger.resume',
    'Debugger.disable',
  ]);
  assert.equal(socket.calls.at(-1)?.method, 'Runtime.releaseObjectGroup');
  assert.equal(socket.listeners.has('Debugger.paused'), false);
  assert.equal(Object.hasOwn(socket.globals, '__aetherNativeMenuOriginal'), false);
});
