// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { strToU8, zipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { t } from '../../../../../src/core/protocol/i18n';
import { word } from '../../../../../src/modules/document/view/office/xml';
import { officeDrafts } from '../../../../../src/modules/document/view/office/registry';

const client = vi.hoisted(() => ({ readOffice: vi.fn(), saveOffice: vi.fn() }));
const engineState = vi.hoisted(() => ({
  dirty: false,
  props: null as null | {
    controller: {
      snapshot: () => {
        dirty: boolean;
        zoom: null;
        outline: null;
        status: string;
        format: unknown;
      };
      subscribe: (fn: () => void) => () => void;
      format: (cmd: unknown) => void;
    };
    onDirtyChange?: (dirty: boolean) => void;
    onSave?: (blob: Blob) => Promise<void>;
  },
  formatCalls: [] as unknown[],
  currentFormat: {
    bold: true,
    italic: false,
    underline: false,
    strike: false,
    align: 'left' as const,
    list: 'bullet' as const,
  },
  listeners: new Set<() => void>(),
  emitDirty(next: boolean) {
    engineState.dirty = next;
    engineState.props?.onDirtyChange?.(next);
  },
}));

vi.mock('../../../../../src/modules/document/view/client', () => ({ documentClient: client }));
vi.mock('../../../../../src/modules/document/view/viewers/OfficePreview', () => ({
  OfficePreview: () => null,
}));
vi.mock('@p10node/office-engine', () => ({
  createViewerController: () => ({
    subscribe: (fn: () => void) => {
      engineState.listeners.add(fn);
      return () => engineState.listeners.delete(fn);
    },
    snapshot: () => ({
      rev: 0,
      kind: 'docx',
      loading: false,
      editing: true,
      canEdit: true,
      dirty: engineState.dirty,
      saving: false,
      canUndo: false,
      canRedo: false,
      zoom: null,
      page: null,
      outline: {
        kind: 'headings',
        items: [{ id: 'h1', title: 'Section 1', level: 0, current: true }],
      },
      status: 'Page 1 of 1',
      format: engineState.currentFormat,
      pointing: false,
    }),
    save: async () => {
      const payload = zipSync({
        '[Content_Types].xml': strToU8('<Types/>'),
        'word/document.xml': strToU8(
          `<w:document xmlns:w="${word}"><w:body><w:p><w:r><w:t>edited</w:t></w:r></w:p></w:body></w:document>`,
        ),
      });
      engineState.dirty = false;
      await engineState.props?.onSave?.(new Blob([new Uint8Array(payload)]));
    },
    undo: vi.fn(),
    redo: vi.fn(),
    setZoom: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    goto: vi.fn(),
    gotoPage: vi.fn(),
    present: vi.fn(),
    format: (cmd: unknown) => engineState.formatCalls.push(cmd),
    print: vi.fn(),
    fileAction: vi.fn(),
    toggleComments: vi.fn(),
  }),
  useViewerState: (ctl: { snapshot: () => unknown }) => ctl.snapshot(),
  DocViewer: (props: typeof engineState.props) => {
    engineState.props = props;
    return (
      <div className="de-root">
        <div className="de-ebar-host">
          <span data-toolbar-text="">Toolbar label</span>
        </div>
        <div className="de-body">
          <p data-doc-text="">Hello Office</p>
        </div>
      </div>
    );
  },
}));
vi.mock('@p10node/office-engine/locales/zh-cn', () => ({ zhCn: {} }));
vi.mock('@p10node/office-engine/styles.css', () => ({}));

import OfficeEditor from '../../../../../src/modules/document/view/office/OfficeEditor';

function doc(text: string) {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${word}"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    ),
  });
}

it('shows formatting and quote controls when selecting text in the document body, and ignores toolbar selections', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const originalRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(120, 180, 100, 20),
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  const quote = vi.fn();
  const onEdit = vi.fn();
  engineState.dirty = false;
  engineState.formatCalls = [];
  client.readOffice.mockResolvedValue({ revision: 'r1', bytes: doc('Hello Office') });
  client.saveOffice.mockResolvedValue('r2');

  const selectNode = (selector: string) =>
    act(async () => {
      const node = container.querySelector(selector)!.firstChild!;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, node.textContent!.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });

  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <OfficeEditor
            id="doc.docx"
            format="docx"
            url="nisyro-resource://doc.docx"
            toolbar={(controls) => controls}
            onQuote={quote}
            onEdit={onEdit}
          />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const saveButton = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('document.office_save')}"]`,
    )!;
    expect(saveButton.disabled).toBe(true);

    await selectNode('[data-toolbar-text]');
    expect(
      document.querySelector('[role="toolbar"][aria-label="' + t('document.text_format') + '"]'),
    ).toBeNull();

    await selectNode('[data-doc-text]');
    const floating = document.querySelector(
      `[role="toolbar"][aria-label="${t('document.text_format')}"]`,
    );
    expect(floating).not.toBeNull();

    const boldBtn = floating!.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('document.bold')}"]`,
    )!;
    expect(boldBtn.getAttribute('aria-pressed')).toBe('true');
    await act(async () => boldBtn.click());
    expect(engineState.formatCalls).toContainEqual({ op: 'toggle', mark: 'bold' });

    const italicBtn = floating!.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('document.italics')}"]`,
    )!;
    await act(async () => italicBtn.click());
    expect(engineState.formatCalls).toContainEqual({ op: 'toggle', mark: 'italic' });

    const clearBtn = floating!.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('document.office_clear_format')}"]`,
    )!;
    await act(async () => clearBtn.click());
    expect(engineState.formatCalls).toContainEqual({ op: 'clear' });

    const listBtn = floating!.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('document.bulleted_list')}"]`,
    )!;
    expect(listBtn.getAttribute('aria-pressed')).toBe('true');

    await act(async () => engineState.emitDirty(true));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(saveButton.disabled).toBe(false);
    expect(saveButton.textContent).toContain(t('document.office_dirty'));

    const requestBtn = Array.from(floating!.querySelectorAll('button')).find(
      (btn) => btn.textContent === t('document.submit_a_modification_request'),
    )!;
    await act(async () => requestBtn.click());
    expect(client.saveOffice).toHaveBeenCalledOnce();
    expect(quote).toHaveBeenCalledWith('Section 1 · Page 1 of 1', 'Hello Office');
  } finally {
    await act(async () => root.unmount());
    officeDrafts.clear();
    queryClient.clear();
    container.remove();
    if (originalRect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', originalRect);
    else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
    vi.unstubAllGlobals();
  }
});
