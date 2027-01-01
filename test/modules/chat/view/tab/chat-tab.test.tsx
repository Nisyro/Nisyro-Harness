// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceChat } from '../../../../../src/core/protocol/agent';

const bridge = vi.hoisted(() => {
  const invoke = vi.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue([]);
  window.nisyro = {
    bridge: { invoke, subscribe: () => () => {} },
  } as unknown as NonNullable<typeof window.nisyro>;
  return { invoke };
});

vi.mock('../../../../../src/modules/chat/view/thread/ChatThread', () => ({
  ChatThread: () => null,
}));
vi.mock('../../../../../src/modules/chat/view/thread/Markdown', () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../../../../src/modules/chat/view/composer/ChatComposer', () => ({
  ChatComposer: ({ suggestion }: { suggestion?: string | null }) => (
    <textarea aria-label="发送给助手" placeholder={suggestion ?? ''} />
  ),
}));

import { useWorkspaceStore } from '../../../../../src/modules/workspace/view';
import { ChatTab } from '../../../../../src/modules/chat/view/tab/ChatTab';
import { useSessions } from '../../../../../src/modules/chat/view/session/sessions';
import { useFinishedReplies } from '../../../../../src/modules/chat/view/composer/next-message';
import { useChatDrafts } from '../../../../../src/modules/chat/view/composer/drafts';
import { useChatDisplay } from '../../../../../src/modules/chat/view/display-settings';

const sessionId = '00000000-0000-4000-8000-000000000001';
const requestId = '00000000-0000-4000-8000-000000000002';
const chat: WorkspaceChat = {
  sessionId,
  projectId: null,
  cwd: null,
  configured: true,
  running: true,
  providerId: null,
  providerName: null,
  model: 'test-model',
  modelUnavailable: false,
  effort: null,
  effortLevels: [],
  messages: [],
};

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  bridge.invoke.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useSessions.setState({ chats: { [sessionId]: chat }, permissions: { [sessionId]: [] } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it.each([false, true])('计划审核替换输入框，提交决定后恢复输入（悬浮：%s）', async (floating) => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ChatTab tabId={`chat:${sessionId}`} groupId="test-group" floating={floating} />
      </QueryClientProvider>,
    ),
  );
  expect(host.querySelector('textarea')).not.toBeNull();
  await act(async () =>
    useSessions.setState({
      permissions: {
        [sessionId]: [
          {
            id: requestId,
            kind: 'plan',
            title: '审核计划',
            fields: [{ label: '计划', value: '# Plan\nInspect the project.' }],
          },
        ],
      },
    }),
  );
  expect(host.querySelector('textarea')).toBeNull();
  const content = host.querySelector('[role="region"][aria-label="计划内容"]');
  expect(content).not.toBeNull();
  expect(content?.querySelector('button')).toBeNull();
  const option = host.querySelector<HTMLButtonElement>('[data-option]');
  expect(option).not.toBeNull();
  await act(async () => option!.click());
  expect(bridge.invoke).toHaveBeenCalledWith('chat:decidePermissionRequest', {
    sessionId,
    id: requestId,
    decision: 'once',
  });
  await act(async () => useSessions.setState({ permissions: { [sessionId]: [] } }));
  expect(host.querySelector('textarea')).not.toBeNull();
});

it('命令审批在选择授权范围前显示工作目录，展开后可逐项核实', async () => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ChatTab tabId={`chat:${sessionId}`} groupId="test-group" />
      </QueryClientProvider>,
    ),
  );
  const command = 'pwd';
  const directory = '/srv/project';
  await act(async () =>
    useSessions.setState({
      permissions: {
        [sessionId]: [
          {
            id: requestId,
            kind: 'command',
            title: '运行命令',
            fields: [
              { label: '命令', value: command },
              { label: '工作目录', value: directory },
            ],
          },
        ],
      },
    }),
  );
  const details = document.getElementById(`${requestId}-fields`)!;
  expect(host.querySelector('textarea')).toBeNull();
  expect(details.textContent).toContain(command);
  expect(details.textContent).toContain(directory);
  await act(async () =>
    host.querySelector<HTMLButtonElement>(`button[aria-controls="${details.id}"]`)!.click(),
  );
  expect(details.querySelector('dl')?.textContent).toContain(directory);
});

it('无任务时仍能打开环境，按项目读取分支和本地变更', async ({ onTestFinished }) => {
  const projectId = '00000000-0000-4000-8000-000000000008';
  const cwd = 'D:\\WjjFiles\\code\\nisyro-harness';
  const previous = useWorkspaceStore.getState().workspace;
  onTestFinished(() => useWorkspaceStore.setState({ workspace: previous }));
  useWorkspaceStore.setState({
    workspace: {
      directory: 'D:\\Workspace',
      entries: [
        {
          kind: 'project',
          name: 'nisyro-harness',
          id: projectId,
          parentId: null,
          path: cwd,
          updatedAt: '',
        },
      ],
    },
  });
  useSessions.setState({ chats: { [sessionId]: { ...chat, projectId, cwd, running: false } } });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const changes = vi
    .spyOn(
      (await import('../../../../../src/modules/review/view')).reviewClient,
      'readUncommittedChanges',
    )
    .mockResolvedValue({
      available: true,
      reason: null,
      head: '12345678',
      cwd,
      repositoryRoot: cwd,
      warnings: [],
      files: [1, 2].map((n) => ({
        path: String(n),
        status: 'modified',
        beforeBytes: 1,
        afterBytes: 2,
        textDiff: true,
        stat: { added: n, deleted: 1 },
      })),
    });
  const branch = vi
    .spyOn(
      (await import('../../../../../src/modules/workspace/view')).workspaceClient,
      'projectBranch',
    )
    .mockResolvedValue('main');
  onTestFinished(() => {
    changes.mockRestore();
    branch.mockRestore();
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ChatTab tabId={`chat:${sessionId}`} groupId="test-group" />
      </QueryClientProvider>,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>('button[title="环境、后台任务与子代理"]');
  expect(trigger).not.toBeNull();
  expect(changes).not.toHaveBeenCalled();
  await act(async () => trigger!.click());
  const environment = document.querySelector('section[aria-label="环境"]');
  expect(environment?.textContent).toContain('nisyro-harness· D:\\WjjFiles\\code');
  await vi.waitFor(() => expect(environment?.textContent).toContain('main'));
  expect(changes).toHaveBeenCalledWith(projectId);
  expect(environment?.textContent).toContain('本地变更+3-2');
  expect(
    Array.from(environment!.querySelectorAll('button'), (button) =>
      button.getAttribute('aria-label'),
    ),
  ).toEqual(['项目目录', '分支', '本地变更']);
});

it('回复结束且草稿为空时把下一句建议交给输入框，已有草稿时不请求', async ({ onTestFinished }) => {
  const requested = () =>
    bridge.invoke.mock.calls.filter(([channel]) => channel === 'chat:suggestNextMessage').length;
  const placeholder = () => host.querySelector('textarea')?.placeholder;
  bridge.invoke.mockImplementation(async (channel) =>
    channel === 'chat:suggestNextMessage' ? '按模块归类这些错误' : [],
  );
  useChatDisplay.setState({ nextMessage: true });
  onTestFinished(() => {
    bridge.invoke.mockResolvedValue([]);
    useChatDisplay.setState({ nextMessage: false });
    useFinishedReplies.setState({}, true);
    useChatDrafts.getState().clear(sessionId);
  });
  const messages: WorkspaceChat['messages'] = [
    { role: 'user', content: '分析这份日志' },
    { role: 'assistant', content: '共有 12 处错误。' },
  ];
  useChatDrafts.getState().update(sessionId, { prompt: '草稿' });
  useFinishedReplies.setState({ [sessionId]: 'reply-1' });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ChatTab tabId={`chat:${sessionId}`} groupId="test-group" />
      </QueryClientProvider>,
    ),
  );
  await act(async () =>
    useSessions.setState({ chats: { [sessionId]: { ...chat, running: false, messages } } }),
  );
  expect(requested()).toBe(0);
  await act(async () => useChatDrafts.getState().clear(sessionId));
  await vi.waitFor(() => expect(placeholder()).toBe('按模块归类这些错误'));
  expect(requested()).toBe(1);
  await act(async () => useChatDrafts.getState().update(sessionId, { prompt: '新草稿' }));
  expect(placeholder()).toBe('');
});
