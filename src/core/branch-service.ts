import type { BranchStepResolution, BranchTurnInfo } from '../shared/protocol.ts';
import { isConversationId } from '../shared/telemetry.ts';
import { createConversationDbReader, type ConversationDb } from './conversation-db.ts';
import { createTranscriptParser } from './transcript-parser.ts';

const USER_INPUT = 14;
const PLANNER_RESPONSE = 15;

function databaseTurnSteps(database: ConversationDb, transcriptSteps: number[]) {
  const { steps, generations } = database;
  const firstUserStep = [...steps].find(([, step]) => step.stepType === USER_INPUT)?.[0];
  const completed: number[] = [];
  if (firstUserStep !== undefined) {
    completed.push(...transcriptSteps.filter((index) => index < firstUserStep));
    let plannerIndex: number | undefined;
    for (const [index, step] of steps) {
      if (index < firstUserStep) continue;
      if (step.stepType === USER_INPUT) {
        if (plannerIndex !== undefined) completed.push(plannerIndex);
        plannerIndex = undefined;
      } else if (step.stepType === PLANNER_RESPONSE) {
        plannerIndex = index;
      }
    }
    if (plannerIndex !== undefined) {
      const planner = steps.get(plannerIndex);
      const lastGeneration = generations.findLast(({ stepIndices }) =>
        stepIndices.includes(plannerIndex),
      );
      const toolStepsRemain = lastGeneration?.stepIndices.some((index) => index > plannerIndex);
      if (!toolStepsRemain && (planner?.completedMs != null || planner?.finishedMs != null))
        completed.push(plannerIndex);
    }
    return completed;
  }
  if (transcriptSteps.length) return transcriptSteps;
  for (const { stepIndices } of generations) {
    const linked = stepIndices.filter((index) => steps.get(index)?.stepType === PLANNER_RESPONSE);
    const planner = linked.length ? Math.max(...linked) : undefined;
    if (planner !== undefined) completed.push(planner);
    // Some older databases have only generation-to-step links.
    if (
      planner === undefined &&
      stepIndices.length &&
      stepIndices.every((index) => steps.get(index)?.stepType == null)
    )
      completed.push(Math.max(...stepIndices));
  }
  return completed;
}

export function createBranchService(brainDir: string, conversationsDir?: string) {
  const transcripts = createTranscriptParser(brainDir);
  const databases = conversationsDir ? createConversationDbReader(conversationsDir) : undefined;

  async function listTurns(conversationId: string): Promise<BranchTurnInfo[] | null> {
    if (!isConversationId(conversationId)) return null;
    const [snapshot, database] = await Promise.all([
      transcripts.read(conversationId),
      databases?.read(conversationId),
    ]);
    const transcriptSteps = snapshot?.turns.map(({ stepIndex }) => stepIndex) ?? [];
    const steps = [
      ...new Set(database ? databaseTurnSteps(database, transcriptSteps) : transcriptSteps),
    ].sort((a, b) => a - b);
    return steps.length
      ? steps.map((stepIndex, index) => ({ turnNumber: index + 1, stepIndex }))
      : null;
  }

  async function resolveStep(
    conversationId: string,
    turnNumber?: number,
  ): Promise<BranchStepResolution | null> {
    if (turnNumber !== undefined && (!Number.isSafeInteger(turnNumber) || turnNumber < 1))
      return null;
    const turns = await listTurns(conversationId);
    if (!turns) return null;
    const turn = turns[(turnNumber ?? turns.length) - 1];
    return turn ? { conversationId, totalTurns: turns.length, ...turn, turns } : null;
  }

  return { listTurns, resolveStep };
}
