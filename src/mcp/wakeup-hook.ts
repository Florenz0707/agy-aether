import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolvePaths } from '../core/paths.ts';
import { isConversationId } from '../shared/telemetry.ts';
import { isWakeupId, recordOwnerClaim, type OwnerClaimInput } from './wakeup-state.ts';

const MAX_INPUT_BYTES = 1024 * 1024;
const DEADLINE_MS = 3500;
const ALLOW = '{"decision":"allow"}\n';

function toRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function identifyTool(name: unknown): OwnerClaimInput['tool'] | null {
  if (typeof name !== 'string' || name.length > 256 || name.trim() !== name) return null;
  const match =
    /^(?:(?:mcp[_:/. -]+)?(?:agy-aether|aether)[_:/. -]+|mcp[_:/. -]+)?(aether_worker_run|aether_wait_workers)$/.exec(
      name,
    );
  if (match?.[1] === 'aether_worker_run') return 'aether_worker_run';
  if (match?.[1] === 'aether_wait_workers') return 'aether_wait_workers';
  return null;
}

export function parseWakeupHookPayload(
  value: unknown,
  env: NodeJS.ProcessEnv = process.env,
): (OwnerClaimInput & { conversationId: string }) | null {
  const root = toRecord(value);
  if (!root) return null;
  const call = toRecord(root.toolCall ?? root.tool_call ?? root);
  if (!call) return null;
  const name = call.name ?? call.toolName ?? call.tool_name;
  let rawArgs = call.args ?? call.arguments ?? call.toolInput ?? call.tool_input;
  let tool = identifyTool(name);
  if (name === 'call_mcp_tool' || name === 'mcp_tool') {
    const wrapper = toRecord(rawArgs);
    if (!wrapper) return null;
    tool = identifyTool(wrapper.ToolName ?? wrapper.toolName ?? wrapper.name);
    rawArgs = wrapper.Arguments ?? wrapper.arguments ?? wrapper.args ?? wrapper.input;
  }
  if (!tool) return null;
  const args = rawArgs === undefined ? {} : toRecord(rawArgs);
  if (!args) return null;

  // Tool arguments have no authority to name the recipient.
  const ownerKeys = ['conversationId', 'conversation_id', 'cascadeId', 'cascade_id'];
  const recipients = new Set(
    [root, call].flatMap((entry) => ownerKeys.map((key) => entry[key])).filter(isConversationId),
  );
  if (recipients.size > 1) return null;
  const conversationId = recipients.values().next().value ?? env.ANTIGRAVITY_CONVERSATION_ID;
  if (!isConversationId(conversationId)) return null;

  const result: OwnerClaimInput & { conversationId: string } = { tool, conversationId };
  if (isWakeupId(args.batchId)) result.batchId = args.batchId;
  if (isWakeupId(args.sessionId)) result.sessionId = args.sessionId;
  if (
    Array.isArray(args.sessionIds) &&
    args.sessionIds.length <= 256 &&
    args.sessionIds.every(isWakeupId)
  )
    result.sessionIds = args.sessionIds as string[];
  if (typeof args.prompt === 'string') result.prompt = args.prompt;
  if (typeof args.cwd === 'string') result.cwd = args.cwd;
  if (typeof args.role === 'string') result.role = args.role;
  return result;
}

async function runWakeupHook() {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    process.stdin.destroy();
    process.stdout.once('error', () => process.exit(0));
    process.stdout.write(ALLOW, () => process.exit(0));
    setTimeout(() => process.exit(0), 100);
  };
  const deadline = setTimeout(finish, DEADLINE_MS);
  try {
    const buffers: Buffer[] = [];
    let bytes = 0;
    for await (const data of process.stdin as AsyncIterable<Buffer>) {
      bytes += data.length;
      if (bytes > MAX_INPUT_BYTES) return;
      buffers.push(data);
    }
    const claim = parseWakeupHookPayload(Buffer.concat(buffers).toString('utf8'));
    if (claim) await recordOwnerClaim(resolvePaths(), claim);
  } catch {
    // A hook failure must never prevent a tool call from proceeding.
  } finally {
    finish();
  }
}

function isDirectEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  if (pathToFileURL(resolve(entry)).href === import.meta.url) return true;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isDirectEntry()) void runWakeupHook();
