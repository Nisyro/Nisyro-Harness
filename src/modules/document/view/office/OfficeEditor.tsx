import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand';
import {
  DocViewer,
  useViewerState,
  type DocumentClient,
  type FormatCommand,
  type PresentationMeta,
  type Theme,
  type ThemeTokens,
} from '@p10node/office-engine';
import { zhCn } from '@p10node/office-engine/locales/zh-cn';
import '@p10node/office-engine/styles.css';
import {
  ArrowPathIcon,
  CheckIcon,
  ChatBubbleLeftEllipsisIcon,
  PresentationChartBarIcon,
} from '@heroicons/react/24/outline';
import { getLocale, t } from '../../../../core/protocol/i18n';
import { errorMessage } from '../../../../core/protocol/contract';
import { Button } from '../../../../ui/Button';
import { cn } from '../../../../ui/cn';
import { ColorPickerDialog, normalizeHex, rgbToHex } from '../../../../ui/ColorPicker';
import {
  DocumentToolbarButton as Tool,
  DocumentToolbarDivider,
  DocumentZoomControls,
} from '../../../../ui/DocumentToolbar';
import type { OfficeDocumentFormat } from '../../contract';
import { OfficePreview } from '../viewers/OfficePreview';
import { wheelZoomFactor } from '../viewers/use-pinch-zoom';
import { ReloadDraftButton } from '../tab/ReloadDraftButton';
import { OfficeSlideContext, OfficeZoomMenu, officeComponents } from './OfficeEngineUi';
import { OfficePresenter } from './OfficePresenter';
import { OfficeSelectionToolbar } from './OfficeSelectionToolbar';
import { officeDrafts } from './registry';
import { OfficeDraft } from './draft';
import { applySlideSize, readSlideSize, type SlideSizeInfo } from './slide-size';
import { reorderSlides } from './slide-order';
import { SlideSizeDialog } from './SlideSizeDialog';

const officeTokens: ThemeTokens = {
  bg: 'transparent',
  chrome: 'var(--surface)',
  ebar: 'transparent',
  border: 'var(--line)',
  tbSep: 'var(--line-strong)',
  sep: 'var(--line)',
  text: 'var(--ink)',
  muted: 'var(--ink-2)',
  ink: 'var(--ink-2)',
  inkStrong: 'var(--ink)',
  accent: 'var(--accent-fill)',
  accentSoft: 'var(--accent-tint)',
  onInk: 'var(--accent-ink)',
  onInkStrong: 'var(--ink)',
  hover: 'var(--hover)',
  hoverSolid: 'var(--hover-strong)',
  pop: 'var(--surface)',
  popShadow: 'var(--shadow-overlay)',
  inputBg: 'var(--surface)',
  head: 'var(--inset)',
  headInk: 'var(--ink-2)',
  headBorder: 'var(--line-strong)',
  cornerBorder: 'var(--line-strong)',
  tabHover: 'var(--hover)',
  tabOn: 'var(--surface)',
  tabInk: 'var(--accent-ink)',
  disabled: 'var(--ink-3)',
  danger: 'var(--danger)',
  ok: 'var(--success)',
  backdrop: 'var(--scrim)',
  font: 'var(--font-sans)',
  fontMono: 'var(--font-mono)',
  shadow: 'var(--shadow-document-page)',
};

const officeLightTokens: ThemeTokens = {
  on: 'color-mix(in srgb, var(--accent-fill) 14%, var(--inset))',
};

const officeDarkTokens: ThemeTokens = {
  on: 'color-mix(in srgb, var(--accent-fill) 28%, var(--surface))',
};

const fontSizeSteps = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];

function stepFontSize(current: number | undefined, direction: 1 | -1) {
  const base = current && Number.isFinite(current) ? current : 11;
  if (direction > 0) {
    const next = fontSizeSteps.find((step) => step > base + 0.01);
    return Math.min(400, next ?? base + 2);
  }
  const previous = fontSizeSteps.findLast((step) => step < base - 0.01);
  return Math.max(1, previous ?? base - 1);
}

const excludedSelection =
  '.de-ebar-host, .de-fx, .de-ctx, .de-dialog-back, .de-outline, .de-thumbs, .de-tab-bar, .de-cm-panel';

const blockingOverlay =
  '.de-ctx, .de-dd-pop, .de-tb-pop, .de-size-pop, .de-dialog-back, .de-filtercard, .de-listcard, .de-find';

const externalOverlay = '[data-office-select-pop], [data-slot="dialog-content"]';

const selectionToolbarZone = '[data-office-selection-toolbar], [data-radix-popper-content-wrapper]';
const sheetTabScroll = { block: 'nearest', inline: 'center', container: 'nearest' } as const;

const clampedPopup =
  '.de-tb-pop, .de-dd-pop, .de-size-pop, .de-ctx, .de-filtercard, .de-listcard, .de-linkcard, .de-fassist-at';

const thumbDragThreshold = 5;
const thumbAutoScrollEdge = 36;

function measureThumbLayout(thumbs: HTMLElement, active: HTMLElement, fromIndex: number) {
  const items = Array.from(thumbs.querySelectorAll<HTMLElement>('.de-thumb'));
  let stride = 0;
  for (let i = 1; i < items.length; i++) {
    const prevTop = parseFloat(items[i - 1]!.style.top);
    const nextTop = parseFloat(items[i]!.style.top);
    const prevIdx = Number(items[i - 1]!.querySelector('.de-thumb-n')?.textContent?.trim()) - 1;
    const nextIdx = Number(items[i]!.querySelector('.de-thumb-n')?.textContent?.trim()) - 1;
    if (
      Number.isFinite(prevTop) &&
      Number.isFinite(nextTop) &&
      Number.isInteger(prevIdx) &&
      Number.isInteger(nextIdx) &&
      nextIdx > prevIdx
    ) {
      stride = (nextTop - prevTop) / (nextIdx - prevIdx);
      break;
    }
  }
  if (!(stride > 0)) {
    const height = active.getBoundingClientRect().height;
    stride = height > 0 ? height + 14 : 94;
  }
  const activeTop = parseFloat(active.style.top);
  const topOffset = Number.isFinite(activeTop) ? activeTop - fromIndex * stride : 10;
  return { stride, topOffset };
}

type OfficeSelection = { text: string; rect: DOMRect; boundary: HTMLElement };

function cssColorToHex(value: string | undefined): string | null {
  if (!value) return null;
  const direct = normalizeHex(value);
  if (direct) return direct;
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(value.trim());
  if (!match) return null;
  return rgbToHex({
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
  });
}

function clampPopups(root: HTMLElement) {
  const rootRect = root.getBoundingClientRect();
  if (rootRect.width <= 0 || rootRect.height <= 0) return;
  const ebar = root.querySelector<HTMLElement>('.de-ebar-host');
  const ebarRect = ebar?.getBoundingClientRect();
  const hasBar = Boolean(ebarRect && ebarRect.width > 0);
  const fallbackInset = Math.min(24, Math.max(12, Math.round(rootRect.width * 0.04)));
  const barLeft = hasBar ? ebarRect!.left : rootRect.left + fallbackInset;
  const barRight = hasBar ? ebarRect!.right : rootRect.right - fallbackInset;
  const viewRight =
    window.innerWidth > 0 ? Math.min(rootRect.right, window.innerWidth) : rootRect.right;
  const viewBottom =
    window.innerHeight > 0 ? Math.min(rootRect.bottom, window.innerHeight) : rootRect.bottom;
  const viewLeft = Math.max(rootRect.left, 0);
  const viewTop = Math.max(rootRect.top, 0);
  for (const popup of root.querySelectorAll<HTMLElement>(clampedPopup)) {
    popup.style.removeProperty('--office-pop-x');
    popup.style.removeProperty('--office-pop-y');
    const isToolbarPopup = popup.matches('.de-tb-pop, .de-dd-pop, .de-size-pop');
    const isContextMenu = popup.matches('.de-ctx');
    const minLeft = isToolbarPopup ? barLeft : isContextMenu ? viewLeft + 16 : rootRect.left + 12;
    const maxRight = isToolbarPopup
      ? barRight
      : isContextMenu
        ? viewRight - 16
        : rootRect.right - 12;
    const minTop = isContextMenu ? viewTop + 16 : rootRect.top + 12;
    const maxBottom = isContextMenu ? viewBottom - 16 : rootRect.bottom - 12;
    if (isContextMenu) {
      const availableHeight = Math.max(160, Math.floor(maxBottom - minTop));
      popup.style.maxHeight = `${availableHeight}px`;
    }
    const rect = popup.getBoundingClientRect();
    if (isContextMenu) {
      popup.dataset.ctxOverflow = popup.scrollHeight > popup.clientHeight + 1 ? 'true' : 'false';
    }
    if (rect.width <= 0 || rect.height <= 0) continue;
    let dx = 0;
    if (rect.right > maxRight) dx = maxRight - rect.right;
    if (rect.left + dx < minLeft) dx = minLeft - rect.left;
    let dy = 0;
    if (rect.bottom > maxBottom) dy = Math.max(minTop - rect.top, maxBottom - rect.bottom);
    if (rect.top + dy < minTop) dy = minTop - rect.top;
    if (Math.round(dx) !== 0) popup.style.setProperty('--office-pop-x', `${Math.round(dx)}px`);
    if (Math.round(dy) !== 0) popup.style.setProperty('--office-pop-y', `${Math.round(dy)}px`);
  }
}

function exitPptxTextEdit(scope: ParentNode): boolean {
  const editing = scope.querySelector<HTMLElement>('.de-txt-edit');
  if (!editing) return false;
  editing.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  return true;
}

function isOnSelectionEdge(rect: DOMRect, clientX: number, clientY: number): boolean {
  const marginX = Math.min(8, Math.max(3, Math.floor(rect.width * 0.22)));
  const marginY = Math.min(8, Math.max(3, Math.floor(rect.height * 0.22)));
  if (
    clientX < rect.left - marginX ||
    clientX > rect.right + marginX ||
    clientY < rect.top - marginY ||
    clientY > rect.bottom + marginY
  ) {
    return false;
  }
  return (
    clientX <= rect.left + marginX ||
    clientX >= rect.right - marginX ||
    clientY <= rect.top + marginY ||
    clientY >= rect.bottom - marginY
  );
}

function findSelectedTop(slideFrame: HTMLElement, selectedTop: string | null): HTMLElement | null {
  if (selectedTop) {
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(selectedTop)
        : selectedTop.replaceAll('"', '\\"');
    const direct = slideFrame.querySelector<HTMLElement>(`[data-top="${escaped}"]`);
    if (direct) return direct;
  }
  const candidates = Array.from(slideFrame.querySelectorAll<HTMLElement>('[data-top]'));
  if (!candidates.length) return null;
  const sel = slideFrame.querySelector<HTMLElement>('.de-shape-sel');
  if (!sel) return candidates[0] ?? null;
  const selRect = sel.getBoundingClientRect();
  let best = candidates[0] ?? null;
  let bestDist = Infinity;
  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect();
    const dist =
      Math.abs(rect.left - selRect.left) +
      Math.abs(rect.top - selRect.top) +
      Math.abs(rect.right - selRect.right) +
      Math.abs(rect.bottom - selRect.bottom);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

function nearestSlideFrame(
  scroll: HTMLElement,
  clientY: number,
  currentPage: number | undefined,
): HTMLElement | null {
  const frames = Array.from(scroll.querySelectorAll<HTMLElement>('.de-slide-frame'));
  if (!frames.length) return null;
  let best: HTMLElement | null = null;
  let bestDist = Infinity;
  for (const frame of frames) {
    const rect = frame.getBoundingClientRect();
    const dist =
      clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    const centerDist = Math.abs((rect.top + rect.bottom) / 2 - clientY);
    const score = dist === 0 ? centerDist * 0.001 : dist;
    if (score < bestDist) {
      bestDist = score;
      best = frame;
    }
  }
  if (best) return best;
  if (currentPage !== undefined) {
    const current = scroll.querySelector<HTMLElement>(
      `.de-slide-frame[data-slide="${currentPage}"]`,
    );
    if (current) return current;
  }
  return frames[0] ?? null;
}

function syncXlsxStats(stats: HTMLElement, cache: Map<string, string>) {
  const entries: { last: ChildNode; label: string; value: string; pending: boolean }[] = [];
  for (const child of Array.from(stats.children)) {
    if (child.tagName !== 'SPAN') continue;
    const last = child.lastChild;
    if (!last || last.nodeType !== Node.TEXT_NODE) continue;
    const value = last.nodeValue ?? '';
    const full = child.textContent ?? '';
    const colon = full.indexOf(':');
    if (colon < 0) continue;
    const label = full.slice(0, colon + 1);
    const pending = child.childNodes.length === 1 ? value.trimEnd().endsWith('…') : value === '…';
    entries.push({ last, label, value, pending });
  }
  if (!entries.length) return;
  if (entries.every((entry) => entry.pending)) {
    if (cache.size === 0) {
      stats.dataset.statsPending = 'true';
      return;
    }
    delete stats.dataset.statsPending;
    for (const entry of entries) {
      const previous = cache.get(entry.label);
      if (previous !== undefined) entry.last.nodeValue = previous;
    }
    return;
  }
  delete stats.dataset.statsPending;
  for (const entry of entries) {
    if (!entry.pending) cache.set(entry.label, entry.value);
  }
}

function subscribeDark(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function isDark() {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

function readSelection(host: HTMLElement): OfficeSelection | null {
  if (host.querySelector(blockingOverlay) || document.querySelector(externalOverlay)) return null;
  const body = host.querySelector('.de-body');
  if (!body) return null;
  const active = document.activeElement;
  if (
    active instanceof HTMLTextAreaElement &&
    active.classList.contains('de-cell-edit') &&
    body.contains(active) &&
    active.selectionStart < active.selectionEnd
  ) {
    const text = active.value.slice(active.selectionStart, active.selectionEnd).trim();
    const rect = active.getBoundingClientRect();
    return text && rect.width > 0 && rect.height > 0 ? { text, rect, boundary: host } : null;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const parent =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  if (!parent || !body.contains(parent) || parent.closest(excludedSelection)) return null;
  const text = selection.toString().trim();
  const rect = range.getBoundingClientRect();
  return text && rect.width > 0 && rect.height > 0 ? { text, rect, boundary: host } : null;
}

export default function OfficeEditor({
  id,
  format,
  url,
  tabbed = false,
  share,
  toolbar,
  onQuote,
  onEdit,
}: {
  id: string;
  format: OfficeDocumentFormat;
  url: string;
  tabbed?: boolean;
  share?: ReactNode;
  toolbar: (controls?: ReactNode) => ReactNode;
  onQuote?: (location: string, text: string) => void;
  onEdit: () => void;
}) {
  const [draft] = useState(() => officeDrafts.get(id) ?? new OfficeDraft(id, format));
  const [attachDraft] = useState(() => draft.attach);
  const state = useStore(draft.store);
  const ctl = draft.controller;
  const view = useViewerState(ctl);
  const dark = useSyncExternalStore(subscribeDark, isDark, () => false);
  const selectingRef = useRef(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const onEditRef = useRef(onEdit);
  const clientRef = useRef<DocumentClient | null>(null);
  const pendingSlideRef = useRef<number | null>(null);
  const pendingSubRef = useRef<(() => void) | null>(null);
  const [selection, setSelection] = useState<OfficeSelection | null>(null);
  const [colorPickerInitial, setColorPickerInitial] = useState<string | null>(null);
  const [slideSize, setSlideSize] = useState<SlideSizeInfo | null>(null);
  const [editBar, setEditBar] = useState<HTMLElement | null>(null);
  const [presentation, setPresentation] = useState<{
    client: DocumentClient;
    meta: PresentationMeta;
    start: number;
  } | null>(null);
  const [closePresentation] = useState(() => () => setPresentation(null));
  const officeTheme: Theme = {
    mode: dark ? 'dark' : 'light',
    tokens: officeTokens,
    light: officeLightTokens,
    dark: officeDarkTokens,
  };
  const query = useQuery({
    queryKey: ['office', id, url],
    queryFn: draft.refresh,
    networkMode: 'always',
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: 2,
    retryDelay: 400,
  });
  const error = state.error ?? (query.error ? errorMessage(query.error) : undefined);
  const status = state.saving
    ? t('chat.saving')
    : state.dirty
      ? t('document.office_dirty')
      : t('document.office_saved');
  const locationOf = (root: HTMLElement | null) =>
    [
      view.outline?.items.find((item) => item.current)?.title,
      root?.querySelector('.de-fx-ref')?.textContent ?? view.status,
    ]
      .filter(Boolean)
      .join(' · ');
  const quote = (node: HTMLElement) => {
    const root = node.closest<HTMLElement>('[data-office-editor]');
    const current = root ? readSelection(root) : null;
    const cell = root?.querySelector<HTMLInputElement | HTMLTextAreaElement>('.de-fx-input');
    const location = locationOf(root);
    const fallback =
      cell?.value || root?.querySelector('.de-slide-editable')?.textContent || location;
    void draft.save().then((saved) => {
      if (saved) onQuote?.(location, current?.text || fallback);
    });
  };
  const openSlideSize = () => {
    const bytes = draft.currentBytes();
    if (!bytes) return;
    try {
      setSlideSize(readSlideSize(bytes));
    } catch (cause) {
      draft.fail(cause);
    }
  };
  const applyFormat = (cmd: FormatCommand) => {
    ctl.format(cmd);
    draft.schedule();
  };
  const startPresent = (fromStart: boolean) => {
    const client = clientRef.current;
    const meta = client?.info.pptx;
    if (!client || !meta) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const current = ctl.snapshot().page?.current ?? 1;
    setPresentation({
      client,
      meta,
      start: fromStart ? 0 : Math.max(0, current - 1),
    });
  };
  const [attachSelection] = useState(() => (node: HTMLDivElement | null) => {
    hostRef.current = node;
    if (!node) return;
    const update = () => {
      if (!selectingRef.current) setSelection(readSelection(node));
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(selectionToolbarZone)) return;
      if (event.button !== 0) {
        selectingRef.current = false;
        setSelection(null);
        return;
      }
      if (
        !(target instanceof Node) ||
        !node.contains(target) ||
        (target instanceof Element && target.closest(excludedSelection))
      ) {
        selectingRef.current = false;
        setSelection(null);
        return;
      }
      selectingRef.current = true;
      setSelection(null);
    };
    const onContextMenu = () => {
      selectingRef.current = false;
      setSelection(null);
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (node.contains(target)) return;
      if (target instanceof Element && target.closest(selectionToolbarZone)) return;
      setSelection(null);
    };
    const onPointerEnd = () => {
      if (!selectingRef.current) return;
      selectingRef.current = false;
      update();
    };
    const onScroll = () => setSelection(null);
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const zoom = ctl.snapshot().zoom;
      if (!zoom) return;
      event.preventDefault();
      event.stopPropagation();
      const next = Math.min(3, Math.max(0.25, zoom.effective * wheelZoomFactor(event)));
      ctl.setZoom(Math.round(next * 100) / 100);
    };
    const onColorAddClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('.de-tb-add')) return;
      const wrap = target.closest('.de-tb-color');
      const nativeInput = wrap?.querySelector<HTMLInputElement>('input.de-tb-native');
      if (!nativeInput) return;
      event.preventDefault();
      event.stopPropagation();
      const initial =
        cssColorToHex(wrap?.querySelector<HTMLElement>('.de-tb-grid button.on')?.title) ??
        cssColorToHex(wrap?.querySelector<HTMLElement>('.de-tb-swatch')?.style.backgroundColor) ??
        cssColorToHex(nativeInput.value) ??
        '#1e6ef4';
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      colorInputRef.current = nativeInput;
      setColorPickerInitial(initial);
    };
    let abortThumbDrag: (() => void) | null = null;
    let clickGuardTimer = 0;
    const onThumbPointerDown = (event: PointerEvent) => {
      if (format !== 'pptx' || event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const thumb = target.closest<HTMLElement>('.de-thumbs .de-thumb');
      const thumbs = thumb?.closest<HTMLElement>('.de-thumbs');
      if (!thumb || !thumbs) return;
      const { saving, incoming } = draft.store.getState();
      if (saving || incoming) return;
      const fromIndex = Number(thumb.querySelector('.de-thumb-n')?.textContent?.trim()) - 1;
      const count = ctl.snapshot().page?.count ?? thumbs.querySelectorAll('.de-thumb').length;
      if (!Number.isInteger(fromIndex) || fromIndex < 0 || count <= 1) return;
      abortThumbDrag?.();
      const { stride, topOffset } = measureThumbLayout(thumbs, thumb, fromIndex);
      const startX = event.clientX;
      const startY = event.clientY;
      let dragging = false;
      let slot = fromIndex;
      let lastClientY = event.clientY;
      let scrollRaf = 0;
      let dropLine: HTMLDivElement | null = null;
      const updateSlot = (clientY: number) => {
        const thumbsRect = thumbs.getBoundingClientRect();
        const contentY = clientY - thumbsRect.top + thumbs.scrollTop;
        slot = Math.max(0, Math.min(count, Math.round((contentY - topOffset) / stride)));
        if (!dropLine) return;
        dropLine.style.top = `${Math.max(4, topOffset + slot * stride - 7)}px`;
        dropLine.hidden = slot === fromIndex || slot === fromIndex + 1;
      };
      const tickScroll = () => {
        scrollRaf = 0;
        if (!dragging) return;
        const rect = thumbs.getBoundingClientRect();
        let delta = 0;
        if (lastClientY < rect.top + thumbAutoScrollEdge) {
          delta = -Math.ceil(
            ((rect.top + thumbAutoScrollEdge - lastClientY) / thumbAutoScrollEdge) * 10,
          );
        } else if (lastClientY > rect.bottom - thumbAutoScrollEdge) {
          delta = Math.ceil(
            ((lastClientY - (rect.bottom - thumbAutoScrollEdge)) / thumbAutoScrollEdge) * 10,
          );
        }
        if (delta !== 0) {
          const prev = thumbs.scrollTop;
          thumbs.scrollTop += delta;
          if (thumbs.scrollTop !== prev) updateSlot(lastClientY);
          scrollRaf = requestAnimationFrame(tickScroll);
        }
      };
      const cleanupDrag = () => {
        if (scrollRaf) cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
        dropLine?.remove();
        dropLine = null;
        delete thumb.dataset.thumbDragging;
        delete document.documentElement.dataset.officeThumbDragging;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        window.removeEventListener('keydown', onKeyDown, true);
        abortThumbDrag = null;
      };
      const suppressClick = (clickEvent: MouseEvent) => {
        clickEvent.preventDefault();
        clickEvent.stopPropagation();
      };
      const onMove = (moveEvent: PointerEvent) => {
        lastClientY = moveEvent.clientY;
        if (!dragging) {
          if (
            Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < thumbDragThreshold
          ) {
            return;
          }
          dragging = true;
          document.documentElement.dataset.officeThumbDragging = '';
          thumb.dataset.thumbDragging = 'true';
          dropLine = document.createElement('div');
          dropLine.className = 'de-thumb-drop-line';
          thumbs.append(dropLine);
        }
        moveEvent.preventDefault();
        updateSlot(moveEvent.clientY);
        if (!scrollRaf) scrollRaf = requestAnimationFrame(tickScroll);
      };
      const onCancel = () => cleanupDrag();
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          cleanupDrag();
        }
      };
      const onUp = () => {
        const wasDragging = dragging;
        const targetSlot = slot;
        cleanupDrag();
        if (!wasDragging) return;
        node.addEventListener('click', suppressClick, { capture: true, once: true });
        clearTimeout(clickGuardTimer);
        clickGuardTimer = window.setTimeout(() => {
          node.removeEventListener('click', suppressClick, true);
        }, 0);
        const toIndex =
          targetSlot === fromIndex || targetSlot === fromIndex + 1
            ? fromIndex
            : targetSlot < fromIndex
              ? targetSlot
              : targetSlot - 1;
        if (toIndex === fromIndex) return;
        pendingSlideRef.current = toIndex + 1;
        void draft
          .transform((bytes) => reorderSlides(bytes, fromIndex, toIndex))
          .then((ok) => {
            if (!ok) {
              pendingSlideRef.current = null;
              return;
            }
            onEditRef.current();
          });
      };
      abortThumbDrag = cleanupDrag;
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('keydown', onKeyDown, true);
    };
    let selectedShape: { slide: string; top: string } | null = null;
    let selectOnlyRaf = 0;
    let pendingSelectUp: ((upEvent: MouseEvent) => void) | null = null;
    let forwardingContextMenu = false;
    const clearPendingSelect = () => {
      if (selectOnlyRaf) cancelAnimationFrame(selectOnlyRaf);
      selectOnlyRaf = 0;
      if (pendingSelectUp) {
        window.removeEventListener('mouseup', pendingSelectUp, true);
        pendingSelectUp = null;
      }
    };
    const onSlideMouseMove = (event: MouseEvent) => {
      if (format !== 'pptx') return;
      const editing = node.querySelector<HTMLElement>('.de-txt-edit');
      if (!editing) return;
      const slideFrame = editing.closest<HTMLElement>('.de-slide-frame');
      const sel = slideFrame?.querySelector<HTMLElement>('.de-shape-sel');
      const onHandle =
        event.target instanceof Element && Boolean(event.target.closest('.de-handle'));
      if (
        sel &&
        !onHandle &&
        isOnSelectionEdge(sel.getBoundingClientRect(), event.clientX, event.clientY)
      ) {
        editing.dataset.edgeHover = 'true';
      } else {
        delete editing.dataset.edgeHover;
      }
    };
    const onSlideMouseDown = (event: MouseEvent) => {
      if (format !== 'pptx' || event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      clearPendingSelect();
      const slideFrame = target.closest<HTMLElement>('.de-slide-frame');
      if (!slideFrame) {
        if (target.closest('.de-scroll')) selectedShape = null;
        return;
      }
      if (target.closest('.de-handle')) return;
      const editing = slideFrame.querySelector<HTMLElement>('.de-txt-edit');
      if (editing) {
        const sel = slideFrame.querySelector<HTMLElement>('.de-shape-sel');
        if (sel && isOnSelectionEdge(sel.getBoundingClientRect(), event.clientX, event.clientY)) {
          exitPptxTextEdit(slideFrame);
          const topEl = target.closest<HTMLElement>('[data-top]');
          if (topEl?.dataset.top) {
            selectedShape = { slide: slideFrame.dataset.slide ?? '', top: topEl.dataset.top };
          }
          const startX = event.clientX;
          const startY = event.clientY;
          pendingSelectUp = (upEvent: MouseEvent) => {
            pendingSelectUp = null;
            if (Math.abs(upEvent.clientX - startX) + Math.abs(upEvent.clientY - startY) <= 3) {
              selectOnlyRaf = requestAnimationFrame(() => {
                selectOnlyRaf = 0;
                exitPptxTextEdit(slideFrame);
              });
            }
          };
          window.addEventListener('mouseup', pendingSelectUp, { capture: true, once: true });
        }
        return;
      }
      const topEl = target.closest<HTMLElement>('[data-top]');
      if (!topEl) {
        selectedShape = null;
        return;
      }
      const slideKey = slideFrame.dataset.slide ?? '';
      const topKey = topEl.dataset.top ?? '';
      const alreadySelected = Boolean(
        selectedShape &&
        selectedShape.slide === slideKey &&
        selectedShape.top === topKey &&
        slideFrame.querySelector('.de-shape-sel'),
      );
      selectedShape = { slide: slideKey, top: topKey };
      if (target.closest('[data-sid]') && !alreadySelected && event.detail < 2) {
        const startX = event.clientX;
        const startY = event.clientY;
        pendingSelectUp = (upEvent: MouseEvent) => {
          pendingSelectUp = null;
          if (Math.abs(upEvent.clientX - startX) + Math.abs(upEvent.clientY - startY) <= 3) {
            selectOnlyRaf = requestAnimationFrame(() => {
              selectOnlyRaf = 0;
              exitPptxTextEdit(slideFrame);
            });
          }
        };
        window.addEventListener('mouseup', pendingSelectUp, { capture: true, once: true });
      }
    };
    const onPptxContextMenu = (event: MouseEvent) => {
      if (format !== 'pptx' || forwardingContextMenu) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('.de-ebar-host, .de-ctx, .de-dialog-back, .de-cm-panel, .de-find')) return;
      const editing = target.closest<HTMLElement>('.de-txt-edit');
      const editingFrame = editing?.closest<HTMLElement>('.de-slide-frame');
      if (editing && editingFrame) {
        clearPendingSelect();
        const topEl = editing.closest<HTMLElement>('[data-top]');
        if (topEl?.dataset.top) {
          selectedShape = { slide: editingFrame.dataset.slide ?? '', top: topEl.dataset.top };
        }
        exitPptxTextEdit(editingFrame);
        return;
      }
      const sel = target.closest<HTMLElement>('.de-shape-sel');
      const selFrame = sel?.closest<HTMLElement>('.de-slide-frame');
      if (sel && selFrame) {
        const preferredTop =
          selectedShape?.slide === (selFrame.dataset.slide ?? '') ? selectedShape.top : null;
        const topEl = findSelectedTop(selFrame, preferredTop);
        if (topEl) {
          event.preventDefault();
          event.stopPropagation();
          forwardingContextMenu = true;
          try {
            topEl.dispatchEvent(
              new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: event.clientX,
                clientY: event.clientY,
                button: 2,
              }),
            );
          } finally {
            forwardingContextMenu = false;
          }
        }
        return;
      }
      const scroll = target.closest<HTMLElement>('.de-scroll');
      if (scroll && !target.closest('.de-slide-frame')) {
        const slideFrame = nearestSlideFrame(scroll, event.clientY, ctl.snapshot().page?.current);
        if (slideFrame) {
          event.preventDefault();
          event.stopPropagation();
          forwardingContextMenu = true;
          try {
            slideFrame.dispatchEvent(
              new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: event.clientX,
                clientY: event.clientY,
                button: 2,
              }),
            );
          } finally {
            forwardingContextMenu = false;
          }
        }
        return;
      }
      const thumbs = target.closest<HTMLElement>('.de-thumbs');
      if (thumbs && !target.closest('.de-thumb')) {
        const thumb =
          thumbs.querySelector<HTMLElement>('.de-thumb[aria-current="true"]') ??
          thumbs.querySelector<HTMLElement>('.de-thumb:last-of-type');
        if (thumb) {
          event.preventDefault();
          event.stopPropagation();
          forwardingContextMenu = true;
          try {
            thumb.dispatchEvent(
              new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: event.clientX,
                clientY: event.clientY,
                button: 2,
              }),
            );
          } finally {
            forwardingContextMenu = false;
          }
        }
        return;
      }
      const slideFrame = target.closest<HTMLElement>('.de-slide-frame');
      const topEl = target.closest<HTMLElement>('[data-top]');
      if (slideFrame && topEl?.dataset.top) {
        selectedShape = { slide: slideFrame.dataset.slide ?? '', top: topEl.dataset.top };
      }
    };
    let clampFrame = 0;
    const scheduleClamp = () => {
      clampPopups(node);
      cancelAnimationFrame(clampFrame);
      clampFrame = requestAnimationFrame(() => clampPopups(node));
    };
    const onResize = () => clampPopups(node);
    let statsEl: HTMLElement | null = null;
    const statsCache = new Map<string, string>();
    const statsObserver = new MutationObserver(() => {
      if (!statsEl) return;
      syncXlsxStats(statsEl, statsCache);
      statsObserver.takeRecords();
    });
    const attachStats = () => {
      if (format !== 'xlsx') return;
      const next = node.querySelector<HTMLElement>('.de-tab-stats');
      if (next === statsEl) return;
      statsObserver.disconnect();
      statsEl = next;
      if (!statsEl) return;
      syncXlsxStats(statsEl, statsCache);
      statsObserver.takeRecords();
      statsObserver.observe(statsEl, { childList: true, characterData: true, subtree: true });
    };
    let bar = node.querySelector<HTMLElement>('.de-ebar-host');
    setEditBar(bar);
    attachStats();
    const observer = new MutationObserver(() => {
      if (!bar || !node.contains(bar)) {
        bar = node.querySelector<HTMLElement>('.de-ebar-host');
        setEditBar(bar);
      }
      attachStats();
      scheduleClamp();
    });
    observer.observe(node, { childList: true, subtree: true });
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(node);
    node.addEventListener('click', onColorAddClick, true);
    node.addEventListener('pointerdown', onThumbPointerDown, true);
    node.addEventListener('mousemove', onSlideMouseMove, { passive: true });
    node.addEventListener('mousedown', onSlideMouseDown, true);
    node.addEventListener('contextmenu', onPptxContextMenu, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('focusin', onFocusIn);
    node.addEventListener('scroll', onScroll, true);
    node.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    document.addEventListener('selectionchange', update);
    document.addEventListener('pointerup', onPointerEnd);
    document.addEventListener('pointercancel', onPointerEnd);
    return () => {
      clearPendingSelect();
      abortThumbDrag?.();
      clearTimeout(clickGuardTimer);
      pendingSubRef.current?.();
      pendingSubRef.current = null;
      cancelAnimationFrame(clampFrame);
      statsObserver.disconnect();
      observer.disconnect();
      resizeObserver.disconnect();
      node.removeEventListener('click', onColorAddClick, true);
      node.removeEventListener('pointerdown', onThumbPointerDown, true);
      node.removeEventListener('mousemove', onSlideMouseMove);
      node.removeEventListener('mousedown', onSlideMouseDown, true);
      node.removeEventListener('contextmenu', onPptxContextMenu, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('focusin', onFocusIn);
      node.removeEventListener('scroll', onScroll, true);
      node.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('pointerup', onPointerEnd);
      document.removeEventListener('pointercancel', onPointerEnd);
    };
  });
  if (!state.source && error)
    return (
      <>
        <div role="alert" className="px-app text-ui-caption text-ink-2">
          {error}
        </div>
        <OfficePreview url={url} toolbar={toolbar}>
          <p>{error}</p>
        </OfficePreview>
      </>
    );
  return (
    <div
      ref={attachDraft}
      data-office-editor={format}
      className={cn('@container flex min-h-0 min-w-0 flex-1 flex-col', tabbed && 'pt-1')}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          event.stopPropagation();
          void draft.save();
          return;
        }
        if (
          format === 'pptx' &&
          event.key === 'F5' &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const target = event.target instanceof HTMLElement ? event.target : null;
          if (!target?.closest('input, textarea, select, [contenteditable="true"]')) {
            event.preventDefault();
            event.stopPropagation();
            startPresent(event.shiftKey);
          }
        }
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest('[role="dialog"], [role="alertdialog"]')) return;
        const mod = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (event.defaultPrevented) {
          if (mod && (key === 'f' || key === 'h')) event.stopPropagation();
          return;
        }
        const inField =
          Boolean(target?.closest('input, textarea, select')) &&
          !target?.classList.contains('de-cell-edit');
        if (mod && !event.altKey && (key === 'f' || key === 'h')) {
          event.stopPropagation();
          if (!target?.closest('.de-scroll, .de-grid') && event.nativeEvent.isTrusted) {
            const surface = event.currentTarget.querySelector<HTMLElement>('.de-scroll, .de-grid');
            if (surface) {
              surface.focus({ preventScroll: true });
              surface.dispatchEvent(
                new KeyboardEvent('keydown', {
                  key: event.key,
                  code: event.code,
                  ctrlKey: event.ctrlKey,
                  metaKey: event.metaKey,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              event.preventDefault();
            }
          }
          return;
        }
        if (!mod || inField) return;
        const snapshot = ctl.snapshot();
        if (snapshot.zoom && !event.altKey) {
          if (event.code === 'Equal' || event.code === 'NumpadAdd' || key === '+') {
            event.preventDefault();
            event.stopPropagation();
            ctl.zoomIn();
            return;
          }
          if (event.code === 'Minus' || event.code === 'NumpadSubtract' || key === '-') {
            event.preventDefault();
            event.stopPropagation();
            ctl.zoomOut();
            return;
          }
          if ((event.code === 'Digit0' || event.code === 'Numpad0') && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            ctl.setZoom(1);
            return;
          }
        }
        const fmt = snapshot.format;
        if (fmt && event.altKey && event.shiftKey && event.code === 'Digit5') {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'toggle', mark: 'strike' });
          return;
        }
        if (event.altKey) return;
        if (key === 'z') {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) ctl.redo();
          else ctl.undo();
          return;
        }
        if (key === 'y' && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          ctl.redo();
          return;
        }
        if (!fmt) return;
        if (!event.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({
            op: 'toggle',
            mark: key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline',
          });
          return;
        }
        if (event.shiftKey && key === 'x') {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'toggle', mark: 'strike' });
          return;
        }
        if (!event.shiftKey && (event.key === '\\' || event.code === 'Backslash')) {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'clear' });
          return;
        }
        if (fmt.list !== undefined && event.shiftKey && event.code === 'Digit7') {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'list', list: fmt.list === 'number' ? null : 'number' });
          return;
        }
        if (fmt.list !== undefined && event.shiftKey && event.code === 'Digit8') {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'list', list: fmt.list === 'bullet' ? null : 'bullet' });
          return;
        }
        if (format !== 'xlsx') {
          const align =
            key === 'l'
              ? 'left'
              : key === 'e'
                ? 'center'
                : key === 'r'
                  ? 'right'
                  : key === 'j'
                    ? 'justify'
                    : null;
          if (align) {
            event.preventDefault();
            event.stopPropagation();
            applyFormat({ op: 'align', align });
            return;
          }
        }
        if (
          (!event.shiftKey && event.code === 'BracketRight') ||
          (event.shiftKey && (event.code === 'Period' || event.key === '>'))
        ) {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'size', pt: stepFontSize(fmt.size, 1) });
          return;
        }
        if (
          (!event.shiftKey && event.code === 'BracketLeft') ||
          (event.shiftKey && (event.code === 'Comma' || event.key === '<'))
        ) {
          event.preventDefault();
          event.stopPropagation();
          applyFormat({ op: 'size', pt: stepFontSize(fmt.size, -1) });
        }
      }}
    >
      {tabbed &&
        editBar &&
        view.zoom &&
        createPortal(
          <div data-office-view-controls="" className="order-last flex shrink-0 items-center pr-2">
            <DocumentToolbarDivider />
            <OfficeZoomMenu zoom={view.zoom} controller={ctl} />
            {share}
          </div>,
          editBar,
        )}
      {!tabbed &&
        toolbar(
          <>
            {view.zoom && (
              <div className="hidden items-center @lg:flex">
                <DocumentZoomControls
                  zoom={view.zoom.effective}
                  onZoomOut={ctl.zoomOut}
                  onZoomIn={ctl.zoomIn}
                  onReset={() => ctl.setZoom(1)}
                  onFit={() => ctl.setZoom('fit')}
                />
              </div>
            )}
            {format === 'pptx' && (
              <Tool
                label={t('document.office_present')}
                disabled={!view.page}
                onClick={() => startPresent(false)}
              >
                <PresentationChartBarIcon />
              </Tool>
            )}
            {onQuote && (
              <Tool
                label={t('document.submit_a_modification_request')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => quote(event.currentTarget)}
              >
                <ChatBubbleLeftEllipsisIcon />
              </Tool>
            )}
            <Tool
              label={t('document.office_refresh')}
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <ArrowPathIcon />
            </Tool>
            <Tool
              label={t('document.office_save')}
              disabled={!state.dirty || state.saving || !!state.incoming}
              onClick={() => void draft.save()}
              className="w-auto gap-1 px-2"
            >
              <CheckIcon />
              <span className="hidden text-ui-caption @sm:inline">{status}</span>
            </Tool>
          </>,
        )}
      {state.merged && (
        <span role="status" className="px-app text-ui-caption text-ink-2">
          {t('document.office_status')}
        </span>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 px-app text-ui-callout text-danger">
          {error}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => (state.error ? void draft.save() : void query.refetch())}
          >
            {t('document.retry')}
          </Button>
          {state.dirty && !state.saving && !state.incoming && (
            <ReloadDraftButton onReload={draft.discard} />
          )}
        </div>
      )}
      {state.incoming && (
        <div role="alert" className="flex flex-wrap items-center gap-2 px-app py-2 text-ui-callout">
          <span className="text-warning">{t('document.office_conflict')}</span>
          <Button size="sm" onClick={draft.keep}>
            {t('document.office_keep')}
          </Button>
          <Button size="sm" variant="secondary" onClick={draft.discard}>
            {t('document.office_accept')}
          </Button>
        </div>
      )}
      {state.source ? (
        <div
          ref={attachSelection}
          className="min-h-0 min-w-0 flex-1"
          inert={!!state.incoming}
          onInputCapture={draft.schedule}
          onKeyDownCapture={draft.schedule}
          onClick={(event) => {
            if (format !== 'xlsx' || !(event.target instanceof Element)) return;
            const tab = event.target.closest('.de-tabs > [role="tab"]');
            tab?.scrollIntoView(sheetTabScroll);
          }}
          onPointerDownCapture={() => {
            onEditRef.current = onEdit;
          }}
        >
          <OfficeSlideContext.Provider
            value={
              format === 'pptx'
                ? {
                    present: startPresent,
                    resize: state.saving || state.incoming ? undefined : openSlideSize,
                  }
                : null
            }
          >
            <DocViewer
              src={state.source}
              name={id.split(/[\\/]/).pop()}
              editable
              allowEdit={false}
              allowDownload={false}
              allowOpen={false}
              captureSelectAll={false}
              fileMenu={false}
              controller={ctl}
              components={officeComponents}
              onLoad={(loaded) => {
                clientRef.current = loaded;
                const target = pendingSlideRef.current;
                if (target === null) return;
                pendingSlideRef.current = null;
                pendingSubRef.current?.();
                let done = false;
                const tryGo = () => {
                  if (done) return false;
                  const snapshot = ctl.snapshot();
                  if (snapshot.loading || (snapshot.page?.count ?? 0) < target) return false;
                  done = true;
                  unsubscribe();
                  pendingSubRef.current = null;
                  requestAnimationFrame(() => ctl.gotoPage(target));
                  return true;
                };
                const unsubscribe = ctl.subscribe(tryGo);
                pendingSubRef.current = unsubscribe;
                if (!tryGo()) {
                  requestAnimationFrame(() => {
                    tryGo();
                  });
                }
              }}
              onDirtyChange={(dirty) => {
                if (dirty) onEdit();
                draft.changed(dirty);
              }}
              onError={draft.fail}
              onSave={draft.capture}
              injectStyles={false}
              theme={officeTheme}
              strings={getLocale() === 'zh-CN' ? zhCn : undefined}
              worker={false}
              zoom="fit"
            />
          </OfficeSlideContext.Provider>
        </div>
      ) : (
        <p className="p-4 text-ui-callout text-ink-2">{t('document.loading_documents')}</p>
      )}
      {presentation && (
        <OfficePresenter
          deckId={id}
          client={presentation.client}
          meta={presentation.meta}
          start={presentation.start}
          theme={officeTheme}
          onClose={closePresentation}
        />
      )}
      {selection && !state.incoming && (view.format || onQuote) && (
        <OfficeSelectionToolbar
          anchor={{ current: { getBoundingClientRect: () => selection.rect } }}
          boundary={selection.boundary}
          format={view.format}
          docFormat={format}
          visible
          onFormat={applyFormat}
          onDismiss={() => setSelection(null)}
          onRequestChange={
            onQuote
              ? () => {
                  const location = locationOf(hostRef.current);
                  const text = selection.text;
                  void draft.save().then((saved) => {
                    if (!saved) return;
                    onQuote(location, text);
                    window.getSelection()?.removeAllRanges();
                    setSelection(null);
                  });
                }
              : undefined
          }
        />
      )}
      {colorPickerInitial && (
        <ColorPickerDialog
          open
          value={colorPickerInitial}
          onOpenChange={(open) => {
            if (!open) {
              colorInputRef.current = null;
              setColorPickerInitial(null);
            }
          }}
          onApply={(hex) => {
            const target = colorInputRef.current;
            colorInputRef.current = null;
            setColorPickerInitial(null);
            if (!target) return;
            target.value = hex;
            target.dispatchEvent(new Event('change', { bubbles: true }));
          }}
        />
      )}
      {slideSize && (
        <SlideSizeDialog
          open
          busy={state.saving}
          initial={slideSize}
          onOpenChange={(open) => {
            if (!open) setSlideSize(null);
          }}
          onApply={(widthCm, heightCm, preset) => {
            void draft
              .transform((bytes) => applySlideSize(bytes, widthCm, heightCm, preset))
              .then((ok) => {
                if (!ok) return;
                onEdit();
                setSlideSize(null);
              });
          }}
        />
      )}
    </div>
  );
}
