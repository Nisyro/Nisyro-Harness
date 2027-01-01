import { useRef, useState } from 'react';
import {
  CommandLineIcon,
  DocumentIcon,
  GlobeAltIcon,
  PlusIcon,
  ShareIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline';
import { errorMessage } from '../../../core/protocol/contract';
import { t } from '../../../core/protocol/i18n';
import type { GroupNode, TabId } from '../../../core/protocol/workbench';
import { browserAction } from '../../../modules/browser/view';
import { useSubagents } from '../../../modules/chat/view';
import { documentTabId } from '../../../modules/document/view';
import { remoteNodeId } from '../../../modules/remotes/contract';
import { reviewTabId } from '../../../modules/review/view';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { useWorkspaceStore } from '../../../modules/workspace/view';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../../ui/DropdownMenu';
import { IconButton } from '../../../ui/IconButton';
import { SearchInput } from '../../../ui/SearchInput';
import { cn } from '../../../ui/cn';
import { fileIconUrl } from '../../../ui/file-icon-url';
import { menuItem } from '../../../ui/menu-styles';
import { walkGroups } from './layout-schema';
import { useWorkbenchLayout } from './layout-store';
import { useReferenceEntries } from './reference-entries';

type OpenTab = (tab: TabId) => void;
type Submenu = 'files' | 'subagents';

const menuWidth = 'w-60 max-w-(--radix-dropdown-menu-content-available-width)';

function MenuStatus({
  loading,
  error,
  empty,
}: {
  loading: boolean;
  error?: Error | null;
  empty: string;
}) {
  return (
    <p className={cn(menuItem, 'text-ink-2 wrap-anywhere')} role="status">
      {error ? errorMessage(error) : loading ? t('shell.tab_loading') : empty}
    </p>
  );
}

const pageSize = 50;

function FileChoices({
  project,
  sessionId,
  open,
}: {
  project?: WorkspaceEntry;
  sessionId: string | null;
  open: OpenTab;
}) {
  const { files, loading, error } = useReferenceEntries(
    sessionId,
    project?.id ?? null,
    project?.path ?? null,
  );
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const results = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase().replaceAll('\\', '/');
  const matches = files.filter(({ title }) => title.toLowerCase().includes(query));
  const select = (key: string) =>
    open(documentTabId(project?.remoteId ? remoteNodeId(project.id, key) : key));
  return (
    <>
      <SearchInput
        aria-label={t('review.search_files')}
        placeholder={t('review.search_files')}
        className="m-1 shrink-0"
        value={search}
        autoFocus
        onChange={(event) => {
          setSearch(event.target.value);
          setLimit(pageSize);
          if (results.current) results.current.scrollTop = 0;
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' || event.key === 'Tab') return;
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          const first = results.current?.querySelector<HTMLElement>('[role="menuitem"]');
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            first?.focus();
          }
          if (event.key === 'Enter') first?.click();
        }}
      />
      <div ref={results} className="min-h-0 overflow-y-auto">
        {!matches.length && (
          <MenuStatus
            loading={loading}
            error={error}
            empty={query ? t('shell.no_matching_files') : t('shell.no_files')}
          />
        )}
        {matches.slice(0, limit).map(({ key, title }) => {
          const name = title.slice(title.lastIndexOf('/') + 1);
          const directory = title.slice(0, title.length - name.length);
          const icon = fileIconUrl(name);
          return (
            <DropdownMenuItem key={key} title={title} textValue={name} onSelect={() => select(key)}>
              {icon ? <img alt="" className="size-4 shrink-0" src={icon} /> : <DocumentIcon />}
              <span className="min-w-0 truncate">{name}</span>
              {directory && (
                <span className="min-w-0 truncate text-ui-subhead text-ink-2">{directory}</span>
              )}
            </DropdownMenuItem>
          );
        })}
        {matches.length > limit && (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              setLimit(limit + pageSize);
            }}
          >
            {t('shell.more_files')}
          </DropdownMenuItem>
        )}
      </div>
    </>
  );
}

function SubagentChoices({ open }: { open: OpenTab }) {
  const root = useWorkbenchLayout((state) => state.root);
  const ids = walkGroups(root).flatMap((group) =>
    group.tabs.filter((tab) => tab.startsWith('chat:')).map((tab) => tab.slice(5)),
  );
  const { agents, loading, error } = useSubagents(ids);
  if (!agents.length)
    return <MenuStatus loading={loading} error={error} empty={t('shell.no_subagents')} />;
  return agents.map(({ id, label }) => (
    <DropdownMenuItem key={id} title={label} onSelect={() => open(`chat:${id}`)}>
      <span className="truncate">{label}</span>
    </DropdownMenuItem>
  ));
}

export function NewTabMenu({ group }: { group: GroupNode }) {
  const [submenu, setSubmenu] = useState<Submenu | null>(null);
  const submenuProps = (name: Submenu) => ({
    open: submenu === name,
    onOpenChange: (visible: boolean) =>
      setSubmenu((current) => (visible ? name : current === name ? null : current)),
  });
  const owner = useWorkbenchLayout((state) => state.owner);
  const project = useWorkspaceStore((state) =>
    owner?.kind === 'project'
      ? state.workspace.entries.find((entry) => entry.id === owner.id && entry.kind === 'project')
      : undefined,
  );
  const sessionId = owner?.kind === 'session' ? owner.id : null;
  const open = (tab: TabId) => {
    const layout = useWorkbenchLayout.getState();
    layout.openTab(tab, group.id);
    layout.keepTab(tab, group.id);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          data-new-tab=""
          className="my-1 rounded-full data-[state=open]:bg-selected"
          aria-label={t('shell.new_tab')}
          title={t('shell.new_tab')}
        >
          <PlusIcon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={menuWidth}>
        <DropdownMenuItem
          data-new-terminal=""
          disabled={!project || !window.nisyro}
          onSelect={() => project && open(`terminal:${project.id}`)}
        >
          <CommandLineIcon />
          {t('shell.tab_terminal')}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-browser-open=""
          onSelect={() => {
            useWorkbenchLayout.getState().focusGroup(group.id);
            browserAction({ type: 'open' });
          }}
        >
          <GlobeAltIcon />
          {t('browser.title')}
        </DropdownMenuItem>
        <DropdownMenuSub {...submenuProps('files')}>
          <DropdownMenuSubTrigger hideChevron>
            <DocumentIcon />
            {t('shell.tab_file')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className={`${menuWidth} flex max-h-80 flex-col overflow-hidden`}>
            <FileChoices project={project} sessionId={sessionId} open={open} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          disabled={!project?.path || Boolean(project.remoteId)}
          onSelect={() => project && open(reviewTabId({ kind: 'changes', projectId: project.id }))}
        >
          <ShareIcon />
          {t('review.project_changes')}
        </DropdownMenuItem>
        <DropdownMenuSub {...submenuProps('subagents')}>
          <DropdownMenuSubTrigger hideChevron>
            <UserGroupIcon />
            {t('ui.subagents')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className={`${menuWidth} max-h-80`}>
            <SubagentChoices open={open} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
