import { describe, expect, it, vi } from 'vitest';
import {
  createAssistantMessageEventStream,
  normalizeContext,
  type AssistantMessage,
  type Model,
} from '@earendil-works/pi-ai';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { guardStream } from '../../../../src/core/agent/stream/stream-guard';
import { streamFailure } from '../../../../src/core/agent/stream/stream-failure';
import { requestMedia } from '../../../../src/core/agent/stream/request-media';
import { guardRunaway } from '../../../../src/core/agent/tools/runaway-guard';
import { normalizeSingleEditArguments } from '../../../../src/core/agent/tools/edit-arguments';
import { classifyLLMError } from '../../../../src/core/agent/turn/provider/llm-error-classifier';
import { decideResend } from '../../../../src/core/agent/turn/provider/resend';
import { classifyTurnFailure } from '../../../../src/core/agent/turn/execution/recovery/failure-classification';
import { RecoveryCoordinator } from '../../../../src/core/agent/turn/execution/recovery/coordinator';
import { AuxiliaryDeadline } from '../../../../src/core/agent/turn/provider/auxiliary/deadline';
import { settleResponse } from '../../../../src/core/agent/turn/execution/settlement';
import { decideOutputLimitRecovery } from '../../../../src/core/agent/context/output-limit';

const anthropicModel: Model<'anthropic-messages'> = {
  id: 'claude-sonnet-4-6',
  name: 'claude-sonnet-4-6',
  provider: 'anthropic',
  api: 'anthropic-messages',
  baseUrl: 'https://api.anthropic.com',
  input: ['text', 'image'],
  reasoning: true,
  contextWindow: 200_000,
  maxTokens: 128_000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const basePartial: AssistantMessage = {
  role: 'assistant',
  api: anthropicModel.api,
  provider: anthropicModel.provider,
  model: anthropicModel.id,
  content: [],
  timestamp: 1,
  stopReason: 'pending',
  usage: {
    input: 100,
    output: 50,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 150,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
};

describe('core loop resilience benchmarks', () => {
  it('catches ABAB oscillation and same-error-family streaks across varying arguments', () => {
    const handlers = new Map<string, (event: unknown) => unknown>();
    const api = {
      on: (type: string, handler: (event: unknown) => unknown) => {
        handlers.set(type, handler);
      },
    } as ExtensionAPI;
    guardRunaway(api, vi.fn());
    const emit = (type: string, data = {}) => handlers.get(type)!(data);
    emit('agent_start');

    let ababTriggered = false;
    for (let i = 0; i < 4; i++) {
      emit('turn_start');
      const name = i % 2 === 0 ? 'edit' : 'command';
      const event = { toolName: name, input: { step: i % 2 }, toolCallId: `abab-${i}` };
      emit('tool_call', event);
      const patched = emit('tool_result', {
        ...event,
        isError: false,
        content: [{ type: 'text', text: 'unchanged' }],
      }) as { content?: { text?: string }[] } | undefined;
      if (patched?.content?.some((b) => b.text?.includes('repeated the same sequence')))
        ababTriggered = true;
    }
    expect(ababTriggered).toBe(true);

    emit('agent_start');
    let familyTriggered = false;
    for (let i = 0; i < 3; i++) {
      emit('turn_start');
      const event = { toolName: 'command', input: { command: `run-${i}` }, toolCallId: `err-${i}` };
      emit('tool_call', event);
      const patched = emit('tool_result', {
        ...event,
        isError: true,
        content: [{ type: 'text', text: `ENOENT: file-${i}.ts not found` }],
      }) as { content?: { text?: string }[] } | undefined;
      if (patched?.content?.some((b) => b.text?.includes('command:category:not_found')))
        familyTriggered = true;
    }
    expect(familyTriggered).toBe(true);
  });

  it('converts silent Anthropic missing-stop_reason truncation into a retryable incomplete_stream error', async () => {
    const run = guardStream((active, _context, options) => {
      void options?.onProviderStreamEvent?.({ type: 'message_start' }, active);
      void options?.onProviderStreamEvent?.(
        { type: 'message_delta', delta: { stop_reason: null } },
        active,
      );
      void options?.onProviderStreamEvent?.({ type: 'message_stop' }, active);
      const stream = createAssistantMessageEventStream();
      stream.push({
        type: 'done',
        reason: 'stop',
        message: {
          ...basePartial,
          stopReason: 'stop',
          content: [{ type: 'thinking', thinking: 'cut off mid-thought' }],
        },
      });
      return stream;
    }, vi.fn());
    const result = await (await run(anthropicModel, normalizeContext({ messages: [] }))).result();
    expect(result.stopReason).toBe('error');
    expect(isRetryableAssistantError(result)).toBe(true);
  });

  it('separates topic-named refusals from recoverable context failures and retries pre-commit reasoning loops once', async () => {
    const topicRefusal = 'Model declined the request (stop_reason: refusal; category: cyber)';
    expect(classifyLLMError(topicRefusal)).toBe('refusal');
    expect(
      decideResend({
        policy: { maxRetries: 3 },
        count: 1,
        elapsed: 0,
        committed: false,
        cancelled: false,
        message: { ...basePartial, stopReason: 'error', errorMessage: topicRefusal },
      }),
    ).toEqual({ action: 'stop', reason: 'deterministic' });
    expect(
      classifyTurnFailure({ kind: 'provider_error', errorMessage: topicRefusal }),
    ).toBeUndefined();
    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'prompt is too long: 240000 tokens',
      }),
    ).toMatchObject({ category: 'context_overflow', level: 'standard' });

    let attempts = 0;
    const run = guardStream(() => {
      attempts++;
      const stream = createAssistantMessageEventStream();
      stream.push({ type: 'start', partial: basePartial });
      if (attempts === 1) {
        for (let i = 0; i < 20; i++)
          stream.push({
            type: 'thinking_delta',
            partial: basePartial,
            contentIndex: 0,
            delta: '不断重复的推理内容。'.repeat(3),
          });
        return stream;
      }
      stream.push({
        type: 'done',
        reason: 'stop',
        message: { ...basePartial, stopReason: 'stop', content: [{ type: 'text', text: 'clean' }] },
      });
      return stream;
    }, vi.fn());
    const recovered = await (
      await run(anthropicModel, normalizeContext({ messages: [] }))
    ).result();
    expect(attempts).toBe(2);
    expect(recovered.stopReason).toBe('stop');
  });

  it('protects against session-poisoning media, recovers post-tool empty replies, and normalizes edit arguments', async () => {
    const poisoned = await requestMedia(
      [
        {
          role: 'toolResult',
          toolCallId: 't1',
          toolName: 'run_code',
          isError: true,
          timestamp: 1,
          content: [{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }],
        },
        {
          role: 'user',
          timestamp: 2,
          content: [{ type: 'image', mimeType: 'application/pdf', data: 'JVBERi0=' }],
        },
      ],
      anthropicModel,
      vi.fn(),
      new AbortController().signal,
    );
    expect(poisoned.count).toBe(0);
    expect(poisoned.stats.invalid).toBe(2);

    const cutOff = decideOutputLimitRecovery(
      { ...basePartial, stopReason: 'length', content: [{ type: 'thinking', thinking: 'plan' }] },
      0,
    );
    expect(cutOff.kind).toBe('retry');
    if (cutOff.kind === 'retry') expect(cutOff.prompt).toContain('partial reasoning is kept above');

    let reply: AssistantMessage = { ...basePartial, stopReason: 'stop', content: [] };
    const send = vi.fn(async () => {
      reply = { ...basePartial, stopReason: 'stop', content: [{ type: 'text', text: 'summary' }] };
    });
    const coordinator = new RecoveryCoordinator({
      turnId: 't1',
      read: () => ({
        reply,
        cancelled: false,
        runaway: false,
        limited: false,
        halted: false,
        waiting: false,
        hooks: false,
        current: true,
        afterTools: true,
      }),
      review: async () => undefined,
      send,
    });
    expect(await coordinator.settle()).toBe('complete');
    expect(send).toHaveBeenCalledOnce();

    expect(
      normalizeSingleEditArguments({
        path: 'src/index.ts',
        edits: JSON.stringify([{ old_string: 'before', new_string: 'after' }]),
      }),
    ).toEqual({ ok: true, path: 'src/index.ts', oldText: 'before', newText: 'after' });
  });

  it('adjusts auxiliary retry deadlines for system sleep overruns and surfaces live failure classification in settleResponse', async () => {
    const baseWall = Date.now();
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(baseWall);
    const deadline = new AuxiliaryDeadline(undefined, 30_000, {
      maxRetries: 2,
      maxRetryElapsedMs: 10_000,
    });
    try {
      const ok = await deadline.pause(500, async () => {
        nowSpy.mockReturnValue(baseWall + 45_000);
      });
      expect(ok).toBe(true);
      expect(deadline.snapshot().sleepAdjustedMs).toBeGreaterThanOrEqual(40_000);
    } finally {
      deadline.close();
      nowSpy.mockRestore();
    }

    const overflowReply: AssistantMessage = {
      ...basePartial,
      stopReason: 'error',
      errorMessage: 'prompt is too long: 250000 tokens',
    };
    const outcome = await settleResponse(
      {
        session: {
          messages: [overflowReply],
          sendCustomMessage: vi.fn(),
        } as never,
      },
      {
        id: 't-overflow',
        streamedAt: 0,
        scheduled: false,
        readOnly: false,
        cancelled: false,
        steers: [],
        notices: [],
        done: Promise.resolve(),
        lastAssistant: overflowReply,
      },
      false,
    );
    expect(outcome.status).toBe('failed');
    expect(outcome.failureClassification).toMatchObject({
      category: 'context_overflow',
      level: 'standard',
    });
  });

  it('preserves raw provider error classification through streamFailure into settleResponse', async () => {
    const settleError = async (rawError: string, status?: number) => {
      const processed = streamFailure(
        { ...basePartial, stopReason: 'error', errorMessage: rawError },
        status === undefined ? undefined : { status, headers: {} },
        undefined,
        false,
        false,
      ).message;
      return settleResponse(
        {
          session: {
            messages: [processed],
            sendCustomMessage: vi.fn(),
          } as never,
        },
        {
          id: 't-raw',
          streamedAt: 0,
          scheduled: false,
          readOnly: false,
          cancelled: false,
          steers: [],
          notices: [],
          done: Promise.resolve(),
          lastAssistant: processed,
        },
        false,
      );
    };

    const topicRefusal = await settleError(
      'Model declined the request (stop_reason: refusal; category: cyberattacks)',
    );
    expect(topicRefusal.status).toBe('failed');
    expect(topicRefusal.failureClassification).toBeUndefined();

    const untypedRefusal = await settleError('Model declined the request (stop_reason: refusal)');
    expect(untypedRefusal.failureClassification).toMatchObject({
      category: 'safety',
      level: 'safety',
    });

    const incomplete = await settleError(
      'Anthropic stream ended without stop_reason (messageDeltaCount=1, rawEventCount=3)',
    );
    expect(incomplete.failureClassification).toMatchObject({
      category: 'incomplete_stream',
      resendFirst: true,
    });

    const imageLimit = await settleError('The num of images is larger than the limit: 20', 400);
    expect(imageLimit.failureClassification).toMatchObject({
      category: 'image_limit',
      level: 'image',
    });
  });

  it('keeps AuxiliaryDeadline elapsed accurate across POSIX and Windows sleep clock behaviors', async () => {
    const baseWall = Date.now();
    const baseMono = 10_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseWall);
    const perfSpy = vi.spyOn(performance, 'now').mockReturnValue(baseMono);
    const posixDeadline = new AuxiliaryDeadline(undefined, 30_000, {
      maxRetries: 2,
      maxRetryElapsedMs: 10_000,
    });
    try {
      perfSpy.mockReturnValue(baseMono + 100);
      const ok = await posixDeadline.pause(500, async () => {
        nowSpy.mockReturnValue(baseWall + 45_000);
        perfSpy.mockReturnValue(baseMono + 600);
      });
      expect(ok).toBe(true);
      expect(posixDeadline.elapsed).toBe(600);
      expect(posixDeadline.snapshot().sleepAdjustedMs).toBeGreaterThanOrEqual(40_000);
    } finally {
      posixDeadline.close();
    }

    nowSpy.mockReturnValue(baseWall);
    perfSpy.mockReturnValue(baseMono);
    const windowsDeadline = new AuxiliaryDeadline(undefined, 30_000, {
      maxRetries: 2,
      maxRetryElapsedMs: 10_000,
    });
    try {
      perfSpy.mockReturnValue(baseMono + 100);
      const ok = await windowsDeadline.pause(500, async () => {
        nowSpy.mockReturnValue(baseWall + 45_000);
        perfSpy.mockReturnValue(baseMono + 45_100);
      });
      expect(ok).toBe(true);
      expect(windowsDeadline.elapsed).toBe(600);
      expect(windowsDeadline.snapshot().sleepAdjustedMs).toBeGreaterThanOrEqual(40_000);
    } finally {
      windowsDeadline.close();
      nowSpy.mockRestore();
      perfSpy.mockRestore();
    }
  });
});
