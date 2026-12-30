import type { ReactNode } from 'react';
import { cn } from '../cn';
import { Shimmer } from '../Shimmer';
import { FadeText, TraceDisclosure } from './Trace';

export type ToolStepStatus = 'running' | 'done' | 'error' | 'interrupted';

export type ToolStepProps = {
  status: ToolStepStatus;
  icon: ReactNode;
  label: string;
  target?: { text: string; title?: string; mono?: boolean };
  stats?: { added: number; deleted: number };
  progress?: { text: string; title?: string; keepVisible?: boolean };
  children: ReactNode;
};

export function ToolStep({
  status,
  icon,
  label,
  target,
  stats,
  progress,
  children,
}: ToolStepProps) {
  const running = status === 'running';
  return (
    <TraceDisclosure
      icon={icon}
      head={
        <>
          <span className="shrink-0">
            {running ? <Shimmer>{label}</Shimmer> : <span>{label}</span>}
          </span>
          {target?.text ? (
            <FadeText
              className={cn(target.mono && 'font-mono text-ui-chat-body')}
              title={target.title}
            >
              {target.text}
            </FadeText>
          ) : null}
          {stats && (status === 'done' || status === 'interrupted') && (
            <span className="shrink-0 font-mono text-ui-chat-body tabular-nums">
              <span className="text-success">+{stats.added}</span>{' '}
              <span className="text-danger">−{stats.deleted}</span>
            </span>
          )}
          {progress &&
            (progress.keepVisible ? (
              <span className="shrink-0 text-ui-chat-body" title={progress.title}>
                {progress.text}
              </span>
            ) : (
              <FadeText className="text-ui-chat-body" title={progress.title}>
                {progress.text}
              </FadeText>
            ))}
        </>
      }
    >
      {children}
    </TraceDisclosure>
  );
}

export function ToolGroup({
  summary,
  icon,
  running = false,
  children,
}: {
  summary?: string;
  icon?: ReactNode;
  running?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      {summary === undefined ? (
        children
      ) : (
        <TraceDisclosure
          icon={icon}
          head={
            <FadeText title={summary}>{running ? <Shimmer>{summary}</Shimmer> : summary}</FadeText>
          }
        >
          {children}
        </TraceDisclosure>
      )}
    </div>
  );
}
