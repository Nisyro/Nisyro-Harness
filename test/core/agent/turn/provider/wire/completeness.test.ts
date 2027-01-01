import { describe, expect, it } from 'vitest';
import { StreamCompletenessGuard } from '../../../../../../src/core/agent/turn/provider/wire/completeness';

describe('StreamCompletenessGuard', () => {
  it('flags Anthropic streams that end with message_stop without a non-empty stop_reason', () => {
    const guard = new StreamCompletenessGuard('anthropic-messages');
    guard.observe({ type: 'message_start' });
    guard.observe({ type: 'message_delta', delta: { stop_reason: null } });
    guard.observe({ type: 'message_delta', delta: { stop_reason: '' } });
    guard.observe({ type: 'message_stop' });
    expect(guard.incompleteError({ stopReason: 'stop' })).toBe(
      'Anthropic stream ended without stop_reason (messageDeltaCount=2, rawEventCount=4)',
    );
  });

  it('passes Anthropic streams that receive a real stop_reason even after an earlier null delta', () => {
    const guard = new StreamCompletenessGuard('anthropic-messages');
    guard.observe({ type: 'message_start' });
    guard.observe({ type: 'message_delta', delta: { stop_reason: null } });
    guard.observe({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
    guard.observe({ type: 'message_stop' });
    expect(guard.incompleteError({ stopReason: 'stop' })).toBeUndefined();
  });

  it('ignores non-Anthropic APIs and already-failed messages', () => {
    const openai = new StreamCompletenessGuard('openai-completions');
    openai.observe({ type: 'message_start' });
    openai.observe({ type: 'message_stop' });
    expect(openai.incompleteError({ stopReason: 'stop' })).toBeUndefined();

    const anthropic = new StreamCompletenessGuard('anthropic-messages');
    anthropic.observe({ type: 'message_start' });
    anthropic.observe({ type: 'message_stop' });
    expect(anthropic.incompleteError({ stopReason: 'error' })).toBeUndefined();
    expect(anthropic.incompleteError({ stopReason: 'aborted' })).toBeUndefined();
  });
});
