import { existsSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createBranchService } from '../core/branch-service.ts';
import { resolvePaths } from '../core/paths.ts';
import { isForkSessionResult, isRecord, type ForkSessionResult } from '../shared/protocol.ts';
import { isConversationId } from '../shared/telemetry.ts';
import { connectCdp, type Transport } from './cdp-client.ts';
import { discoverTargets } from './port-discovery.ts';

type Paths = Pick<ReturnType<typeof resolvePaths>, 'portFile' | 'brainDir' | 'conversationsDir'>;
interface CdpDependencies {
  discoverTargets?: typeof discoverTargets;
  connectCdp?: (url: string) => Promise<Transport>;
}
interface ForkSessionOptions extends CdpDependencies {
  conversationId: string;
  stepIndex: number;
  paths?: Pick<Paths, 'portFile'>;
}

async function evaluate(cdp: Transport, expression: string) {
  const reply = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  return isRecord(reply.result) ? reply.result.value : undefined;
}

const targetPriority = `typeof window.__aether?.forkSession === "function"
  ? (document.hasFocus() ? 3 : document.visibilityState === "visible" ? 2 : 1) : 0`;

export async function forkSessionViaCdp({
  conversationId,
  stepIndex,
  paths = resolvePaths(),
  discoverTargets: discover = discoverTargets,
  connectCdp: connect = (url) => connectCdp(url, undefined, 30_000),
}: ForkSessionOptions): Promise<ForkSessionResult> {
  if (!isConversationId(conversationId) || !Number.isSafeInteger(stepIndex) || stepIndex < 0)
    throw new Error('会话 ID 或步骤索引无效。');
  const targets = await discover(paths.portFile);
  let active: Transport | undefined;
  let priority = 0;
  try {
    for (const target of targets) {
      let candidate: Transport | undefined;
      try {
        candidate = await connect(target.webSocketDebuggerUrl);
        const rank = await evaluate(candidate, targetPriority);
        if (typeof rank !== 'number' || rank <= priority || rank > 3) continue;
        active?.close();
        active = candidate;
        priority = rank;
        candidate = undefined;
        if (priority === 3) break;
      } catch {
        // A window can close while the list of targets is being inspected.
      } finally {
        candidate?.close();
      }
    }
    if (!active) throw new Error('未找到已加载 Aether 的 Antigravity 主窗口。');
    const result = await evaluate(
      active,
      `(async () => {
        try {
          return { result: await window.__aether?.forkSession(${JSON.stringify(conversationId)}, ${stepIndex}) };
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) };
        }
      })()`,
    );
    if (isRecord(result) && typeof result.error === 'string') throw new Error(result.error);
    const fork = isRecord(result) ? result.result : undefined;
    if (!isForkSessionResult(fork) || fork.conversationId === conversationId)
      throw new Error('Antigravity 返回的分支结果无效。');
    return fork;
  } finally {
    active?.close();
  }
}

type CliDependencies = CdpDependencies & {
  paths?: Paths;
  createBranchService?: typeof createBranchService;
  stdout?: (message: string) => void;
  stderr?: (message: string) => void;
};

const help = `用法
  fork-session [--conversation] <会话 ID> --list [--json]
  fork-session [--conversation] <会话 ID> [--turn <轮次> | --step <步骤>] [--json]
  fork-session --help

轮次从 1 开始，步骤索引从 0 开始。省略两者时使用最新的已完成轮次。`;

function parseIndex(raw: string | undefined, option: string, minimum: number) {
  if (raw === undefined) return undefined;
  const index = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(index) || index < minimum)
    throw new Error(`${option} 需要一个大于或等于 ${minimum} 的安全整数。`);
  return index;
}

export async function runForkSessionCli(argv: readonly string[], deps: CliDependencies = {}) {
  const { stdout = console.log, stderr = console.error } = deps;
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        conversation: { type: 'string' },
        turn: { type: 'string' },
        step: { type: 'string' },
        list: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    if (values.help) {
      stdout(help);
      return 0;
    }
    const conversationId = values.conversation ?? positionals[0];
    if (
      positionals.length > (values.conversation === undefined ? 1 : 0) ||
      !isConversationId(conversationId)
    )
      throw new Error('请通过 --conversation 或一个位置参数提供有效的会话 ID。');
    const turn = parseIndex(values.turn, '--turn', 1);
    const step = parseIndex(values.step, '--step', 0);
    if (
      (turn !== undefined && step !== undefined) ||
      (values.list && (turn !== undefined || step !== undefined))
    )
      throw new Error('--list、--turn 和 --step 只能指定一个。');

    const paths = deps.paths ?? resolvePaths();
    let stepIndex = step;
    if (values.list || stepIndex === undefined) {
      const service = (deps.createBranchService ?? createBranchService)(
        paths.brainDir,
        paths.conversationsDir,
      );
      if (values.list) {
        const turns = await service.listTurns(conversationId);
        stdout(
          values.json
            ? JSON.stringify(turns ?? [])
            : (turns
                ?.map(({ turnNumber, stepIndex }) => `第 ${turnNumber} 轮\t步骤 ${stepIndex}`)
                .join('\n') ?? '没有可用的已完成轮次。'),
        );
        return 0;
      }
      const selected = await service.resolveStep(conversationId, turn);
      if (!selected) {
        const turns = turn === undefined ? null : await service.listTurns(conversationId);
        throw new Error(
          turns
            ? `第 ${turn} 轮不存在，可用轮次为 1–${turns.length}。`
            : '此会话没有可用的已完成轮次。',
        );
      }
      stepIndex = selected.stepIndex;
    }
    const fork = await forkSessionViaCdp({ ...deps, paths, conversationId, stepIndex });
    stdout(
      values.json
        ? JSON.stringify(fork)
        : `已从步骤 ${fork.forkedAtStepIndex} 创建分支 ${fork.title ?? ''}（${fork.conversationId}）。`,
    );
    return 0;
  } catch (error) {
    stderr(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === import.meta.filename
)
  process.exitCode = await runForkSessionCli(process.argv.slice(2));
