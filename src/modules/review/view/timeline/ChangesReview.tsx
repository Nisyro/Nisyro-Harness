import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckIcon, ChevronDownIcon } from '@heroicons/react/24/outline';
import { t } from '../../../../core/protocol/i18n';
import { errorMessage } from '../../../../core/protocol/contract';
import { Button } from '../../../../ui/Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../../../ui/DropdownMenu';
import { reviewClient } from '../client';
import { projectChangesQuery, projectCommitQuery, type ChangeTarget } from '../queries';
import { ChangeList, type ChangeFile } from './ChangeList';
import { CommitControls } from './CommitControls';
import { useSourceControl, type SourceControl } from './use-source-control';

type Source =
  | { kind: 'local' }
  | { kind: 'turn' }
  | { kind: 'commit'; hash: string }
  | { kind: 'branch'; ref: string; name: string };

function SourceMenu({
  source,
  select,
  graph,
}: {
  source: Source;
  select: (source: Source) => void;
  graph: SourceControl['graph'];
}) {
  const label =
    source.kind === 'local'
      ? t('review.local_changes')
      : source.kind === 'turn'
        ? t('review.last_turn')
        : source.kind === 'commit'
          ? source.hash.slice(0, 8)
          : source.name;
  const refs = graph?.branchRefs?.filter(({ ref }) => ref !== `refs/heads/${graph.branch}`) ?? [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className="min-w-0 max-w-full shrink text-ui-body text-ink"
          variant="ghost"
          title={t('review.choose_source')}
        >
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="text-ink-2" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => select({ kind: 'local' })}>
          {t('review.local_changes')}
          {source.kind === 'local' && <CheckIcon className="ml-auto" />}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => select({ kind: 'turn' })}>
          {t('review.last_turn')}
          {source.kind === 'turn' && <CheckIcon className="ml-auto" />}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!graph?.commits.length}>
            {t('review.committed')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-w-96 overflow-y-auto">
            <div className="max-h-72 overflow-y-auto overscroll-contain">
              {graph?.commits.map(({ hash, message }) => (
                <DropdownMenuItem key={hash} onSelect={() => select({ kind: 'commit', hash })}>
                  <span className="font-mono text-ui-subhead text-ink-2">{hash.slice(0, 8)}</span>
                  <span className="truncate">{message.split('\n')[0]}</span>
                  {source.kind === 'commit' && source.hash === hash && (
                    <CheckIcon className="ml-auto" />
                  )}
                </DropdownMenuItem>
              ))}
            </div>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!graph?.head || !refs.length}>
            {t('review.branch')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-w-96 overflow-y-auto">
            <div className="max-h-72 overflow-y-auto overscroll-contain">
              {refs.map(({ ref, name }) => (
                <DropdownMenuItem key={ref} onSelect={() => select({ kind: 'branch', ref, name })}>
                  <span className="truncate">{name}</span>
                  {source.kind === 'branch' && source.ref === ref && (
                    <CheckIcon className="ml-auto" />
                  )}
                </DropdownMenuItem>
              ))}
            </div>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ChangesReview({ projectId }: { projectId: string }) {
  const [source, select] = useState<Source>({ kind: 'local' });
  const local = useQuery(projectChangesQuery(projectId));
  const control = useSourceControl(projectId, !!local.data?.available);
  const { graph } = control;
  const turn = useQuery({
    queryKey: ['review', 'latest-turn', projectId],
    queryFn: () => reviewClient.latestProjectTurn(projectId),
    enabled: source.kind === 'turn',
  });
  const hash = source.kind === 'commit' ? source.hash : (graph?.head ?? '');
  const ref = source.kind === 'branch' ? source.ref : '';
  const base = useQuery({
    queryKey: ['review', 'branch-base', projectId, hash, ref],
    queryFn: () => reviewClient.comparisonBase({ projectId, hash, ref, mergeBase: true }),
    enabled: !!hash && !!ref,
  });
  const commit = useQuery(
    projectCommitQuery(
      projectId,
      hash,
      source.kind === 'commit' || (source.kind === 'branch' && !!base.data),
      base.data,
    ),
  );
  const active =
    source.kind === 'local'
      ? local
      : source.kind === 'turn'
        ? turn
        : source.kind === 'branch' && !base.data
          ? base
          : commit;
  const refresh = async () => {
    control.refresh();
    if (source.kind === 'turn') await turn.refetch();
    if (source.kind === 'branch') {
      const result = await base.refetch();
      if (!result.data || result.data !== base.data) return;
    }
    if (source.kind === 'commit' || source.kind === 'branch') await commit.refetch();
  };
  let files: ChangeFile[] = [];
  let message: string | null = null;
  let warnings: string[] | undefined;
  let targetFor: (file: ChangeFile) => ChangeTarget;
  if (source.kind === 'local') {
    const summary = local.data;
    files = summary?.files ?? [];
    warnings = summary?.warnings;
    if (!summary?.available)
      message = t(
        summary?.reason === 'git-unavailable'
          ? 'review.git_command_not_found'
          : 'review.this_directory_is_not',
      );
    else if (!files.length && warnings?.length) message = t('review.unable_to_confirm_if');
    targetFor = ({ path }) => ({ kind: 'uncommitted', projectId, path });
  } else if (source.kind === 'turn') {
    const latest = turn.data;
    files = latest?.turn.files ?? [];
    warnings = latest?.turn.warnings;
    if (!files.length) message = t('review.no_turn');
    targetFor = ({ path }) => ({
      kind: 'turn',
      sessionId: latest!.sessionId,
      turnId: latest!.turn.turnId,
      path,
    });
  } else {
    files = source.kind === 'branch' && !base.data ? [] : (commit.data?.files ?? []);
    if (!files.length)
      message = t(
        source.kind === 'branch' ? 'review.there_are_no_file' : 'review.this_commit_did_not',
      );
    targetFor = ({ path, oldPath }) => ({
      kind: 'commit-file',
      projectId,
      hash,
      base: base.data,
      path,
      oldPath,
    });
  }
  if (active.error) message = errorMessage(active.error);
  else if (active.isPending) message = t('review.reading_changes');
  return (
    <ChangeList
      key={
        source.kind === 'commit' ? source.hash : source.kind === 'branch' ? source.ref : source.kind
      }
      source={<SourceMenu graph={graph} source={source} select={select} />}
      actions={
        source.kind === 'local' &&
        local.data?.available && <CommitControls toolbar control={control} files={files} />
      }
      files={files}
      targetFor={targetFor}
      refresh={() => void refresh()}
      refreshing={active.isFetching}
      warnings={warnings}
      message={message}
    />
  );
}
