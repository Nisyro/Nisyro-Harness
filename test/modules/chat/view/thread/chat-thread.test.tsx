// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLocale } from '../../../../../src/core/protocol/i18n';
import type { WorkspaceChat } from '../../../../../src/core/protocol/agent';
import { ChatThread } from '../../../../../src/modules/chat/view/thread/ChatThread';
import { useChatDisplay } from '../../../../../src/modules/chat/view/display-settings';
import {
  ReplyTrace,
  type ChatParts,
} from '../../../../../src/modules/chat/view/thread/ToolTimeline';
import { commentRange } from '../../../../../src/modules/chat/view/reply/ReplyComment';
import {
  CHAT_TOKEN_CHARACTER,
  type ChatTokenPosition,
} from '../../../../../src/core/protocol/chat-input';
import { EditorView } from '@codemirror/view';

vi.mock('../../../../../src/modules/chat/view/thread/Markdown', () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('../../../../../src/ui/use-media-query', () => ({ useMediaQuery: () => true }));
vi.mock('../../../../../src/modules/chat/view/thread/TurnChangesCard', () => ({
  TurnChangesCard: ({ turnId, defaultOpen }: { turnId: string; defaultOpen?: boolean }) => (
    <div data-default-open={String(defaultOpen ?? false)} data-turn-card={turnId} />
  ),
}));

let host: HTMLDivElement;
let root: Root;

const chat: WorkspaceChat = {
  sessionId: 'test-session',
  projectId: null,
  cwd: null,
  running: true,
  configured: true,
  providerId: null,
  providerName: null,
  model: 'test-model',
  modelUnavailable: false,
  effortLevels: [],
  effort: null,
  messages: [
    { role: 'user', content: '检查滚动' },
    { role: 'assistant', content: '正在回答', startedAt: 1 },
  ],
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {} }));
  HTMLElement.prototype.scrollTo = () => {};
});

it('编辑重发保留原生 token 和连接器图标', async () => {
  const tokens: ChatTokenPosition[] = [
    {
      at: 0,
      token: {
        kind: 'connector',
        provider: 'composio',
        slug: 'googledocs',
        name: 'Google Docs',
        logo: 'https://example.com/docs.svg',
      },
    },
  ];
  const onEditLast = vi.fn();
  await act(async () =>
    root.render(
      <ChatThread
        onEditLast={onEditLast}
        chat={{
          ...chat,
          running: false,
          messages: [{ role: 'user', content: `${CHAT_TOKEN_CHARACTER} 修改文档`, tokens }],
        }}
      />,
    ),
  );
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="编辑消息"]')!.click());
  expect(host.querySelector('[aria-label="Google Docs 连接器"] img')?.getAttribute('src')).toBe(
    'https://example.com/docs.svg',
  );
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ changes: { from: 0, insert: '先 ' } }));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="重新发送"]')!.click());
  expect(onEditLast).toHaveBeenCalledWith(`先 ${CHAT_TOKEN_CHARACTER} 修改文档`, undefined, [
    { ...tokens[0]!, at: 2 },
  ]);
});

afterEach(async () => {
  setLocale('zh-CN');
  useChatDisplay.setState({ hideFinishedReasoning: false });
  await act(async () => root.unmount());
  host.remove();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('打开消息引用时先解析真实路径', async () => {
  const path = '/data/chat-share/test-session/report.md';
  const open = vi.fn();
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          permissionMode: 'full',
          messages: [{ role: 'user', content: '查看报告', sources: [{ key: path, title: path }] }],
        }}
        onOpenSource={open}
      />,
    ),
  );
  await act(async () =>
    host.querySelector<HTMLElement>(`[role="button"][title="${path}"]`)!.click(),
  );
  expect(open).toHaveBeenCalledWith(path);
});

it('对话过程显示实际命令并隐藏内部命令工具名', async () => {
  const command = 'git status --short';
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ReplyTrace
          durationMs={0}
          live
          startedAt={1}
          parts={[
            { type: 'reasoning', text: '先用 `command` 检查工作区。' },
            { type: 'text', text: '通过 command 检查工作区。' },
            {
              type: 'tools',
              results: [{ id: 'command', name: 'command', input: { command } }],
            },
          ]}
        />
      </QueryClientProvider>,
    ),
  );
  const toggle = [...host.querySelectorAll('[aria-label="对话过程"]')]
    .at(-1)!
    .querySelector('button')!;
  expect(toggle.textContent).toContain(command);
  await act(async () => toggle.click());
  expect(host.textContent).toContain('检查工作区');
  expect(host.textContent).not.toContain('command');
});

it('程序中的调用拆成独立平铺步骤，不显示源码，展开后可查看各自预览与错误', async () => {
  const calls = [
    { id: 'p/1', name: 'read', arguments: { path: 'report.txt' }, status: 'ok' },
    {
      id: 'p/2',
      name: 'command',
      arguments: { command: 'git status' },
      status: 'error',
      error: 'denied',
    },
  ];
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ReplyTrace
          durationMs={0}
          live={false}
          parts={[
            {
              type: 'tools',
              results: [
                {
                  id: 'p',
                  name: 'run_code',
                  input: { code: 'return 1' },
                  finishedAt: 5,
                  output: { text: '1', details: { calls, previews: { 'p/1': 'report preview' } } },
                },
              ],
            },
          ]}
        />
      </QueryClientProvider>,
    ),
  );
  const toggles = host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]');
  expect(toggles).toHaveLength(2);
  expect(toggles[0]!.textContent).toBe('读取report.txt');
  expect(toggles[1]!.textContent).toBe('命令执行失败git status');
  expect(toggles[1]!.querySelector('.text-danger')).toBeNull();
  expect(host.textContent).not.toContain('JavaScript');
  expect(host.textContent).not.toContain('report preview');
  await act(async () => toggles[0]!.click());
  await vi.waitFor(() => {
    const shadowText = [...host.querySelectorAll('*')]
      .map((node) => node.shadowRoot?.textContent ?? '')
      .join('');
    expect(`${host.textContent}${shadowText}`).toContain('report preview');
  });
  await act(async () => toggles[1]!.click());
  expect(host.textContent).toContain('denied');
});

it('按完整轮次展开更早的对话，回到底部后释放旧消息', async () => {
  const messages: WorkspaceChat['messages'] = Array.from({ length: 40 }, (_, index) => {
    const turnId = index === 24 ? '23' : String(index);
    const content = `answer-${index}.`;
    return [
      { role: 'user' as const, content: `question-${index}.`, turnId },
      {
        role: 'assistant' as const,
        content,
        turnId,
        parts: [{ type: 'text' as const, text: content }],
      },
    ];
  }).flat();
  await act(async () => root.render(<ChatThread chat={{ ...chat, messages }} />));
  const viewport = host.querySelector<HTMLDivElement>('[aria-label="对话消息"]')!;
  Object.defineProperty(viewport, 'scrollHeight', { value: 1000 });
  const latest = viewport.querySelector('[data-reply-live]');
  expect(viewport.textContent).toContain('question-23.');
  expect(viewport.textContent).not.toContain('question-22.');
  await act(async () => viewport.querySelector('button')!.click());
  expect(viewport.textContent).toContain('question-22.');
  expect(viewport.textContent).not.toContain('question-0.');
  await act(async () => viewport.querySelector('button')!.click());
  expect(viewport.textContent).toContain('question-0.');
  expect(viewport.querySelector('[data-reply-live]')).toBe(latest);
  viewport.scrollTop = viewport.scrollHeight;
  await act(async () => {
    viewport.dispatchEvent(new Event('scroll'));
  });
  expect(viewport.textContent).not.toContain('question-22.');
  expect(viewport.querySelector('[data-reply-live]')).toBe(latest);
});

it('运行中可展开较早的中间回复，同时保留最新进展', async () => {
  const parts = Array.from({ length: 12 }, (_, index) => ({
    type: 'text' as const,
    text: `step-${index}.`,
  }));
  await act(async () => root.render(<ReplyTrace parts={parts} live durationMs={0} />));
  expect(host.textContent).toContain('step-11.');
  expect(host.textContent).not.toContain('step-0.');
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toContain('step-0.');
  expect(host.textContent).toContain('step-11.');
});

it('运行中逐段显示中间回复，完成后将过程合并折叠', async () => {
  const startedAt = Date.now() - 7_000;
  const parts: NonNullable<WorkspaceChat['messages'][number]['parts']> = [
    {
      type: 'reasoning',
      text: '先定位问题',
      startedAt,
      finishedAt: startedAt + 2_000,
    },
    { type: 'text', text: '正在检查相关文件。' },
    {
      type: 'reasoning',
      text: '确认现有实现',
      startedAt: startedAt + 3_000,
      finishedAt: startedAt + 5_000,
    },
    { type: 'text', text: '已找到原因，正在验证。' },
    { type: 'reasoning', text: '核对结果', startedAt: startedAt + 6_000 },
    { type: 'text', text: '验证完毕。' },
  ];
  const renderTurn = (count: number, running = true) =>
    act(async () =>
      root.render(
        <ChatThread
          chat={{
            ...chat,
            running,
            messages: [
              chat.messages[0]!,
              {
                role: 'assistant',
                content: parts
                  .slice(0, count)
                  .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                  .join('\n\n'),
                startedAt,
                finishedAt: running ? undefined : startedAt + 7_000,
                parts: parts.slice(0, count),
              },
            ],
          }}
        />,
      ),
    );
  const visibleReplies = () => [...host.querySelectorAll('[data-assistant-body]:not([hidden] *)')];
  const traces = () => [...host.querySelectorAll('[aria-label="对话过程"]')];
  const toggle = (index: number) => traces()[index]!.querySelector('button')!;

  await renderTurn(2);
  const firstReply = visibleReplies()[0]!;
  expect(firstReply.textContent).toBe('正在检查相关文件。');
  expect(toggle(0).textContent).toBe('思考了 2 秒');
  expect(toggle(0).getAttribute('aria-expanded')).toBe('false');
  expect(toggle(1).disabled).toBe(true);

  await renderTurn(3);
  expect(visibleReplies()[0]).toBe(firstReply);
  expect(toggle(1).disabled).toBe(false);

  await renderTurn(5);
  expect(visibleReplies().map((reply) => reply.textContent)).toEqual([
    '正在检查相关文件。',
    '已找到原因，正在验证。',
  ]);
  expect(toggle(1).textContent).toBe('思考了 3 秒');
  expect(toggle(1).getAttribute('aria-expanded')).toBe('false');
  expect(toggle(2).disabled).toBe(false);

  await act(async () => toggle(0).click());
  expect(toggle(0).getAttribute('aria-expanded')).toBe('true');
  expect(toggle(1).getAttribute('aria-expanded')).toBe('false');

  await renderTurn(6, false);
  expect(traces()).toHaveLength(1);
  expect(toggle(0).textContent).toBe('思考了 7 秒');
  expect(toggle(0).getAttribute('aria-expanded')).toBe('false');
  expect(visibleReplies().map((reply) => reply.textContent)).toEqual(['验证完毕。']);
  await act(async () => toggle(0).click());
  expect(visibleReplies()).toHaveLength(3);
});

it('本地命令和回执按时间显示为普通消息', async () => {
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running: false,
          messages: [
            {
              role: 'assistant',
              content: '上一条',
              startedAt: 1,
              parts: [{ type: 'text', text: '上一条' }],
            },
            { role: 'user', content: '继续聊天', startedAt: 4 },
          ],
        }}
        commandReplies={[
          { input: '/autocompact 300k', reply: '已设置为 300k tokens。', sentAt: 2, repliedAt: 3 },
        ]}
        onSaveNote={vi.fn()}
      />,
    ),
  );
  expect(host.querySelector('[aria-label="对话消息"]')?.textContent).toBe(
    '上一条/autocompact 300k已设置为 300k tokens。继续聊天',
  );
  expect(host.querySelectorAll('button[aria-label="复制回答"]')).toHaveLength(1);
  expect(host.querySelectorAll('button[aria-label="保存为笔记"]')).toHaveLength(1);
  const localReply = [...host.querySelectorAll('p')].find(
    (p) => p.textContent === '已设置为 300k tokens。',
  )!;
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.selectNodeContents(localReply);
  selection.addRange(range);
  expect(commentRange(selection, host)).toBeNull();
  selection.removeAllRanges();
});

it('压缩分隔线位于旧回复之后，点击才显示摘要', async () => {
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running: false,
          messages: [{ role: 'assistant', content: '', compacted: true }, ...chat.messages],
        }}
        compactionHistory={[
          ...chat.messages,
          {
            role: 'assistant',
            content: '压缩后的摘要',
            compacted: true,
            entryId: 'compaction-1',
            compaction: { mode: 'manual', releasedTokens: 100_000 },
          },
        ]}
        messagesAfterCompaction={[]}
      />,
    ),
  );
  const summary = host.querySelector('summary')!;
  expect(summary.textContent).toBe('上下文已压缩 · 手动 · 100k tokens 已释放');
  expect(host.textContent?.indexOf('正在回答')).toBeLessThan(
    host.textContent!.indexOf(summary.textContent!),
  );
  expect(host.textContent).not.toContain('压缩后的摘要');
  await act(async () => summary.click());
  await vi.waitFor(() => expect(host.textContent).toContain('压缩后的摘要'));
});

it('压缩前后的推理合并折叠，不在分隔线上方展开', async () => {
  const reason = (text: string, at: number) => ({
    type: 'reasoning' as const,
    text,
    startedAt: at,
    finishedAt: at + 1_000,
  });
  const base: WorkspaceChat['messages'] = [
    { role: 'user', content: '检查' },
    {
      role: 'assistant',
      content: '',
      turnId: 'turn-1',
      startedAt: 1,
      finishedAt: 1_001,
      parts: [reason('压缩前推理', 1)],
    },
    { role: 'assistant', content: '', compacted: true },
  ];
  const live: WorkspaceChat['messages'][number] = {
    role: 'assistant',
    content: '',
    turnId: 'turn-1',
    startedAt: 5_000,
    parts: [reason('压缩后推理', 5_000)],
  };
  const traces = () => [...host.querySelectorAll('[aria-label="对话过程"]')];

  await act(async () =>
    root.render(<ChatThread chat={{ ...chat, running: true, messages: [...base, live] }} />),
  );
  expect(traces()).toHaveLength(1);
  expect(host.textContent).not.toContain('压缩前推理');

  const done: WorkspaceChat['messages'][number] = {
    ...live,
    content: '完成',
    finishedAt: 6_000,
    parts: [...live.parts!, { type: 'text', text: '完成' }],
  };
  await act(async () =>
    root.render(<ChatThread chat={{ ...chat, running: false, messages: [...base, done] }} />),
  );
  expect(traces()).toHaveLength(1);
  expect(traces()[0]!.querySelector('button')?.textContent).toContain('思考了');
  await act(async () => traces()[0]!.querySelector('button')?.click());
  await act(async () =>
    [...traces()[0]!.querySelectorAll('button')].slice(1).forEach((button) => button.click()),
  );
  expect(traces()[0]!.textContent).toContain('压缩前推理');
  expect(traces()[0]!.textContent).toContain('压缩后推理');
});

it('整轮失败显示错误卡与重试，重试以原文重发', async () => {
  const onEditLast = vi.fn();
  await act(async () =>
    root.render(
      <ChatThread
        onEditLast={onEditLast}
        chat={{
          ...chat,
          running: false,
          messages: [
            chat.messages[0]!,
            {
              role: 'assistant',
              content: '本次执行中断：模型请求失败（HTTP 401）',
              interrupted: true,
              startedAt: 1,
              finishedAt: 2,
              parts: [{ type: 'text', text: '本次执行中断：模型请求失败（HTTP 401）' }],
            },
          ],
        }}
      />,
    ),
  );
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('HTTP 401');
  await act(async () => alert.querySelector('button')!.click());
  expect(onEditLast).toHaveBeenCalledWith('检查滚动', undefined);
});

it('插入消息立即显示在当前输出后，送达后只在实际位置显示一次', async () => {
  const turnId = 'turn-1';
  const messages: WorkspaceChat['messages'] = [
    { role: 'user', content: '先做 A', turnId },
    { role: 'assistant', content: '正在做 A', turnId, parts: [{ type: 'text', text: '正在做 A' }] },
  ];
  await act(async () =>
    root.render(<ChatThread chat={{ ...chat, messages, running: true, queued: ['顺便做 B'] }} />),
  );
  expect(host.textContent).toMatch(/正在做 A[\s\S]*顺便做 B/);
  expect(host.querySelectorAll('button[aria-label="复制消息"]')).toHaveLength(2);
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running: true,
          queued: [],
          messages: [
            ...messages,
            { role: 'user', content: '顺便做 B', turnId },
            {
              role: 'assistant',
              content: '已经开始 B',
              turnId,
              parts: [{ type: 'text', text: '已经开始 B' }],
            },
          ],
        }}
      />,
    ),
  );
  expect(host.textContent).toMatch(/正在做 A[\s\S]*顺便做 B[\s\S]*已经开始 B/);
  expect(host.textContent?.match(/顺便做 B/g)).toHaveLength(1);
});

it('追加消息后上方的推理和工具逐段折叠，可展开和收起，停止后仍保持折叠', async () => {
  const turnId = 'turn-1';
  const tool = {
    id: 'read-1',
    name: 'read',
    input: { path: 'src/app.ts' },
    output: { text: '文件内容' },
    startedAt: 4_000,
    finishedAt: 6_000,
  };
  const messages: WorkspaceChat['messages'] = [
    { role: 'user', content: '先做 A', turnId, startedAt: 1_000 },
    {
      role: 'assistant',
      content: '正在做 A',
      turnId,
      startedAt: 1_000,
      finishedAt: 9_000,
      toolResults: [tool],
      parts: [
        { type: 'reasoning', text: '定位 A', startedAt: 1_000, finishedAt: 3_000 },
        { type: 'text', text: '正在做 A' },
        { type: 'tools', results: [tool] },
        { type: 'reasoning', text: '核对 A', startedAt: 6_000 },
      ],
    },
    { role: 'user', content: '顺便做 B', turnId, startedAt: 9_000 },
    {
      role: 'assistant',
      content: '',
      turnId,
      startedAt: 9_000,
      parts: [{ type: 'reasoning', text: '开始 B', startedAt: 9_000 }],
    },
  ];
  const previous = () => host.querySelector('[data-assistant-bubble]')!;
  const toggles = () => [...previous().querySelectorAll<HTMLButtonElement>('button')];
  const expectFolded = () => {
    expect(toggles().map((button) => button.textContent)).toEqual(['思考了 2 秒', '处理了 6 秒']);
    expect(toggles().map((button) => button.getAttribute('aria-expanded'))).toEqual([
      'false',
      'false',
    ]);
    expect(previous().querySelector('[data-assistant-body]')?.textContent).toBe('正在做 A');
  };

  const client = new QueryClient();
  const render = (next: Partial<WorkspaceChat>) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ChatThread chat={{ ...chat, ...next }} />
        </QueryClientProvider>,
      ),
    );

  await render({ messages });
  expectFolded();
  await act(async () => toggles()[1]!.click());
  expect(previous().textContent).toContain('app.ts');
  await act(async () => toggles().at(-1)!.click());
  expect(previous().textContent).toContain('核对 A');
  await act(async () => toggles()[1]!.click());
  expectFolded();

  await render({
    running: false,
    messages: [...messages.slice(0, -1), { ...messages.at(-1)!, stopped: true }],
  });
  expectFolded();
});

it.each(['project-1', null])('插队后只显示一张改动卡片 (%s)', async (projectId) => {
  const turnId = 'turn-1';
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          projectId,
          running: false,
          messages: [
            { role: 'user', content: '先做 A', turnId },
            {
              role: 'assistant',
              content: '在做 A',
              startedAt: 1,
              finishedAt: 2,
              turnId,
              parts: [{ type: 'text', text: '在做 A' }],
            },
            { role: 'user', content: '顺便做 B', turnId },
            {
              role: 'assistant',
              content: 'A 和 B 都做完了',
              startedAt: 3,
              finishedAt: 4,
              turnId,
              parts: [{ type: 'text', text: 'A 和 B 都做完了' }],
            },
          ],
        }}
      />,
    ),
  );
  const cards = [...host.querySelectorAll('[data-turn-card]')];
  expect(cards).toHaveLength(1);
  expect(cards[0]!.parentElement!.textContent).toContain('A 和 B 都做完了');
});

it('只有最后一个回复的改动卡片默认展开，简约时全部收起', async () => {
  await act(async () =>
    root.render(
      <ChatThread
        chat={{
          ...chat,
          running: false,
          messages: [
            { role: 'user', content: '先做 A', turnId: 'turn-1' },
            {
              role: 'assistant',
              content: '做完了 A',
              startedAt: 1,
              finishedAt: 2,
              turnId: 'turn-1',
              parts: [{ type: 'text', text: '做完了 A' }],
            },
            { role: 'user', content: '再做 B', turnId: 'turn-2' },
            {
              role: 'assistant',
              content: '做完了 B',
              startedAt: 3,
              finishedAt: 4,
              turnId: 'turn-2',
              parts: [{ type: 'text', text: '做完了 B' }],
            },
          ],
        }}
      />,
    ),
  );
  const openStates = () =>
    [...host.querySelectorAll('[data-turn-card]')].map((card) =>
      card.getAttribute('data-default-open'),
    );
  expect(openStates()).toEqual(['false', 'true']);
  await act(async () => useChatDisplay.setState({ changesCard: 'compact' }));
  expect(openStates()).toEqual(['false', 'false']);
  await act(async () => useChatDisplay.setState({ changesCard: 'detailed' }));
});

it('连续询问后只在最终回答下方显示改动、来源和回答操作', async () => {
  const turnId = 'turn-1';
  const onSaveNote = vi.fn();
  const onFork = vi.fn();
  const messages: WorkspaceChat['messages'] = [
    ...['first', 'second'].flatMap((id) => {
      const results = [
        {
          id: `page-${id}`,
          name: 'web_fetch',
          input: { url: 'https://example.com/article' },
          output: {
            text: JSON.stringify({
              title: 'Article',
              source: { url: 'https://example.com/article' },
            }),
          },
        },
        { id, name: 'ask_user', input: {}, output: { text: '等待回答' } },
      ];
      return [
        { role: 'user' as const, content: '继续', turnId },
        {
          role: 'assistant' as const,
          content: '确认后继续处理',
          turnId,
          entryId: id,
          toolResults: results,
          parts: [
            { type: 'reasoning' as const, text: '需要确认' },
            { type: 'text' as const, text: '确认后继续处理' },
            { type: 'tools' as const, results },
          ],
        },
      ];
    }),
    { role: 'user', content: '继续', turnId },
    {
      role: 'assistant',
      content: '完成',
      turnId,
      entryId: 'final',
      parts: [{ type: 'text', text: '完成' }],
    },
  ];
  const client = new QueryClient();
  const render = (count: number, running = false) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ChatThread
            chat={{ ...chat, running, messages: messages.slice(0, count) }}
            onSaveNote={onSaveNote}
            onFork={onFork}
          />
        </QueryClientProvider>,
      ),
    );
  await render(2);
  expect(host.querySelectorAll('[data-turn-card]')).toHaveLength(0);
  expect(host.querySelector('button[aria-label="复制回答"]')).toBeNull();
  expect(host.querySelector('button[aria-label="保存为笔记"]')).toBeNull();
  expect(host.querySelector('button[aria-label="更多操作"]')).toBeNull();
  expect(host.querySelector('button[aria-haspopup="dialog"]')).toBeNull();
  await render(4);
  expect(host.querySelectorAll('[data-turn-card]')).toHaveLength(0);
  expect(host.querySelector('button[aria-label="复制回答"]')).toBeNull();
  expect(host.querySelector('button[aria-haspopup="dialog"]')).toBeNull();
  await render(5, true);
  expect(host.querySelectorAll('[data-turn-card]')).toHaveLength(0);
  expect(host.querySelector('button[aria-label="复制回答"]')).toBeNull();
  await render(6, true);
  expect(host.querySelectorAll('[data-turn-card]')).toHaveLength(0);
  expect(host.querySelector('button[aria-label="复制回答"]')).toBeNull();
  await render(6);
  const cards = host.querySelectorAll('[data-turn-card]');
  expect(cards).toHaveLength(1);
  const trace = host.querySelector('[aria-label="对话过程"]')!;
  expect(cards[0]!.previousElementSibling?.contains(trace)).toBe(true);
  expect(trace.compareDocumentPosition(cards[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelectorAll('button[aria-label="复制回答"]')).toHaveLength(1);
  expect(host.querySelectorAll('button[aria-label="保存为笔记"]')).toHaveLength(1);
  expect(host.querySelectorAll('button[aria-label="更多操作"]')).toHaveLength(1);
  const source = host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  expect(source).not.toBeNull();
  await act(async () => source.click());
  expect(document.querySelector('[aria-label="来源"] a')?.getAttribute('href')).toBe(
    'https://example.com/article',
  );
});

it.each([
  ['执行或审批等待', true, {}],
  ['停止', false, { stopped: true }],
  ['失败', false, { interrupted: true }],
] as const)('%s时保留中间正文，不显示最终回答的卡片和操作', async (_scenario, running, flags) => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatThread
          chat={{
            ...chat,
            running,
            messages: [
              { role: 'user', content: '开始', turnId: 'turn-1' },
              {
                role: 'assistant',
                content: '中间进度',
                turnId: 'turn-1',
                entryId: 'intermediate',
                parts: [
                  { type: 'reasoning', text: '继续检查' },
                  { type: 'text', text: '中间进度' },
                ],
                toolResults: [
                  {
                    id: 'page',
                    name: 'web_fetch',
                    input: { url: 'https://example.com/article' },
                    output: {
                      text: JSON.stringify({ source: { url: 'https://example.com/article' } }),
                    },
                  },
                ],
                ...flags,
              },
            ],
          }}
          onSaveNote={vi.fn()}
          onFork={vi.fn()}
        />
      </QueryClientProvider>,
    ),
  );
  const body = host.querySelector('[data-assistant-body]');
  expect(body).not.toBeNull();
  expect(body!.closest('[hidden]')).toBeNull();
  expect(host.querySelectorAll('[data-turn-card]')).toHaveLength(0);
  expect(host.querySelector('button[aria-label="复制回答"]')).toBeNull();
  expect(host.querySelector('button[aria-label="保存为笔记"]')).toBeNull();
  expect(host.querySelector('button[aria-label="更多操作"]')).toBeNull();
  expect(host.querySelector('button[aria-haspopup="dialog"]')).toBeNull();
});

it.each([
  ['同一轮补充要求', 'turn-1', {}],
  ['手动打断后续问', 'turn-2', { stopped: true }],
  ['进程重启后继续', 'turn-2', {}],
] as const)('%s时等最终回复完成再一起折叠推理', async (_scenario, nextTurnId, flags) => {
  const messages: WorkspaceChat['messages'] = [
    { role: 'user', content: '先检查' },
    {
      role: 'assistant',
      content: '',
      turnId: 'turn-1',
      startedAt: 1,
      finishedAt: 2_001,
      parts: [{ type: 'reasoning', text: '第一段推理' }],
      ...flags,
    },
    { role: 'user', content: '继续检查' },
    {
      role: 'assistant',
      content: '检查完毕',
      turnId: nextTurnId,
      startedAt: 60_001,
      finishedAt: 64_001,
      parts: [
        { type: 'reasoning', text: '第二段推理' },
        { type: 'text', text: '检查完毕' },
      ],
    },
  ];
  const traces = () => Array.from(host.querySelectorAll('[aria-label="对话过程"]'));
  await act(async () => root.render(<ChatThread chat={{ ...chat, messages }} />));
  expect(traces()[0]?.querySelector('[data-assistant-body]')).toBeNull();
  expect(traces()[1]?.querySelector('[data-assistant-body]')?.textContent).toBe('检查完毕');
  expect(traces()[0]?.textContent).toBe('思考了 2 秒');
  await act(async () => traces()[0]?.querySelector('button')?.click());
  await act(async () => [...traces()[0]!.querySelectorAll('button')].at(-1)!.click());
  expect(traces()[0]?.textContent).toContain('第一段推理');

  await act(async () => root.render(<ChatThread chat={{ ...chat, messages, running: false }} />));
  expect(traces()).toHaveLength(1);
  const trace = traces()[0]!;
  expect(trace.querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
  expect(trace.querySelector('button')?.textContent).toContain('6 秒');
  expect(trace.querySelector('[data-assistant-body]')?.textContent).toBe('检查完毕');
  await act(async () => trace.querySelector('button')?.click());
  expect(trace.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
  await act(async () =>
    Array.from(trace.querySelectorAll('button'))
      .slice(1)
      .forEach((button) => button.click()),
  );
  expect(trace.textContent).toContain('第一段推理');
  expect(trace.textContent).toContain('第二段推理');
});

it('在回复操作栏左侧显示来源，点击可打开来源链接列表', async () => {
  const url = 'https://example.com/article';
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatThread
          chat={{
            ...chat,
            running: false,
            messages: [
              {
                role: 'assistant',
                content: '回答',
                toolResults: [
                  {
                    id: 'page',
                    name: 'web_fetch',
                    input: { url },
                    output: { text: JSON.stringify({ title: 'Article', source: { url } }) },
                  },
                ],
              },
            ],
          }}
        />
      </QueryClientProvider>,
    ),
  );
  const trigger = host.querySelector('button')!;
  expect(trigger.textContent).toBe('Article');
  await act(async () => trigger.click());
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector('a')?.href).toBe(url);
});

it.each([true, false])('只为已结束轮次之后收到的后台任务显示独立回执 (%s)', async (newTurn) => {
  const turnId = 'first-turn';
  const noticeTurnId = newTurn ? 'notice-turn' : turnId;
  const messages: WorkspaceChat['messages'] = [
    { role: 'user', content: '启动构建', turnId },
    {
      role: 'assistant',
      content: '构建已在后台启动',
      parts: [{ type: 'text', text: '构建已在后台启动' }],
      turnId,
    },
  ];
  const notice: WorkspaceChat['messages'][number] = {
    role: 'assistant',
    content: '构建输出末尾',
    task: {
      taskId: 'build-task',
      noticeId: 'notice',
      kind: 'bash',
      label: 'pnpm build',
      status: 'completed',
      durationMs: 1000,
      ...(newTurn && { turnId: noticeTurnId }),
    },
  };
  const render = (running: boolean, transcript: WorkspaceChat['messages']) =>
    act(async () => root.render(<ChatThread chat={{ ...chat, messages: transcript, running }} />));
  const copyButtons = () => host.querySelectorAll('button[aria-label="复制回答"]');

  await render(!newTurn, messages);
  expect(copyButtons()).toHaveLength(newTurn ? 1 : 0);

  const transcript: WorkspaceChat['messages'] = [
    ...messages,
    notice,
    { role: 'assistant', content: '', parts: [], turnId: noticeTurnId },
  ];
  await render(true, transcript);
  const receipt = () => host.querySelector('[role="group"][aria-label="后台任务回执"]');
  expect(Boolean(receipt())).toBe(newTurn);
  if (newTurn) {
    await act(async () => receipt()!.querySelector('button')!.click());
    expect(receipt()?.textContent).toContain('构建输出末尾');
  }

  await render(false, [
    ...transcript.slice(0, -1),
    {
      role: 'assistant',
      content: '构建完成',
      parts: [{ type: 'text', text: '构建完成' }],
      turnId: noticeTurnId,
    },
  ]);
  expect(Boolean(receipt())).toBe(newTurn);
  expect(copyButtons()).toHaveLength(newTurn ? 2 : 1);
});

it.each(['completed', 'failed', 'stopped'] as const)(
  '后台任务 %s 与前后推理共同折叠，展开后保留通知输出',
  async (status) => {
    const turnId = 'background-turn';
    const messages: WorkspaceChat['messages'] = [
      { role: 'user', content: '检查构建', turnId },
      {
        role: 'assistant',
        content: '',
        turnId,
        parts: [{ type: 'reasoning', text: '启动构建并继续检查' }],
      },
      {
        role: 'assistant',
        content: '构建输出末尾',
        task: {
          taskId: 'build-task',
          noticeId: 'notice',
          kind: 'bash',
          label: 'pnpm build',
          status,
          durationMs: 1000,
          turnId,
        },
      },
      {
        role: 'assistant',
        content: '检查完成',
        turnId,
        parts: [
          { type: 'reasoning', text: '检查任务结果' },
          { type: 'text', text: '检查完成' },
        ],
      },
    ];
    const render = (running: boolean) =>
      act(async () => root.render(<ChatThread chat={{ ...chat, messages, running }} />));
    await render(true);
    const taskTrace = host.querySelectorAll('[aria-label="对话过程"]')[1]!;
    const taskToggle = taskTrace.querySelector('button')!;
    expect(taskToggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => taskToggle.click());
    expect(taskToggle.getAttribute('aria-expanded')).toBe('true');
    expect(taskTrace.textContent).toContain('构建输出末尾');
    await render(false);
    const traces = host.querySelectorAll('[aria-label="对话过程"]');
    expect(traces).toHaveLength(1);
    const trace = traces[0]!;
    expect(trace.querySelector('[data-assistant-body]')?.textContent).toBe('检查完成');
    expect(trace.querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => trace.querySelector('button')!.click());
    await act(async () =>
      Array.from(
        trace.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]'),
      ).forEach((button) => button.click()),
    );
    expect(trace.textContent).toContain('启动构建并继续检查');
    expect(trace.textContent).toContain('构建输出末尾');
    expect(trace.textContent).toContain('检查任务结果');
  },
);

it('无中间输出时展开后直接扁平展示思考与解包后的单步调用，并解析 office_render', async () => {
  const parts: ChatParts = [
    { type: 'reasoning', text: '第一步思考', startedAt: 0, finishedAt: 124_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'ptc-1',
          name: 'run_code',
          input: { code: 'await tools.nisyro(...)' },
          startedAt: 124_000,
          finishedAt: 126_000,
          output: {
            text: '',
            details: {
              calls: [
                {
                  id: 'ptc-1/1',
                  name: 'nisyro',
                  arguments: {
                    command: 'office_render',
                    input: { path: 'dir/slides.pptx', pages: [1, 2] },
                  },
                  status: 'ok',
                },
              ],
              previews: { 'ptc-1/1': 'rendered 2 pages' },
            },
          },
        },
      ],
    },
    { type: 'reasoning', text: '末尾总结', startedAt: 126_000, finishedAt: 198_000 },
    { type: 'text', text: '已完成渲染。' },
  ];
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ReplyTrace durationMs={200_000} live={false} parts={parts} />
      </QueryClientProvider>,
    ),
  );
  const topToggle = host.querySelector<HTMLButtonElement>('button[data-trace-toggle]')!;
  expect(topToggle.textContent).toBe('处理了 3 分 20 秒');
  expect(topToggle.getAttribute('aria-expanded')).toBe('false');

  await act(async () => topToggle.click());
  const nestedToggles = [
    ...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]'),
  ].slice(1);
  expect(nestedToggles.map((button) => button.textContent)).toEqual([
    '思考了 2 分 4 秒',
    '渲染文档slides.pptx · 第 1、2 页',
    '思考了 1 分 12 秒',
  ]);
  expect(nestedToggles[0]!.querySelector('svg')).not.toBeNull();
  expect(nestedToggles[1]!.querySelector('svg')).not.toBeNull();
  expect(host.textContent).not.toContain('运行 Nisyro 操作');
  expect(host.textContent).not.toContain('思考并');
  expect(host.textContent).not.toContain('JavaScript');
  expect(host.querySelectorAll('.border-l > button, .border-l > div')).toHaveLength(3);
  await act(async () => nestedToggles[1]!.click());
  expect(host.textContent).toContain('rendered 2 pages');
});

it('PTC 开启与关闭生成的扁平条目保持一致', async () => {
  const client = new QueryClient();
  const render = (parts: ChatParts) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={0} live={false} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const rowLabels = () =>
    [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')].map(
      (button) => button.textContent,
    );

  await render([
    { type: 'reasoning', text: '准备修改', startedAt: 0, finishedAt: 2_000 },
    {
      type: 'tools',
      results: [
        { id: 'r1', name: 'read', input: { path: 'src/a.ts' }, finishedAt: 2_500 },
        { id: 'e1', name: 'edit', input: { path: 'src/a.ts' }, finishedAt: 3_000 },
      ],
    },
  ]);
  const direct = rowLabels();

  await render([
    { type: 'reasoning', text: '准备修改', startedAt: 0, finishedAt: 2_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'p1',
          name: 'run_code',
          input: { code: 'batch' },
          finishedAt: 3_000,
          output: {
            text: '',
            details: {
              calls: [
                { id: 'p1/1', name: 'read', arguments: { path: 'src/a.ts' }, status: 'ok' },
                { id: 'p1/2', name: 'edit', arguments: { path: 'src/a.ts' }, status: 'ok' },
              ],
            },
          },
        },
      ],
    },
  ]);
  expect(rowLabels()).toEqual(['思考了 2 秒', '读取a.ts', '编辑a.ts']);
  expect(rowLabels()).toEqual(direct);
});

it('有思考中输出时展开总折叠后保留中间正文与分段摘要，展开至多两层缩进', async () => {
  const parts: ChatParts = [
    { type: 'reasoning', text: '先生成页面', startedAt: 0, finishedAt: 2_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'p1',
          name: 'run_code',
          input: { code: 'gen' },
          finishedAt: 4_000,
          output: {
            text: '',
            details: {
              calls: [
                { id: 'p1/1', name: 'write', arguments: { path: 'slide1.html' }, status: 'ok' },
                {
                  id: 'p1/2',
                  name: 'command',
                  arguments: { command: 'python render.py' },
                  status: 'ok',
                },
              ],
            },
          },
        },
      ],
    },
    { type: 'text', text: '第一页已生成，开始检查效果。' },
    { type: 'reasoning', text: '渲染预览', startedAt: 5_000, finishedAt: 6_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'n1',
          name: 'nisyro',
          input: { command: 'office_render', input: { path: 'slides.pptx', pages: [1, 2] } },
          finishedAt: 8_000,
          output: { text: 'ok' },
        },
      ],
    },
    { type: 'text', text: '全部完成。' },
  ];
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ReplyTrace durationMs={8_000} live={false} parts={parts} />
      </QueryClientProvider>,
    ),
  );
  const topToggle = host.querySelector<HTMLButtonElement>('button[data-trace-toggle]')!;
  expect(topToggle.textContent).toBe('处理了 8 秒');

  await act(async () => topToggle.click());
  const trace = host.querySelector('[aria-label="对话过程"]')!;
  const expandedSection = trace.children[1]!;
  expect(expandedSection.querySelectorAll('[data-assistant-body]')).toHaveLength(1);
  expect(expandedSection.textContent).toContain('第一页已生成，开始检查效果。');
  const segmentToggles = [...expandedSection.children].flatMap((child) => {
    const button = child.querySelector<HTMLButtonElement>('button[data-trace-toggle]');
    return button ? [button] : [];
  });
  expect(segmentToggles.map((button) => button.textContent)).toEqual([
    '已编辑 1 个文件，已运行 1 条命令',
    '已渲染文档 1 次',
  ]);
  await act(async () => segmentToggles[0]!.click());
  const firstSegmentInner = [
    ...segmentToggles[0]!.parentElement!.querySelectorAll<HTMLButtonElement>(
      'button[data-trace-toggle]',
    ),
  ].slice(1);
  expect(firstSegmentInner.map((button) => button.textContent)).toEqual([
    '思考了 2 秒',
    '写入slide1.html',
    '运行python render.py',
  ]);
  expect(firstSegmentInner[0]!.querySelector('span[aria-hidden="true"] svg')).not.toBeNull();
  expect(firstSegmentInner[0]!.closest('.border-l .border-l')).toBeNull();
});

it('过长条目使用右侧渐隐而不是省略号', async () => {
  const longCommand = 'python scripts/generate_very_long_report_name.py --all';
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ReplyTrace
          durationMs={0}
          live={false}
          parts={[
            {
              type: 'tools',
              results: [
                { id: 'l1', name: 'command', input: { command: longCommand }, finishedAt: 1_100 },
                { id: 'w1', name: 'write', input: { path: 'out.md' }, finishedAt: 1_200 },
              ],
            },
          ]}
        />
      </QueryClientProvider>,
    ),
  );
  const toggles = [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];
  expect(toggles[0]!.textContent).toBe(`运行${longCommand}`);
  expect(toggles[0]!.textContent).not.toContain('…');
  expect(toggles[0]!.querySelector('.truncate')).toBeNull();
  expect(toggles[0]!.querySelector('.data-overflow\\:mask-r-from-80\\%')).not.toBeNull();
});

it('解析 inspect、纯 JS 空调用、read_skill 与英文界面文案', async () => {
  const client = new QueryClient();
  const render = (parts: ChatParts, live = false) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={0} live={live} startedAt={1_000} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];

  await render([
    {
      type: 'tools',
      results: [
        { id: 'i1', name: 'run_code', input: { inspect: { query: 'grep' } }, finishedAt: 1_000 },
        { id: 's1', name: 'read_skill', input: { name: 'demo' }, finishedAt: 1_200 },
        {
          id: 'p1',
          name: 'run_code',
          input: { code: 'const x = 1; return x;' },
          output: { text: '42' },
          finishedAt: 1_500,
        },
      ],
    },
  ]);
  expect(toggles().map((button) => button.textContent)).toEqual([
    '读取工具说明grep',
    '读取技能demo',
    '运行程序QuickJS',
  ]);
  await act(async () => toggles()[2]!.click());
  expect(host.textContent).toContain('42');
  expect(host.textContent).not.toContain('JavaScript');
  expect(host.textContent).not.toContain('const x = 1');

  setLocale('en-US');
  await render([
    { type: 'reasoning', text: 'check slides', startedAt: 0, finishedAt: 124_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'en1',
          name: 'nisyro',
          input: { command: 'office_render', input: { path: 'slides.pptx', pages: [1, 2] } },
          finishedAt: 125_000,
        },
      ],
    },
  ]);
  expect(toggles().map((button) => button.textContent)).toEqual([
    'Thought for 2 min 4 sec',
    'Rendered documentslides.pptx · p. 1, 2',
  ]);

  await render([{ type: 'reasoning', text: 'Wait', startedAt: 1_000 }], true);
  expect(toggles()[0]!.textContent).toContain('Thinking');
});

it('汇总使用简洁计数文案，总折叠保留处理时长，命令显示退出码与耗时', async () => {
  const client = new QueryClient();
  const render = (parts: ChatParts) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={12_000} live={false} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];

  const parts: ChatParts = [
    {
      type: 'tools',
      results: [
        { id: 'e1', name: 'edit', input: { path: 'a.ts' }, finishedAt: 1_000 },
        { id: 'e2', name: 'edit', input: { path: 'b.ts' }, finishedAt: 1_500 },
        {
          id: 'c1',
          name: 'command',
          input: { command: 'pnpm test' },
          startedAt: 2_000,
          finishedAt: 3_000,
          output: { text: '', isError: true, details: { command: { exitCode: 1 } } },
        },
        {
          id: 'c2',
          name: 'command',
          input: { command: 'pnpm build' },
          startedAt: 3_000,
          finishedAt: 10_000,
          output: { text: '{"exitCode":0}' },
        },
        {
          id: 'c3',
          name: 'command',
          input: { command: 'pnpm lint' },
          startedAt: 10_000,
          finishedAt: 11_000,
          output: { text: '{"exitCode":2,"output":"err"}', isError: true },
        },
      ],
    },
    { type: 'text', text: '中间说明' },
    {
      type: 'tools',
      results: [{ id: 'r1', name: 'read', input: { path: 'c.ts' }, finishedAt: 11_500 }],
    },
    { type: 'text', text: '完成' },
  ];

  await render(parts);
  expect(toggles()[0]!.textContent).toBe('处理了 12 秒');
  expect(host.textContent).not.toContain('有失败');
  expect(host.textContent).not.toContain('Some failed');
  await act(async () => toggles()[0]!.click());
  expect(toggles()[1]!.textContent).toBe('已编辑 2 个文件，已运行 3 条命令');
  expect(host.textContent).not.toContain('有失败');
  await act(async () => toggles()[1]!.click());
  expect(
    toggles()
      .slice(2, 7)
      .map((button) => button.textContent),
  ).toEqual([
    '编辑a.ts',
    '编辑b.ts',
    '命令执行失败（退出码 1）pnpm test',
    '已在 7 秒内运行pnpm build',
    '命令执行失败（退出码 2）pnpm lint',
  ]);
  expect(toggles().every((button) => button.querySelector('.text-danger') === null)).toBe(true);

  setLocale('en-US');
  await render(parts);
  expect(toggles()[0]!.textContent).toBe('Processed 12 sec');
  expect(toggles()[1]!.textContent).toBe('Edited 2 files, ran 3 commands');
  expect(host.textContent).not.toContain('Some failed');
  expect(
    toggles()
      .slice(2, 7)
      .map((button) => button.textContent),
  ).toEqual([
    'Edita.ts',
    'Editb.ts',
    'Command failed (exit 1)pnpm test',
    'Ran in 7 secpnpm build',
    'Command failed (exit 2)pnpm lint',
  ]);
  expect(toggles().every((button) => button.querySelector('.text-danger') === null)).toBe(true);
});

it('分段摘要将写入并入编辑并按路径去重，超过三条时丢弃低优先级项', async () => {
  const client = new QueryClient();
  const render = (parts: ChatParts) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={5_000} live={false} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];

  const dedupeParts: ChatParts = [
    {
      type: 'tools',
      results: [
        { id: 'w1', name: 'write', input: { path: 'src\\a.ts' }, finishedAt: 1_000 },
        { id: 'e1', name: 'edit', input: { path: 'src/a.ts' }, finishedAt: 1_100 },
        { id: 'e2', name: 'edit', input: { path: 'src/a.ts' }, finishedAt: 1_200 },
        { id: 'e3', name: 'edit', input: { path: 'src/b.ts' }, finishedAt: 1_300 },
      ],
    },
    { type: 'text', text: '阶段说明' },
    {
      type: 'tools',
      results: [{ id: 'r0', name: 'read', input: { path: 'src/c.ts' }, finishedAt: 1_400 }],
    },
    { type: 'text', text: '完成' },
  ];
  await render(dedupeParts);
  await act(async () => toggles()[0]!.click());
  expect(toggles()[1]!.textContent).toBe('已编辑 2 个文件');

  setLocale('en-US');
  await render(dedupeParts);
  expect(toggles()[1]!.textContent).toBe('Edited 2 files');

  setLocale('zh-CN');
  const priorityParts: ChatParts = [
    {
      type: 'tools',
      results: [
        { id: 's1', name: 'read_skill', input: { name: 'xlsx' }, finishedAt: 1_000 },
        { id: 'l1', name: 'ls', input: { path: '.' }, finishedAt: 1_100 },
        { id: 'r1', name: 'read', input: { path: 'a.ts' }, finishedAt: 1_200 },
        { id: 'r2', name: 'read', input: { path: 'b.ts' }, finishedAt: 1_300 },
        { id: 'r3', name: 'read', input: { path: 'c.ts' }, finishedAt: 1_400 },
        { id: 'g1', name: 'grep', input: { pattern: 'foo' }, finishedAt: 1_500 },
        { id: 'g2', name: 'grep', input: { pattern: 'bar' }, finishedAt: 1_600 },
        { id: 'pw1', name: 'write', input: { path: 'src/x.ts' }, finishedAt: 1_700 },
        { id: 'pe1', name: 'edit', input: { path: 'src/x.ts' }, finishedAt: 1_800 },
        { id: 'pe2', name: 'edit', input: { path: 'src/y.ts' }, finishedAt: 1_900 },
        { id: 'pc1', name: 'command', input: { command: 'echo 1' }, finishedAt: 2_000 },
        { id: 'pc2', name: 'command', input: { command: 'echo 2' }, finishedAt: 2_100 },
        { id: 'pc3', name: 'command', input: { command: 'echo 3' }, finishedAt: 2_200 },
        { id: 'pc4', name: 'command', input: { command: 'echo 4' }, finishedAt: 2_300 },
        {
          id: 'po1',
          name: 'nisyro',
          input: { command: 'office_render', input: { path: 'deck.pptx', pages: [1] } },
          finishedAt: 2_400,
        },
        {
          id: 'po2',
          name: 'nisyro',
          input: { command: 'office_render', input: { path: 'deck.pptx', pages: [2] } },
          finishedAt: 2_500,
        },
      ],
    },
    { type: 'text', text: '阶段说明' },
    {
      type: 'tools',
      results: [{ id: 'end', name: 'read', input: { path: 'z.ts' }, finishedAt: 2_600 }],
    },
    { type: 'text', text: '完成' },
  ];
  await render(priorityParts);
  expect(toggles()[1]!.textContent).toBe('已编辑 2 个文件，已运行 4 条命令，已渲染文档 2 次');

  setLocale('en-US');
  await render(priorityParts);
  expect(toggles()[1]!.textContent).toBe('Edited 2 files, ran 4 commands, rendered 2 documents');

  setLocale('zh-CN');
  await render([
    {
      type: 'tools',
      results: [
        { id: 'lr1', name: 'read', input: { path: 'a.ts' }, finishedAt: 1_000 },
        { id: 'lr2', name: 'read', input: { path: 'a.ts' }, finishedAt: 1_100 },
        { id: 'lg1', name: 'grep', input: { pattern: 'foo' }, finishedAt: 1_200 },
      ],
    },
    { type: 'text', text: '阶段说明' },
    {
      type: 'tools',
      results: [{ id: 'lend', name: 'read', input: { path: 'z.ts' }, finishedAt: 1_300 }],
    },
    { type: 'text', text: '完成' },
  ]);
  expect(toggles()[1]!.textContent).toBe('已读取 1 个文件');

  await render([
    {
      type: 'tools',
      results: [
        { id: 'h1', name: 'edit', input: { path: 'a.ts' }, finishedAt: 1_000 },
        {
          id: 'h2',
          name: 'nisyro',
          input: { command: 'office_render', input: { path: 'deck.pptx', pages: [1] } },
          finishedAt: 1_100,
        },
        { id: 'h3', name: 'read', input: { path: 'b.ts' }, finishedAt: 1_200 },
        { id: 'h4', name: 'grep', input: { pattern: 'foo' }, finishedAt: 1_300 },
      ],
    },
    { type: 'text', text: '阶段说明' },
    {
      type: 'tools',
      results: [{ id: 'hend', name: 'read', input: { path: 'z.ts' }, finishedAt: 1_400 }],
    },
    { type: 'text', text: '完成' },
  ]);
  expect(toggles()[1]!.textContent).toBe('已编辑 1 个文件，已渲染文档 1 次');

  await render([
    {
      type: 'tools',
      results: [
        { id: 'm1', name: 'read', input: { path: 'a.ts' }, finishedAt: 1_000 },
        { id: 'm2', name: 'web_search', input: { query: 'nisyro' }, finishedAt: 1_100 },
        { id: 'm3', name: 'grep', input: { pattern: 'foo' }, finishedAt: 1_200 },
      ],
    },
    { type: 'text', text: '阶段说明' },
    {
      type: 'tools',
      results: [{ id: 'mend', name: 'read', input: { path: 'z.ts' }, finishedAt: 1_300 }],
    },
    { type: 'text', text: '完成' },
  ]);
  expect(toggles()[1]!.textContent).toBe('已搜索网页 1 次');

  await render([
    { type: 'reasoning', text: '第一段思考', startedAt: 0, finishedAt: 2_000 },
    { type: 'reasoning', text: '第二段思考', startedAt: 2_000, finishedAt: 5_000 },
    { type: 'text', text: '中间说明' },
    { type: 'reasoning', text: '收尾思考', startedAt: 5_000, finishedAt: 6_000 },
    { type: 'text', text: '完成' },
  ]);
  expect(toggles()[1]!.textContent).toBe('思考了 5 秒');
  expect(toggles()[1]!.querySelector('span[aria-hidden="true"] svg')).toBeNull();
  expect(toggles()[2]!.textContent).toBe('思考了 1 秒');
  expect(toggles()[2]!.querySelector('span[aria-hidden="true"] svg')).toBeNull();
  await act(async () => toggles()[1]!.click());
  const nestedReasoningToggles = [
    ...toggles()[1]!.parentElement!.querySelectorAll<HTMLButtonElement>(
      'button[data-trace-toggle]',
    ),
  ].slice(1);
  expect(nestedReasoningToggles.map((button) => button.textContent)).toEqual([
    '思考了 2 秒',
    '思考了 3 秒',
  ]);
  expect(
    nestedReasoningToggles.every(
      (button) => button.querySelector('span[aria-hidden="true"] svg') !== null,
    ),
  ).toBe(true);
});

it('相邻的同文件编辑合并为一条并累计增删行数，失败或被隔开的编辑保持独立', async () => {
  const client = new QueryClient();
  const render = (parts: ChatParts) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={0} live={false} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];

  await render([
    {
      type: 'tools',
      results: [
        {
          id: 'e1',
          name: 'edit',
          input: { path: 'dir/build_workbook.py', oldText: 'a', newText: 'b' },
          finishedAt: 1_000,
        },
        {
          id: 'e2',
          name: 'edit',
          input: { path: 'dir\\build_workbook.py', oldText: 'c', newText: 'd' },
          finishedAt: 1_100,
        },
        {
          id: 'p1',
          name: 'run_code',
          input: { code: 'edit' },
          finishedAt: 1_200,
          output: {
            text: '',
            details: {
              calls: [
                {
                  id: 'p1/1',
                  name: 'edit',
                  arguments: { path: 'dir/build_workbook.py', oldText: 'e\nf', newText: 'g\nh' },
                  status: 'ok',
                },
              ],
            },
          },
        },
        {
          id: 'c1',
          name: 'command',
          input: { command: 'python build_workbook.py' },
          startedAt: 1_200,
          finishedAt: 3_200,
          output: { text: '{"exitCode":0}' },
        },
        {
          id: 'e3',
          name: 'edit',
          input: { path: 'dir/build_workbook.py', oldText: 'i', newText: 'j' },
          finishedAt: 3_300,
        },
        {
          id: 'e4',
          name: 'edit',
          input: { path: 'dir/other.py', oldText: 'k', newText: 'l' },
          finishedAt: 3_400,
        },
        {
          id: 'e5',
          name: 'edit',
          input: { path: 'dir/build_workbook.py', oldText: 'm', newText: 'n' },
          finishedAt: 3_500,
          output: { text: 'boom', isError: true },
        },
        {
          id: 'e6',
          name: 'edit',
          input: { path: 'dir/build_workbook.py', oldText: 'o', newText: 'p' },
          finishedAt: 3_600,
        },
        {
          id: 'p2',
          name: 'run_code',
          input: { code: 'multi' },
          startedAt: 4_000,
          finishedAt: 7_000,
          output: {
            text: '',
            details: {
              calls: [
                {
                  id: 'p2/1',
                  name: 'command',
                  arguments: { command: 'echo hi' },
                  status: 'ok',
                },
                {
                  id: 'p2/2',
                  name: 'command',
                  arguments: { command: 'echo bye' },
                  status: 'ok',
                },
              ],
            },
          },
        },
        {
          id: 'p3',
          name: 'run_code',
          input: { code: 'persisted' },
          finishedAt: 15_000,
          output: {
            text: '',
            details: {
              calls: [
                {
                  id: 'p3/1',
                  name: 'command',
                  arguments: { command: 'echo first' },
                  status: 'ok',
                  durationMs: 1_200,
                },
                {
                  id: 'p3/2',
                  name: 'command',
                  arguments: { command: 'echo second' },
                  status: 'ok',
                  durationMs: 4_500,
                },
              ],
            },
          },
        },
      ],
    },
  ]);

  expect(toggles().map((button) => button.textContent)).toEqual([
    '编辑build_workbook.py+4 −4',
    '已在 2 秒内运行python build_workbook.py',
    '编辑build_workbook.py+1 −1',
    '编辑other.py+1 −1',
    '编辑失败build_workbook.py',
    '编辑build_workbook.py+1 −1',
    '已在 3 秒内运行echo hi',
    '已在 3 秒内运行echo bye',
    '已在 2 秒内运行echo first',
    '已在 5 秒内运行echo second',
  ]);

  const firstToggle = toggles()[0]!;
  await act(async () => firstToggle.click());
  const mergedWrap = firstToggle.parentElement!;
  await vi.waitFor(() => {
    expect(mergedWrap.querySelectorAll('[data-tool-card-body]')).toHaveLength(1);
  });
  const card = mergedWrap.querySelector('.shadow-card')!;
  expect(card.querySelector('span[title="dir/build_workbook.py"]')?.textContent).toBe(
    'build_workbook.py',
  );
  const stats = card.querySelector('span.tabular-nums')!;
  expect(stats.textContent).toBe('+4-4');
  const foldedBars = [...card.querySelectorAll<HTMLDivElement>('[data-diff-collapsed]')];
  expect(foldedBars).toHaveLength(2);
  for (const bar of foldedBars) {
    expect(bar.textContent).toBe('未修改内容已折叠');
    expect(bar.querySelector('button')).toBeNull();
  }
});

it('带上下文行号的同文件多次编辑显示真实上下文与精确“n 行已折叠”且不可展开', async () => {
  const client = new QueryClient();
  const render = () =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace
            durationMs={0}
            live={false}
            parts={[
              {
                type: 'tools',
                results: [
                  {
                    id: 'ctx-e1',
                    name: 'edit',
                    input: { path: 'dir/build_workbook.py', oldText: 'old1', newText: 'new1' },
                    finishedAt: 1_000,
                    output: {
                      text: 'dir/build_workbook.py',
                      details: {
                        edit: {
                          startLine: 9,
                          oldLines: 7,
                          newLines: 7,
                          oldSnippet: 'a1\na2\na3\nold1\na4\na5\na6\n',
                          newSnippet: 'a1\na2\na3\nnew1\na4\na5\na6\n',
                        },
                      },
                    },
                  },
                  {
                    id: 'ctx-e2',
                    name: 'edit',
                    input: { path: 'dir/build_workbook.py', oldText: 'old2', newText: 'new2' },
                    finishedAt: 1_100,
                    output: {
                      text: 'dir/build_workbook.py',
                      details: {
                        edit: {
                          startLine: 42,
                          oldLines: 7,
                          newLines: 7,
                          oldSnippet: 'b1\nb2\nb3\nold2\nb4\nb5\nb6\n',
                          newSnippet: 'b1\nb2\nb3\nnew2\nb4\nb5\nb6\n',
                        },
                      },
                    },
                  },
                ],
              },
            ]}
          />
        </QueryClientProvider>,
      ),
    );
  await render();
  const toggle = host.querySelector<HTMLButtonElement>('button[data-trace-toggle]')!;
  await act(async () => toggle.click());
  const card = toggle.parentElement!.querySelector('.shadow-card')!;
  await vi.waitFor(() => {
    expect(card.querySelectorAll('[data-diff-collapsed]')).toHaveLength(1);
  });
  const bar = card.querySelector<HTMLDivElement>('[data-diff-collapsed]')!;
  expect(bar.textContent).toBe('26 行已折叠');
  expect(bar.querySelector('button')).toBeNull();
  await vi.waitFor(() => {
    const shadowText = [...card.querySelectorAll('*')]
      .map((node) => node.shadowRoot?.textContent ?? '')
      .join('');
    expect(shadowText).toContain('a1');
    expect(shadowText).toContain('a6');
    expect(shadowText).toContain('b1');
    expect(shadowText).toContain('b6');
  });

  setLocale('en-US');
  await render();
  expect(card.querySelector('[data-diff-collapsed]')!.textContent).toBe('26 lines folded');
});

it('超长 run_code 子调用参数使用 callInputs 还原写入文件，历史记录可恢复路径并区分省略与空文件', async () => {
  const client = new QueryClient();
  const render = (parts: ChatParts) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={0} live={false} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];

  await render([
    {
      type: 'tools',
      results: [
        {
          id: 'big-ptc',
          name: 'run_code',
          input: { code: 'write' },
          finishedAt: 2_000,
          output: {
            text: '',
            details: {
              calls: [
                { id: 'big-ptc/1', name: 'write', argumentsBytes: 12_000, status: 'ok' },
                { id: 'big-ptc/2', name: 'write', argumentsBytes: 12_000, status: 'ok' },
                { id: 'big-ptc/3', name: 'write', argumentsBytes: 12_000, status: 'ok' },
                {
                  id: 'big-ptc/4',
                  name: 'write',
                  arguments: { path: 'empty.txt', content: '' },
                  status: 'ok',
                },
              ],
              previews: {
                'big-ptc/1': 'dir/big.py',
                'big-ptc/2': 'Successfully wrote 12000 bytes to dir/legacy.py',
              },
              callInputs: {
                'big-ptc/1': { path: 'dir/big.py', content: 'print("hello from big")' },
              },
            },
          },
        },
      ],
    },
  ]);

  const rows = toggles();
  expect(rows.map((button) => button.textContent)).toEqual([
    '写入big.py',
    '写入legacy.py',
    '写入',
    '写入empty.txt',
  ]);
  expect(rows[2]!.textContent).not.toContain('.');

  await act(async () => rows[0]!.click());
  const bigCard = rows[0]!.parentElement!;
  await vi.waitFor(() => {
    const shadowText = [...host.querySelectorAll('*')]
      .map((node) => node.shadowRoot?.textContent ?? '')
      .join('');
    expect(`${host.textContent}${shadowText}`).toContain('print("hello from big")');
  });
  expect(bigCard.querySelector('span[title="dir/big.py"]')?.textContent).toBe('big.py');

  await act(async () => rows[1]!.click());
  const legacyCard = rows[1]!.parentElement!;
  expect(legacyCard.querySelector('span[title="dir/legacy.py"]')?.textContent).toBe('legacy.py');
  expect(legacyCard.textContent).toContain('参数过长，已省略');
  expect(legacyCard.textContent).not.toContain('（空文件）');

  await act(async () => rows[3]!.click());
  const emptyCard = rows[3]!.parentElement!;
  expect(emptyCard.textContent).toContain('（空文件）');
});

it('通用工具与命令使用统一卡片：顶部类型、可展开两行输入、可滚动渐隐输出且无行号栏', async () => {
  const client = new QueryClient();
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ReplyTrace
          durationMs={0}
          live={false}
          parts={[
            {
              type: 'tools',
              results: [
                {
                  id: 'n1',
                  name: 'nisyro',
                  input: {
                    command: 'office_render',
                    input: { path: 'docs/report.docx', pages: [1, 2, 3, 4] },
                  },
                  finishedAt: 1_000,
                  output: {
                    text: JSON.stringify({ format: 'docx', totalPages: 17 }),
                  },
                },
                {
                  id: 'c1',
                  name: 'command',
                  input: { command: 'node -e "console.log(1)"' },
                  startedAt: 1_000,
                  finishedAt: 2_000,
                  output: {
                    text: JSON.stringify({ exitCode: 0, output: 'line-a\nline-b' }),
                  },
                },
              ],
            },
          ]}
        />
      </QueryClientProvider>,
    ),
  );
  const rows = [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];
  await act(async () => rows[0]!.click());
  const nisyroWrap = rows[0]!.parentElement!;
  expect(nisyroWrap.textContent).toContain('Nisyro · office_render');
  const nisyroInput = nisyroWrap.querySelector<HTMLButtonElement>(
    'button[data-tool-input-toggle]',
  )!;
  expect(nisyroInput.className).toContain('line-clamp-2');
  expect(nisyroInput.getAttribute('aria-expanded')).toBe('false');
  expect(nisyroInput.textContent).toContain('docs/report.docx');
  await act(async () => nisyroInput.click());
  expect(
    nisyroWrap
      .querySelector<HTMLButtonElement>('button[data-tool-input-toggle]')!
      .getAttribute('aria-expanded'),
  ).toBe('true');
  const nisyroBody = nisyroWrap.querySelector<HTMLDivElement>('[data-tool-card-body]')!;
  expect(nisyroBody.textContent).toContain('"totalPages": 17');
  expect(nisyroBody.querySelector('pre')).not.toBeNull();

  await act(async () => rows[1]!.click());
  const commandWrap = rows[1]!.parentElement!;
  expect(commandWrap.textContent).toContain('命令');
  expect(
    commandWrap.querySelector<HTMLButtonElement>('button[data-tool-input-toggle]')!.textContent,
  ).toBe('$ node -e "console.log(1)"');
  const commandBody = commandWrap.querySelector<HTMLDivElement>('[data-tool-card-body]')!;
  expect(commandBody.className).toContain('max-h-40');
  expect(commandBody.className).not.toContain('border-t');
  expect(commandBody.parentElement!.className).toContain('border-t');
  expect(commandBody.textContent).toBe('line-a\nline-b');
});

it('grep 搜索卡片显示短文件名与整理后的行号结果，且分隔线不被滚动渐隐遮挡', async () => {
  const client = new QueryClient();
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ReplyTrace
          durationMs={0}
          live={false}
          parts={[
            {
              type: 'tools',
              results: [
                {
                  id: 'g-region',
                  name: 'grep',
                  input: {
                    pattern: '序号（先填',
                    path: 'C:/dir/build_workbook.py',
                  },
                  finishedAt: 1_000,
                  output: {
                    text: JSON.stringify({
                      view: 'regions',
                      files: [
                        {
                          path: 'C:/dir/build_workbook.py',
                          offset: 0,
                          regions: [
                            {
                              start: 387,
                              end: 388,
                              hits: [387],
                              lines: ['序号（先填）', '下一行'],
                            },
                          ],
                        },
                      ],
                    }),
                  },
                },
              ],
            },
          ]}
        />
      </QueryClientProvider>,
    ),
  );
  const toggle = host.querySelector<HTMLButtonElement>('button[data-trace-toggle]')!;
  await act(async () => toggle.click());
  const wrap = toggle.parentElement!;
  expect(wrap.querySelector('button[data-tool-input-toggle]')!.textContent).toBe(
    '序号（先填 · build_workbook.py',
  );
  const body = wrap.querySelector<HTMLDivElement>('[data-tool-card-body]')!;
  expect(body.textContent).toBe('build_workbook.py\n387: 序号（先填）\n388: 下一行');
  expect(body.textContent).not.toContain('"regions"');
  expect(body.textContent).not.toContain('"offset"');
  expect(body.className).not.toContain('border-t');
  expect(body.parentElement!.className).toContain('border-t');
});

it('开启隐藏已完成的思考过程后仅保留实时思考并合并相邻编辑', async () => {
  useChatDisplay.setState({ hideFinishedReasoning: true });
  const client = new QueryClient();
  const render = (parts: ChatParts, live = false, durationMs = 5_000) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ReplyTrace durationMs={durationMs} live={live} parts={parts} />
        </QueryClientProvider>,
      ),
    );
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-trace-toggle]')];

  await render([
    { type: 'reasoning', text: '历史思考' },
    { type: 'text', text: '最终回答' },
  ]);
  expect(toggles()).toHaveLength(0);
  expect(host.textContent).toBe('最终回答');

  await render([
    { type: 'reasoning', text: '第一段思考', startedAt: 0, finishedAt: 1_000 },
    { type: 'text', text: '中间说明' },
    { type: 'reasoning', text: '第二段思考', startedAt: 1_000, finishedAt: 2_000 },
    { type: 'text', text: '最终回答' },
  ]);
  expect(toggles()).toHaveLength(0);
  expect(host.textContent).toContain('中间说明');
  expect(host.textContent).toContain('最终回答');

  await render([
    { type: 'reasoning', text: '准备编辑', startedAt: 0, finishedAt: 1_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'e1',
          name: 'edit',
          input: { path: 'src/a.ts', oldText: 'old1', newText: 'new1' },
          finishedAt: 1_500,
        },
      ],
    },
    { type: 'reasoning', text: '继续编辑', startedAt: 1_500, finishedAt: 2_000 },
    {
      type: 'tools',
      results: [
        {
          id: 'e2',
          name: 'edit',
          input: { path: 'src/a.ts', oldText: 'old2', newText: 'new2' },
          finishedAt: 2_500,
        },
        { id: 'c1', name: 'command', input: { command: 'echo ok' }, finishedAt: 3_000 },
      ],
    },
    { type: 'text', text: '完成' },
  ]);
  expect(toggles()[0]!.textContent).toBe('处理了 5 秒');
  await act(async () => toggles()[0]!.click());
  const stepLabels = toggles()
    .slice(1)
    .map((button) => button.textContent);
  expect(stepLabels).toHaveLength(2);
  expect(stepLabels[0]).toContain('编辑a.ts');
  expect(stepLabels[1]).toBe('运行echo ok');
  expect(host.textContent).not.toContain('思考了');

  const liveParts: ChatParts = [
    { type: 'reasoning', text: '已完成思考', startedAt: 0, finishedAt: 1_000 },
    {
      type: 'tools',
      results: [{ id: 't1', name: 'read', input: { path: 'a.ts' }, finishedAt: 2_000 }],
    },
    { type: 'reasoning', text: '正在思考的问题。', startedAt: 2_000 },
  ];
  await render(liveParts, true, 0);
  await act(async () => toggles()[0]!.click());
  expect(toggles()[1]!.textContent).toBe('读取a.ts');
  expect(toggles()[2]!.textContent).toBe('思考中');
  expect(host.textContent).not.toContain('已完成思考');

  await render(
    [
      liveParts[0]!,
      liveParts[1]!,
      { type: 'reasoning', text: '正在思考的问题。', startedAt: 2_000, finishedAt: 5_000 },
    ],
    true,
    0,
  );
  expect(host.textContent).not.toContain('思考中');
  expect(host.textContent).not.toContain('思考了');
});
