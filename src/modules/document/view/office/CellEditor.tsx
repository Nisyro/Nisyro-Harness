import { useState, type KeyboardEvent, type ClipboardEvent } from 'react';
import {
  ChevronUpIcon,
  ChatBubbleLeftEllipsisIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from '@heroicons/react/24/outline';
import { t } from '../../../../core/protocol/i18n';
import { DocumentToolbarButton as Tool } from '../../../../ui/DocumentToolbar';
import { showToast } from '../../../../ui/Toast';
import type { OfficeDraft } from './draft';
import { fieldKey, type Changes, type Section } from './xml';
import { address, column } from './cells';
import { estimateFormula } from './formula';

const rows = 24,
  cols = 8;
export function CellEditor({
  section,
  changes,
  draft,
  request,
}: {
  section: Section;
  changes: Changes;
  draft: OfficeDraft;
  request?: (location: string, text: string) => void;
}) {
  const [position, setPosition] = useState({ row: 1, col: 1 });
  const [start, setStart] = useState({ row: 1, col: 1 });
  const [input, setInput] = useState<string>();
  const ref = column(position.col) + position.row;
  const current = fieldKey(section.path, ref);
  const get = (key: string) => changes.get(key) ?? section.fields.get(key) ?? { text: '' };
  const estimate = estimateFormula(
    get(current).text,
    (cell) => get(fieldKey(section.path, cell)).text,
  );
  const jump = (row: number, col: number) => {
    const r = Math.min(1048576, Math.max(1, row));
    const c = Math.min(16384, Math.max(1, col));
    setPosition({ row: r, col: c });
    setStart({
      row: Math.floor((r - 1) / rows) * rows + 1,
      col: Math.floor((c - 1) / cols) * cols + 1,
    });
    setInput(undefined);
  };
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const raw = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!/[\n\t]/.test(raw)) return;
    event.preventDefault();
    const origin = address(event.currentTarget.dataset.ref ?? ref) ?? position;
    const patch: Changes = new Map();
    for (const [r, line] of raw.replace(/\n$/, '').split('\n').entries()) {
      for (const [c, text] of line.split('\t').entries()) {
        const cell = column(origin.col + c) + (origin.row + r);
        const key = fieldKey(section.path, cell);
        if (!address(cell) || get(key).locked || patch.size >= 5000 || text.length > 32767) {
          showToast({ variant: 'error', title: t('document.office_paste_error') });
          return;
        }
        patch.set(key, { text });
      }
    }
    draft.edit(patch);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
    const dir = e.shiftKey ? -1 : 1;
    const dy = e.key === 'Enter' ? dir : e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const dx = e.key === 'Tab' ? dir : 0;
    if (!dy && !dx) return;
    e.preventDefault();
    const origin = address(e.currentTarget.dataset.ref ?? ref) ?? position;
    const row = origin.row + dy,
      col = origin.col + dx;
    jump(row, col);
    const container = e.currentTarget.closest('[data-cell-editor]');
    const next = container?.querySelector<HTMLInputElement>(
      '[data-ref="' + column(col) + row + '"]',
    );
    const focus = next ?? container?.querySelector<HTMLInputElement>('[data-formula]');
    focus?.focus();
    focus?.select();
  };
  return (
    <div data-cell-editor="" className="flex min-h-0 flex-1 flex-col text-ui-callout">
      <div className="flex items-center gap-1 px-3 py-2">
        <input
          className="h-control-sm w-20 rounded-control bg-fill px-2 font-mono"
          aria-label={t('document.office_cells')}
          value={input ?? ref}
          onChange={(e) => setInput(e.target.value.toUpperCase())}
          onBlur={() => setInput(undefined)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const pos = address(input ?? ref);
              if (pos) jump(pos.row, pos.col);
              e.currentTarget.blur();
            }
          }}
        />
        <input
          data-formula=""
          className="h-control-sm min-w-0 flex-1 rounded-control bg-fill px-2"
          aria-label={t('document.office_formula')}
          placeholder={t('document.office_formula')}
          value={get(current).text}
          readOnly={get(current).locked}
          maxLength={32767}
          onChange={(e) => draft.change(current, { text: e.target.value })}
          onPaste={paste}
          onKeyDown={onKey}
        />
        {estimate !== undefined && (
          <output
            className="max-w-28 truncate px-1 font-mono text-accent-ink"
            title={String(estimate)}
          >
            ≈ {estimate}
          </output>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div
          className="grid w-max gap-px bg-line"
          style={{ gridTemplateColumns: 'max-content repeat(' + cols + ',max-content)' }}
        >
          <div className="sticky top-0 left-0 z-20 bg-fill" />
          {Array.from({ length: cols }, (_, i) => (
            <div key={i} className="sticky top-0 z-10 bg-fill p-1 text-center text-ink-2">
              {column(start.col + i)}
            </div>
          ))}
          {Array.from({ length: Math.min(rows, 1048577 - start.row) }, (_, i) => {
            const row = start.row + i;
            return [
              <div
                key={row}
                className="sticky left-0 z-10 bg-fill px-2 py-1 text-right tabular-nums text-ink-2"
              >
                {row}
              </div>,
              ...Array.from({ length: cols }, (_, j) => {
                const col = start.col + j;
                const coord = column(col) + row;
                const key = fieldKey(section.path, coord);
                const field = get(key);
                return (
                  <input
                    key={coord}
                    data-ref={coord}
                    aria-label={coord}
                    readOnly={field.locked}
                    maxLength={32767}
                    className="h-control-sm w-28 bg-surface px-2 text-ink outline-none read-only:bg-fill focus:inset-ring-2 focus:inset-ring-accent-ink aria-current:inset-ring aria-current:inset-ring-accent-ink"
                    value={field.text}
                    title={field.locked ? t('document.office_protected') : field.text}
                    aria-current={current === key ? 'true' : undefined}
                    onPointerDown={() => setPosition({ row, col })}
                    onFocus={(event) => {
                      setPosition({ row, col });
                      event.currentTarget.select();
                    }}
                    onChange={(e) => {
                      setPosition({ row, col });
                      draft.change(key, { text: e.target.value });
                    }}
                    onKeyDown={onKey}
                    onPaste={paste}
                  />
                );
              }),
            ];
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1 p-2 text-ui-caption text-ink-2">
        <Tool
          label={t('document.office_prev_rows')}
          disabled={start.row === 1}
          onClick={() => jump(start.row - rows, position.col)}
        >
          <ChevronUpIcon />
        </Tool>
        <Tool
          label={t('document.office_next_rows')}
          disabled={start.row + rows > 1048576}
          onClick={() => jump(start.row + rows, position.col)}
        >
          <ChevronDownIcon />
        </Tool>
        <Tool
          label={t('document.office_prev_columns')}
          disabled={start.col === 1}
          onClick={() => jump(position.row, start.col - cols)}
        >
          <ChevronLeftIcon />
        </Tool>
        <Tool
          label={t('document.office_next_columns')}
          disabled={start.col + cols > 16384}
          onClick={() => jump(position.row, start.col + cols)}
        >
          <ChevronRightIcon />
        </Tool>
        {request && (
          <Tool
            label={t('document.submit_a_modification_request')}
            onClick={() => request(ref, get(current).text || ref)}
          >
            <ChatBubbleLeftEllipsisIcon />
          </Tool>
        )}
        {t('document.office_formula_note')}
      </div>
    </div>
  );
}
