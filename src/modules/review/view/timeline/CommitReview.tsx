import { t as i18nT } from '../../../../core/protocol/i18n';
import { useState } from 'react';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import { cn } from '../../../../ui/cn';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../../../core/protocol/contract';
import { Button } from '../../../../ui/Button';
import { Spinner } from '../../../../ui/Spinner';
import { Centered } from '../Centered';
import { projectCommitQuery } from '../queries';
import { ChangeList } from './ChangeList';
import { timelineTimeFormat } from './TimelineSection';

export function CommitReview({
  projectId,
  hash,
  base,
}: {
  projectId: string;
  hash: string;
  base?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const { data, error, refetch } = useQuery(projectCommitQuery(projectId, hash, true, base));
  if (error)
    return (
      <Centered role="alert">
        <div className="min-w-0 text-left">
          <p className="break-words">{errorMessage(error)}</p>
          <Button variant="ghost" onClick={() => void refetch()}>
            {i18nT('review.retry')}
          </Button>
        </div>
      </Centered>
    );

  if (!data)
    return (
      <Centered role="status">
        <Spinner className="mr-2" />
        {i18nT('review.opening')}
      </Centered>
    );

  const { commit, files } = data;
  const [title = '', ...body] = commit.message.split('\n');
  const description = body.join('\n').trim();
  const heading = base ? `${base.slice(0, 8)} → ${hash.slice(0, 8)} · ${title}` : title;
  const toggle = i18nT(collapsed ? 'review.expand_message' : 'review.collapse_message');
  return (
    <section
      aria-label={i18nT('review.submit', { value0: commit.hash.slice(0, 8) })}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header className="flex max-h-1/3 min-h-9 shrink-0 flex-col border-b border-line">
        <h1 className="shrink-0">
          <button
            type="button"
            className="flex min-h-9 w-full items-center gap-2 pr-4 pl-3 text-left hover:bg-hover focus-visible:bg-hover"
            aria-label={toggle}
            aria-expanded={!collapsed}
            title={toggle}
            onClick={() => setCollapsed(!collapsed)}
          >
            <ChevronRightIcon
              className={cn(
                'size-4 shrink-0 text-ink-2 transition-transform',
                !collapsed && 'rotate-90',
              )}
            />
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-ink',
                collapsed ? 'text-ui-body' : 'text-ui-title-3',
              )}
              title={heading}
            >
              {heading}
            </span>
            <span className="font-mono text-ui-subhead text-ink-2">{commit.hash.slice(0, 8)}</span>
          </button>
        </h1>
        {!collapsed && (
          <div className="max-h-36 overflow-y-auto pr-4 pb-3 pl-9">
            <p className="text-ui-subhead text-ink-2 wrap-anywhere">
              {commit.author} ·{' '}
              <time dateTime={commit.at}>{timelineTimeFormat.format(Date.parse(commit.at))}</time>
            </p>
            {description && (
              <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-ui-callout text-ink">
                {description}
              </p>
            )}
          </div>
        )}
      </header>
      <ChangeList
        key={hash + (base ?? '')}
        files={files}
        message={
          files.length
            ? null
            : base
              ? i18nT('review.there_are_no_file')
              : i18nT('review.this_commit_did_not')
        }
        targetFor={({ path, oldPath }) => ({
          kind: 'commit-file',
          projectId,
          hash,
          base,
          path,
          oldPath,
        })}
      />
    </section>
  );
}
