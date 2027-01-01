import { RecoveryCoordinator } from './recovery/coordinator';
import {
  classifyTurnFailure,
  type EmergencyClassification,
} from './recovery/failure-classification';
import { steeringPending } from '../runner/input/ownership';
import { waitingQuestion } from './question-result';
import { t as i18nT } from '../../../protocol/i18n';
import { modelError } from '../../stream/stream-failure';
import { RUNAWAY_STOP_AFTER } from '../../tools/runaway-guard';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import {
  emptyReply,
  isPostToolEmptyReply,
  outputLimitMode,
  OUTPUT_BUDGET_RETRIES,
} from '../../context/output-limit';
import type { Run, Live } from '../../session/live';
import { textOf } from '../../session/projection';
export type TurnStatus = 'completed' | 'failed' | 'stopped';
export interface TurnOutcome {
  status: TurnStatus;
  failure?: string;
  failureClassification?: EmergencyClassification;
  stopNotice?: string;
  awaitingAnswer: boolean;
  autoAnswer?: string;
}
function compactedBeforeReply(
  messages: readonly AgentMessage[],
  reply: AgentMessage | undefined,
): boolean {
  if (!reply) return false;
  const index = messages.lastIndexOf(reply);
  if (index <= 0) return false;
  for (let i = index - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role === 'custom' || message.role === 'system') continue;
    return message.role === 'compactionSummary';
  }
  return false;
}
function diagnosticStatus(reply: Extract<AgentMessage, { role: 'assistant' }>): number | undefined {
  const text = reply.diagnostics?.findLast(({ type }) => type === 'nisyro.model.failure')?.error
    ?.message;
  const match = text ? /\(HTTP (\d{3})\)/.exec(text) : null;
  return match?.[1] ? Number(match[1]) : undefined;
}
function diagnosticRawError(
  reply: Extract<AgentMessage, { role: 'assistant' }>,
): string | undefined {
  const value = reply.diagnostics?.findLast(({ type }) => type === 'nisyro.model.failure')?.details
    ?.rawError;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function endedAfterSuccessfulTools(
  messages: readonly AgentMessage[],
  reply: AgentMessage | undefined,
): boolean {
  if (!reply) return false;
  const index = messages.lastIndexOf(reply);
  if (index <= 0) return false;
  let sawTool = false;
  for (let i = index - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role === 'custom' || message.role === 'system') continue;
    if (message.role !== 'toolResult') break;
    if (message.isError) return false;
    sawTool = true;
  }
  return sawTool;
}

export async function settleResponse(
  entry: Pick<Live, 'session' | 'hooks'>,
  run: Run,
  child: boolean,
): Promise<TurnOutcome> {
  const turnId = run.id;
  const coordinator = new RecoveryCoordinator({
    turnId,
    sessionId: entry.hooks?.sessionId,
    read: () => ({
      reply: run.lastAssistant,
      cancelled: !!run.cancelled,
      runaway: !!run.runaway,
      limited: !!run.goalLimited,
      halted: !!entry.hooks?.halted,
      waiting: steeringPending(run),
      hooks: !!entry.hooks,
      current: !run.finishing && run.id === turnId,
      afterTools: endedAfterSuccessfulTools(entry.session.messages, run.lastAssistant),
      compacted: compactedBeforeReply(entry.session.messages, run.lastAssistant),
    }),
    review: async (reply, active) => {
      const hooks = entry.hooks;
      if (!hooks) return;
      const verdict = await hooks.emit(
        child ? 'SubagentStop' : 'Stop',
        {
          last_assistant_message: textOf(reply.content.filter((block) => block.type === 'text')),
          stop_hook_active: active,
        },
        hooks.signal,
      );
      return verdict.followUp;
    },
    send: async ({ customType, content }) => {
      await entry.session.sendCustomMessage(
        { customType, display: false, content, details: { turnId } },
        { triggerTurn: true },
      );
    },
  });
  await coordinator.settle();
  return resolveOutcome(entry, run);
}
function resolveOutcome(entry: Pick<Live, 'session'>, run: Run): TurnOutcome {
  const last = run.lastAssistant;
  let status: TurnStatus = 'completed';
  let failure: string | undefined;
  let failureClassification: EmergencyClassification | undefined;
  let stopNotice: string | undefined;
  let awaitingAnswer = false;
  let autoAnswer: string | undefined;
  const lastLimitMode = outputLimitMode(last);
  if (run.cancelled || (last?.role === 'assistant' && last.stopReason === 'aborted'))
    status = 'stopped';
  else if (run.goalLimited) status = 'completed';
  else if (run.runaway) {
    status = 'failed';
    failure = i18nT('core.obtained_the_same_result', {
      value0: run.runaway,
      value1: RUNAWAY_STOP_AFTER,
    });
    stopNotice = failure;
  } else if (lastLimitMode) {
    status = 'failed';
    failure =
      lastLimitMode === 'tool_call'
        ? i18nT('core.output_limit_tool_call_exhausted', {
            value0: OUTPUT_BUDGET_RETRIES,
          })
        : i18nT('core.after_writing_times_the', { value0: OUTPUT_BUDGET_RETRIES });
    failureClassification = classifyTurnFailure({
      kind: 'output_limit_exhausted',
      errorMessage: failure,
    });
    stopNotice = failure;
  } else if (
    emptyReply(last) ||
    isPostToolEmptyReply(last, endedAfterSuccessfulTools(entry.session.messages, last))
  ) {
    status = 'failed';
    failure = i18nT('core.the_model_returned_empty');
    failureClassification = classifyTurnFailure({
      kind: 'empty_response',
      errorMessage: failure,
    });
    stopNotice = failure;
  } else if (last?.role === 'assistant' && last.stopReason === 'error') {
    status = 'failed';
    failure = modelError(last);
    failureClassification = classifyTurnFailure({
      kind: 'provider_error',
      errorMessage: diagnosticRawError(last) ?? last.errorMessage ?? failure,
      status: diagnosticStatus(last),
    });
  } else if (last?.role === 'assistant') {
    const question = waitingQuestion(last, entry.session.messages);
    awaitingAnswer = !!question;
    autoAnswer = question?.autoAnswer;
  }
  return {
    status,
    failure,
    ...(failureClassification && { failureClassification }),
    stopNotice,
    awaitingAnswer,
    autoAnswer,
  };
}
