'use client';

import { memo, useState, type ReactNode } from 'react';
import { CheckIcon as Check, DocumentDuplicateIcon as Copy } from '@heroicons/react/24/outline';
import { cn } from '../cn';

export type ToolCardProps = {
  icon?: ReactNode;
  title: string;
  titleTooltip?: string;
  input?: string;
  stats?: { added: number; deleted: number };
  copyText?: string;
  failed?: boolean;
  bodyClassName?: string;
  footer?: ReactNode;
  children?: ReactNode;
};

function markVerticalFade(node: HTMLDivElement) {
  const update = () => {
    node.toggleAttribute('data-fade-top', node.scrollTop > 2);
    node.toggleAttribute(
      'data-fade-bottom',
      node.scrollTop + node.clientHeight < node.scrollHeight - 2,
    );
  };
  update();
  node.addEventListener('scroll', update, { passive: true });
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
  observer?.observe(node);
  if (node.firstElementChild) observer?.observe(node.firstElementChild);
  return () => {
    node.removeEventListener('scroll', update);
    observer?.disconnect();
  };
}

export function ToolCard({
  icon,
  title,
  titleTooltip,
  input,
  stats,
  copyText,
  failed = false,
  bodyClassName,
  footer,
  children,
}: ToolCardProps) {
  const [copied, setCopied] = useState(false);
  const [inputExpanded, setInputExpanded] = useState(false);
  const hasBody = children !== undefined && children !== null && children !== false;

  const copy = () => {
    void navigator.clipboard
      .writeText(copyText ?? '')
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch((error: unknown) => console.error('Copy failed', error));
  };

  return (
    <div className="relative w-full overflow-hidden rounded-card bg-surface shadow-card">
      {failed && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-error-indicator bg-danger"
        />
      )}

      <div
        className={cn(
          'flex items-center px-3 text-ui-subhead text-ink-2',
          input ? 'gap-1.5 pt-2 pb-0.5' : cn('gap-2 py-1.5', hasBody && 'border-b border-line'),
        )}
      >
        {icon}
        <span
          className={cn(
            'min-w-0 truncate leading-normal',
            input ? 'font-medium text-ink-2' : 'font-medium text-ink',
          )}
          title={titleTooltip ?? title}
        >
          {title}
        </span>
        {stats && (
          <span className="ml-auto inline-flex shrink-0 items-center gap-2 tabular-nums">
            <span className="text-success">+{stats.added}</span>
            <span className="text-danger">-{stats.deleted}</span>
          </span>
        )}
        {copyText !== undefined && (
          <button
            type="button"
            aria-label="Copy code"
            onClick={copy}
            className={cn(
              '-mr-1 ml-auto flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-chip px-1.5 text-ui-subhead font-medium transition-colors duration-fast hover:bg-hover',
              copied ? 'text-success' : 'text-ink-2 hover:text-ink',
            )}
          >
            {copied ? (
              <Check aria-hidden className="size-3.5" />
            ) : (
              <Copy aria-hidden className="size-3.5" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
      {input && (
        <div className="px-3 pb-1.5">
          {inputExpanded ? (
            <div
              ref={markVerticalFade}
              data-tool-input-scroll
              className="max-h-40 overflow-y-auto data-fade-top:mask-t-from-88% data-fade-bottom:mask-b-from-88%"
            >
              <button
                type="button"
                aria-expanded
                data-tool-input-toggle
                onClick={() => setInputExpanded(false)}
                className="block w-full cursor-pointer text-left font-mono text-ui-chat-body leading-snug whitespace-pre-wrap break-words text-ink"
              >
                {input}
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-expanded={false}
              data-tool-input-toggle
              onClick={() => setInputExpanded(true)}
              className="line-clamp-2 w-full cursor-pointer text-left font-mono text-ui-chat-body leading-snug whitespace-pre-wrap break-words text-ink"
            >
              {input}
            </button>
          )}
        </div>
      )}
      {hasBody && (
        <div className={cn(input && 'border-t border-line')}>
          <div
            ref={markVerticalFade}
            data-tool-card-body
            className={cn(
              bodyClassName ?? 'max-h-40 overflow-y-auto',
              'data-fade-top:mask-t-from-88% data-fade-bottom:mask-b-from-88%',
            )}
          >
            {children}
          </div>
        </div>
      )}
      {footer && <div className="border-t border-line px-3 py-1.5">{footer}</div>}
    </div>
  );
}

export const ToolOutput = memo(function ToolOutput({ text }: { text: string }) {
  return (
    <pre className="px-3 py-1.5 font-mono text-ui-chat-body leading-snug whitespace-pre-wrap break-words text-ink-2">
      {text}
    </pre>
  );
});
