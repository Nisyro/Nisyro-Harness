// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DocumentClient, type PresentationMeta } from '@p10node/office-engine';
import { t } from '../../../../../src/core/protocol/i18n';

vi.mock('@p10node/office-engine', () => ({
  DocumentClient: {
    open: async () => ({
      info: { pptx: meta },
      call: vi.fn(async (_method: string, index: number) => ({ index, w: 960, h: 540, els: [] })),
    }),
  },
  useThemeRoot: () => ({ className: 'de-root', style: {}, dark: false }),
  SlideView: ({ model }: { model: { index: number } }) => <div data-present-slide={model.index} />,
}));

import { OfficePresenter } from '../../../../../src/modules/document/view/office/OfficePresenter';

const meta: PresentationMeta = {
  w: 960,
  h: 540,
  count: 4,
  firstNumber: 1,
  slides: [
    { index: 0, path: 'ppt/slides/slide1.xml', hidden: false },
    { index: 1, path: 'ppt/slides/slide2.xml', hidden: true },
    { index: 2, path: 'ppt/slides/slide3.xml', hidden: false },
    { index: 3, path: 'ppt/slides/slide4.xml', hidden: false },
  ],
};

let client: DocumentClient;

beforeEach(async () => {
  client = await DocumentClient.open('deck.pptx');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('presents visible slides from the requested one, shows the end screen and exits on the next click', async () => {
  const onClose = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <OfficePresenter
            deckId="deck.pptx"
            client={client}
            meta={meta}
            start={2}
            theme="light"
            onClose={onClose}
          />
        </QueryClientProvider>,
      );
    });
    const overlay = document.body.querySelector<HTMLElement>('.office-present')!;
    const counter = () => overlay.querySelector('.office-present-n')?.textContent;
    expect(counter()).toBe('2 / 3');

    await act(async () => overlay.click());
    expect(counter()).toBe('3 / 3');

    await act(async () => overlay.click());
    expect(overlay.textContent).toContain(t('document.office_present_end'));
    expect(overlay.querySelector('.office-present-n')).toBeNull();

    await act(async () => {
      overlay.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
      );
    });
    expect(counter()).toBe('3 / 3');

    await act(async () => overlay.click());
    await act(async () => overlay.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
  }
});

it('skips hidden slides and starts from the next visible one', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <OfficePresenter
            deckId="deck.pptx"
            client={client}
            meta={meta}
            start={1}
            theme="light"
            onClose={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });
    const overlay = document.body.querySelector<HTMLElement>('.office-present')!;
    expect(overlay.querySelector('.office-present-n')?.textContent).toBe('2 / 3');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
  }
});

it('closes on Escape and goes back on right click', async () => {
  const onClose = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <OfficePresenter
            deckId="deck.pptx"
            client={client}
            meta={meta}
            start={2}
            theme="light"
            onClose={onClose}
          />
        </QueryClientProvider>,
      );
    });
    const overlay = document.body.querySelector<HTMLElement>('.office-present')!;
    await act(async () => {
      overlay.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(overlay.querySelector('.office-present-n')?.textContent).toBe('1 / 3');
    await act(async () => {
      overlay.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
  }
});
