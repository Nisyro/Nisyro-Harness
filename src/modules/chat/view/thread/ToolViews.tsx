import { t as i18nT } from '../../../../core/protocol/i18n';
import { Suspense } from 'react';
import type { AgentToolResult, SubagentDetails } from '../../../../core/protocol/agent';
import {
  CodeBracketIcon as CodeXml,
  CommandLineIcon as Terminal,
} from '@heroicons/react/24/outline';
import { ToolCard, ToolOutput } from '../../../../ui/agent/ToolCard';
import { FileIcon } from '../../../../ui/FileIcon';
import { openLightbox } from '../../../../ui/Lightbox';
import { SubagentCard } from '../../../../ui/agent/Task';
import { CodeFileCard, EditDiffCard } from '../../../review/view';
import { agentClient } from '../client';
import type { Navigate } from '../../../../app/module';
import { useChatTabSource } from '../ChatSource';
import { useSessions } from '../session/sessions';
import { ChatMarkdown } from './Markdown';

function Caption({ children }: { children: React.ReactNode }) {
  return <p className="text-ui-chat-body text-ink-2">{children}</p>;
}

type ViewProps = { result: AgentToolResult; failed: boolean };

function outputText(result: AgentToolResult): string {
  return result.output?.text ?? '';
}

function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function isArgumentsOmitted(result: AgentToolResult): boolean {
  const details = result.output?.details;
  return Boolean(
    details &&
    typeof details === 'object' &&
    (details as { argumentsOmitted?: unknown }).argumentsOmitted === true,
  );
}

function formatOutput(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length > 65_536 || (!trimmed.startsWith('{') && !trimmed.startsWith('[')))
    return text;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') return JSON.stringify(parsed, null, 2);
  } catch {
    return text;
  }
  return text;
}

function formatCommandOutput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return raw;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (typeof record.output === 'string' || typeof record.error === 'string') {
        const joined = [record.output, record.error]
          .filter((item): item is string => typeof item === 'string' && item.length > 0)
          .join('\n');
        return joined || raw;
      }
    }
  } catch {
    return raw;
  }
  return raw;
}

function formatInputValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return JSON.stringify(value);
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key}: ${typeof item === 'string' ? item : JSON.stringify(item)}`)
      .join('\n');
  }
  return '';
}

function CommandView({ result, failed }: ViewProps) {
  const command = (result.input as { command?: string } | null)?.command ?? '';
  const stdout = outputText(result);
  if (!command && !stdout) return null;
  const displayOutput = stdout ? formatCommandOutput(stdout) : '';
  const copyText = [command, displayOutput].filter(Boolean).join('\n\n');

  return (
    <div className="mb-1 mt-1 min-w-0">
      <ToolCard
        copyText={copyText}
        failed={failed}
        icon={<Terminal aria-hidden className="size-3.5 shrink-0 text-ink-2" />}
        input={command ? `$ ${command}` : undefined}
        title={i18nT('chat.command')}
      >
        {displayOutput ? <ToolOutput text={displayOutput} /> : undefined}
      </ToolCard>
    </div>
  );
}

function ReadView({ result, title, failed }: ViewProps & { title: string }) {
  const text = outputText(result);
  if (!text) return null;
  return (
    <Suspense fallback={null}>
      <div className="mb-1 mt-1 min-w-0 space-y-1.5">
        <CodeFileCard content={text} failed={failed} path={title} />
      </div>
    </Suspense>
  );
}

function TextView({ result, title, input, failed }: ViewProps & { title: string; input?: string }) {
  const text = outputText(result);
  if (!text && !input) return null;
  return (
    <div className="mb-1 mt-1 min-w-0">
      <ToolCard
        copyText={text || undefined}
        failed={failed}
        icon={<CodeXml aria-hidden className="size-3.5 shrink-0 text-ink-2" />}
        input={input || undefined}
        title={title}
      >
        {text ? <ToolOutput text={formatOutput(text)} /> : undefined}
      </ToolCard>
    </div>
  );
}

function ImageView({ result }: ViewProps) {
  const image = result.output?.image;
  if (!image) return null;
  const path = (result.input as { path?: string } | null)?.path ?? '';
  const src = `data:${image.mimeType};base64,${image.data}`;
  return (
    <div className="mb-1 mt-1 min-w-0">
      <img
        alt={path}
        className="max-h-80 w-auto max-w-full cursor-zoom-in rounded-card border border-line bg-surface object-contain"
        onClick={() => openLightbox(src, path)}
        src={src}
        title={path || undefined}
      />
    </div>
  );
}

function WriteView({ result, failed }: ViewProps) {
  const input = result.input as { path?: string; content?: string } | null;
  const path = input?.path ?? '';
  const hasContent = typeof input?.content === 'string';
  const text = hasContent ? input.content! : '';
  return (
    <Suspense fallback={null}>
      <div className="mb-1 mt-1 min-w-0 space-y-1.5">
        {text ? (
          <CodeFileCard content={text} failed={failed} path={path} />
        ) : (
          <ToolCard
            failed={failed}
            icon={<FileIcon path={path} />}
            title={fileName(path) || i18nT('chat.write')}
            titleTooltip={path || undefined}
          >
            <div className="px-3.5 py-2.5">
              <Caption>
                {hasContent ? i18nT('chat.empty_file') : i18nT('chat.the_parameter_is_too')}
              </Caption>
            </div>
          </ToolCard>
        )}
      </div>
    </Suspense>
  );
}

export function toolEdits(result: AgentToolResult) {
  const input = result.input as {
    oldText?: string;
    newText?: string;
    edits?: { oldText?: string; newText?: string }[];
  } | null;
  return (input?.edits ?? (input ? [input] : [])).filter(
    (edit) => edit.oldText !== undefined && edit.newText !== undefined,
  );
}

function EditView({ result, failed }: ViewProps) {
  const input = result.input as { path?: string } | null;
  const path = input?.path ?? '';
  const edits = toolEdits(result);
  if (!edits.length) {
    if (!isArgumentsOmitted(result) && result.input !== undefined) return null;
    return (
      <div className="mb-1 mt-1 min-w-0">
        <ToolCard
          failed={failed}
          icon={<FileIcon path={path} />}
          title={fileName(path) || i18nT('chat.edit')}
          titleTooltip={path || undefined}
        >
          <div className="px-3.5 py-2.5">
            <Caption>{i18nT('chat.the_parameter_is_too')}</Caption>
          </div>
        </ToolCard>
      </div>
    );
  }
  return (
    <Suspense fallback={null}>
      <div className="mb-1 mt-1 min-w-0 space-y-1.5">
        {edits.map((edit, index) => (
          <EditDiffCard
            failed={failed}
            key={index}
            newText={edit.newText!}
            oldText={edit.oldText!}
            path={path}
          />
        ))}
      </div>
    </Suspense>
  );
}

export async function openSubagent(taskId: string, navigate: Navigate) {
  const chat = await agentClient['open-session']({ sessionId: taskId });
  useSessions.getState().putChat(taskId, chat);
  navigate({ page: 'chat', projectId: chat.projectId, sessionId: taskId });
}

function SubagentView({ result, failed }: ViewProps) {
  const { navigate } = useChatTabSource();
  const details = result.output?.details as SubagentDetails | undefined;
  const prompt = (result.input as { prompt?: string } | null)?.prompt ?? '';
  return (
    <SubagentCard
      failed={failed}
      footer={
        details && {
          text: details.background
            ? i18nT('chat.run_in_the_background')
            : i18nT('chat.steps_total', { value0: details.steps }),
          onOpen: () => void openSubagent(details.taskId, navigate),
        }
      }
      prompt={prompt}
      reply={details?.reply && <ChatMarkdown animated={false}>{details.reply}</ChatMarkdown>}
      title={i18nT('chat.sub_agent')}
    />
  );
}

function GenericView({ result, failed }: ViewProps) {
  const isNisyro =
    result.name === 'nisyro' &&
    result.input &&
    typeof result.input === 'object' &&
    !Array.isArray(result.input) &&
    typeof (result.input as Record<string, unknown>).command === 'string';
  const record = isNisyro ? (result.input as Record<string, unknown>) : undefined;
  const title = isNisyro ? `Nisyro · ${record!.command as string}` : result.name;
  const inputText = isNisyro ? formatInputValue(record!.input) : formatInputValue(result.input);
  const text = outputText(result);
  const omitted = !inputText && (isArgumentsOmitted(result) || result.input === undefined);
  if (!inputText && !text && !omitted) return null;
  return (
    <div className="mb-1 mt-1 min-w-0">
      <ToolCard
        copyText={text || undefined}
        failed={failed}
        icon={<CodeXml aria-hidden className="size-3.5 shrink-0 text-ink-2" />}
        input={inputText || undefined}
        title={title}
      >
        {text ? (
          <ToolOutput text={formatOutput(text)} />
        ) : omitted ? (
          <div className="px-3.5 py-2.5">
            <Caption>{i18nT('chat.the_parameter_is_too')}</Caption>
          </div>
        ) : undefined}
      </ToolCard>
    </div>
  );
}

function ToolView({ result, failed }: ViewProps) {
  const input = (result.input ?? {}) as Record<string, unknown>;
  const str = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  switch (result.name) {
    case 'run_code': {
      return outputText(result) ? (
        <TextView
          result={result}
          failed={failed}
          title={failed ? i18nT('chat.program_error') : i18nT('chat.return_results')}
        />
      ) : null;
    }
    case 'exit_plan_mode':
      return (
        <div className="mb-1 mt-1 min-w-0">
          <ToolCard
            bodyClassName="max-h-80 overflow-y-auto"
            failed={failed}
            title={i18nT('chat.submit_plan')}
          >
            <div className="space-y-1.5 px-3.5 py-2.5">
              <ChatMarkdown animated={false}>{str('plan')}</ChatMarkdown>
              {failed && <p className="text-ui-chat-body text-ink-2">{outputText(result)}</p>}
            </div>
          </ToolCard>
        </div>
      );

    case 'bash':
    case 'command':
      return <CommandView failed={failed} result={result} />;
    case 'write':
      return <WriteView failed={failed} result={result} />;
    case 'edit':
      return <EditView failed={failed} result={result} />;
    case 'read':
      return result.output?.image ? (
        <ImageView failed={failed} result={result} />
      ) : (
        <ReadView failed={failed} result={result} title={str('path')} />
      );

    case 'ls':
      return (
        <TextView
          failed={failed}
          input={str('path') || '.'}
          result={result}
          title={i18nT('chat.view')}
        />
      );
    case 'grep':
      return (
        <TextView
          failed={failed}
          input={[str('pattern'), str('path')].filter(Boolean).join(' · ')}
          result={result}
          title={i18nT('chat.search')}
        />
      );
    case 'find':
      return (
        <TextView
          failed={failed}
          input={[str('pattern'), str('path')].filter(Boolean).join(' · ')}
          result={result}
          title={i18nT('chat.find')}
        />
      );
    case 'task':
      return <SubagentView failed={failed} result={result} />;
    default:
      return <GenericView failed={failed} result={result} />;
  }
}

export function ToolBody({
  result,
  failed = false,
}: {
  result: AgentToolResult;
  failed?: boolean;
}) {
  const reasonOutsideBlock =
    failed &&
    (result.name === 'write' ||
      result.name === 'edit' ||
      result.name === 'task' ||
      !outputText(result));
  return (
    <>
      {reasonOutsideBlock && (
        <p className="mb-1.5 break-words whitespace-pre-wrap text-ui-chat-body text-ink-2">
          {outputText(result) || i18nT('chat.the_tool_did_not')}
        </p>
      )}
      <ToolView failed={failed} result={result} />
    </>
  );
}
