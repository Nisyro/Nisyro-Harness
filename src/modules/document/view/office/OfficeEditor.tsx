import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand';
import {
  ArrowUturnLeftIcon,
  ArrowUturnRightIcon,
  ArrowPathIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  PlusIcon,
  CheckIcon,
} from '@heroicons/react/24/outline';
import { t } from '../../../../core/protocol/i18n';
import { errorMessage } from '../../../../core/protocol/contract';
import { Button } from '../../../../ui/Button';
import { cn } from '../../../../ui/cn';
import { DocumentToolbarButton as Tool } from '../../../../ui/DocumentToolbar';
import type { OfficeDocumentFormat } from '../../contract';
import { OfficePreview } from '../viewers/OfficePreview';
import { ReloadDraftButton } from '../tab/ReloadDraftButton';
import { officeDrafts } from './registry';
import { OfficeDraft } from './draft';
import { orderKey, ordered } from './package';
import { CellEditor } from './CellEditor';
import { ParagraphEditor } from './ParagraphEditor';

export default function OfficeEditor({
  id,
  format,
  url,
  toolbar,
  onQuote,
}: {
  id: string;
  format: OfficeDocumentFormat;
  url: string;
  toolbar: (controls?: ReactNode) => ReactNode;
  onQuote?: (location: string, text: string) => void;
}) {
  const [draft] = useState(() => officeDrafts.get(id) ?? new OfficeDraft(id, format));
  const [attach] = useState(() => draft.attach);
  const state = useStore(draft.store);
  const { preview, base, changes, undo, redo, incoming, saving } = state;
  const query = useQuery({
    queryKey: ['office', id, url],
    queryFn: draft.refresh,
    networkMode: 'always',
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: 2,
    retryDelay: 400,
  });
  const [path, setPath] = useState('');
  const sections = base ? ordered(base, changes) : [];
  const selected = sections.find((s) => s.path === path) ?? sections[0];
  const index = selected ? sections.indexOf(selected) : 0;
  const request = onQuote
    ? (location: string, text: string) => {
        const prefix =
          format === 'pptx'
            ? t('document.slides', { value0: index + 1 }) + ' · '
            : format === 'xlsx'
              ? selected?.label + '!'
              : '';
        void draft.save().then((saved) => {
          if (saved) onQuote(prefix + location, text);
        });
      }
    : undefined;
  const move = (dir: number) => {
    if (!selected) return;
    const paths = sections.map((s) => s.path);
    paths.splice(index, 1);
    paths.splice(index + dir, 0, selected.path);
    draft.change(orderKey, { text: paths.join('\n') });
    setPath(selected.path);
  };
  const conflict = incoming?.conflicts[0];
  const error = state.error ?? (query.error ? errorMessage(query.error) : undefined);
  const dirty = !!base && changes !== state.saved;
  const status = saving
    ? t('chat.saving')
    : dirty
      ? t('document.office_dirty')
      : t('document.office_saved');
  return (
    <div
      ref={attach}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey) || e.altKey) return;
        const key = e.key.toLowerCase();
        if (key === 's' || key === 'z' || key === 'y') {
          e.preventDefault();
          e.stopPropagation();
          if (key === 's') void draft.save();
          else draft.history(e.shiftKey || key === 'y' ? 'redo' : 'undo');
        }
      }}
    >
      {toolbar(
        <>
          <Tool
            label={t('document.office_undo')}
            disabled={!undo.length || !!incoming}
            onClick={() => draft.history('undo')}
          >
            <ArrowUturnLeftIcon />
          </Tool>
          <Tool
            label={t('document.redo')}
            disabled={!redo.length || !!incoming}
            onClick={() => draft.history('redo')}
          >
            <ArrowUturnRightIcon />
          </Tool>
          <Tool
            label={t('document.office_refresh')}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <ArrowPathIcon />
          </Tool>
          <Button
            variant="ghost"
            size="sm"
            title={t('document.office_save')}
            aria-label={t('document.office_save')}
            disabled={!dirty || saving || !!incoming}
            onClick={() => void draft.save()}
          >
            <CheckIcon />
            {status}
          </Button>
        </>,
      )}
      {state.merged && !error && !incoming && (
        <span role="status" className="px-app text-ui-caption text-ink-2">
          {t('document.office_status')}
        </span>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 px-app py-2 text-ui-callout text-danger"
        >
          {error}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => (state.error ? void draft.save() : void query.refetch())}
          >
            {t('document.retry')}
          </Button>
          {dirty && !saving && !incoming && <ReloadDraftButton onReload={draft.discard} />}
        </div>
      )}
      {conflict && (
        <div role="alert" className="max-h-64 overflow-auto bg-fill px-app py-2 text-ui-callout">
          <p className="text-warning">
            {conflict.canKeep ? t('document.office_conflict') : t('document.office_moved')} ·{' '}
            {conflict.key}
          </p>
          <div className="grid grid-cols-2 gap-3 py-1">
            <div>
              <strong>{t('document.office_mine')}</strong>
              <p className="whitespace-pre-wrap break-words">{conflict.mine.text}</p>
            </div>
            <div>
              <strong>{t('document.office_disk')}</strong>
              <p className="whitespace-pre-wrap break-words">
                {conflict.disk?.text ?? t('document.office_removed')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {conflict.canKeep && (
              <Button size="sm" onClick={() => draft.resolve(true)}>
                {t('document.office_keep')}
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => draft.resolve(false)}>
              {t('document.office_accept')}
            </Button>
            <ReloadDraftButton onReload={draft.discard} />
          </div>
        </div>
      )}
      {!selected && !error && (
        <p className="p-4 text-ui-callout text-ink-2">{t('document.loading_documents')}</p>
      )}
      {selected && (
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-app pb-2 @3xl:flex-row"
          style={{ paddingBottom: 'var(--document-chat-inset, 0px)' }}
        >
          <div
            inert={!!incoming}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card bg-surface shadow-btn"
          >
            {format !== 'docx' && (
              <div className="flex items-center gap-1 px-3 pt-2">
                <select
                  aria-label={t('document.office_section')}
                  className="h-control-sm min-w-0 flex-1 rounded-control bg-fill px-2 text-ui-callout"
                  value={selected.path}
                  onChange={(e) => setPath(e.target.value)}
                >
                  {sections.map((s, i) => (
                    <option key={s.path} value={s.path}>
                      {format === 'xlsx'
                        ? s.label
                        : t('document.slides', { value0: i + 1 }) +
                          ' · ' +
                          (Array.from(s.fields, ([key, x]) => changes.get(key) ?? x)
                            .find((x) => x.text)
                            ?.text.slice(0, 40) ?? '')}
                    </option>
                  ))}
                </select>
                <Tool
                  label={
                    format === 'pptx'
                      ? t('document.office_add_slide')
                      : t('document.office_add_sheet')
                  }
                  onClick={() => {
                    const added = draft.append(selected.path);
                    if (added) setPath(added);
                  }}
                >
                  <PlusIcon />
                </Tool>
                {format === 'pptx' && (
                  <>
                    <Tool
                      label={t('document.office_prev')}
                      disabled={!index}
                      onClick={() => move(-1)}
                    >
                      <ArrowUpIcon />
                    </Tool>
                    <Tool
                      label={t('document.office_next')}
                      disabled={index === sections.length - 1}
                      onClick={() => move(1)}
                    >
                      <ArrowDownIcon />
                    </Tool>
                  </>
                )}
              </div>
            )}
            {format === 'xlsx' ? (
              <CellEditor
                key={selected.path}
                section={selected}
                changes={changes}
                draft={draft}
                request={request}
              />
            ) : (
              <ParagraphEditor
                request={request}
                key={selected.path}
                section={selected}
                changes={changes}
                draft={draft}
              />
            )}
          </div>
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-1 flex-col',
              format !== 'xlsx' && '@5xl:grow-2',
            )}
          >
            {preview && (
              <OfficePreview
                url={String(preview.version) + '/' + index}
                bytes={preview.bytes}
                section={format === 'docx' ? undefined : index}
                toolbar={(controls) => (
                  <div className="flex shrink-0 items-center justify-center gap-1 py-1 text-ui-caption text-ink-2">
                    <span>{t('document.office_live')}</span>
                    {controls}
                  </div>
                )}
              >
                <p role="alert">{t('document.office_preview_stale')}</p>
              </OfficePreview>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
