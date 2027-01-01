import { referenceEntryCandidates } from '../../../modules/chat/view';
import { storageJoin, useWorkspaceStore } from '../../../modules/workspace/view';
import { useLocalReferenceFiles, useRemoteReferenceFiles } from '../navigation/remote-references';
import { chatSharePath, chatUploadsPath } from './share-library';

export function useReferenceEntries(
  sessionId: string | null,
  projectId: string | null,
  cwd: string | null,
) {
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const remote = entries.find((item) => item.id === projectId)?.remoteId;
  const remoteEntries = useRemoteReferenceFiles(remote ? projectId : null);
  const directory = useWorkspaceStore((state) => state.workspace.directory);
  const chat = projectId === null && sessionId && directory ? { directory, sessionId } : null;
  const root = chat
    ? chatSharePath(chat.directory, chat.sessionId)
    : projectId === null
      ? null
      : cwd;
  const privacy = chat && storageJoin(chat.directory, 'chat-sessions', chat.sessionId);
  const localFiles = useLocalReferenceFiles(remote ? null : root);
  const uploads = useLocalReferenceFiles(chat && chatUploadsPath(chat.directory, chat.sessionId));
  const files = [
    ...referenceEntryCandidates(
      [
        ...new Map(
          [...entries, ...(localFiles.data ?? [])].map((item) => [item.id, item]),
        ).values(),
      ],
      root,
      projectId,
      remote,
      remoteEntries.data ?? [],
    ),
    ...referenceEntryCandidates(uploads.data ?? [], privacy, null, null, []),
  ];
  const queries = [localFiles, remoteEntries, uploads];
  return {
    files,
    loading: queries.some((query) => query.isLoading),
    error: queries.find((query) => query.error)?.error,
  };
}
