'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { Collapse, CollapseChevron } from '../Collapse';
import { fadeIn } from '../motion';
import { Shimmer } from '../Shimmer';
import { useNow } from '../use-now';
import { ThinkingMark } from './ThinkingMark';
import { t } from '../i18n';

const toggleClass =
  'group/row flex h-7 w-full min-w-0 items-center gap-2 text-left text-ui-chat-body text-ink-2 transition-colors duration-base hover:text-ink focus-visible:outline-none focus-visible:text-ink aria-expanded:text-ink';

const nestedClass = 'ml-1.75 border-l border-line pl-4';

const chevronClass = 'opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100';

export function TraceDisclosure({
  head,
  icon,
  defaultOpen = false,
  children,
}: {
  head: ReactNode;
  icon?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  return (
    <div className="my-1 min-w-0">
      <button
        type="button"
        aria-expanded={open}
        data-trace-toggle
        onClick={() => setToggled(!open)}
        className={toggleClass}
      >
        {icon && (
          <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
            {icon}
          </span>
        )}
        <span className="flex min-w-0 items-center gap-1">{head}</span>
        <CollapseChevron className={chevronClass} open={open} />
      </button>
      <Collapse className={nestedClass} open={open}>
        <div className="min-w-0 pb-2">{children}</div>
      </Collapse>
    </div>
  );
}

export type TraceRunning = {
  current: ReactNode;
  startedAt: number;
  keepLast: boolean;
  formatElapsed: (ms: number) => string;
};

function markOverflow(node: HTMLSpanElement) {
  if (typeof ResizeObserver === 'undefined') return;
  const update = () => node.toggleAttribute('data-overflow', node.scrollWidth > node.clientWidth);
  update();
  const observer = new ResizeObserver(update);
  observer.observe(node);
  return () => observer.disconnect();
}

export function FadeText({
  className,
  title,
  children,
}: {
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      ref={markOverflow}
      title={title}
      className={cn(
        'min-w-0 overflow-hidden whitespace-nowrap data-overflow:mask-r-from-80%',
        className,
      )}
    >
      {children}
    </span>
  );
}

function RunningElapsed({ running }: { running: TraceRunning }) {
  const now = useNow(1000);
  return (
    <>
      {t('ui.working', {
        elapsed: running.formatElapsed(Math.max(0, now - running.startedAt)),
      })}
    </>
  );
}

export function Trace({
  defaultExpanded = false,
  blocks,
  foldLabel,
  foldAll = false,
  running,
}: {
  blocks: { key: number | string; node: ReactNode; reply?: boolean }[];
  foldLabel?: string;
  foldAll?: boolean;
  defaultExpanded?: boolean;
  running?: TraceRunning;
}) {
  const [override, setExpanded] = useState<boolean>();
  const expanded = override ?? defaultExpanded;
  const lastIndex = blocks.length - 1;
  const waiting = blocks.length === 0;
  const folded = running
    ? running.keepLast
      ? lastIndex
      : blocks.length
    : foldLabel === undefined
      ? 0
      : foldAll
        ? blocks.length
        : lastIndex;
  const foldedBlocks = blocks.slice(0, folded);
  const hasIntermediateReply = !running && foldedBlocks.some((block) => block.reply);
  const renderFoldedBlocks = () => {
    if (!running && hasIntermediateReply)
      return foldedBlocks.map(({ key, node }) => <Fragment key={key}>{node}</Fragment>);
    const rendered: ReactNode[] = [];
    let run: { key: number | string; node: ReactNode }[] = [];
    const flush = () => {
      if (!run.length) return;
      rendered.push(
        <div key={`nest:${run[0]!.key}`} className={nestedClass}>
          {run.map(({ key, node }) => (
            <Fragment key={key}>{node}</Fragment>
          ))}
        </div>,
      );
      run = [];
    };
    for (const block of foldedBlocks) {
      if (block.reply) {
        flush();
        rendered.push(<Fragment key={block.key}>{block.node}</Fragment>);
      } else {
        run.push(block);
      }
    }
    flush();
    return rendered;
  };
  return (
    <div aria-label={t('ui.conversation_activity')} className="min-w-0 text-ui-chat-body">
      {running && (folded > 0 || waiting) && (
        <button
          type="button"
          aria-expanded={waiting ? undefined : expanded}
          data-trace-toggle
          disabled={waiting}
          onClick={() => setExpanded(!expanded)}
          className={cn(toggleClass, 'my-1 w-auto max-w-full disabled:pointer-events-none')}
        >
          <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
            <ThinkingMark />
          </span>
          <span
            key={typeof running.current === 'string' ? running.current : undefined}
            ref={markOverflow}
            className={cn(fadeIn, 'min-w-0 overflow-hidden data-overflow:mask-r-from-80%')}
          >
            <Shimmer className="whitespace-nowrap">
              {expanded && !waiting ? <RunningElapsed running={running} /> : running.current}
            </Shimmer>
          </span>
          {!waiting && <CollapseChevron className={cn('-ml-1', chevronClass)} open={expanded} />}
        </button>
      )}
      {!running && foldLabel !== undefined && (
        <button
          type="button"
          aria-expanded={expanded}
          data-trace-toggle
          onClick={() => setExpanded(!expanded)}
          className={cn(toggleClass, 'my-1 w-auto max-w-full gap-1')}
        >
          <FadeText>{foldLabel}</FadeText>
          <CollapseChevron className={chevronClass} open={expanded} />
        </button>
      )}
      {folded > 0 && expanded && <div className={fadeIn}>{renderFoldedBlocks()}</div>}
      {blocks.slice(folded).map(({ key, node }) => (
        <Fragment key={key}>{node}</Fragment>
      ))}
    </div>
  );
}
