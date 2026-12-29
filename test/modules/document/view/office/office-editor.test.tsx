// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/core/protocol/i18n';
import {
  all,
  parse,
  presentation,
  rel,
  word,
} from '../../../../../src/modules/document/view/office/xml';
import { openPackage } from '../../../../../src/modules/document/view/office/package';
import { officeDrafts } from '../../../../../src/modules/document/view/office/registry';
import { officeComponents } from '../../../../../src/modules/document/view/office/OfficeEngineUi';

const client = vi.hoisted(() => ({ readOffice: vi.fn(), saveOffice: vi.fn() }));
const engineState = vi.hoisted(() => ({
  dirty: false,
  props: null as null | {
    name?: string;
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
    components?: typeof officeComponents;
    onDirtyChange?: (dirty: boolean) => void;
    onSave?: (blob: Blob) => Promise<void>;
    onLoad?: (client?: unknown) => void;
    theme?: {
      mode?: string;
      tokens?: Record<string, string>;
      light?: Record<string, string>;
      dark?: Record<string, string>;
    };
  },
  formatCalls: [] as unknown[],
  setZoom: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  present: vi.fn(),
  gotoPage: vi.fn(),
  page: null as { current: number; count: number } | null,
  zoom: { value: 1, effective: 1 } as { value: number; effective: number } | null,
  currentFormat: {
    bold: true,
    italic: false,
    underline: false,
    strike: false,
    size: 12,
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
  Icon: ({ name }: { name: string }) => <span data-icon={name} />,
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
      zoom: engineState.zoom,
      page: engineState.page,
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
    undo: engineState.undo,
    redo: engineState.redo,
    setZoom: engineState.setZoom,
    zoomIn: engineState.zoomIn,
    zoomOut: engineState.zoomOut,
    goto: vi.fn(),
    gotoPage: engineState.gotoPage,
    present: engineState.present,
    format: (cmd: unknown) => engineState.formatCalls.push(cmd),
    print: vi.fn(),
    fileAction: vi.fn(),
    toggleComments: vi.fn(),
  }),
  useViewerState: (ctl: { snapshot: () => unknown }) => ctl.snapshot(),
  useThemeRoot: () => ({ className: 'de-root', style: {}, dark: false }),
  SlideView: ({ model }: { model: { index: number } }) => <div data-present-slide={model.index} />,
  DocViewer: (props: typeof engineState.props) => {
    engineState.props = props;
    const Select = props?.components?.Select;
    return (
      <div className="de-root">
        <div className="de-ebar-host">
          <span data-toolbar-text="">Toolbar label</span>
          {Select && props?.name?.endsWith('.pptx') && (
            <Select
              title="Slides"
              icon="slideAdd"
              options={[{ value: 'add', label: 'Add' }]}
              onChange={vi.fn()}
            />
          )}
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

let originalRect: PropertyDescriptor | undefined;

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
  originalRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(120, 180, 100, 20),
  });
  engineState.dirty = false;
  engineState.props = null;
  engineState.formatCalls = [];
  engineState.setZoom.mockReset();
  engineState.zoomIn.mockReset();
  engineState.zoomOut.mockReset();
  engineState.undo.mockReset();
  engineState.redo.mockReset();
  engineState.present.mockReset();
  engineState.gotoPage.mockReset();
  engineState.page = null;
  engineState.zoom = { value: 1, effective: 1 };
  client.readOffice.mockResolvedValue({ revision: 'r1', bytes: doc('Hello Office') });
  client.saveOffice.mockResolvedValue('r2');
});

afterEach(() => {
  officeDrafts.clear();
  if (originalRect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', originalRect);
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  vi.unstubAllGlobals();
});

async function mountEditor(
  quote = vi.fn(),
  onEdit = vi.fn(),
  format: 'docx' | 'xlsx' | 'pptx' = 'docx',
  tabbed = false,
) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <OfficeEditor
          id={`doc.${format}`}
          format={format}
          tabbed={tabbed}
          url={`nisyro-resource://doc.${format}`}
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
  const floatingToolbar = () =>
    document.querySelector(`[role="toolbar"][aria-label="${t('document.text_format')}"]`);
  const cleanup = async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
  };
  return { container, quote, onEdit, selectNode, floatingToolbar, cleanup };
}

it('shows formatting and quote controls when selecting text in the document body, and passes native components', async () => {
  const { container, quote, onEdit, selectNode, floatingToolbar, cleanup } = await mountEditor();
  try {
    expect(engineState.props?.components).toBe(officeComponents);
    const editorHost = container.querySelector<HTMLElement>('[data-office-editor]')!;
    expect(editorHost.style.paddingBottom).toBe('');

    const saveButton = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('document.office_save')}"]`,
    )!;
    expect(saveButton.disabled).toBe(true);

    await selectNode('[data-toolbar-text]');
    expect(floatingToolbar()).toBeNull();

    await selectNode('[data-doc-text]');
    const floating = floatingToolbar();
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
    await cleanup();
  }
});

it('hides the selection toolbar on right-click, toolbar click, Escape, and while overlays are open', async () => {
  const { container, selectNode, floatingToolbar, cleanup } = await mountEditor();
  try {
    await selectNode('[data-doc-text]');
    expect(floatingToolbar()).not.toBeNull();

    await act(async () => {
      container
        .querySelector('[data-doc-text]')!
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(floatingToolbar()).toBeNull();

    const ctx = document.createElement('div');
    ctx.className = 'de-ctx';
    container.querySelector('.de-root')!.append(ctx);
    await selectNode('[data-doc-text]');
    expect(floatingToolbar()).toBeNull();
    ctx.remove();

    const selectPop = document.createElement('div');
    selectPop.setAttribute('data-office-select-pop', '');
    document.body.append(selectPop);
    await selectNode('[data-doc-text]');
    expect(floatingToolbar()).toBeNull();
    selectPop.remove();

    await selectNode('[data-doc-text]');
    expect(floatingToolbar()).not.toBeNull();

    await act(async () => {
      container
        .querySelector('[data-toolbar-text]')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    expect(floatingToolbar()).toBeNull();

    await selectNode('[data-doc-text]');
    expect(floatingToolbar()).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(floatingToolbar()).toBeNull();
  } finally {
    await cleanup();
  }
});

it('zooms on Ctrl+Wheel and ignores plain wheel', async () => {
  const { container, cleanup } = await mountEditor();
  try {
    const body = container.querySelector<HTMLElement>('.de-body')!;
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    await act(async () => {
      body.dispatchEvent(plain);
    });
    expect(plain.defaultPrevented).toBe(false);
    expect(engineState.setZoom).not.toHaveBeenCalled();

    const zoomIn = new WheelEvent('wheel', {
      deltaY: -100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      body.dispatchEvent(zoomIn);
    });
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(engineState.setZoom).toHaveBeenLastCalledWith(expect.any(Number));
    expect(engineState.setZoom.mock.lastCall![0]).toBeGreaterThan(1);

    const zoomOut = new WheelEvent('wheel', {
      deltaY: 100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      body.dispatchEvent(zoomOut);
    });
    expect(zoomOut.defaultPrevented).toBe(true);
    expect(engineState.setZoom.mock.lastCall![0]).toBeLessThan(1);
  } finally {
    await cleanup();
  }
});

it('handles common Office keyboard shortcuts and leaves Ctrl+R free in xlsx', async () => {
  const { container, cleanup } = await mountEditor();
  try {
    const body = container.querySelector<HTMLElement>('.de-body')!;
    const press = (init: KeyboardEventInit) =>
      act(async () => {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
        body.dispatchEvent(event);
        return event;
      });

    await press({ key: '=', code: 'Equal', ctrlKey: true });
    expect(engineState.zoomIn).toHaveBeenCalledOnce();
    await press({ key: '-', code: 'Minus', ctrlKey: true });
    expect(engineState.zoomOut).toHaveBeenCalledOnce();
    await press({ key: '0', code: 'Digit0', ctrlKey: true });
    expect(engineState.setZoom).toHaveBeenCalledWith(1);

    await press({ key: 'b', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'toggle', mark: 'bold' });
    await press({ key: 'X', ctrlKey: true, shiftKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'toggle', mark: 'strike' });
    await press({ key: 'l', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'align', align: 'left' });
    await press({ key: 'e', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'align', align: 'center' });
    await press({ key: 'r', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'align', align: 'right' });
    await press({ key: 'j', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'align', align: 'justify' });
    await press({ key: '&', code: 'Digit7', ctrlKey: true, shiftKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'list', list: 'number' });
    await press({ key: '*', code: 'Digit8', ctrlKey: true, shiftKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'list', list: null });
    await press({ key: ']', code: 'BracketRight', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'size', pt: 14 });
    await press({ key: '[', code: 'BracketLeft', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'size', pt: 11 });
    await press({ key: '\\', code: 'Backslash', ctrlKey: true });
    expect(engineState.formatCalls).toContainEqual({ op: 'clear' });
  } finally {
    await cleanup();
  }

  const rawXlsx = readFileSync('src/modules/document/main/templates/welcome-xlsx.base64', 'utf8');
  client.readOffice.mockResolvedValueOnce({
    revision: 'r-xlsx',
    bytes: new Uint8Array(Buffer.from(rawXlsx, 'base64')),
  });
  engineState.formatCalls = [];
  const xlsx = await mountEditor(vi.fn(), vi.fn(), 'xlsx');
  try {
    const body = xlsx.container.querySelector<HTMLElement>('.de-body')!;
    const event = new KeyboardEvent('keydown', {
      key: 'r',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      body.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(engineState.formatCalls).toEqual([]);
  } finally {
    await xlsx.cleanup();
  }

  const rawPptx = readFileSync('src/modules/document/main/templates/welcome-pptx.base64', 'utf8');
  client.readOffice.mockResolvedValueOnce({
    revision: 'r-pptx',
    bytes: new Uint8Array(Buffer.from(rawPptx, 'base64')),
  });
  const pptx = await mountEditor(vi.fn(), vi.fn(), 'pptx');
  try {
    const body = pptx.container.querySelector<HTMLElement>('.de-body')!;
    const meta = {
      w: 960,
      h: 540,
      count: 2,
      slides: [
        { index: 0, path: 'ppt/slides/slide1.xml', hidden: false },
        { index: 1, path: 'ppt/slides/slide2.xml', hidden: false },
      ],
    };
    const presented = {
      info: { pptx: meta },
      call: vi.fn(async (_method: string, index: number) => ({ index, w: 960, h: 540, els: [] })),
    };
    await act(async () => engineState.props?.onLoad?.(presented));
    await act(async () => {
      body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(engineState.present).not.toHaveBeenCalled();
    const overlay = document.body.querySelector<HTMLElement>('.office-present');
    expect(overlay).not.toBeNull();
    const counter = () => overlay!.querySelector('.office-present-n')?.textContent;
    expect(counter()).toBe('1 / 2');
    await act(async () => overlay!.click());
    expect(counter()).toBe('2 / 2');
    await act(async () => overlay!.click());
    expect(overlay!.textContent).toContain(t('document.office_present_end'));
    await act(async () => overlay!.click());
    expect(document.body.querySelector('.office-present')).toBeNull();
  } finally {
    await pptx.cleanup();
  }
});

it('centers a clicked worksheet inside its tab strip without scrolling the editor', async () => {
  const raw = readFileSync('src/modules/document/main/templates/welcome-xlsx.base64', 'utf8');
  client.readOffice.mockResolvedValueOnce({
    revision: 'r1',
    bytes: new Uint8Array(Buffer.from(raw, 'base64')),
  });
  const { container, cleanup } = await mountEditor(vi.fn(), vi.fn(), 'xlsx', true);
  try {
    const tabs = document.createElement('div');
    tabs.className = 'de-tabs';
    const tab = document.createElement('button');
    tab.setAttribute('role', 'tab');
    const add = document.createElement('button');
    add.className = 'de-tab-add';
    const scroll = vi.fn();
    tab.scrollIntoView = add.scrollIntoView = scroll;
    tabs.append(add, tab);
    container.querySelector('.de-body')!.append(tabs);
    await act(async () => add.click());
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => tab.click());
    expect(scroll).toHaveBeenCalledWith({
      block: 'nearest',
      inline: 'center',
      container: 'nearest',
    });
  } finally {
    await cleanup();
  }
});

it('clamps overflowing toolbar popups and context menus off the editor edges', async () => {
  const { container, cleanup } = await mountEditor();
  try {
    const root = container.querySelector<HTMLElement>('.de-root')!;
    const host = root.parentElement!;
    const ebar = container.querySelector<HTMLElement>('.de-ebar-host')!;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    vi.spyOn(ebar, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 10, 752, 36));

    const tbPop = document.createElement('div');
    tbPop.className = 'de-tb-pop';
    vi.spyOn(tbPop, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 56, 210, 120));

    const ctx = document.createElement('div');
    ctx.className = 'de-ctx';
    vi.spyOn(ctx, 'getBoundingClientRect').mockReturnValue(new DOMRect(650, 200, 150, 180));

    await act(async () => {
      root.append(tbPop, ctx);
      await Promise.resolve();
    });

    expect(tbPop.style.getPropertyValue('--office-pop-x')).toBe('-34px');
    expect(ctx.style.getPropertyValue('--office-pop-x')).toBe('-16px');
  } finally {
    await cleanup();
  }
});

it('intercepts native color picker buttons with Nisyro ColorPickerDialog', async () => {
  const { container, cleanup } = await mountEditor();
  try {
    const ebarHost = container.querySelector<HTMLElement>('.de-ebar-host')!;
    const colorWrap = document.createElement('span');
    colorWrap.className = 'de-tb-color';
    const nativeInput = document.createElement('input');
    nativeInput.type = 'color';
    nativeInput.className = 'de-tb-native';
    nativeInput.value = '#112233';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'de-tb-add';
    colorWrap.append(nativeInput, addBtn);
    ebarHost.append(colorWrap);

    const onChange = vi.fn();
    nativeInput.addEventListener('change', onChange);

    await act(async () => {
      addBtn.click();
    });

    const dialog = document.querySelector('[data-slot="dialog-content"]')!;
    expect(dialog).not.toBeNull();
    const hexInput = dialog.querySelector<HTMLInputElement>(
      `input[aria-label="${t('ui.hex_color')}"]`,
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        hexInput,
        '#336699',
      );
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const applyBtn = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === t('ui.apply'),
    )!;
    await act(async () => applyBtn.click());

    expect(nativeInput.value).toBe('#336699');
    expect(onChange).toHaveBeenCalledOnce();
  } finally {
    await cleanup();
  }
});

it.each(['docx', 'pptx', 'xlsx'] as const)(
  'merges only supported view controls into the %s tab toolbar',
  async (format) => {
    const raw = readFileSync(
      `src/modules/document/main/templates/welcome-${format}.base64`,
      'utf8',
    );
    client.readOffice.mockResolvedValueOnce({
      revision: 'r1',
      bytes: new Uint8Array(Buffer.from(raw, 'base64')),
    });
    if (format === 'xlsx') engineState.zoom = null;
    const { container, cleanup } = await mountEditor(vi.fn(), vi.fn(), format, true);
    try {
      const bar = container.querySelector('.de-ebar-host')!;
      for (const label of [
        t('document.office_refresh'),
        t('document.office_save'),
        t('document.submit_a_modification_request'),
        t('document.office_present'),
      ]) {
        expect(container.querySelector(`button[aria-label="${label}"]`)).toBeNull();
      }
      const size = bar.querySelector<HTMLButtonElement>(
        `button[aria-label="${t('document.office_slide_size')}"]`,
      );
      expect(size).toBeNull();
      const zoom = bar.querySelector<HTMLButtonElement>(
        `button[aria-label="${t('document.office_zoom')}"]`,
      );
      if (format === 'xlsx') {
        expect(zoom).toBeNull();
        expect(bar.querySelector('[data-office-view-controls]')).toBeNull();
        return;
      }
      expect(zoom?.textContent).toContain('100%');
      const pick = async (label: string) => {
        await act(async () => {
          zoom!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        });
        const item = [
          ...document.querySelectorAll<HTMLElement>('[data-office-select-pop] [role=option]'),
        ].find((node) => node.textContent === label);
        await act(async () => item!.click());
      };
      await pick('125%');
      expect(engineState.setZoom).toHaveBeenCalledWith(1.25);
      await pick(t('ui.fit_width'));
      expect(engineState.setZoom).toHaveBeenCalledWith('fit');
      await pick(t('ui.zoom_in'));
      await pick(t('ui.zoom_out'));
      expect(engineState.zoomIn).toHaveBeenCalledOnce();
      expect(engineState.zoomOut).toHaveBeenCalledOnce();
    } finally {
      await cleanup();
    }
  },
);

it.each([true, false])(
  'opens Slide Size from the engine slide menu (tabbed %s)',
  async (tabbed) => {
    const rawPptx = readFileSync('src/modules/document/main/templates/welcome-pptx.base64', 'utf8');
    client.readOffice.mockResolvedValueOnce({
      revision: 'r-pptx',
      bytes: new Uint8Array(Buffer.from(rawPptx, 'base64')),
    });
    const pptx = await mountEditor(vi.fn(), vi.fn(), 'pptx', tabbed);
    try {
      const trigger = pptx.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Slides"]',
      )!;
      await act(async () => {
        trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      });
      const size = [
        ...document.querySelectorAll<HTMLElement>('[data-office-select-pop] [role=option]'),
      ].find((node) => node.textContent === t('document.office_slide_size'));
      expect(size?.querySelector('svg')).toBeTruthy();
      await act(async () => size!.click());
      const dialog = document.querySelector('[data-slot="dialog-content"]');
      expect(dialog).not.toBeNull();
      expect(dialog!.textContent).toContain(t('document.office_slide_size'));
    } finally {
      await pptx.cleanup();
    }
  },
);

it('reorders pptx slides on thumbnail pointer drag and ignores simple clicks', async () => {
  const deck = zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'ppt/presentation.xml': strToU8(
      `<p:presentation xmlns:p="${presentation}" xmlns:r="${rel}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst></p:presentation>`,
    ),
    'ppt/_rels/presentation.xml.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/><Relationship Id="rId3" Target="slides/slide3.xml"/></Relationships>`,
    ),
    'ppt/slides/slide1.xml': strToU8(`<p:sld xmlns:p="${presentation}"/>`),
    'ppt/slides/slide2.xml': strToU8(`<p:sld xmlns:p="${presentation}"/>`),
    'ppt/slides/slide3.xml': strToU8(`<p:sld xmlns:p="${presentation}"/>`),
  });
  client.readOffice.mockResolvedValueOnce({ revision: 'r-deck', bytes: deck });
  client.saveOffice.mockClear();
  engineState.page = { current: 1, count: 3 };
  const onEdit = vi.fn();
  const pptx = await mountEditor(vi.fn(), onEdit, 'pptx');
  try {
    const body = pptx.container.querySelector<HTMLElement>('.de-body')!;
    const thumbs = document.createElement('div');
    thumbs.className = 'de-thumbs';
    const list = document.createElement('div');
    for (let i = 0; i < 3; i++) {
      const thumb = document.createElement('div');
      thumb.className = 'de-thumb';
      thumb.style.top = `${10 + i * 100}px`;
      const num = document.createElement('span');
      num.className = 'de-thumb-n';
      num.textContent = String(i + 1);
      thumb.append(num);
      list.append(thumb);
    }
    thumbs.append(list);
    body.prepend(thumbs);
    vi.spyOn(thumbs, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 188, 500));
    const thumb1 = thumbs.querySelectorAll<HTMLElement>('.de-thumb')[0]!;

    await act(async () => {
      thumb1.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 30, bubbles: true }),
      );
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0, clientX: 60, clientY: 30 }));
    });
    expect(client.saveOffice).not.toHaveBeenCalled();

    await act(async () => {
      thumb1.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, clientX: 60, clientY: 30, bubbles: true }),
      );
      window.dispatchEvent(new MouseEvent('pointermove', { button: 0, clientX: 60, clientY: 310 }));
      expect(thumbs.querySelector('.de-thumb-drop-line')).not.toBeNull();
      window.dispatchEvent(new MouseEvent('pointerup', { button: 0, clientX: 60, clientY: 310 }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(thumbs.querySelector('.de-thumb-drop-line')).toBeNull();
    expect(client.saveOffice).toHaveBeenCalledOnce();
    const saved = client.saveOffice.mock.calls[0]![0] as { bytes: Uint8Array };
    const { parts } = openPackage(saved.bytes, 'pptx');
    const docXml = parse(parts, 'ppt/presentation.xml');
    expect(all(docXml, presentation, 'sldId').map((node) => node.getAttribute('id'))).toEqual([
      '257',
      '258',
      '256',
    ]);
    expect(onEdit).toHaveBeenCalledOnce();
    await act(async () => {
      engineState.props?.onLoad?.();
    });
  } finally {
    await pptx.cleanup();
  }
});

it('constrains context menu maxHeight and tracks overflow without reserving scrollbars', async () => {
  const { container, cleanup } = await mountEditor();
  try {
    const root = container.querySelector<HTMLElement>('.de-root')!;
    const host = root.parentElement!;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 400));

    const ctx = document.createElement('div');
    ctx.className = 'de-ctx';
    Object.defineProperty(ctx, 'scrollHeight', { configurable: true, value: 600 });
    Object.defineProperty(ctx, 'clientHeight', { configurable: true, value: 368 });
    vi.spyOn(ctx, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 20, 220, 368));

    await act(async () => {
      root.append(ctx);
      await Promise.resolve();
    });

    expect(ctx.style.maxHeight).toBe('368px');
    expect(ctx.dataset.ctxOverflow).toBe('true');

    Object.defineProperty(ctx, 'scrollHeight', { configurable: true, value: 200 });
    Object.defineProperty(ctx, 'clientHeight', { configurable: true, value: 200 });
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });

    expect(ctx.dataset.ctxOverflow).toBe('false');
  } finally {
    await cleanup();
  }
});

it('supports PPTX text box selection, edge drag exit, and right-click forwarding', async () => {
  const rawPptx = readFileSync('src/modules/document/main/templates/welcome-pptx.base64', 'utf8');
  client.readOffice.mockResolvedValueOnce({
    revision: 'r-pptx',
    bytes: new Uint8Array(Buffer.from(rawPptx, 'base64')),
  });
  const rafQueue: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    rafQueue.push(callback);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const pptx = await mountEditor(vi.fn(), vi.fn(), 'pptx');
  const flushRaf = () => {
    const callbacks = rafQueue.splice(0, rafQueue.length);
    for (const callback of callbacks) callback(0);
  };
  try {
    const body = pptx.container.querySelector<HTMLElement>('.de-body')!;
    const thumbs = document.createElement('div');
    thumbs.className = 'de-thumbs';
    const activeThumb = document.createElement('div');
    activeThumb.className = 'de-thumb';
    activeThumb.setAttribute('aria-current', 'true');
    thumbs.append(activeThumb);

    const scroll = document.createElement('div');
    scroll.className = 'de-scroll';
    const slideFrame = document.createElement('div');
    slideFrame.className = 'de-slide-frame de-slide-editable';
    slideFrame.dataset.slide = '1';
    vi.spyOn(slideFrame, 'getBoundingClientRect').mockReturnValue(new DOMRect(220, 80, 640, 360));

    const shape = document.createElement('div');
    shape.className = 'de-el';
    shape.dataset.top = '2';
    shape.dataset.sid = '2';
    const editing = document.createElement('div');
    editing.className = 'de-txt de-txt-edit';
    shape.append(editing);

    const sel = document.createElement('div');
    sel.className = 'de-shape-sel';
    vi.spyOn(sel, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 150, 200, 80));
    const handle = document.createElement('div');
    handle.className = 'de-handle de-h-se';
    sel.append(handle);

    slideFrame.append(shape, sel);
    scroll.append(slideFrame);
    body.append(thumbs, scroll);

    let escapeCount = 0;
    editing.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') escapeCount++;
    });

    await act(async () => {
      editing.dispatchEvent(
        new MouseEvent('mousemove', { clientX: 301, clientY: 190, bubbles: true }),
      );
    });
    expect(editing.dataset.edgeHover).toBe('true');

    await act(async () => {
      editing.dispatchEvent(
        new MouseEvent('mousemove', { clientX: 400, clientY: 190, bubbles: true }),
      );
    });
    expect(editing.dataset.edgeHover).toBeUndefined();

    await act(async () => {
      editing.dispatchEvent(
        new MouseEvent('mousedown', { button: 0, clientX: 301, clientY: 190, bubbles: true }),
      );
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 301, clientY: 190 }));
    });
    expect(escapeCount).toBe(1);
    flushRaf();
    expect(escapeCount).toBe(2);

    editing.remove();
    const idleText = document.createElement('div');
    idleText.className = 'de-txt';
    shape.append(idleText);
    const reAddedEdit = document.createElement('div');
    reAddedEdit.className = 'de-txt de-txt-edit';
    let firstClickEscapes = 0;
    reAddedEdit.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') firstClickEscapes++;
    });

    await act(async () => {
      idleText.dispatchEvent(
        new MouseEvent('mousedown', {
          button: 0,
          clientX: 400,
          clientY: 190,
          bubbles: true,
          detail: 1,
        }),
      );
      shape.append(reAddedEdit);
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 400, clientY: 190 }));
      flushRaf();
    });
    expect(firstClickEscapes).toBe(0);

    sel.remove();
    reAddedEdit.remove();
    const freshEdit = document.createElement('div');
    freshEdit.className = 'de-txt de-txt-edit';
    let freshEscapes = 0;
    freshEdit.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') freshEscapes++;
    });
    const otherShape = document.createElement('div');
    otherShape.className = 'de-el';
    otherShape.dataset.top = '3';
    otherShape.dataset.sid = '3';
    slideFrame.append(otherShape);

    await act(async () => {
      otherShape.dispatchEvent(
        new MouseEvent('mousedown', {
          button: 0,
          clientX: 400,
          clientY: 190,
          bubbles: true,
          detail: 1,
        }),
      );
      otherShape.append(freshEdit);
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 400, clientY: 190 }));
      flushRaf();
    });
    expect(freshEscapes).toBe(1);

    let ctxEscapes = 0;
    freshEdit.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') ctxEscapes++;
    });
    await act(async () => {
      freshEdit.dispatchEvent(
        new MouseEvent('contextmenu', {
          clientX: 400,
          clientY: 190,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(ctxEscapes).toBe(1);

    slideFrame.append(sel);
    const shapeCtx = vi.fn();
    otherShape.addEventListener('contextmenu', shapeCtx);
    await act(async () => {
      handle.dispatchEvent(
        new MouseEvent('contextmenu', {
          clientX: 500,
          clientY: 230,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(shapeCtx).toHaveBeenCalledOnce();

    const slideCtx = vi.fn();
    slideFrame.addEventListener('contextmenu', slideCtx);
    await act(async () => {
      scroll.dispatchEvent(
        new MouseEvent('contextmenu', {
          clientX: 100,
          clientY: 200,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(slideCtx).toHaveBeenCalled();

    const thumbCtx = vi.fn();
    activeThumb.addEventListener('contextmenu', thumbCtx);
    await act(async () => {
      thumbs.dispatchEvent(
        new MouseEvent('contextmenu', {
          clientX: 80,
          clientY: 450,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(thumbCtx).toHaveBeenCalledOnce();
  } finally {
    await pptx.cleanup();
  }
});

it('passes opaque active header and strong border tokens in dark mode', async () => {
  const rawXlsx = readFileSync('src/modules/document/main/templates/welcome-xlsx.base64', 'utf8');
  client.readOffice.mockResolvedValueOnce({
    revision: 'r-xlsx',
    bytes: new Uint8Array(Buffer.from(rawXlsx, 'base64')),
  });
  document.documentElement.classList.add('dark');
  const xlsx = await mountEditor(undefined, undefined, 'xlsx');
  try {
    const theme = engineState.props?.theme;
    expect(theme?.mode).toBe('dark');
    expect(theme?.light?.on).toBeTruthy();
    expect(theme?.dark?.on).toBeTruthy();
    expect(theme?.light?.on).not.toBe('var(--hover-strong)');
    expect(theme?.dark?.on).not.toBe('var(--hover-strong)');
    expect(theme?.tokens?.onInk).toBe('var(--accent-ink)');
    expect(theme?.tokens?.headBorder).toBe('var(--line-strong)');
    expect(theme?.tokens?.cornerBorder).toBe('var(--line-strong)');
  } finally {
    await xlsx.cleanup();
    document.documentElement.classList.remove('dark');
  }
});

it('keeps previous xlsx selection stats instead of flashing ellipsis placeholders', async () => {
  const rawXlsx = readFileSync('src/modules/document/main/templates/welcome-xlsx.base64', 'utf8');
  client.readOffice.mockResolvedValueOnce({
    revision: 'r-xlsx',
    bytes: new Uint8Array(Buffer.from(rawXlsx, 'base64')),
  });
  const xlsx = await mountEditor(undefined, undefined, 'xlsx');
  try {
    const body = xlsx.container.querySelector<HTMLElement>('.de-body')!;
    const stats = document.createElement('div');
    stats.className = 'de-tab-stats';
    const values: Text[] = [];
    for (const label of ['求和', '计数', '平均值']) {
      const span = document.createElement('span');
      const value = document.createTextNode('…');
      values.push(value);
      span.append(label, ': ', value);
      stats.append(span);
    }

    await act(async () => {
      body.append(stats);
      await Promise.resolve();
    });
    expect(stats.dataset.statsPending).toBe('true');

    await act(async () => {
      values[0]!.nodeValue = '0';
      values[1]!.nodeValue = '1';
      values[2]!.nodeValue = '—';
      await Promise.resolve();
    });
    expect(stats.dataset.statsPending).toBeUndefined();
    expect(values.map((node) => node.nodeValue)).toEqual(['0', '1', '—']);

    await act(async () => {
      for (const node of values) node.nodeValue = '…';
      await Promise.resolve();
    });
    expect(stats.dataset.statsPending).toBeUndefined();
    expect(values.map((node) => node.nodeValue)).toEqual(['0', '1', '—']);

    await act(async () => {
      values[0]!.nodeValue = '42';
      values[1]!.nodeValue = '2';
      values[2]!.nodeValue = '21';
      await Promise.resolve();
    });
    expect(values.map((node) => node.nodeValue)).toEqual(['42', '2', '21']);
  } finally {
    await xlsx.cleanup();
  }
});
