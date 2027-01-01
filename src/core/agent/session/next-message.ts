import { chatInputLabel } from '../../protocol/chat-input';
import { suggestNextMessage } from '../pi';
import type { ConversationMessage } from '../prompt/next-message';
import { sessionBranch, sessionRunning } from './live';
import { splitMeta, textOf } from './projection';
import { modelChoice, row } from './store';

const RECENT_MESSAGES = 6;
const HEAD_LENGTH = 500;
const TAIL_LENGTH = 1500;

function excerpt(text: string) {
  return text.length > HEAD_LENGTH + TAIL_LENGTH
    ? `${text.slice(0, HEAD_LENGTH)}\n…\n${text.slice(-TAIL_LENGTH)}`
    : text;
}

function recentConversation(id: string) {
  return sessionBranch(id)
    .branch.flatMap((entry): ConversationMessage[] => {
      if (entry.type !== 'message') return [];
      const { message } = entry;
      if (message.role === 'assistant')
        return [
          {
            role: 'assistant',
            text: textOf(message.content.filter((block) => block.type === 'text')),
          },
        ];
      if (message.role !== 'user') return [];
      const { text, meta } = splitMeta(textOf(message.content));
      return [{ role: 'user', text: chatInputLabel(text, meta.tokens) }];
    })
    .filter(({ text }) => text.trim())
    .slice(-RECENT_MESSAGES)
    .map(({ role, text }) => ({ role, text: excerpt(text.trim()) }));
}

export async function suggestSessionMessage(id: string): Promise<string> {
  const meta = row(id);
  if (meta.archived || meta.parent_id || sessionRunning(id)) return '';
  const choice = modelChoice(meta);
  if (choice.kind !== 'ready') return '';
  const conversation = recentConversation(id);
  if (conversation.at(-1)?.role !== 'assistant') return '';
  return suggestNextMessage(
    { ...choice.selection, effort: choice.effortLevels[0] ?? null },
    conversation,
  );
}
