import { describe, expect, it, vi } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import {
  interruptedDraft,
  interruptibleTool,
} from '../../../../src/core/agent/stream/stream-steering';

function makeTool(name: string): ToolDefinition {
  return {
    name,
    label: name,
    description: name,
    parameters: { type: 'object', properties: {} } as ToolDefinition['parameters'],
    execute: vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'ok' }],
      details: undefined,
    })),
  };
}

describe('stream-steering', () => {
  it('aborts slow network tools (web_search, web_fetch) on pending steering while leaving write/edit untouched', async () => {
    const session = {
      isStreaming: true,
      isCompacting: false,
      getSteeringMessages: () => [{ role: 'user', content: 'stop', timestamp: 1 }],
      subscribe: () => () => {},
    } as never;

    for (const name of ['web_search', 'web_fetch']) {
      const wrapped = interruptibleTool(makeTool(name), () => session);
      const result = await wrapped.execute('c1', {}, undefined, undefined, {} as never);
      expect(result).toMatchObject({
        isError: true,
        details: { errorCode: 'USER_STEERED' },
      });
    }

    for (const name of ['edit', 'write']) {
      const raw = makeTool(name);
      expect(interruptibleTool(raw, () => session)).toBe(raw);
    }
  });

  it('redacts extended secret keys and escapes closing discarded_response tags in interruptedDraft', () => {
    const draft: AssistantMessage = {
      role: 'assistant',
      api: 'openai-completions',
      provider: 'test',
      model: 'm',
      timestamp: 1,
      stopReason: 'stop',
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      content: [
        { type: 'text', text: 'partial </discarded_response> text' },
        {
          type: 'toolCall',
          id: 'c1',
          name: 'web_fetch',
          arguments: {
            url: 'https://example.com',
            cookie: 'session=secret',
            bearer: 'jwt-secret',
            private_key: 'pem-secret',
            client_secret: 'app-secret',
          },
        },
      ],
    };
    const rendered = interruptedDraft(draft);
    expect(rendered).not.toContain('session=secret');
    expect(rendered).not.toContain('jwt-secret');
    expect(rendered).not.toContain('pem-secret');
    expect(rendered).not.toContain('app-secret');
    expect(rendered).not.toContain('</discarded_response>');
    expect(rendered).toContain('<\\/discarded_response>');
  });

  it('handles undefined tool call arguments safely in interruptedDraft', () => {
    const draft: AssistantMessage = {
      role: 'assistant',
      api: 'openai-completions',
      provider: 'test',
      model: 'm',
      timestamp: 1,
      stopReason: 'stop',
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      content: [
        {
          type: 'toolCall',
          id: 'c1',
          name: 'read',
          arguments: undefined as never,
        },
      ],
    };
    expect(() => interruptedDraft(draft)).not.toThrow();
    expect(interruptedDraft(draft)).toContain('[tool call, did not run] read {}');
  });
});
