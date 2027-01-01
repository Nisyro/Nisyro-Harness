import { describe, expect, it } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  decideResend,
  overranSystemSleep,
  SYSTEM_SLEEP_GAP_MS,
} from '../../../../../src/core/agent/turn/provider/resend';

function failedMessage(errorMessage: string): AssistantMessage {
  return {
    role: 'assistant',
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    timestamp: 1,
    stopReason: 'error',
    errorMessage,
    content: [],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

describe('decideResend', () => {
  const policy = {
    maxRetries: 3,
    baseDelayMs: 1_000,
    maxDelayMs: 10_000,
    maxRetryElapsedMs: 60_000,
  };

  it('retries incomplete_stream before commit and stops on refusal and context_overflow', () => {
    expect(
      decideResend({
        policy,
        count: 1,
        elapsed: 0,
        committed: false,
        cancelled: false,
        message: failedMessage('Anthropic stream ended without stop_reason (rawEventCount=429)'),
      }),
    ).toEqual({ action: 'retry', delayMs: 1_000, source: 'backoff' });

    expect(
      decideResend({
        policy,
        count: 1,
        elapsed: 0,
        committed: false,
        cancelled: false,
        message: failedMessage('Model declined the request (stop_reason: refusal; category: bio)'),
      }),
    ).toEqual({ action: 'stop', reason: 'deterministic' });

    expect(
      decideResend({
        policy,
        count: 1,
        elapsed: 0,
        committed: false,
        cancelled: false,
        message: failedMessage('prompt is too long: 210000 tokens'),
      }),
    ).toEqual({ action: 'stop', reason: 'deterministic' });
  });

  it('applies equal-jitter backoff when jitter is provided', () => {
    const low = decideResend({
      policy,
      count: 2,
      elapsed: 0,
      committed: false,
      cancelled: false,
      message: failedMessage('HTTP 529 overloaded'),
      jitter: () => 0,
    });
    const high = decideResend({
      policy,
      count: 2,
      elapsed: 0,
      committed: false,
      cancelled: false,
      message: failedMessage('HTTP 529 overloaded'),
      jitter: () => 1,
    });
    expect(low).toEqual({ action: 'retry', delayMs: 1_000, source: 'backoff' });
    expect(high).toEqual({ action: 'retry', delayMs: 2_000, source: 'backoff' });
  });

  it('detects system sleep overruns accurately', () => {
    expect(overranSystemSleep(1_000, 1_000 + 2_000 + SYSTEM_SLEEP_GAP_MS, 2_000)).toBe(false);
    expect(overranSystemSleep(1_000, 1_000 + 2_000 + SYSTEM_SLEEP_GAP_MS + 1, 2_000)).toBe(true);
  });
});
