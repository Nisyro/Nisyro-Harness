import { createContext, useContext, useState, type ReactNode } from 'react';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChatComment, ChatMediaView } from '../../../core/protocol/agent';
import type { BrowserCommentLink, TabId } from '../../../core/protocol/workbench';
import { errorMessage } from '../../../core/protocol/contract';
import { useBrowser, BrowserOverlay } from '../../../modules/browser/view';
import {
  chatClient,
  ChatTab,
  removeChatCommentById,
  upsertChatComment,
  useChatTabSource,
  type ChatDraftComment,
} from '../../../modules/chat/view';
import { chatStorageSessionId, useWorkspaceStore } from '../../../modules/workspace/view';
import { Spinner } from '../../../ui/Spinner';
import { showToast } from '../../../ui/Toast';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { findGroup, walkGroups } from './layout-schema';
import { useWorkbenchLayout } from './layout-store';
import { t } from '../../../core/protocol/i18n';

export type TabQuoteInput = ChatComment & {
  id?: string;
  preview?: string;
  source?: BrowserCommentLink;
};

export type TabQuote = (comment: TabQuoteInput, image?: ChatMediaView) => void;
export type TabRemoveQuote = (commentId: string) => void;

type TabChatContextValue = {
  onQuote: TabQuote;
  onRemoveQuote: TabRemoveQuote;
  bottomInset: number;
};

const TabChatContext = createContext<TabChatContextValue | null>(null);

function resolveTabContextKey(tabId: TabId, entries: { id: string; path?: string }[]) {
  if (tabId.startsWith('document:')) {
    const entryId = tabId.slice('document:'.length);
    return entries.find((entry) => entry.id === entryId)?.path ?? entryId;
  }
  return tabId;
}

function resolveLinkedSession(
  tabId: TabId,
  path: string,
  documentSessionId: string | null | undefined,
  directory: string,
  scope?: string,
) {
  if (tabId.startsWith('document:')) {
    return documentSessionId ?? (directory ? chatStorageSessionId(directory, path) : null);
  }
  if (tabId.startsWith('browser:')) {
    if (scope && !scope.startsWith('project-')) return scope;
  }
  return null;
}

export function WorkbenchTabChat({
  tabId,
  groupId,
  showFloating,
  children,
}: {
  tabId: TabId;
  groupId: string;
  showFloating: boolean;
  children: (onQuote: TabQuote, bottomInset: number, onRemoveQuote: TabRemoveQuote) => ReactNode;
}) {
  const owner = useWorkbenchLayout((state) => state.owner);
  const { document } = useChatTabSource();
  const root = useWorkbenchLayout((state) => state.root);
  const maximized = useWorkbenchLayout((state) => state.maximized);
  const directory = useWorkspaceStore((state) => state.workspace.directory);
  const path = useWorkspaceStore((state) => resolveTabContextKey(tabId, state.workspace.entries));
  const browser = tabId.startsWith('browser:');
  const scope = useBrowser((state) =>
    browser ? state.pages[tabId.slice('browser:'.length)]?.scope : undefined,
  );
  const linkedSession = resolveLinkedSession(tabId, path, document?.sessionId, directory, scope);
  const projectId = owner?.kind === 'project' && (browser || !linkedSession) ? owner.id : null;
  const preferred = browser && projectId ? linkedSession : null;
  const opened = projectId
    ? walkGroups(root).flatMap((group) =>
        group.tabs.filter((tab) => tab.startsWith('chat:')).map((tab) => tab.slice(5)),
      )
    : [];
  const key = JSON.stringify([projectId, path]);
  const selected = useWorkbenchLayout((state) => state.documentChatSessions[key]);
  if (preferred && !opened.includes(preferred)) opened.push(preferred);
  const requested = selected ?? preferred ?? undefined;
  const queryKey = ['chat', 'projectFileSessions', projectId, path, opened] as const;
  const options = queryOptions({
    queryKey: [...queryKey, requested],
    queryFn: () =>
      chatClient.projectFileSessions({ projectId: projectId!, path, opened, selected: requested }),
    networkMode: 'always',
    gcTime: 0,
    retry: false,
  });
  const client = useQueryClient();
  const inference = useQuery({ ...options, enabled: projectId !== null });
  const [expandedOnSwitch, setExpandedOnSwitch] = useState(false);
  const select = (id: string, expanded: boolean) => {
    setExpandedOnSwitch(expanded);
    if (inference.data)
      client.setQueryData([...queryKey, id], { ...inference.data, sessionId: id });
    useWorkbenchLayout.setState((state) => ({
      documentChatSessions: { ...state.documentChatSessions, [key]: id },
    }));
  };
  const draftOptions = queryOptions({
    queryKey: ['chat', 'project-file-draft', projectId, path],
    queryFn: () => chatClient.createProjectFileSession(projectId!),
    networkMode: 'always',
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const needsDraft =
    projectId !== null && ((!opened.length && !selected) || inference.data?.sessionId === null);
  const draft = useQuery({ ...draftOptions, enabled: needsDraft });
  const maximizedGroup = maximized ? findGroup(root, maximized) : null;
  const visibleGroups = maximizedGroup ? [maximizedGroup] : walkGroups(root);
  const visibleChatTab = visibleGroups.find((group) => group.active?.startsWith('chat:'))?.active;
  const visibleChatSessionId = visibleChatTab ? visibleChatTab.slice(5) : null;
  const sessionId = projectId
    ? (inference.data?.sessionId ?? (needsDraft ? draft.data : undefined))
    : (linkedSession ?? (owner?.kind === 'session' ? owner.id : undefined));
  const [reveal, setReveal] = useState<ChatDraftComment>();
  const [bottomInset, setBottomInset] = useState(0);
  const docked = visibleChatSessionId !== null;
  const activeFloating = !docked && showFloating;
  const quoteSession = docked ? (linkedSession ?? visibleChatSessionId) : sessionId;

  const quote = async (comment: TabQuoteInput, image?: ChatMediaView) => {
    try {
      const id =
        quoteSession ??
        (projectId
          ? ((await client.fetchQuery(options)).sessionId ??
            (await client.fetchQuery(draftOptions)))
          : null);
      if (id) {
        upsertChatComment(id, comment, image);
        setReveal(comment);
      }
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('shell.couldn_t_open_chat_2'),
        description: errorMessage(cause),
      });
    }
  };

  const removeQuote = (commentId: string) => {
    if (quoteSession) removeChatCommentById(quoteSession, commentId);
  };

  const onQuote: TabQuote = (comment, image) => void quote(comment, image);
  const effectiveInset = activeFloating ? bottomInset : 0;
  const floating =
    activeFloating &&
    (sessionId ? (
      <ErrorBoundary key={sessionId} title={t('shell.floating_chat_error')}>
        <ChatTab
          tabId={`chat:${sessionId}`}
          groupId={groupId}
          floating
          initiallyExpanded={expandedOnSwitch}
          onCompactInset={tabId.startsWith('browser:') ? undefined : setBottomInset}
          reveal={reveal}
          sessionPicker={
            projectId && inference.data?.sessions.length
              ? { sessions: inference.data.sessions, onSelect: select }
              : undefined
          }
        />
      </ErrorBoundary>
    ) : (
      <div
        data-floating-chat=""
        className="absolute inset-x-app-inset bottom-app-inset z-drawer mx-auto flex min-h-floating-chat-row max-w-floating-chat items-center gap-2 rounded-floating-chat bg-surface p-floating-chat-inset text-ui-body text-ink-2 shadow-raised touch:rounded-floating-chat-touch touch:p-floating-chat-inset-touch in-data-wallpaper:glass-thick"
        role="status"
      >
        {inference.isError || draft.isError ? (
          t('shell.couldn_t_open_chat_2')
        ) : (
          <>
            <Spinner /> {t('shell.opening_chat')}
          </>
        )}
      </div>
    ));

  return (
    <TabChatContext.Provider
      value={{ onQuote, onRemoveQuote: removeQuote, bottomInset: effectiveInset }}
    >
      {children(onQuote, effectiveInset, removeQuote)}
      {floating && tabId.startsWith('browser:') ? (
        <BrowserOverlay kind="chat">{floating}</BrowserOverlay>
      ) : (
        floating
      )}
    </TabChatContext.Provider>
  );
}

export function DocumentChat({
  entryId,
  groupId,
  children,
}: {
  entryId: string;
  groupId: string;
  children: (
    onQuote: (comment: ChatComment, image?: ChatMediaView) => void,
    bottomInset: number,
  ) => ReactNode;
}) {
  const inherited = useContext(TabChatContext);
  if (inherited) return children(inherited.onQuote, inherited.bottomInset);
  return (
    <WorkbenchTabChat tabId={`document:${entryId}`} groupId={groupId} showFloating>
      {children}
    </WorkbenchTabChat>
  );
}
