// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GroupNode, WorkbenchOwner } from '../../../../src/core/protocol/workbench';
import { t } from '../../../../src/core/protocol/i18n';

vi.hoisted(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('nisyro', { bridge: { invoke: vi.fn(), subscribe: () => () => {} } });
});

import { useWorkbenchLayout } from '../../../../src/app/renderer/workbench/layout-store';
import { TabBar } from '../../../../src/app/renderer/workbench/TabBar';
import { useWorkspaceStore } from '../../../../src/modules/workspace/view';
import { reviewTabTitle } from '../../../../src/modules/review/view';

const projectId = crypto.randomUUID();
const sessionId = crypto.randomUUID();
const project = {
  id: projectId,
  parentId: null,
  name: 'Project',
  kind: 'project',
  path: '/project',
  updatedAt: '',
} as const;
const chat: GroupNode = {
  id: 'left',
  type: 'group',
  tabs: [`chat:${sessionId}`],
  active: `chat:${sessionId}`,
};
const group: GroupNode = { id: 'right', type: 'group', tabs: [], active: null };
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  useWorkspaceStore.setState({ workspace: { directory: '/workspace', entries: [project] } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function item(label: string) {
  return [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(
    (option) => option.textContent === label,
  );
}

async function show(owner: WorkbenchOwner = { kind: 'project', id: projectId }) {
  useWorkbenchLayout.setState({
    owner,
    ready: true,
    focus: chat.id,
    root: { type: 'split', orientation: 'vertical', ratio: 0.5, children: [chat, group] },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <TabBar group={group} unfocused showReveal={false} />
      </QueryClientProvider>,
    ),
  );
  const trigger = container.querySelector<HTMLButtonElement>('[data-new-tab]')!;
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
}

function expectOpened(tab: string) {
  expect(useWorkbenchLayout.getState()).toMatchObject({
    focus: group.id,
    root: { children: [chat, { active: tab, tabs: [tab] }] },
  });
}

it('opens the project changes summary in the requested split', async () => {
  await show();
  expect([...document.querySelectorAll('[role=menuitem]')].map((row) => row.textContent)).toEqual([
    '终端',
    '浏览器',
    '文件',
    '变更',
    '子代理',
  ]);
  await act(async () => item('变更')!.click());
  const id = `review:${projectId}:changes` as const;
  expectOpened(id);
  expect(reviewTabTitle(id)).toBe(t('review.project_changes'));
});

it('searches relative paths and opens only the selected file', async () => {
  client.setQueryData(
    ['workspace', 'localReferenceFiles', project.path],
    ['docs', 'src'].map((folder) => {
      const path = `/project/${folder}/index.ts`;
      return { id: path, path, kind: 'file', name: 'index.ts' };
    }),
  );
  await show();
  await act(async () => item('文件')!.click());
  expect(useWorkbenchLayout.getState().root).toMatchObject({ children: [chat, group] });
  const input = document.querySelector<HTMLInputElement>('input[aria-label="搜索文件"]')!;
  expect(document.querySelectorAll('[title$="index.ts"]')).toHaveLength(2);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'SRC/');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelectorAll('[title$="index.ts"]')).toHaveLength(1);
  await act(async () =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  );
  expectOpened('document:/project/src/index.ts');
});

it('switches between empty file and subagent menus without stacking them', async () => {
  client.setQueryData(['workspace', 'localReferenceFiles', project.path], []);
  client.setQueryData(['chat', 'task-history', sessionId, undefined], []);
  await show();
  await act(async () => item('文件')!.click());
  expect(document.querySelector('[role=status]')?.textContent).toBe('暂无文件');
  await act(async () => item('子代理')!.click());
  expect(document.querySelector('input[aria-label="搜索文件"]')).toBeNull();
  expect(document.querySelector('[role=status]')?.textContent).toBe('暂无子代理');
  expect(useWorkbenchLayout.getState().root).toMatchObject({ children: [chat, group] });
});

it('opens a remote file with the project identity and disables local changes', async () => {
  useWorkspaceStore.setState({
    workspace: { directory: '/workspace', entries: [{ ...project, remoteId: 'server' }] },
  });
  client.setQueryData(
    ['remotes', 'remoteReferences', projectId],
    [{ key: '/project/a.ts', title: 'a.ts' }],
  );
  await show();
  expect(item('变更')?.hasAttribute('data-disabled')).toBe(true);
  await act(async () => item('文件')!.click());
  await act(async () => item('a.ts')!.click());
  expectOpened(`document:${projectId}:/project/a.ts`);
});

it('offers only subagents of open chats and waits for a specific selection', async () => {
  const id = crypto.randomUUID();
  client.setQueryData(
    ['chat', 'task-history', sessionId, undefined],
    [
      { id, kind: 'subagent', label: 'Review changes', status: 'completed' },
      { id: 'task', kind: 'bash', label: 'Run tests', status: 'running' },
    ],
  );
  await show({ kind: 'session', id: sessionId });
  expect(item('终端')?.hasAttribute('data-disabled')).toBe(true);
  await act(async () => item('子代理')!.click());
  expect(useWorkbenchLayout.getState().root).toMatchObject({ children: [chat, group] });
  expect(item('Run tests')).toBeUndefined();
  await act(async () => item('Review changes')!.click());
  expectOpened(`chat:${id}`);
});
