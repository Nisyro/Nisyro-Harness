import { describe, expect, it } from 'vitest';
import { classifyTurnFailure } from '../../../../../../src/core/agent/turn/execution/recovery/failure-classification';

describe('classifyTurnFailure', () => {
  it('returns undefined for environmental failures, topic-named refusals, aborts, and history persistence failures', () => {
    expect(
      classifyTurnFailure({ kind: 'provider_error', errorMessage: 'cancelled', aborted: true }),
    ).toBeUndefined();
    for (const status of [401, 403, 404, 429, 529]) {
      expect(
        classifyTurnFailure({ kind: 'provider_error', errorMessage: 'upstream failure', status }),
      ).toBeUndefined();
    }
    for (const errorMessage of [
      'Invalid API key',
      'Insufficient balance',
      'Rate limit exceeded',
      'Request timed out',
      'ECONNRESET socket hang up',
      'Model declined the request (stop_reason: refusal; category: cyber)',
      'before_llm_checkpoint_persistence_failed: disk full',
      'before_llm_append_persistence_failed: disk full',
    ]) {
      expect(classifyTurnFailure({ kind: 'provider_error', errorMessage })).toBeUndefined();
    }
  });

  it('classifies context-recoverable failures with exact rebuild levels and resendFirst flags', () => {
    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'prompt is too long: 250000 tokens',
      }),
    ).toMatchObject({ category: 'context_overflow', level: 'standard', resendFirst: false });

    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'image_limit_exceeded: max 20 images',
      }),
    ).toMatchObject({ category: 'image_limit', level: 'image', resendFirst: false });

    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'Payload too large',
        status: 413,
      }),
    ).toMatchObject({ category: 'request_too_large', level: 'image', resendFirst: false });

    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'Model declined the request (stop_reason: refusal)',
      }),
    ).toMatchObject({ category: 'safety', level: 'safety', resendFirst: false });

    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'Anthropic stream ended without stop_reason (rawEventCount=429)',
      }),
    ).toMatchObject({ category: 'incomplete_stream', level: 'tight', resendFirst: true });

    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'Bad request body',
        status: 400,
      }),
    ).toMatchObject({ category: 'bad_request', level: 'tight', resendFirst: false });

    expect(
      classifyTurnFailure({
        kind: 'provider_error',
        errorMessage: 'Internal server error',
        status: 500,
      }),
    ).toMatchObject({ category: 'server_error', level: 'tight', resendFirst: true });

    expect(
      classifyTurnFailure({ kind: 'output_limit_exhausted', errorMessage: 'output limit' }),
    ).toMatchObject({ category: 'output_limit_exhausted', level: 'tight', resendFirst: false });

    expect(classifyTurnFailure({ kind: 'empty_response', errorMessage: 'empty' })).toMatchObject({
      category: 'empty_response',
      level: 'tight',
      resendFirst: true,
    });

    expect(classifyTurnFailure({ kind: 'hook_error', errorMessage: 'hook crashed' })).toMatchObject(
      { category: 'host_internal', level: 'tight', resendFirst: true },
    );
  });
});
