// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState, CommentSelection } from '../../../../src/modules/browser/contract';

const { api, listeners, nisyro } = vi.hoisted(() => {
  const api: Record<string, (input: never) => unknown> = {};
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const nisyro = {
    platform: 'win32',
    bridge: {
      invoke: async (channel: string, input: never) => api[channel]?.(input),
      subscribe: (channel: string, listener: (payload: unknown) => void) => {
        let bucket = listeners.get(channel);
        if (!bucket) {
          bucket = new Set();
          listeners.set(channel, bucket);
        }
        bucket.add(listener);
        return () => bucket?.delete(listener);
      },
    },
  };
  vi.stubGlobal('nisyro', nisyro);
  return { api, listeners, nisyro };
});

import { BrowserTabView } from '../../../../src/modules/browser/view/BrowserTab';
import { viewport } from '../../../../src/modules/browser/view/placement';
import { useBrowser } from '../../../../src/modules/browser/view/store';

function emitEvent(channel: string, payload: unknown) {
  for (const listener of listeners.get(channel) ?? []) listener(payload);
}

let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

const tabId = '11111111-1111-4111-8111-111111111111';

function sampleSelection(): CommentSelection {
  return {
    id: 'sel-1',
    selector: 'textarea.Input__tQsThG',
    tag: 'textarea',
    text: 'Ask anything',
    url: 'https://github.com/',
    title: 'GitHub',
    rect: { x: 40, y: 60, width: 320, height: 80 },
    ancestors: [
      { index: 0, selector: 'textarea.Input__tQsThG', tag: 'textarea' },
      { index: 1, selector: 'div.ComposerBox', tag: 'div' },
    ],
    selectedIndex: 0,
    styles: {
      color: '#1F2328',
      fontFamily: 'Mona Sans VF',
      fontSize: 14,
      fontWeight: 400,
      lineHeight: 21,
      lineHeightUnit: 'px',
      textAlign: 'left',
      backgroundColor: '#000000',
      backgroundAlpha: 0,
      opacity: 100,
      borderRadius: 12,
      borderColor: '#000000',
      borderWidth: 0,
      visible: true,
      width: 256.2,
      height: 41,
      paddingTop: 16,
      paddingRight: 12,
      paddingBottom: 0,
      paddingLeft: 16,
      marginTop: 0,
      marginRight: 0,
      marginBottom: 0,
      marginLeft: 0,
    },
    diff: [],
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  for (const key of Object.keys(api)) delete api[key];
  listeners.clear();
  api['browser:placement'] = vi.fn(async () => undefined);
  api['browser:snapshot'] = vi.fn(async () => 'data:image/png;base64,AAAA');
  api['browser:action'] = vi.fn(async () => undefined);
  api['browser:commentMode'] = vi.fn(async () => undefined);
  api['browser:commentClear'] = vi.fn(async () => undefined);
  api['browser:commentApplyStyle'] = vi.fn(async () => ({
    ...sampleSelection(),
    styles: { ...sampleSelection().styles, fontSize: 18 },
    diff: [{ property: 'font-size', before: '14px', after: '18px' }],
  }));
  api['browser:commentCommit'] = vi.fn(async () => ({
    commentId: 'c-1',
    selection: {
      ...sampleSelection(),
      commentId: 'c-1',
      diff: [{ property: 'font-size', before: '14px', after: '18px' }],
    },
  }));
  api['browser:commentRemove'] = vi.fn(async () => undefined);
  vi.stubGlobal('nisyro', nisyro);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const state: BrowserState = {
    scope: 'session-1',
    active: tabId,
    paused: false,
    recent: [],
    bookmarks: [],
    tabs: [
      {
        id: tabId,
        title: 'GitHub',
        url: 'https://github.com/',
        local: false,
        loading: false,
        error: null,
        back: true,
        forward: false,
        zoom: 1,
        muted: false,
        matches: '',
      },
    ],
  };
  useBrowser.setState({ pages: { [tabId]: state }, chromeImport: null });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('viewport snapshot backing', () => {
  it('captures and displays a backing snapshot before detaching when an overlay overlaps the page', async () => {
    const order: string[] = [];
    api['browser:snapshot'] = vi.fn(async () => {
      order.push('snapshot');
      return 'data:image/png;base64,SNAP';
    });
    api['browser:placement'] = vi.fn(async ({ bounds }: { bounds: unknown }) => {
      order.push(bounds ? 'attach' : 'detach');
    });
    const node = document.createElement('div');
    node.getBoundingClientRect = () => new DOMRect(0, 40, 800, 600);
    Object.defineProperty(node, 'checkVisibility', { value: () => true });
    document.body.appendChild(node);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => node,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    HTMLImageElement.prototype.decode = vi.fn(async () => undefined);

    const stop = viewport(node, tabId);
    expect(order).toEqual(['attach']);

    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.getBoundingClientRect = () => new DOMRect(500, 45, 240, 300);
    document.body.appendChild(menu);

    await vi.waitFor(() => {
      expect(order).toEqual(['attach', 'snapshot', 'detach']);
    });
    const img = node.querySelector<HTMLImageElement>('img[data-browser-snapshot]')!;
    expect(img.hidden).toBe(false);
    expect(img.src).toContain('data:image/png;base64,SNAP');

    menu.remove();
    await vi.waitFor(() => {
      expect(order).toEqual(['attach', 'snapshot', 'detach', 'attach']);
    });
    await vi.waitFor(() => {
      expect(img.hidden).toBe(true);
    });
    stop();
    node.remove();
  });

  it('keeps the full viewport for compact and expanded floating chat', async () => {
    const placements: unknown[] = [];
    api['browser:placement'] = vi.fn(async ({ bounds }: { bounds: unknown }) => {
      placements.push(bounds);
    });
    const node = document.createElement('div');
    node.getBoundingClientRect = () => new DOMRect(0, 40, 800, 600);
    Object.defineProperty(node, 'checkVisibility', { value: () => true });
    document.body.appendChild(node);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => node,
    });

    const pill = document.createElement('div');
    pill.setAttribute('data-floating-chat', '');
    pill.setAttribute('data-floating-mode', 'compact');
    pill.getBoundingClientRect = () => new DOMRect(120, 584, 560, 48);
    document.body.appendChild(pill);

    const stop = viewport(node, tabId);
    expect(placements.at(-1)).toMatchObject({
      x: 0,
      y: 40,
      width: 800,
      height: 600,
    });
    pill.getBoundingClientRect = () => new DOMRect(120, 230, 560, 402);
    pill.setAttribute('data-floating-mode', 'expanded');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(placements).toHaveLength(1);
    pill.remove();
    await vi.waitFor(() => expect(placements.at(-1)).toMatchObject({ height: 600 }));
    expect(placements).not.toContain(null);
    expect(node.querySelector('[data-browser-bottom-strip]')).toBeNull();
    expect(api['browser:snapshot']).not.toHaveBeenCalled();

    stop();
    pill.remove();
    node.remove();
  });

  it('does not crop the viewport for the minimized chat toggle', async () => {
    const placements: unknown[] = [];
    api['browser:placement'] = vi.fn(async ({ bounds }: { bounds: unknown }) => {
      placements.push(bounds);
    });
    const node = document.createElement('div');
    node.getBoundingClientRect = () => new DOMRect(0, 40, 800, 600);
    Object.defineProperty(node, 'checkVisibility', { value: () => true });
    document.body.appendChild(node);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => node,
    });

    const toggle = document.createElement('button');
    toggle.setAttribute('data-floating-chat-toggle', '');
    toggle.getBoundingClientRect = () => new DOMRect(744, 588, 40, 40);
    document.body.appendChild(toggle);

    const stop = viewport(node, tabId);
    expect(placements.at(-1)).toMatchObject({
      x: 0,
      y: 40,
      width: 800,
      height: 600,
    });
    expect(api['browser:snapshot']).not.toHaveBeenCalled();

    stop();
    toggle.remove();
    node.remove();
  });

  it('does not trigger a MutationObserver feedback loop when two browser viewports are mounted side-by-side', async () => {
    const counts = new Map<string, number>();
    api['browser:placement'] = vi.fn(async ({ id }: { id: string }) => {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    });
    const left = document.createElement('div');
    left.getBoundingClientRect = () => new DOMRect(0, 40, 400, 600);
    Object.defineProperty(left, 'checkVisibility', { value: () => true });
    const right = document.createElement('div');
    right.getBoundingClientRect = () => new DOMRect(400, 40, 400, 600);
    Object.defineProperty(right, 'checkVisibility', { value: () => true });
    document.body.append(left, right);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number) => (x < 400 ? left : right),
    });

    const pill = document.createElement('div');
    pill.setAttribute('data-floating-chat', '');
    pill.setAttribute('data-floating-mode', 'compact');
    pill.getBoundingClientRect = () => new DOMRect(440, 584, 320, 48);
    document.body.appendChild(pill);

    const stopLeft = viewport(left, 'split-left');
    const stopRight = viewport(right, 'split-right');
    await act(async () => {
      pill.appendChild(document.createElement('span'));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    expect(counts.get('split-left')).toBe(1);
    expect(counts.get('split-right')).toBe(1);

    stopLeft();
    stopRight();
    pill.remove();
    left.remove();
    right.remove();
  });

  it('ignores tooltips belonging to floating chat so hovering floating chat controls does not detach the page', async () => {
    const node = document.createElement('div');
    node.getBoundingClientRect = () => new DOMRect(0, 40, 800, 600);
    Object.defineProperty(node, 'checkVisibility', { value: () => true });
    document.body.appendChild(node);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => node,
    });

    const pill = document.createElement('div');
    pill.setAttribute('data-floating-chat', '');
    pill.setAttribute('data-floating-mode', 'compact');
    pill.getBoundingClientRect = () => new DOMRect(120, 560, 560, 68);
    document.body.appendChild(pill);

    const stop = viewport(node, tabId);
    const tooltip = document.createElement('div');
    tooltip.setAttribute('role', 'tooltip');
    tooltip.getBoundingClientRect = () => new DOMRect(200, 565, 120, 28);
    pill.appendChild(tooltip);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(api['browser:snapshot']).not.toHaveBeenCalled();

    stop();
    tooltip.remove();
    pill.remove();
    node.remove();
  });

  it('reuses the last cached snapshot if a subsequent snapshot capture returns null', async () => {
    let call = 0;
    api['browser:snapshot'] = vi.fn(async () =>
      ++call === 1 ? 'data:image/jpeg;base64,CACHED' : null,
    );
    const node = document.createElement('div');
    node.getBoundingClientRect = () => new DOMRect(0, 40, 800, 600);
    Object.defineProperty(node, 'checkVisibility', { value: () => true });
    document.body.appendChild(node);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => node,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    HTMLImageElement.prototype.decode = vi.fn(async () => undefined);

    const stop = viewport(node, tabId);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.getBoundingClientRect = () => new DOMRect(500, 45, 240, 300);
    document.body.appendChild(menu);

    const img = node.querySelector<HTMLImageElement>('img[data-browser-snapshot]')!;
    await vi.waitFor(() => {
      expect(img.hidden).toBe(false);
      expect(img.src).toContain('CACHED');
    });

    menu.remove();
    await vi.waitFor(() => {
      expect(img.hidden).toBe(true);
    });

    document.body.appendChild(menu);
    await vi.waitFor(() => {
      expect(call).toBe(2);
      expect(img.hidden).toBe(false);
      expect(img.src).toContain('CACHED');
    });

    stop();
    menu.remove();
    node.remove();
  });
});

describe('BrowserTabView comment mode and menu', () => {
  it('toggles comment mode, opens comment popover on pick, and submits quote to chat', async () => {
    const onQuote = vi.fn();
    const onRemoveQuote = vi.fn();
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <BrowserTabView
            tabId={`browser:${tabId}`}
            onQuote={onQuote}
            onRemoveQuote={onRemoveQuote}
          />
        </QueryClientProvider>,
      );
    });

    const toggle = host.querySelector<HTMLButtonElement>('[data-browser-comment-toggle]')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(api['browser:commentMode']).toHaveBeenCalledWith({ id: tabId, enabled: true });

    await act(async () => {
      emitEvent('browser:commentPicked', {
        id: tabId,
        selection: sampleSelection(),
      });
    });

    const popover = host.querySelector('[data-browser-comment-popover]')!;
    expect(popover).toBeTruthy();

    const styleToggle = popover.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!;
    await act(async () => styleToggle.click());
    expect(styleToggle.getAttribute('aria-pressed')).toBe('true');
    expect(popover.textContent).toContain('textarea.Input__tQsThG');

    const size = popover.querySelector<HTMLInputElement>('input[inputmode=decimal]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '18');
      size.dispatchEvent(new Event('input', { bubbles: true }));
      popover.querySelector<HTMLButtonElement>('section button[aria-pressed=false]')!.click();
    });
    expect(api['browser:commentApplyStyle']).toHaveBeenCalledWith({
      id: tabId,
      patch: { fontSize: 18 },
    });
    expect(api['browser:commentApplyStyle']).toHaveBeenCalledTimes(2);
    expect(api['browser:snapshot']).not.toHaveBeenCalled();
    const textarea = popover.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        textarea,
        '把这里字号改大一点',
      );
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const submit = popover.querySelector<HTMLButtonElement>('button[aria-label="发送到对话"]')!;
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());

    expect(api['browser:commentCommit']).toHaveBeenCalledWith({
      id: tabId,
      commentId: undefined,
      commentText: '把这里字号改大一点',
      keepStyles: true,
    });
    expect(onQuote).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'c-1',
        comment: '把这里字号改大一点',
        quote: expect.stringMatching(
          /DOM: .*textarea\.Input__tQsThG[\s\S]*font-size: 14px -> 18px/,
        ),
        source: {
          kind: 'browser',
          tabId: `browser:${tabId}`,
          commentId: 'c-1',
          selector: 'textarea.Input__tQsThG',
          styleCount: 1,
          changes: [{ property: 'font-size', before: '14px', after: '18px' }],
        },
      }),
      undefined,
    );
    expect(host.querySelector('[data-browser-comment-popover]')).toBeNull();

    await act(async () => {
      emitEvent('browser:commentPicked', {
        id: tabId,
        selection: { ...sampleSelection(), commentId: 'c-1', initialComment: '把这里字号改大一点' },
      });
    });
    const reopened = host.querySelector('[data-browser-comment-popover]')!;
    expect(reopened.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(
      '把这里字号改大一点',
    );
    const discard = reopened.querySelector<HTMLButtonElement>('button[aria-label="放弃评论"]')!;
    await act(async () => discard.click());
    expect(api['browser:commentRemove']).toHaveBeenCalledWith({
      id: tabId,
      commentId: 'c-1',
      revert: true,
    });
    expect(onRemoveQuote).toHaveBeenCalledWith('c-1');
  });

  it('renders reorganized menu groups with history, export, hard reload, and data actions', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <BrowserTabView tabId={`browser:${tabId}`} />
        </QueryClientProvider>,
      );
    });

    const more = host.querySelector<HTMLButtonElement>('button[aria-label="更多浏览器操作"]')!;
    await act(async () => {
      more.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    const menu = document.querySelector('[role="menu"]')!;
    expect(menu).toBeTruthy();
    expect(menu.textContent).toContain('页面');
    expect(menu.textContent).toContain('设备预览');
    expect(menu.textContent).toContain('自适应');
    expect(menu.textContent).toContain('开发');
    expect(menu.textContent).toContain('强制重新加载');
    expect(menu.textContent).toContain('数据');
    expect(menu.textContent).toContain('从 Chrome 导入 Cookie');
    expect(menu.textContent).toContain('清除浏览器数据');
    expect(menu.querySelector('[data-browser-library-toggle]')).not.toBeNull();
    expect(menu.querySelector('[data-browser-export-pdf]')).not.toBeNull();

    const hardReload = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes('强制重新加载'),
    )!;
    await act(async () => hardReload.click());
    expect(api['browser:action']).toHaveBeenCalledWith({
      scope: 'session-1',
      action: { type: 'hardReload', id: tabId },
    });
  });
});
