// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { setLocale } from '../../../src/core/protocol/i18n';
import { latestSentence, Reasoning, useReasoningSnippet } from '../../../src/ui/agent/Reasoning';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  setLocale('zh-CN');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows only the latest complete sentence while reasoning streams', () => {
  expect(latestSentence('先读取托盘菜单的配置文件。然后检查', false)).toBe(
    '先读取托盘菜单的配置文件。',
  );
  expect(latestSentence('Read the config file. Then check', false)).toBe('Read the config file.');
  expect(latestSentence('先读取托盘菜单', false)).toBeUndefined();
});

it('treats the trailing fragment as complete once reasoning finishes', () => {
  expect(latestSentence('先读取托盘菜单的配置文件。然后检查窗口入口逻辑', true)).toBe(
    '然后检查窗口入口逻辑',
  );
});

it('skips filler sentences and strips markdown markers', () => {
  expect(latestSentence('**Inspecting the tray menu**\n\n好的。\n', false)).toBe(
    'Inspecting the tray menu',
  );
});

function Probe({ text }: { text: string }) {
  return <>{useReasoningSnippet(text, false) ?? 'Thinking'}</>;
}

it('keeps each snippet on screen for a minimum time before replacing it', async () => {
  vi.useFakeTimers();
  const host = document.createElement('div');
  const root = createRoot(host);
  const first = '先读取托盘菜单的配置文件。';
  const second = `${first}然后检查窗口入口逻辑。`;
  await act(async () => root.render(<Probe text="先读取" />));
  expect(host.textContent).toBe('Thinking');
  await act(async () => root.render(<Probe text={first} />));
  expect(host.textContent).toBe(first);
  await act(async () => root.render(<Probe text={second} />));
  expect(host.textContent).toBe(first);
  await act(async () => vi.advanceTimersByTime(2000));
  expect(host.textContent).toBe('然后检查窗口入口逻辑。');
  act(() => root.unmount());
});

it('localizes the streaming label and keeps finished labels as passed', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const host = document.createElement('div');
  const root = createRoot(host);
  setLocale('zh-CN');
  await act(async () =>
    root.render(
      <Reasoning streaming label="已思考">
        内容
      </Reasoning>,
    ),
  );
  expect(host.querySelector('button')?.textContent).toBe('思考中');
  expect(host.querySelector('button svg')).not.toBeNull();

  setLocale('en-US');
  await act(async () =>
    root.render(
      <Reasoning streaming label="Thought">
        content
      </Reasoning>,
    ),
  );
  expect(host.querySelector('button')?.textContent).toBe('Thinking');
  expect(host.querySelector('button svg')).not.toBeNull();

  await act(async () =>
    root.render(
      <Reasoning streaming={false} label="Thought for 2m4s">
        content
      </Reasoning>,
    ),
  );
  expect(host.querySelector('button')?.textContent).toBe('Thought for 2m4s');
  expect(host.querySelector('button span[aria-hidden="true"] svg')).not.toBeNull();

  await act(async () =>
    root.render(
      <Reasoning streaming={false} showIcon={false} label="思考了 1 秒">
        内容
      </Reasoning>,
    ),
  );
  expect(host.querySelector('button')?.textContent).toBe('思考了 1 秒');
  expect(host.querySelector('button span[aria-hidden="true"] svg')).toBeNull();
  act(() => root.unmount());
});
