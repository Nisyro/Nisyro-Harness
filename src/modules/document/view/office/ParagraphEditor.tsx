import { useState } from 'react';
import {
  BoldIcon,
  ChatBubbleLeftEllipsisIcon,
  ItalicIcon,
  Bars3BottomLeftIcon,
  Bars3Icon,
  Bars3BottomRightIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline';
import { t } from '../../../../core/protocol/i18n';
import { DocumentToolbarButton as Tool } from '../../../../ui/DocumentToolbar';
import { Button } from '../../../../ui/Button';
import type { OfficeDraft } from './draft';
import type { Section, Changes } from './xml';

export function ParagraphEditor({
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
  const [focus, setFocus] = useState('');
  const [search, setSearch] = useState(false);
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [limit, setLimit] = useState(100);
  const items = Array.from(section.fields, ([key, field], i) => ({
    key,
    field: changes.get(key) ?? field,
    index: i + 1,
  }));
  const visible = items.filter(({ field }) => !search || field.text.includes(find));
  const current = visible.find((x) => x.key === focus) ?? visible.find((x) => !x.field.locked);
  const selected = current?.field;
  const replace = () => {
    const patch: Changes = new Map();
    for (const { key, field } of visible) {
      if (!field.locked)
        patch.set(key, { ...field, text: field.text.replaceAll(find, () => replacement) });
    }
    draft.edit(patch);
    setSearch(false);
  };
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 py-1 text-ui-callout">
        <Tool
          label={t('document.bold')}
          aria-pressed={!!selected?.bold}
          disabled={!current}
          onClick={() => current && draft.change(current.key, { bold: !selected?.bold })}
        >
          <BoldIcon />
        </Tool>
        <Tool
          label={t('document.italics')}
          aria-pressed={!!selected?.italic}
          disabled={!current}
          onClick={() => current && draft.change(current.key, { italic: !selected?.italic })}
        >
          <ItalicIcon />
        </Tool>
        <select
          className="h-control-xs rounded-control bg-fill px-1"
          aria-label={t('document.office_size')}
          value={selected?.size ?? ''}
          disabled={!current}
          onChange={(event) =>
            current && draft.change(current.key, { size: Number(event.currentTarget.value) })
          }
        >
          <option disabled value="">
            —
          </option>
          {[
            ...new Set([
              9,
              10,
              11,
              12,
              14,
              16,
              18,
              20,
              24,
              28,
              32,
              36,
              44,
              48,
              60,
              72,
              ...(selected?.size ? [selected.size] : []),
            ]),
          ]
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
        </select>
        {(
          [
            ['left', Bars3BottomLeftIcon, t('document.office_left')],
            ['center', Bars3Icon, t('document.office_center')],
            ['right', Bars3BottomRightIcon, t('document.office_right')],
          ] as const
        ).map(([align, Icon, label]) => (
          <Tool
            key={align}
            label={label}
            aria-pressed={selected?.align === align}
            disabled={!current}
            onClick={() => current && draft.change(current.key, { align })}
          >
            <Icon />
          </Tool>
        ))}
        <Tool
          label={t('document.office_find')}
          aria-pressed={search}
          onClick={() => setSearch(!search)}
        >
          <MagnifyingGlassIcon />
        </Tool>
        {request && current && (
          <Tool
            label={t('document.submit_a_modification_request')}
            disabled={!current.field.text}
            onClick={() =>
              request(t('document.office_paragraph', { value0: current.index }), current.field.text)
            }
          >
            <ChatBubbleLeftEllipsisIcon />
          </Tool>
        )}
      </div>
      {search && (
        <div className="flex flex-wrap gap-1 px-3 py-2 text-ui-callout">
          <input
            className="h-control-xs min-w-0 flex-1 rounded-control bg-fill px-2"
            type="search"
            placeholder={t('document.office_find')}
            aria-label={t('document.office_find')}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          <input
            className="h-control-xs min-w-0 flex-1 rounded-control bg-fill px-2"
            aria-label={t('document.office_replace')}
            placeholder={t('document.office_replace')}
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={!find || !visible.length}
            onClick={replace}
          >
            {t('document.office_replace_all')} ({visible.length})
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-4">
        {visible.slice(0, limit).map(({ key, field, index }) => {
          const extra = key.endsWith('#new');
          const label = extra
            ? draft.format === 'pptx'
              ? t('document.office_box')
              : t('document.office_append')
            : t('document.office_paragraph', { value0: index });
          return (
            <label key={key} className="block py-1 text-ui-caption text-ink-2">
              <span className={current?.key === key ? 'text-accent-ink' : undefined}>
                {field.locked ? t('document.office_protected') : label}
              </span>
              <textarea
                aria-label={label}
                rows={1}
                readOnly={field.locked}
                placeholder={extra ? t('document.office_paragraph_hint') : undefined}
                className="mt-1 block w-full resize-y rounded-control bg-fill px-3 py-2 text-ui-body text-ink read-only:opacity-60 focus:outline-2 focus:outline-accent-ink"
                style={{
                  fieldSizing: 'content',
                  fontWeight: field.bold ? 'bold' : undefined,
                  fontStyle: field.italic ? 'italic' : undefined,
                  textAlign:
                    field.align === 'center'
                      ? 'center'
                      : field.align === 'right'
                        ? 'right'
                        : 'left',
                }}
                onFocus={() => {
                  if (!field.locked) setFocus(key);
                }}
                value={field.text}
                onChange={(e) => {
                  setFocus(key);
                  draft.change(key, { text: e.target.value });
                }}
              />
            </label>
          );
        })}
        {visible.length > limit && (
          <Button variant="ghost" onClick={() => setLimit(limit + 100)}>
            {t('document.office_more')}
          </Button>
        )}
      </div>
    </>
  );
}
