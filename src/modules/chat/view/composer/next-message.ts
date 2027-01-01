import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { chatClient, onAgentEvent } from '../client';
import { useChatDisplay } from '../display-settings';
import { useMessageQueues } from '../session/message-queue';

export const useFinishedReplies = create<Record<string, string>>(() => ({}));

onAgentEvent('run-event', ({ sessionId, status }) => {
  const { [sessionId]: _, ...rest } = useFinishedReplies.getState();
  useFinishedReplies.setState(
    status === 'completed' || status === 'waiting_input'
      ? { ...rest, [sessionId]: crypto.randomUUID() }
      : rest,
    true,
  );
});

export function useNextMessage(sessionId: string, idle: boolean): string | null {
  const shown = useChatDisplay((state) => state.nextMessage);
  const reply = useFinishedReplies((state) => state[sessionId]);
  const queued = useMessageQueues((state) => Boolean(state[sessionId]?.items.length));
  const enabled = shown && idle && !queued && reply !== undefined && Boolean(window.nisyro);
  const { data } = useQuery({
    queryKey: ['chat', 'next-message', sessionId, reply],
    queryFn: () => chatClient.suggestNextMessage(sessionId),
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return (enabled && data) || null;
}
