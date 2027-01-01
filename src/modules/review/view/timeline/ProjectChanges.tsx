import { t as i18nT } from '../../../../core/protocol/i18n';
import { useQuery } from '@tanstack/react-query';
import { ArrowPathIcon, DocumentIcon, MinusIcon, PlusIcon } from '@heroicons/react/24/outline';
import type { TabId } from '../../../../core/protocol/workbench';
import { errorMessage } from '../../../../core/protocol/contract';
import { cn } from '../../../../ui/cn';
import { BranchIcon } from '../../../../ui/BranchIcon';
import { IconButton } from '../../../../ui/IconButton';
import { DropdownMenuItem } from '../../../../ui/DropdownMenu';
import { CommitControls } from './CommitControls';
import { GraphSyncActions } from './GraphSyncActions';
import { useSourceControl } from './use-source-control';
import { storageJoin, workspaceClient } from '../../../workspace/view';
import { fileIconUrl } from '../../../../ui/file-icon-url';
import { projectChangesQuery } from '../queries';
import { reviewTabId } from '../tab/tab-id';
import { STATUS_TEXT, basenameOf, dirnameOf } from '../file-paths';
import { ProjectGraph } from './ProjectGraph';

const STATUS_MARK = {
  added: { letter: 'U', color: 'text-success' },
  modified: { letter: 'M', color: 'text-warning' },
  deleted: { letter: 'D', color: 'text-danger' },
} as const;

function ChangeStatus({ status }: { status: keyof typeof STATUS_MARK }) {
  const { letter, color } = STATUS_MARK[status];
  return (
    <span
      className={cn('shrink-0 text-ui-subhead font-semibold', color)}
      title={i18nT(STATUS_TEXT[status])}
    >
      <span aria-hidden="true">{letter}</span>
      <span className="sr-only">{i18nT(STATUS_TEXT[status])}</span>
    </span>
  );
}

export function useProjectChanges(projectId: string) {
  const changes = useQuery(projectChangesQuery(projectId));
  const summary = changes.data;
  const branch = useQuery({
    queryKey: ['workspace', 'branch', projectId],
    queryFn: () => workspaceClient.projectBranch(projectId),
    enabled: Boolean(summary?.available && window.nisyro),
    refetchInterval: 10_000,
  });
  const branchName =
    branch.data ??
    (branch.data === null && summary?.head ? `HEAD · ${summary.head.slice(0, 7)}` : null);
  return { changes, summary, branch, branchName };
}

export function ProjectChanges({
  projectId,
  activeTab,
  activeFile,
  onOpen,
  onOpenFile,
}: {
  projectId: string;
  activeTab: TabId | null;
  activeFile: string | null;
  onOpen: (tabId: TabId) => void;
  onOpenFile: (path: string) => void;
}) {
  const { changes, summary, branchName } = useProjectChanges(projectId);
  const control = useSourceControl(projectId, !!summary?.available);
  const { index, graph, update, refresh: refreshChanges } = control;
  const files = summary?.files ?? [];
  const paths = files.map((file) => file.path);
  const visible = new Set(paths);
  const staged = new Set(index?.paths);
  const extra = index?.paths.filter((path) => !visible.has(path)) ?? [];
  const stage = (paths: string[], stage: boolean) => update.mutate({ paths, stage });
  let message: string | null = null;
  if (changes.error) message = errorMessage(changes.error);
  else if (!summary) message = i18nT('review.reading_changes');
  else if (!summary.available)
    message =
      summary.reason === 'git-unavailable'
        ? i18nT('review.git_command_not_found')
        : i18nT('review.this_directory_is_not');
  else if (!files.length && !extra.length && summary.warnings.length)
    message = i18nT('review.unable_to_confirm_if');

  return (
    <>
      <div className="flex shrink-0 items-center gap-1.5 py-1 pr-2 pl-3 text-ink-2">
        <h2 className="shrink-0 text-ui-callout text-ink">{i18nT('review.changes')}</h2>
        {summary?.available && branchName && (
          <span
            className="flex min-w-0 items-center gap-1 text-ui-callout text-ink"
            title={branchName}
          >
            <BranchIcon className="size-4 shrink-0" />
            <span className="truncate">{branchName}</span>
          </span>
        )}
        <span className="ml-auto text-ui-subhead tabular-nums">
          {summary?.available && files.length + extra.length > 0 && files.length + extra.length}
        </span>
        <IconButton
          aria-label={i18nT('review.refresh_changes')}
          disabled={changes.isFetching}
          onClick={refreshChanges}
          size="xs"
          title={i18nT('review.refresh_changes')}
        >
          <ArrowPathIcon />
        </IconButton>
        {graph && (
          <GraphSyncActions
            projectId={projectId}
            graph={graph}
            onRefresh={refreshChanges}
            menu={
              <>
                <DropdownMenuItem
                  disabled={!index || !paths.length || update.isPending}
                  onSelect={() => stage(paths, true)}
                >
                  {i18nT('review.stage_all')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!index?.paths.length || update.isPending}
                  onSelect={() => index && stage(index.paths, false)}
                >
                  {i18nT('review.unstage_all')}
                </DropdownMenuItem>
              </>
            }
          />
        )}
      </div>
      {summary?.available && <CommitControls control={control} paths={paths} />}
      <div
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        data-slot="project-changes-content"
      >
        {summary && summary.warnings.length > 0 && (
          <details className="px-3 pb-1 text-ui-subhead text-ink-2">
            <summary>{i18nT('review.some_changes_could_not')}</summary>
            {summary.warnings.map((warning) => (
              <p className="wrap-anywhere" key={warning}>
                {warning}
              </p>
            ))}
          </details>
        )}
        {message && (
          <p className="px-3 py-1 text-ui-body text-ink-2" role="status">
            {message}
          </p>
        )}
        <ul aria-label={i18nT('review.change_file_list')} className="px-1 pb-1">
          {extra.map((path) => (
            <li key={path} className="flex h-7 items-center gap-2 px-2 text-ui-body">
              <span className="min-w-0 flex-1 truncate" title={path}>
                {path}
              </span>
              <span className="text-ui-subhead text-success">{i18nT('review.staged')}</span>
              <IconButton
                size="xs"
                aria-label={i18nT('review.unstage')}
                title={i18nT('review.unstage')}
                disabled={update.isPending}
                onClick={() => stage([path], false)}
              >
                <MinusIcon />
              </IconButton>
            </li>
          ))}
          {summary &&
            files.map((file) => {
              const tabId = reviewTabId({ kind: 'uncommitted', projectId, path: file.path });
              const newFile =
                file.status === 'added' ? storageJoin(summary.cwd, ...file.path.split('/')) : null;
              const active = newFile === null ? activeTab === tabId : activeFile === newFile;
              const name = basenameOf(file.path);
              const directory = dirnameOf(file.path);
              const icon = fileIconUrl(name);
              return (
                <li key={tabId} className="group flex items-center rounded-chip hover:bg-hover">
                  <button
                    aria-current={active || undefined}
                    className={cn(
                      'flex h-7 min-w-0 flex-1 cursor-default items-center gap-1.5 rounded-chip pr-2 pl-2 text-left text-ui-body outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
                      active ? 'bg-selected text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink',
                    )}
                    onClick={() => (newFile === null ? onOpen(tabId) : onOpenFile(newFile))}
                    title={file.path}
                    type="button"
                  >
                    {icon ? (
                      <img alt="" className="size-4 shrink-0" draggable={false} src={icon} />
                    ) : (
                      <DocumentIcon aria-hidden className="size-4 shrink-0 text-ink-2" />
                    )}
                    <span className="min-w-0 truncate">{name}</span>
                    {directory && (
                      <span className="min-w-0 truncate text-ui-subhead text-ink-2">
                        {directory}
                      </span>
                    )}
                    <span className="ml-auto">
                      <ChangeStatus status={file.status} />
                    </span>
                  </button>
                  {index && (
                    <IconButton
                      size="xs"
                      className={
                        staged.has(file.path)
                          ? 'text-success'
                          : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                      }
                      aria-label={i18nT(staged.has(file.path) ? 'review.unstage' : 'review.stage')}
                      title={i18nT(staged.has(file.path) ? 'review.unstage' : 'review.stage')}
                      disabled={update.isPending}
                      onClick={() => stage([file.path], !staged.has(file.path))}
                    >
                      {staged.has(file.path) ? <MinusIcon /> : <PlusIcon />}
                    </IconButton>
                  )}
                </li>
              );
            })}
        </ul>
      </div>
      {summary?.available && (
        <ProjectGraph
          activeTab={activeTab}
          key={projectId}
          onOpen={onOpen}
          onRefresh={refreshChanges}
          projectId={projectId}
        />
      )}
    </>
  );
}
