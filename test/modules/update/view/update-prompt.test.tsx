// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../../../src/modules/update/contract';

const bridge = vi.hoisted(() => {
  const procedures = new Map<string, () => Promise<unknown>>();
  const nisyro = {
    bridge: {
      invoke: async (channel: string) => procedures.get(channel)?.(),
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.nisyro>;
  window.nisyro = nisyro;
  return { procedures, nisyro };
});

import { ReleaseNotesDialog } from '../../../../src/modules/update/view/ReleaseNotesDialog';
import { UpdateBadge } from '../../../../src/modules/update/view/UpdateBadge';
import { UpdateControl } from '../../../../src/modules/update/view/UpdateControl';
import { UpdatePrompt } from '../../../../src/modules/update/view/UpdatePrompt';
import { useUpdateState } from '../../../../src/modules/update/view/update';

const idleState: UpdateSnapshot = {
  phase: 'idle',
  currentVersion: '1.0.0',
  version: null,
  progress: 0,
  transferred: 0,
  total: null,
  checkedAt: null,
  reason: null,
  detail: null,
  failedAt: null,
};

const availableState: UpdateSnapshot = {
  ...idleState,
  phase: 'available',
  version: '1.0.1',
};

const downloadingState: UpdateSnapshot = {
  ...availableState,
  phase: 'downloading',
  progress: 0.45,
  transferred: 45_000,
  total: 100_000,
};

const readyState: UpdateSnapshot = {
  ...availableState,
  phase: 'ready',
  progress: 1,
  transferred: 100_000,
  total: 100_000,
};

let container: HTMLDivElement;
let root: Root;

function button(text: string): HTMLButtonElement {
  const element = [...document.body.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

async function renderPrompt(
  snapshot: UpdateSnapshot | null,
  extra?: Partial<ReturnType<typeof useUpdateState.getState>>,
) {
  await act(async () => {
    useUpdateState.setState({ snapshot, ...extra });
    root.render(<UpdatePrompt />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  Object.assign(bridge.nisyro, { version: '1.0.0', updatedOnLaunch: false });
  window.nisyro = bridge.nisyro;
  for (const name of ['state', 'check', 'download', 'install', 'deferInstall'])
    bridge.procedures.set(`update:${name}`, async () => readyState);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useUpdateState.setState({
    snapshot: null,
    preparingInstall: false,
    checkDialogOpen: false,
    checkError: null,
    downloadDialogOpen: false,
    dismissedReminderVersion: null,
  });
  bridge.procedures.clear();
  window.nisyro = bridge.nisyro;
  vi.unstubAllGlobals();
});

it('设置中的应用版本 UI 固定：无更新只显示版本号与检查更新，有更新显示更新至新版本号与更新按钮', async () => {
  await act(async () => {
    useUpdateState.setState({ snapshot: idleState });
    root.render(<UpdateControl />);
  });
  expect(container.textContent).toContain('1.0.0');
  expect(container.textContent).not.toContain('当前版本');
  expect(button('检查更新')).not.toBeNull();
  expect(container.querySelector('[role="progressbar"]')).toBeNull();

  await act(async () => {
    useUpdateState.setState({ snapshot: { ...idleState, phase: 'up-to-date' } });
    root.render(<UpdateControl />);
  });
  expect(container.textContent).toContain('1.0.0');
  expect(container.textContent).not.toContain('已是最新版本');
  expect(button('检查更新')).not.toBeNull();

  await act(async () => {
    useUpdateState.setState({ snapshot: downloadingState });
    root.render(<UpdateControl />);
  });
  expect(container.textContent).toContain('更新至 1.0.1');
  expect(container.textContent).not.toContain('1.0.0');
  expect(button('更新')).not.toBeNull();
  expect(container.querySelector('[role="progressbar"]')).toBeNull();
});

it('侧栏更新按钮仅在有更新时显示“更新”二字，点击打开下载弹窗并开始下载', async () => {
  const downloadSpy = vi.fn(async () => downloadingState);
  bridge.procedures.set('update:download', downloadSpy);

  await act(async () => {
    useUpdateState.setState({ snapshot: idleState });
    root.render(
      <>
        <UpdateBadge />
        <UpdatePrompt />
      </>,
    );
  });
  expect(container.querySelector('button')).toBeNull();

  await act(async () => {
    useUpdateState.setState({ snapshot: availableState, dismissedReminderVersion: '1.0.1' });
    root.render(
      <>
        <UpdateBadge />
        <UpdatePrompt />
      </>,
    );
  });
  const badge = button('更新');
  await act(async () => badge.click());
  expect(downloadSpy).toHaveBeenCalledTimes(1);
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.textContent).toContain('更新至 1.0.1');
});

it('手动检查更新的结果以简约弹窗呈现，后台检查无更新不弹窗', async () => {
  await renderPrompt({ ...idleState, phase: 'up-to-date' });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();

  bridge.procedures.set('update:check', async () => ({ ...idleState, phase: 'up-to-date' }));
  await act(async () => {
    useUpdateState.setState({ snapshot: idleState });
    root.render(
      <>
        <UpdateControl />
        <UpdatePrompt />
      </>,
    );
  });
  await act(async () => button('检查更新').click());
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.textContent).toContain('已是最新版本');
  expect(document.body.textContent).toContain('1.0.0');

  await act(async () => button('知道了').click());
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it('监测到新版本自动弹更新提醒弹窗，稍后关闭后同版本不重复打扰，新版本会再次提醒', async () => {
  await renderPrompt(availableState);
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.textContent).toContain('发现新版本 1.0.1');

  await act(async () => button('稍后').click());
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();

  await renderPrompt({ ...availableState, version: '1.0.2' });
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.textContent).toContain('发现新版本 1.0.2');
});

it('下载弹窗在下载中禁用更新按钮，下载完成后才可用，保存与安装期间保持模态锁', async () => {
  const installSpy = vi.fn(async () => ({ ...readyState, phase: 'installing' as const }));
  bridge.procedures.set('update:install', installSpy);

  await renderPrompt(downloadingState, { downloadDialogOpen: true });
  expect(document.body.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(button('更新').disabled).toBe(true);

  await renderPrompt(readyState, { downloadDialogOpen: true });
  expect(button('更新').disabled).toBe(false);
  await act(async () => button('更新').click());
  expect(installSpy).toHaveBeenCalledTimes(1);

  await renderPrompt(readyState, { downloadDialogOpen: true, preparingInstall: true });
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelectorAll('[role="dialog"] button')).toHaveLength(0);
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

  await renderPrompt({ ...readyState, phase: 'installing' }, { downloadDialogOpen: true });
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelectorAll('[role="dialog"] button')).toHaveLength(0);
});

it('更新后重启显示新版本弹窗', async () => {
  Object.assign(bridge.nisyro, { version: '1.0.1', updatedOnLaunch: true });
  await act(async () => {
    root.render(<ReleaseNotesDialog />);
  });
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.textContent).toContain('已更新至 Nisyro 1.0.1');
  await act(async () => button('知道了').click());
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});
