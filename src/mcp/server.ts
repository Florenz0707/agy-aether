import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { watchFile } from '../core/atomic-fs.ts';
import { resolvePaths } from '../core/paths.ts';
import { isRecord, VERSION } from '../shared/protocol.ts';
import {
  REASONING_EFFORTS,
  SUBAGENT_PERMISSIONS,
  redactSensitiveText,
} from '../shared/subagents.ts';
import { createMcpDiagnostics } from './diagnostics.ts';
import { killActiveProcessGroups } from './providers/process.ts';
import {
  createWorkerManager,
  type AskInput,
  type RunWorkerInput,
  type WaitWorkersInput,
} from './worker-manager.ts';

const PROTOCOL_VERSIONS: readonly string[] = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];
const SHUTDOWN_TIMEOUT_MS = 3000;
const SHUTDOWN_LOG_GRACE_MS = 50;

interface ToolManager {
  listWorkers(): unknown;
  cancelWorker(sessionId: string): unknown;
  ask(input: AskInput): unknown;
  runWorker(input: RunWorkerInput): unknown;
  waitWorkers(input: WaitWorkersInput): unknown;
  shutdown(): Promise<void>;
  activeCount?(): number;
  onIdle?(listener: () => void): () => void;
}

type PropertySchema = { description?: string } & (
  | { type: 'boolean' }
  | { type: 'string'; pattern?: string; enum?: readonly string[] }
  | { type: 'integer'; minimum?: number; maximum?: number }
  | { type: 'array'; items: PropertySchema; minItems?: number; maxItems?: number }
);

interface InputSchema {
  type: 'object';
  additionalProperties: false;
  properties: Record<string, PropertySchema>;
  required?: readonly string[];
  anyOf?: readonly {
    required: readonly string[];
    properties?: Record<string, { const: boolean }>;
  }[];
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: InputSchema;
  invoke(manager: ToolManager, args: Record<string, unknown>): unknown;
}

function tool<Input>(
  name: string,
  description: string,
  properties: { [K in keyof Input]-?: PropertySchema },
  requirements: Pick<InputSchema, 'required' | 'anyOf'>,
  invoke: (manager: ToolManager, args: Input) => unknown,
): ToolDefinition {
  return {
    name,
    description,
    inputSchema: { type: 'object', additionalProperties: false, properties, ...requirements },
    invoke: (manager, args) => invoke(manager, args as Input),
  };
}

const positiveInteger = { type: 'integer', minimum: 1 } as const;
const waitMs = {
  type: 'integer',
  description: 'Synchronous wait in milliseconds, clamped to 0–150000.',
} as const;
const identifier = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$' } as const;
const askProperties = {
  prompt: { type: 'string', pattern: '\\S' },
  target: { type: 'string', description: 'Backend and model as backend::model, or auto.' },
  reasoningEffort: { type: 'string', enum: REASONING_EFFORTS },
  cwd: { type: 'string' },
  timeoutMs: positiveInteger,
} as const;

const tools = [
  tool<Record<string, never>>(
    'aether_list_workers',
    'List available backends, settings, wakeup readiness and recent or active workers.',
    {},
    {},
    (manager) => manager.listWorkers(),
  ),
  tool<{ sessionId: string }>(
    'aether_cancel_worker',
    'Safely stop an active worker by its Aether session ID and return its final status.',
    { sessionId: identifier },
    { required: ['sessionId'] },
    (manager, { sessionId }) => manager.cancelWorker(sessionId),
  ),
  tool<AskInput>(
    'aether_ask',
    'Ask an external backend a single read-only question or request a second opinion.',
    askProperties,
    { required: ['prompt'] },
    (manager, args) => manager.ask(args),
  ),
  tool<RunWorkerInput>(
    'aether_worker_run',
    'Start a workspace worker, resume a session, or retrieve its latest run with waitOnly.',
    {
      ...askProperties,
      permission: { type: 'string', enum: SUBAGENT_PERMISSIONS },
      sessionId: identifier,
      role: { type: 'string' },
      batchId: identifier,
      async: { type: 'boolean' },
      waitMs,
      waitOnly: { type: 'boolean' },
      notifyOnComplete: { type: 'boolean' },
      maxSteps: { ...positiveInteger, maximum: 50 },
      idleTimeoutMs: positiveInteger,
    },
    {
      anyOf: [
        { required: ['prompt'], properties: { waitOnly: { const: false } } },
        { required: ['sessionId'] },
      ],
    },
    (manager, args) => manager.runWorker(args),
  ),
  tool<WaitWorkersInput>(
    'aether_wait_workers',
    'Wait for any or all requested workers and arm a single batch wakeup while work is pending.',
    {
      batchId: identifier,
      sessionIds: { type: 'array', items: identifier, minItems: 1, maxItems: 256 },
      until: { type: 'string', enum: ['all', 'any'] },
      waitMs,
      notifyOnComplete: { type: 'boolean' },
    },
    { anyOf: [{ required: ['batchId'] }, { required: ['sessionIds'] }] },
    (manager, args) => manager.waitWorkers(args),
  ),
];
const toolsByName = new Map(tools.map((definition) => [definition.name, definition]));

function matches(schema: PropertySchema, value: unknown): boolean {
  switch (schema.type) {
    case 'string':
      return (
        typeof value === 'string' &&
        (!schema.pattern || new RegExp(schema.pattern, 'u').test(value)) &&
        (!schema.enum || schema.enum.includes(value))
      );
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        (schema.minimum === undefined || value >= schema.minimum) &&
        (schema.maximum === undefined || value <= schema.maximum)
      );
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return (
        Array.isArray(value) &&
        value.length >= (schema.minItems ?? 0) &&
        (schema.maxItems === undefined || value.length <= schema.maxItems) &&
        value.every((item) => matches(schema.items, item))
      );
  }
}

function accepts(schema: InputSchema, args: Record<string, unknown>): boolean {
  const hasRequired = (required: readonly string[]) =>
    required.every((key) => Object.hasOwn(args, key));
  if (schema.required && !hasRequired(schema.required)) return false;
  if (
    schema.anyOf &&
    !schema.anyOf.some(
      ({ required, properties }) =>
        hasRequired(required) &&
        Object.entries(properties ?? {}).every(
          ([key, condition]) => !Object.hasOwn(args, key) || args[key] === condition.const,
        ),
    )
  ) {
    return false;
  }
  return Object.entries(args).every(([key, value]) => {
    const property = schema.properties[key];
    return (
      Object.hasOwn(schema.properties, key) && property !== undefined && matches(property, value)
    );
  });
}

type RpcId = string | number | null;
type RpcResponse =
  | { jsonrpc: '2.0'; id: RpcId; result: unknown }
  | { jsonrpc: '2.0'; id: RpcId; error: { code: number; message: string } };

function failure(id: RpcId, code: number, message: string): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function success(id: RpcId, result: unknown): RpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function toolResult(content: string, isError = false) {
  return { content: [{ type: 'text', text: content }], ...(isError ? { isError } : {}) };
}

export async function handleJsonRpcMessage(
  manager: ToolManager,
  message: unknown,
): Promise<RpcResponse | undefined> {
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return failure(null, -32600, 'Invalid request');
  }

  // JSON-RPC notifications have no response, including unsupported notifications.
  if (!Object.hasOwn(message, 'id')) return undefined;
  const { id, method, params } = message;
  if (id !== null && typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) {
    return failure(null, -32600, 'Invalid request ID');
  }

  const invalidParams = () => failure(id, -32602, 'Invalid params');
  switch (method) {
    case 'initialize': {
      if (
        !isRecord(params) ||
        typeof params.protocolVersion !== 'string' ||
        !isRecord(params.capabilities) ||
        !isRecord(params.clientInfo) ||
        typeof params.clientInfo.name !== 'string' ||
        typeof params.clientInfo.version !== 'string'
      ) {
        return invalidParams();
      }
      return success(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(params.protocolVersion)
          ? params.protocolVersion
          : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'aether', version: VERSION },
      });
    }
    case 'notifications/initialized':
    case 'ping':
      return params === undefined || isRecord(params) ? success(id, {}) : invalidParams();
    case 'tools/list':
      if (params !== undefined && (!isRecord(params) || params.cursor !== undefined)) {
        return invalidParams();
      }
      return success(id, {
        tools: tools.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
        })),
      });
    case 'tools/call': {
      if (!isRecord(params) || typeof params.name !== 'string') return invalidParams();
      const args = params.arguments === undefined ? {} : params.arguments;
      const definition = toolsByName.get(params.name);
      if (!definition || !isRecord(args) || !accepts(definition.inputSchema, args)) {
        return invalidParams();
      }
      try {
        const result = await definition.invoke(manager, args);
        return success(id, toolResult(JSON.stringify(result) ?? 'null'));
      } catch (error) {
        const detail = error instanceof Error ? redactSensitiveText(error.message) : 'Tool failed';
        return success(id, toolResult(detail, true));
      }
    }
    default:
      return failure(id, -32601, 'Method not found');
  }
}

export function createMcpServer(manager: ToolManager = createWorkerManager()) {
  let shutdown: Promise<void> | undefined;
  return {
    handle: (message: unknown) => handleJsonRpcMessage(manager, message),
    shutdown: () => (shutdown ??= Promise.resolve().then(() => manager.shutdown())),
  };
}

export function watchMcpEntry(
  entry: string,
  manager: Pick<ToolManager, 'activeCount' | 'onIdle'>,
  stop: () => void,
  onError: (error: unknown) => void,
) {
  function readHash() {
    const bytes = readFileSync(entry);
    if (!bytes.length) throw new Error('Empty MCP bundle');
    return createHash('sha256').update(bytes).digest('hex');
  }
  const initial = readHash();
  let restartPending = false;
  let scheduled: NodeJS.Immediate | undefined;
  function restartIfIdle() {
    if (!restartPending || (manager.activeCount?.() ?? 0) > 0) return;
    close();
    stop();
  }
  const unwatch = watchFile(
    entry,
    () => {
      if (readHash() === initial) return;
      restartPending = true;
      restartIfIdle();
    },
    onError,
  );
  const unsubscribe = manager.onIdle?.(() => {
    if (restartPending)
      scheduled ??= setImmediate(() => {
        scheduled = undefined;
        restartIfIdle();
      });
  });
  function close() {
    restartPending = false;
    clearImmediate(scheduled);
    unsubscribe?.();
    unwatch();
  }
  return close;
}

function runStdio(entry: string) {
  const paths = resolvePaths();
  const diagnostics = createMcpDiagnostics(paths.mcpLog);
  const manager = createWorkerManager({ paths, diagnostics });
  const mcp = createMcpServer(manager);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
  let stopping = false;
  let unwatch: (() => void) | undefined;
  diagnostics.server('server_start');

  function write(response: RpcResponse) {
    if (!process.stdout.destroyed && !process.stdout.writableEnded)
      process.stdout.write(JSON.stringify(response) + '\n');
  }

  function stop() {
    if (stopping) return;
    stopping = true;
    unwatch?.();
    const watchdog = setTimeout(() => {
      killActiveProcessGroups();
      diagnostics.server('shutdown_timeout');
      const exit = () => process.exit(0);
      setTimeout(exit, SHUTDOWN_LOG_GRACE_MS);
      void diagnostics.flush().then(exit, exit);
    }, SHUTDOWN_TIMEOUT_MS);
    diagnostics.server('server_stop');
    lines.close();
    process.stdin.pause();
    void mcp
      .shutdown()
      .then(() => diagnostics.flush())
      .catch(() => {
        killActiveProcessGroups();
        process.stderr.write('agy-aether MCP shutdown failed\n');
        process.exitCode = 1;
      })
      .finally(() => clearTimeout(watchdog));
  }

  process.stdin.on('error', stop);
  process.stdin.once('end', stop);
  process.stdin.once('close', stop);
  process.stdout.on('error', stop);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);
  lines.once('close', stop);
  lines.on('line', (line) => {
    if (stopping || !line.trim()) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      write(failure(null, -32700, 'Parse error'));
      return;
    }
    void mcp.handle(message).then(
      (response) => {
        if (response) write(response);
      },
      () => write(failure(null, -32603, 'Internal error')),
    );
  });
  try {
    unwatch = watchMcpEntry(entry, manager, stop, () => {
      process.stderr.write('agy-aether could not reload the MCP bundle\n');
    });
  } catch (error) {
    stop();
    throw error;
  }
}

function directEntry() {
  const entry = process.argv[1];
  if (!entry) return;
  try {
    if (realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) return resolve(entry);
  } catch {
    return;
  }
}

const entry = directEntry();
if (entry) {
  try {
    runStdio(entry);
  } catch {
    process.stderr.write('agy-aether MCP startup failed\n');
    process.exitCode = 1;
  }
}
