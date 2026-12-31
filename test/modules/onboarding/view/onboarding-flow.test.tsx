// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OnboardingFlow } from '../../../../src/modules/onboarding/view/OnboardingFlow';

const { api, bridge } = vi.hoisted(() => {
  const api: Record<string, (input: never) => unknown> = {};
  const bridge = {
    invoke: async (channel: string, input: never) => api[channel]!(input),
    subscribe: () => () => {},
  };
  Reflect.set(window, 'nisyro', { bridge });
  return { api, bridge };
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  for (const channel of Object.keys(api)) delete api[channel];
  Reflect.set(window, 'nisyro', { bridge });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.nisyro;
  vi.unstubAllGlobals();
});

it('shows only model setup with no capability download step and completes on skip', async () => {
  const complete = vi.fn(async () => undefined);
  const onWizardDone = vi.fn();
  api['llm:catalog'] = async () => [];
  api['onboarding:complete'] = complete;

  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <OnboardingFlow views={[]} onWizardDone={onWizardDone} />
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(0);
  expect(container.textContent).not.toContain('MinerU');
  expect(container.textContent).not.toContain('能力拓展');

  const skip = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('跳过'),
  );
  expect(skip).toBeDefined();
  await act(async () => skip!.click());
  expect(complete).toHaveBeenCalledOnce();
  expect(onWizardDone).toHaveBeenCalledOnce();
});
