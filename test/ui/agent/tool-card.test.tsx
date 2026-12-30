// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ToolCard } from '../../../src/ui/agent/ToolCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  await act(async () => createRoot(host).render(node));
  return host;
}

it('有 copyText 时出现复制按钮，点击写入剪贴板', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const host = await render(
    <ToolCard copyText="原文" icon={null} title="a.ts">
      body
    </ToolCard>,
  );
  await act(async () => host.querySelector('button')!.click());
  expect(writeText).toHaveBeenCalledWith('原文');
});

it('没有 copyText 时不出现复制按钮，增删统计照常显示', async () => {
  const host = await render(
    <ToolCard icon={null} stats={{ added: 3, deleted: 1 }} title="a.ts">
      body
    </ToolCard>,
  );
  expect(host.querySelector('button')).toBeNull();
  expect(host.textContent).toContain('+3');
  expect(host.textContent).toContain('-1');
  expect(host.querySelector('span.tabular-nums')!.className).not.toContain('text-ui-chat-body');
});

it('输入默认折叠两行，点击展开并在可滚动容器内支持再次收起', async () => {
  const host = await render(
    <ToolCard input={'line 1\nline 2\nline 3\nline 4'} title="Shell">
      output
    </ToolCard>,
  );
  const collapsed = host.querySelector<HTMLButtonElement>('button[data-tool-input-toggle]')!;
  expect(collapsed.getAttribute('aria-expanded')).toBe('false');
  expect(collapsed.className).toContain('line-clamp-2');
  expect(collapsed.className).not.toContain('block');
  expect(host.querySelector('[data-tool-input-scroll]')).toBeNull();

  await act(async () => collapsed.click());
  const expanded = host.querySelector<HTMLButtonElement>('button[data-tool-input-toggle]')!;
  const scrollBox = host.querySelector<HTMLDivElement>('[data-tool-input-scroll]')!;
  expect(expanded.getAttribute('aria-expanded')).toBe('true');
  expect(scrollBox.className).toContain('max-h-40');
  expect(scrollBox.className).toContain('overflow-y-auto');

  await act(async () => expanded.click());
  expect(
    host
      .querySelector<HTMLButtonElement>('button[data-tool-input-toggle]')!
      .getAttribute('aria-expanded'),
  ).toBe('false');
});

it('输出滚动容器在内容超出时按滚动位置切换上下边缘渐隐标记', async () => {
  const host = await render(
    <ToolCard title="Shell">
      <div>output</div>
    </ToolCard>,
  );
  const body = host.querySelector<HTMLDivElement>('[data-tool-card-body]')!;
  expect(body.className).toContain('max-h-40');
  Object.defineProperty(body, 'scrollHeight', { value: 400, configurable: true });
  Object.defineProperty(body, 'clientHeight', { value: 100, configurable: true });
  Object.defineProperty(body, 'scrollTop', { value: 0, writable: true, configurable: true });

  await act(async () => {
    body.dispatchEvent(new Event('scroll'));
  });
  expect(body.hasAttribute('data-fade-top')).toBe(false);
  expect(body.hasAttribute('data-fade-bottom')).toBe(true);

  body.scrollTop = 150;
  await act(async () => {
    body.dispatchEvent(new Event('scroll'));
  });
  expect(body.hasAttribute('data-fade-top')).toBe(true);
  expect(body.hasAttribute('data-fade-bottom')).toBe(true);

  body.scrollTop = 300;
  await act(async () => {
    body.dispatchEvent(new Event('scroll'));
  });
  expect(body.hasAttribute('data-fade-top')).toBe(true);
  expect(body.hasAttribute('data-fade-bottom')).toBe(false);
});

it('titleTooltip 只用于悬停提示，标题仍显示短名称', async () => {
  const host = await render(
    <ToolCard title="report.docx" titleTooltip="dir/sub/report.docx">
      body
    </ToolCard>,
  );
  const title = host.querySelector<HTMLSpanElement>('span[title="dir/sub/report.docx"]')!;
  expect(title.textContent).toBe('report.docx');
});
