// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => {
  const invoke = vi.fn();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  vi.stubGlobal('nisyro', {
    bridge: {
      invoke,
      subscribe: (channel: string, listener: (payload: unknown) => void) => {
        const group = listeners.get(channel) ?? new Set();
        group.add(listener);
        listeners.set(channel, group);
        return () => group.delete(listener);
      },
    },
  });
  return { invoke, listeners };
});
const invoke = bridge.invoke;

import { ImportChromeCookies } from '../../../../src/modules/browser/view/ImportChromeCookies';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function emit(channel: string, payload: unknown) {
  for (const listener of bridge.listeners.get(channel) ?? []) listener(payload);
}

function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const queries = new QueryClient();
  return {
    host,
    render: () =>
      act(async () =>
        root.render(
          <QueryClientProvider client={queries}>
            <ImportChromeCookies disabled={false} />
          </QueryClientProvider>,
        ),
      ),
    destroy: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function buttons(text: string) {
  return [...document.querySelectorAll('button')].filter((button) => button.textContent === text);
}

it('打开弹窗后列出 Chrome 账号，选中账号导入并在完成后关闭', async () => {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'browser:chromeAccounts')
      return [
        { profile: 'Default', name: 'want james', email: 'jameswjj0416@gmail.com' },
        { profile: 'Profile 1', name: 'Person 2', email: '' },
      ];
    if (channel === 'browser:importChrome') return { imported: 42, skipped: 0, source: 'offline' };
    throw new Error(channel);
  });
  const view = mount();
  try {
    await view.render();
    await act(async () => buttons('导入')[0]!.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain('want james'));
    expect(document.querySelector('[data-slot="dialog-title"]')?.textContent).toBe(
      '从 Chrome 导入',
    );
    const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="chrome-account"]')];
    expect(radios).toHaveLength(2);
    expect(radios[0]!.checked).toBe(true);
    expect(document.body.textContent).toContain('jameswjj0416@gmail.com');
    expect(document.body.textContent).toContain('全部网站');
    expect(document.body.textContent).toContain('请先完全退出 Chrome');
    expect(document.body.textContent).toContain('导入需要管理员批准');
    await act(async () => radios[1]!.click());
    await act(async () => buttons('导入').at(-1)!.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain('导入完成'));
    expect(invoke).toHaveBeenCalledWith('browser:importChrome', {
      profile: 'Profile 1',
      scope: 'all',
    });
    expect(document.body.textContent).toContain('已导入 42 项');
    expect(document.body.textContent).toContain('已跳过 0 项');
    expect(view.host.textContent).not.toContain('已导入');
    await act(async () => buttons('完成')[0]!.click());
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull(),
    );
  } finally {
    await view.destroy();
  }
});

it('导入期间显示进度条，完成后给出导入与跳过的数量', async () => {
  let finish: (value: unknown) => void = () => undefined;
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'browser:chromeAccounts')
      return [{ profile: 'Default', name: 'want james', email: '' }];
    if (channel === 'browser:importChrome')
      return new Promise((done) => {
        finish = done;
      });
    throw new Error(channel);
  });
  const view = mount();
  try {
    await view.render();
    await act(async () => buttons('导入')[0]!.click());
    await vi.waitFor(() => expect(document.body.textContent).toContain('want james'));
    await act(async () => buttons('导入').at(-1)!.click());
    await vi.waitFor(() => expect(document.querySelector('[role="progressbar"]')).not.toBeNull());
    expect(document.body.textContent).toContain('正在读取 Chrome 数据…');
    await act(async () =>
      emit('browser:importProgress', {
        profile: 'Default',
        phase: 'elevating',
        done: 0,
        total: 0,
      }),
    );
    expect(document.body.textContent).toContain('正在等待管理员批准…');
    await act(async () =>
      emit('browser:importProgress', {
        profile: 'Default',
        phase: 'writing',
        done: 25,
        total: 100,
      }),
    );
    expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
      '25',
    );
    expect(document.body.textContent).toContain('正在写入内置浏览器…');
    expect(document.body.textContent).toContain('25%');
    await act(async () => finish({ imported: 7, skipped: 3, source: 'offline' }));
    await vi.waitFor(() => expect(document.body.textContent).toContain('导入完成'));
    expect(document.body.textContent).toContain('已导入 7 项');
    expect(document.body.textContent).toContain('已跳过 3 项');
    await act(async () => buttons('完成')[0]!.click());
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull(),
    );
  } finally {
    await view.destroy();
  }
});
