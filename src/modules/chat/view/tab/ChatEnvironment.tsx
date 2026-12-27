import type { ReactNode } from 'react';
import { TaskPanelSection } from '../../../../ui/agent/BackgroundTasks';
import {
  DocumentDuplicateIcon,
  EllipsisHorizontalIcon,
  FolderIcon,
  Square2StackIcon,
} from '@heroicons/react/24/outline';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import { BranchIcon } from '../../../../ui/BranchIcon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../ui/DropdownMenu';
import { IconButton } from '../../../../ui/IconButton';
import { showToast } from '../../../../ui/Toast';
import { DiffCountsLabel } from '../../../../ui/agent/Changes';
import { basenameOf, dirnameOf, useProjectChanges } from '../../../review/view';
import type { WorkspaceEntry } from '../../../workspace/contract';
import { OpenProjectItems } from './ChatSessionMenu';

function CopyItem({ label, text }: { label: string; text: string }) {
  return (
    <DropdownMenuItem
      disabled={!text}
      onSelect={() =>
        void navigator.clipboard.writeText(text).catch((error: unknown) =>
          showToast({
            variant: 'error',
            title: t('chat.copy_failed'),
            description: errorMessage(error),
          }),
        )
      }
    >
      <Square2StackIcon />
      {label}
    </DropdownMenuItem>
  );
}

function EnvironmentRow({
  label,
  menu,
  children,
}: {
  label: string;
  menu: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-control-xs min-w-0 items-center gap-1 pr-1 text-ui-callout text-ink">
      <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1">{children}</div>
      {menu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton size="xs" aria-label={label} title={label}>
              <EllipsisHorizontalIcon />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function LocalProject({ projectId }: { projectId: string }) {
  const { changes, summary, branchName, branch } = useProjectChanges(projectId);
  let label =
    branchName ?? (branch.isPending ? t('chat.read_branch') : t('chat.unable_to_read_branch'));
  if (changes.isError) label = errorMessage(changes.error);
  else if (!summary) label = t('review.reading_changes');
  else if (!summary.available)
    label =
      summary.reason === 'git-unavailable'
        ? t('review.git_command_not_found')
        : t('review.this_directory_is_not');
  const available = summary?.available && !changes.isError;
  const counts = summary?.files.reduce(
    (sum, file) => ({
      added: sum.added + (file.stat?.added ?? 0),
      deleted: sum.deleted + (file.stat?.deleted ?? 0),
    }),
    { added: 0, deleted: 0 },
  );
  return (
    <>
      <EnvironmentRow
        label={t('chat.branch')}
        menu={
          available &&
          (branch.data || summary.head) && (
            <>
              {available && branch.data && (
                <CopyItem label={t('chat.copy_branch_name')} text={branch.data} />
              )}
              {available && summary.head && (
                <CopyItem label={t('review.copy_commit_hash')} text={summary.head} />
              )}
            </>
          )
        }
      >
        <BranchIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate" title={label}>
          {label}
        </span>
        {available && (
          <span className="shrink-0 text-ui-caption text-ink-2">
            {t('shell.project_directory')}
          </span>
        )}
      </EnvironmentRow>
      {available && counts && (
        <EnvironmentRow
          label={t('chat.local_changes')}
          menu={
            <CopyItem
              label={t('chat.copy_changed_paths')}
              text={summary.files.map((file) => file.path).join('\n')}
            />
          }
        >
          <DocumentDuplicateIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t('chat.local_changes')}</span>
          <DiffCountsLabel className="shrink-0 text-ui-caption" counts={counts} />
        </EnvironmentRow>
      )}
    </>
  );
}

export function ChatEnvironment({
  project,
  cwd,
}: {
  project?: WorkspaceEntry;
  cwd: string | null;
}) {
  const path = project?.path || cwd || '';
  const name = project?.name || t('chat.general_chats');
  const parent = name === basenameOf(path) ? dirnameOf(path) : path;
  return (
    <TaskPanelSection title={t('chat.environment')}>
      <EnvironmentRow
        label={project ? t('shell.project_directory') : t('shell.working_directory')}
        menu={
          <>
            <CopyItem label={t('chat.copy_path')} text={path} />
            {project?.kind === 'project' && <OpenProjectItems project={project} />}
          </>
        }
      >
        <FolderIcon className="size-4 shrink-0" />
        <span className="flex min-w-0 flex-1 items-baseline gap-2" title={path}>
          <span className="min-w-0 truncate">{name}</span>
          {project && parent && (
            <span className="min-w-0 flex-1 truncate text-ui-caption text-ink-2">· {parent}</span>
          )}
        </span>
        {project?.remoteId && (
          <span className="shrink-0 text-ui-caption text-ink-2">{t('shell.remote_project')}</span>
        )}
      </EnvironmentRow>
      {project?.kind === 'project' && !project.remoteId && <LocalProject projectId={project.id} />}
    </TaskPanelSection>
  );
}
