import { describe, expect, it } from 'vitest';
import {
  classifyLLMError,
  isTopicNamedRefusal,
} from '../../../../../src/core/agent/turn/provider/llm-error-classifier';
import { replyLoopMessage } from '../../../../../src/core/agent/stream/reply-loop-guard';

describe('classifyLLMError', () => {
  it('prioritizes incomplete_stream over numeric diagnostic timings and counts', () => {
    expect(
      classifyLLMError(
        'Anthropic stream ended without stop_reason (rawEventCount=429, eofAtMs=500, lastEventAtMs=504)',
      ),
    ).toBe('incomplete_stream');
    expect(classifyLLMError('Stream ended before message_stop (count=502)')).toBe(
      'incomplete_stream',
    );
  });

  it('classifies refusals and distinguishes topic-named refusals', () => {
    const topicRefusal =
      'Model declined the request (stop_reason: refusal; category: cyber): disallowed topic';
    expect(classifyLLMError(topicRefusal)).toBe('refusal');
    expect(isTopicNamedRefusal(topicRefusal)).toBe(true);

    const genericRefusal = 'Model declined the request (stop_reason: refusal)';
    expect(classifyLLMError(genericRefusal)).toBe('refusal');
    expect(isTopicNamedRefusal(genericRefusal)).toBe(false);
  });

  it('classifies replyLoopMessage outputs as reply_loop', () => {
    expect(classifyLLMError(replyLoopMessage({ reasoning: true, kind: 'window', units: 4 }))).toBe(
      'reply_loop',
    );
    expect(
      classifyLLMError(replyLoopMessage({ reasoning: false, kind: 'runOn', characters: 12_288 })),
    ).toBe('reply_loop');
  });

  it('classifies HTTP 529 as overloaded and context length errors as context_overflow', () => {
    expect(classifyLLMError('HTTP 529 upstream busy')).toBe('overloaded');
    expect(classifyLLMError('This request has too many input tokens for the model')).toBe(
      'context_overflow',
    );
  });
});
