import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowPathIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  ViewColumnsIcon,
  Bars3Icon,
  ArrowsPointingOutIcon,
  ArrowsPointingInIcon,
} from '@heroicons/react/24/outline';
import { t } from '../../../../core/protocol/i18n';
import { errorMessage } from '../../../../core/protocol/contract';
import type { DiffStat } from '../../../../core/protocol/diff';
import { Button } from '../../../../ui/Button';
import { IconButton } from '../../../../ui/IconButton';
import { Spinner } from '../../../../ui/Spinner';
import { cn } from '../../../../ui/cn';
import { ReviewDiff } from '../diff/PierreDiff';
import { changeFileQuery, type ChangeTarget } from '../queries';
import { reviewTabId } from '../tab/tab-id';
import { useReviewHost } from '../ReviewHost';

export type ChangeFile = {
  path: string;
  oldPath?: string;
  status: 'added' | 'deleted' | 'renamed' | 'modified';
  stat?: DiffStat | null;
};

export function changeStats(files: ChangeFile[]) {
  return files.reduce(
    (sum, { stat }) => ({
      added: sum.added + (stat?.added ?? 0),
      deleted: sum.deleted + (stat?.deleted ?? 0),
    }),
    { added: 0, deleted: 0 },
  );
}

export function Stats({ stat }: { stat?: DiffStat | null }) {
  if (!stat || (!stat.added && !stat.deleted)) return null;
  return (
    <span className="inline-flex shrink-0 gap-2 font-mono text-ui-subhead tabular-nums">
      {stat.added > 0 && <span className="text-success">+{stat.added}</span>}
      {stat.deleted > 0 && <span className="text-danger">-{stat.deleted}</span>}
    </span>
  );
}

function DiffBody({ target, split }: { target: ChangeTarget; split: boolean }) {
  const { data, error, refetch } = useQuery(changeFileQuery(target));
  if (error)
    return (
      <div
        role="alert"
        className="flex items-center gap-2 px-4 py-2 text-ui-body wrap-anywhere text-danger"
      >
        {errorMessage(error)}
        <Button variant="ghost" onClick={() => void refetch()}>
          {t('review.retry')}
        </Button>
      </div>
    );
  if (!data) return <Spinner className="m-3" />;
  if (!data.textDiff || data.note || (data.before ?? '') === (data.after ?? ''))
    return (
      <p className="bg-field px-4 py-2 text-ui-body text-ink-2">
        {data.note ?? t('review.this_file_has_no')}
      </p>
    );
  return (
    <ReviewDiff
      path={data.path}
      before={data.before ?? ''}
      after={data.after ?? ''}
      split={split}
    />
  );
}

function ExpandedFile({ target, split }: { target: ChangeTarget; split: boolean }) {
  const [loaded, setLoaded] = useState(typeof IntersectionObserver === 'undefined');
  const observe = (node: HTMLDivElement | null) => {
    if (!node || loaded) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setLoaded(true);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  };
  return (
    <div
      ref={observe}
      className="min-h-10 min-w-0 overflow-x-auto"
      data-diff-layout={split ? 'split' : 'inline'}
    >
      {loaded && <DiffBody target={target} split={split} />}
    </div>
  );
}

export function ChangeList({
  files,
  targetFor,
  source,
  actions,
  refresh,
  refreshing,
  message,
  warnings,
}: {
  files: ChangeFile[];
  targetFor: (file: ChangeFile) => ChangeTarget;
  source?: ReactNode;
  actions?: ReactNode;
  refresh?: () => void;
  refreshing?: boolean;
  message?: string | null;
  warnings?: string[];
}) {
  const { open } = useReviewHost();
  const [expanded, setExpanded] = useState(new Set<string>());
  const [split, setSplit] = useState(false);
  const hasExpanded = files.some((file) => expanded.has(file.path));
  const total = changeStats(files);
  const toggleLabel = t(hasExpanded ? 'review.collapse_files' : 'review.expand_files');
  const layoutLabel = t(split ? 'review.layout_inline' : 'review.layout_split');

  return (
    <>
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-line px-2 text-ui-body">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
          {source ?? (
            <span className="pl-7 text-ui-callout text-ink-2">
              {t('review.file_count', { count: files.length })}
            </span>
          )}
          <Stats stat={total} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {refresh && (
            <IconButton
              aria-label={t('review.refresh_changes')}
              title={t('review.refresh_changes')}
              onClick={refresh}
              disabled={refreshing}
            >
              <ArrowPathIcon className={refreshing ? 'motion-safe:animate-spin' : ''} />
            </IconButton>
          )}
          <IconButton
            aria-label={toggleLabel}
            title={toggleLabel}
            disabled={!files.length}
            onClick={() => setExpanded(new Set(hasExpanded ? [] : files.map((f) => f.path)))}
          >
            {hasExpanded ? <ArrowsPointingInIcon /> : <ArrowsPointingOutIcon />}
          </IconButton>
          <IconButton aria-label={layoutLabel} title={layoutLabel} onClick={() => setSplit(!split)}>
            {split ? <Bars3Icon /> : <ViewColumnsIcon />}
          </IconButton>
          {actions}
        </div>
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {warnings && warnings.length > 0 && (
          <details className="px-3 py-1 text-ui-callout text-ink-2">
            <summary>{t('review.some_changes_could_not')}</summary>
            {warnings.map((w) => (
              <p className="wrap-anywhere" key={w}>
                {w}
              </p>
            ))}
          </details>
        )}
        {message && (
          <p className="px-4 py-3 text-ui-body wrap-anywhere text-ink-2" role="status">
            {message}
          </p>
        )}
        <ul aria-label={t(source ? 'review.change_file_list' : 'review.submitting_files')}>
          {files.map((file) => {
            const target = targetFor(file);
            const tab = reviewTabId(target);
            const path = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
            const visible = expanded.has(file.path);
            const toggle = () => {
              const next = new Set(expanded);
              if (visible) next.delete(file.path);
              else next.add(file.path);
              setExpanded(next);
            };
            const jump = () => open(tab);
            return (
              <li key={tab} className="border-b border-line">
                <div className="group flex min-h-9 items-center px-2 hover:bg-hover focus-within:bg-hover">
                  <IconButton
                    aria-label={`${t(visible ? 'review.collapse_files' : 'review.expand_files')} ${path}`}
                    aria-expanded={visible}
                    onClick={toggle}
                    className="mr-1 size-6!"
                    size="xs"
                  >
                    <ChevronRightIcon
                      className={cn('text-ink-3 transition-transform', visible && 'rotate-90')}
                    />
                  </IconButton>
                  <button
                    type="button"
                    className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left text-ui-body text-ink"
                    title={path}
                    aria-expanded={source ? visible : undefined}
                    onClick={source ? toggle : jump}
                  >
                    <span className="truncate">{path}</span>
                    <Stats stat={file.stat} />
                    {!file.stat && (
                      <span className="text-ui-subhead text-ink-2">
                        {t(
                          {
                            added: 'review.new',
                            deleted: 'review.deleted',
                            renamed: 'review.rename',
                            modified: 'review.modify',
                          }[file.status],
                        )}
                      </span>
                    )}
                  </button>
                  {source && (
                    <IconButton
                      size="xs"
                      title={t('review.open_diff')}
                      aria-label={`${t('review.open_diff')} ${path}`}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={jump}
                    >
                      <ArrowUpRightIcon />
                    </IconButton>
                  )}
                </div>
                {visible && <ExpandedFile target={target} split={split} />}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
