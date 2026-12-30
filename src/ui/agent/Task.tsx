import type { ReactNode } from 'react';
import { Button } from '../Button';
import { t } from '../i18n';
import { ToolCard } from './ToolCard';

export function SubagentCard({
  title,
  failed,
  prompt,
  reply,
  footer,
}: {
  title?: string;
  failed?: boolean;
  prompt?: string;
  reply?: ReactNode;
  footer?: { text: string; onOpen: () => void };
}) {
  return (
    <div className="mb-1 mt-1 min-w-0">
      <ToolCard
        bodyClassName="max-h-80 overflow-y-auto"
        failed={failed}
        footer={
          footer && (
            <div className="flex items-center gap-2 text-ui-subhead text-ink-2">
              <span>{footer.text}</span>
              <Button
                className="h-6 px-2 text-ui-subhead"
                size="sm"
                variant="ghost"
                onClick={footer.onOpen}
              >
                {t('ui.open_subagent_chat')}
              </Button>
            </div>
          )
        }
        input={prompt || undefined}
        title={title ?? ''}
      >
        {reply ? <div className="px-3 py-1.5 text-ui-chat-body">{reply}</div> : undefined}
      </ToolCard>
    </div>
  );
}
