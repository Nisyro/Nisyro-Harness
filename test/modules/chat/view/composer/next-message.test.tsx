// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RunStatus } from '../../../../../src/core/protocol/agent';

const { invoke, listeners } = vi.hoisted(() => {
  const invoke = vi.fn<(channel: string, input: unknown) => Promise<unknown>>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const subscribe = (channel: string, listener: (payload: unknown) => void) => {
    const group = listeners.get(channel) ?? new Set();
    listeners.set(channel, group.add(listener));
    return () => group.delete(listener);
  };
  Object.assign(window, { nisyro: { bridge: { invoke, subscribe } } });
  return { invoke, listeners };
});

import {
  useFinishedReplies,
  useNextMessage,
} from '../../../../../src/modules/chat/view/composer/next-message';
import { useChatDisplay } from '../../../../../src/modules/chat/view/display-settings';
import { useMessageQueues } from '../../../../../src/modules/chat/view/session/message-queue';

const sessionId = '00000000-0000-4000-8000-000000000001';

function Probe({ idle }: { idle: boolean }) {
  return <output>{useNextMessage(sessionId, idle)}</output>;
}

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

const render = (idle = true) =>
  act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <Probe idle={idle} />
      </QueryClientProvider>,
    ),
  );
const run = async (status: RunStatus) => {
  await act(async () =>
    listeners
      .get('agent:run-event')!
      .forEach((listener) => listener({ sessionId, runId: 'run', status })),
  );
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve));
  });
};
const requested = () =>
  invoke.mock.calls.filter(([channel]) => channel === 'chat:suggestNextMessage').length;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let count = 0;
  invoke.mockReset();
  invoke.mockImplementation(async () => `建议 ${++count}`);
  useChatDisplay.setState({ nextMessage: true });
  useFinishedReplies.setState({}, true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  useChatDisplay.setState({ nextMessage: false });
  useMessageQueues.setState({}, true);
  host.remove();
  vi.unstubAllGlobals();
});

it('打开历史会话不请求，每次回复结束后各请求一次，重新挂载时沿用结果', async () => {
  await render();
  expect(requested()).toBe(0);
  await run('running');
  expect(requested()).toBe(0);
  await run('completed');
  expect(host.textContent).toBe('建议 1');
  await act(async () => root.render(null));
  await render();
  expect(host.textContent).toBe('建议 1');
  expect(requested()).toBe(1);
  await run('running');
  expect(host.textContent).toBe('');
  await run('completed');
  expect(host.textContent).toBe('建议 2');
  expect(requested()).toBe(2);
});

it.each(['failed', 'stopped'] as const)('回复以 %s 结束时不请求', async (status) => {
  await render();
  await run('running');
  await run(status);
  expect(requested()).toBe(0);
});

it('关闭设置、输入框有内容或仍有排队消息时不请求', async () => {
  useChatDisplay.setState({ nextMessage: false });
  await render();
  await run('completed');
  expect(requested()).toBe(0);

  await render(false);
  await act(async () => useChatDisplay.setState({ nextMessage: true }));
  await run('completed');
  expect(requested()).toBe(0);

  useMessageQueues.setState({
    [sessionId]: {
      items: [
        {
          id: 'queued',
          input: { text: '下一条', attachments: [], context: [], comments: [] },
          draft: '下一条',
          send: async () => {},
        },
      ],
      ready: false,
    },
  });
  await render();
  await run('completed');
  expect(requested()).toBe(0);
});

it('生成失败时保留原占位文案', async () => {
  invoke.mockRejectedValue(new Error('offline'));
  await render();
  await run('completed');
  expect(requested()).toBe(1);
  expect(host.textContent).toBe('');
});
