import { useQueries } from '@tanstack/react-query';
import { chatClient } from '../client';
import { useSessions } from '../session/sessions';
import { sessionTasks } from './session-tasks';
import { useTaskHistory } from './task-history';

export function taskHistoryQuery(sessionId: string, revision: number | undefined) {
  return {
    queryKey: ['chat', 'task-history', sessionId, revision],
    queryFn: () => chatClient.taskHistory(sessionId),
    gcTime: 0,
  };
}

export function useSubagents(sessionIds: string[]) {
  const chats = useSessions((state) => state.chats);
  const cleared = useTaskHistory((state) => state.clearedBefore);
  const parents = [...new Set(sessionIds.map((id) => chats[id]?.subagent?.parentId ?? id))];
  const history = useQueries({
    queries: parents.map((id) => ({
      ...taskHistoryQuery(id, chats[id]?.revision),
      enabled: Boolean(window.nisyro),
    })),
  });
  const tasks = parents.flatMap((id, index) => {
    const chat = chats[id];
    const stored = history[index]?.data ?? [];
    return chat ? sessionTasks(chat, undefined, stored, cleared[id]) : stored;
  });
  return {
    agents: tasks.filter((task) => task.kind === 'subagent'),
    loading: history.some((query) => query.isLoading),
    error: history.find((query) => query.error)?.error,
  };
}
