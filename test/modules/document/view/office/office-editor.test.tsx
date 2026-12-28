// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { it, expect, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import OfficeEditor from '../../../../../src/modules/document/view/office/OfficeEditor';
import { openPackage, lookup } from '../../../../../src/modules/document/view/office/package';
import { word } from '../../../../../src/modules/document/view/office/xml';
import { t } from '../../../../../src/core/protocol/i18n';

const client = vi.hoisted(() => ({ readOffice: vi.fn(), saveOffice: vi.fn() }));
vi.mock('../../../../../src/modules/document/view/client', () => ({ documentClient: client }));
vi.mock('../../../../../src/modules/document/view/viewers/OfficePreview', () => ({
  OfficePreview: () => null,
}));

it('shows unsaved edits, saves on quote and does not discard input on a version refresh', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  const quote = vi.fn();
  const doc = (text: string) =>
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          word +
          '"><w:body><w:p><w:r><w:t>' +
          text +
          '</w:t></w:r></w:p></w:body></w:document>',
      ),
    });
  client.readOffice.mockResolvedValue({ revision: 'one', bytes: doc('one') });
  client.saveOffice.mockResolvedValue('two');
  const render = (version: string) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <OfficeEditor
            id="doc"
            format="docx"
            url={version}
            toolbar={(tools) => tools}
            onQuote={quote}
          />
        </QueryClientProvider>,
      ),
    );
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!;
  const edit = (text: string) =>
    act(async () => {
      const input = container.querySelector('textarea')!;
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        input,
        text,
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  try {
    await render('one');
    const save = button(t('document.office_save'));
    expect(save.disabled).toBe(true);
    await edit('two');
    expect(save.textContent).toContain(t('document.office_dirty'));
    expect(save.disabled).toBe(false);
    await act(async () => button(t('document.submit_a_modification_request')).click());
    expect(quote).toHaveBeenCalledWith(t('document.office_paragraph', { value0: 1 }), 'two');
    expect(
      lookup(openPackage(client.saveOffice.mock.calls[0]![0].bytes, 'docx'), 'word/document.xml#0')
        ?.text,
    ).toBe('two');
    expect(save.textContent).toContain(t('document.office_saved'));
    await edit('three');
    client.readOffice.mockResolvedValue({ revision: 'external', bytes: doc('other') });
    await render('external');
    expect(container.querySelector('[role=alert]')?.textContent).toContain('other');
    expect(container.querySelector('textarea')?.value).toBe('three');
    expect(save.disabled).toBe(true);
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === t('document.office_accept'))!
        .click(),
    );
    expect(container.querySelector('textarea')?.value).toBe('other');
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    vi.unstubAllGlobals();
  }
});
