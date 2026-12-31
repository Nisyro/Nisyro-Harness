import { t as i18nT } from '../../../../core/protocol/i18n';
import { useChatDisplay } from '../display-settings';
import {
  CodeBracketIcon,
  ClipboardDocumentCheckIcon,
  CommandLineIcon,
  DocumentMagnifyingGlassIcon,
  DocumentPlusIcon,
  DocumentTextIcon,
  FlagIcon,
  FolderOpenIcon,
  GlobeAltIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  QuestionMarkCircleIcon,
  SquaresPlusIcon,
  UserGroupIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline';
import { useState, type ReactNode } from 'react';
import type {
  AgentToolResult,
  SubagentDetails,
  TaskNoticeDetails,
  WorkspaceChat,
} from '../../../../core/protocol/agent';
import { Reasoning, useReasoningSnippet } from '../../../../ui/agent/Reasoning';
import { ToolGroup, ToolStep, type ToolStepStatus } from '../../../../ui/agent/Tool';
import { ToolCard } from '../../../../ui/agent/ToolCard';
import { Trace, TraceDisclosure } from '../../../../ui/agent/Trace';
import { Button } from '../../../../ui/Button';
import { FileIcon } from '../../../../ui/FileIcon';
import { useChatTabSource } from '../ChatSource';
import { useConnectorCatalog, type ConnectorApp } from '../../../connectors/view';
import { connectorStep, isConnectorTool } from '../composer/connector-steps';
import { ChatMarkdown } from './Markdown';
import { openSubagent, ToolBody, toolEdits } from './ToolViews';

export type ChatParts = (
  | NonNullable<WorkspaceChat['messages'][number]['parts']>[number]
  | { type: 'task'; task: TaskNoticeDetails; text: string }
)[];

type Part = ChatParts[number];
type ReasoningPart = Extract<Part, { type: 'reasoning' }>;
type TraceEntry =
  | { key: string; type: 'reasoning'; part: ReasoningPart }
  | { key: string; type: 'tool'; result: AgentToolResult }
  | { key: string; type: 'task'; task: TaskNoticeDetails; text: string };
type FlatTraceItem = { key: string; type: 'text'; text: string } | TraceEntry;
type TraceBlock =
  | { key: string; type: 'text'; text: string }
  | { key: string; type: 'entry'; entry: TraceEntry }
  | { key: string; type: 'segment'; entries: TraceEntry[] };

const verbs: Record<string, { doing: string; done: string; noun: string }> = {
  run_code: { doing: 'chat.running_program', done: 'chat.run_program', noun: 'chat.times' },
  save_run_code_script: {
    doing: 'chat.saving_script',
    done: 'chat.save_script',
    noun: 'chat.scripts',
  },
  read: { doing: 'chat.reading', done: 'chat.read', noun: 'chat.files' },
  write: { doing: 'chat.writing', done: 'chat.write', noun: 'chat.files' },
  edit: { doing: 'chat.editing', done: 'chat.edit', noun: 'chat.files' },
  bash: { doing: 'chat.running', done: 'chat.run', noun: 'chat.command_2' },
  command: { doing: 'chat.running', done: 'chat.run', noun: 'chat.command_2' },
  grep: { doing: 'chat.searching', done: 'chat.search', noun: 'chat.times' },
  find: { doing: 'chat.looking_for', done: 'chat.find', noun: 'chat.times' },
  ls: { doing: 'chat.viewing', done: 'chat.view', noun: 'chat.directories' },
  web_search: {
    doing: 'chat.searching_the_web',
    done: 'chat.search_the_web_2',
    noun: 'chat.times',
  },
  web_fetch: { doing: 'chat.reading_web_page', done: 'chat.read_web_pages', noun: 'chat.a' },
  mkdir: { doing: 'chat.creating_directory', done: 'chat.create_folder', noun: 'chat.directories' },
  delete: { doing: 'chat.deleting', done: 'chat.delete', noun: 'chat.files' },
  download_file: { doing: 'chat.downloading', done: 'chat.download', noun: 'chat.files' },
  session_read: { doing: 'chat.reading_session', done: 'chat.read_session', noun: 'chat.times' },
  session_search: {
    doing: 'chat.searching_for_conversation',
    done: 'chat.search_session',
    noun: 'chat.times',
  },
  nisyro: {
    doing: 'chat.running_nisyro_operation',
    done: 'chat.run_nisyro_actions',
    noun: 'chat.times',
  },
  read_skill: { doing: 'chat.reading_skill', done: 'chat.read_skill', noun: 'chat.times' },
  tool_search: { doing: 'chat.finding_tools', done: 'chat.find_tools', noun: 'chat.times' },
  recall_output: {
    doing: 'chat.recalling_output',
    done: 'chat.recall_output',
    noun: 'chat.times',
  },
  task_list: {
    doing: 'chat.viewing_background_tasks',
    done: 'chat.view_background_tasks',
    noun: 'chat.times',
  },
  task_output: {
    doing: 'chat.reading_task_output',
    done: 'chat.read_task_output',
    noun: 'chat.times',
  },
  task_stop: { doing: 'chat.stopping_task', done: 'chat.stop_task', noun: 'chat.times' },
  task: { doing: 'chat.sub_agent_is_processing', done: 'chat.sub_agent', noun: 'chat.tasks' },
  ask_user: { doing: 'chat.inquiring', done: 'chat.question', noun: 'chat.times' },
  todo_write: { doing: 'chat.todo_updating', done: 'chat.todo_updated', noun: 'chat.times' },
  todo_read: { doing: 'chat.todo_reading', done: 'chat.todo_read', noun: 'chat.times' },
  get_goal: { doing: 'chat.viewing_target', done: 'chat.view_goals', noun: 'chat.times' },
  update_goal: { doing: 'chat.updating_target', done: 'chat.update_target', noun: 'chat.times' },
  exit_plan_mode: {
    doing: 'chat.awaiting_plan_review',
    done: 'chat.submit_plan',
    noun: 'chat.times',
  },
};

function verbOf(name: string) {
  if (isConnectorTool(name))
    return {
      doing: i18nT('chat.connector_in_use'),
      done: i18nT('chat.use_connectors'),
      noun: i18nT('chat.times'),
    };
  const verb = verbs[name];
  if (verb)
    return {
      doing: i18nT(verb.doing),
      done: i18nT(verb.done),
      noun: i18nT(verb.noun),
    };
  return {
    doing: i18nT('chat.calling', { value0: name }),
    done: i18nT('chat.call', { value0: name }),
    noun: i18nT('chat.times'),
  };
}

const icons: Record<string, ReactNode> = {
  run_code: <CodeBracketIcon className="size-4" />,
  read: <DocumentTextIcon className="size-4" />,
  write: <DocumentPlusIcon className="size-4" />,
  edit: <PencilSquareIcon className="size-4" />,
  bash: <CommandLineIcon className="size-4" />,
  command: <CommandLineIcon className="size-4" />,
  grep: <MagnifyingGlassIcon className="size-4" />,
  find: <DocumentMagnifyingGlassIcon className="size-4" />,
  ls: <FolderOpenIcon className="size-4" />,
  web_search: <GlobeAltIcon className="size-4" />,
  web_fetch: <LinkIcon className="size-4" />,
  read_skill: <DocumentTextIcon className="size-4" />,
  tool_search: <DocumentMagnifyingGlassIcon className="size-4" />,
  recall_output: <DocumentTextIcon className="size-4" />,
  task: <UserGroupIcon className="size-4" />,
  ask_user: <QuestionMarkCircleIcon className="size-4" />,
  todo_write: <ClipboardDocumentCheckIcon className="size-4" />,
  todo_read: <ClipboardDocumentCheckIcon className="size-4" />,
  get_goal: <FlagIcon className="size-4" />,
  update_goal: <FlagIcon className="size-4" />,
  exit_plan_mode: <DocumentTextIcon className="size-4" />,
};
const connectorIcon = <SquaresPlusIcon className="size-4" />;
const toolIcon = <WrenchScrewdriverIcon className="size-4" />;

function iconOf(name: string) {
  if (name.startsWith('mcp_')) return connectorIcon;
  return icons[name] ?? toolIcon;
}

function basename(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

type ProgramCall = {
  id: string;
  name: string;
  arguments?: unknown;
  argumentsBytes?: number;
  status: 'ok' | 'error' | 'unfinished';
  durationMs?: number;
  error?: string;
};

function programCalls(result: AgentToolResult) {
  return (result.output?.details as { calls?: ProgramCall[] } | undefined)?.calls ?? [];
}

function programInspect(result: AgentToolResult): { name?: string; query?: string } | undefined {
  if (result.name !== 'run_code' || !result.input || typeof result.input !== 'object')
    return undefined;
  const inspect = (result.input as Record<string, unknown>).inspect;
  if (!inspect || typeof inspect !== 'object') return undefined;
  const record = inspect as Record<string, unknown>;
  return {
    name: typeof record.name === 'string' ? record.name : undefined,
    query: typeof record.query === 'string' ? record.query : undefined,
  };
}

const nisyroCommands: Record<
  string,
  { doing: string; done: string; noun: string; icon: ReactNode }
> = {
  office_render: {
    doing: 'chat.rendering_document',
    done: 'chat.render_document',
    noun: 'chat.times',
    icon: icons.read,
  },
  office_read: {
    doing: 'chat.reading_document',
    done: 'chat.read_document',
    noun: 'chat.times',
    icon: icons.read,
  },
  office_check: {
    doing: 'chat.checking_document',
    done: 'chat.check_document',
    noun: 'chat.times',
    icon: icons.find,
  },
  prepare_document: {
    doing: 'chat.parsing_document',
    done: 'chat.parse_document',
    noun: 'chat.times',
    icon: icons.read,
  },
  release_document: {
    doing: 'chat.releasing_document',
    done: 'chat.release_document',
    noun: 'chat.times',
    icon: toolIcon,
  },
  read_resource: {
    doing: 'chat.reading_resource',
    done: 'chat.read_resource',
    noun: 'chat.times',
    icon: icons.read,
  },
  list_workspace_entries: {
    doing: 'chat.viewing_workspace',
    done: 'chat.view_workspace',
    noun: 'chat.times',
    icon: icons.ls,
  },
  create_entry: {
    doing: 'chat.creating_entry',
    done: 'chat.create_entry',
    noun: 'chat.times',
    icon: icons.write,
  },
  update_entry: {
    doing: 'chat.updating_entry',
    done: 'chat.update_entry',
    noun: 'chat.times',
    icon: icons.edit,
  },
  remove_entry: {
    doing: 'chat.removing_entry',
    done: 'chat.remove_entry',
    noun: 'chat.times',
    icon: toolIcon,
  },
  site_list: {
    doing: 'chat.viewing_sites',
    done: 'chat.view_sites',
    noun: 'chat.times',
    icon: icons.web_search,
  },
  site_domain_options: {
    doing: 'chat.checking_domain',
    done: 'chat.check_domain',
    noun: 'chat.times',
    icon: icons.web_search,
  },
  site_domain_check: {
    doing: 'chat.checking_domain',
    done: 'chat.check_domain',
    noun: 'chat.times',
    icon: icons.web_search,
  },
  site_domain_bind: {
    doing: 'chat.binding_domain',
    done: 'chat.bind_domain',
    noun: 'chat.times',
    icon: icons.web_search,
  },
  site_domain_status: {
    doing: 'chat.checking_domain',
    done: 'chat.check_domain',
    noun: 'chat.times',
    icon: icons.web_search,
  },
  site_delete: {
    doing: 'chat.deleting_site',
    done: 'chat.delete_site',
    noun: 'chat.times',
    icon: icons.web_search,
  },
  schedule_list: {
    doing: 'chat.viewing_schedules',
    done: 'chat.view_schedules',
    noun: 'chat.times',
    icon: icons.task,
  },
  schedule_view: {
    doing: 'chat.viewing_schedules',
    done: 'chat.view_schedules',
    noun: 'chat.times',
    icon: icons.task,
  },
  schedule_create: {
    doing: 'chat.creating_schedule',
    done: 'chat.create_schedule',
    noun: 'chat.times',
    icon: icons.task,
  },
  schedule_edit: {
    doing: 'chat.updating_schedule',
    done: 'chat.update_schedule',
    noun: 'chat.times',
    icon: icons.task,
  },
  schedule_remove: {
    doing: 'chat.removing_schedule',
    done: 'chat.remove_schedule',
    noun: 'chat.times',
    icon: icons.task,
  },
  help: {
    doing: 'chat.reading_tool_description',
    done: 'chat.read_tool_description',
    noun: 'chat.times',
    icon: icons.find,
  },
};

function nisyroInfo(result: AgentToolResult) {
  if (result.name !== 'nisyro' || !result.input || typeof result.input !== 'object')
    return undefined;
  const input = result.input as Record<string, unknown>;
  const command = typeof input.command === 'string' ? input.command : '';
  const subInput =
    input.input && typeof input.input === 'object' ? (input.input as Record<string, unknown>) : {};
  const str = (key: string) => (typeof subInput[key] === 'string' ? (subInput[key] as string) : '');
  const meta = nisyroCommands[command];
  const verb = meta
    ? { doing: i18nT(meta.doing), done: i18nT(meta.done), noun: i18nT(meta.noun) }
    : verbOf('nisyro');
  const icon = meta?.icon ?? toolIcon;
  let short = '';
  let full = '';
  if (command === 'office_render' || command === 'office_read' || command === 'office_check') {
    const path = str('path');
    const sheet = str('sheet');
    const range = str('range');
    const sheetLocation = sheet && range ? `${sheet}!${range}` : sheet || range;
    const pages = Array.isArray(subInput.pages)
      ? subInput.pages.filter((page): page is number => typeof page === 'number')
      : [];
    const rangeSpec = str('pageRange') || str('slideRange');
    const singlePage =
      typeof subInput.page === 'number'
        ? subInput.page
        : typeof subInput.slide === 'number'
          ? subInput.slide
          : undefined;
    const pageLabel = pages.length
      ? i18nT('chat.document_pages', { pages: pages.join(i18nT('chat.list_separator')) })
      : rangeSpec
        ? i18nT('chat.document_pages', { pages: rangeSpec })
        : singlePage !== undefined
          ? i18nT('chat.document_pages', { pages: String(singlePage) })
          : '';
    const partLabel = str('partPath') || str('part');
    const mediaLabel =
      Array.isArray(subInput.media) && typeof subInput.media[0] === 'string'
        ? basename(subInput.media[0])
        : '';
    const outline = subInput.outline === true ? i18nT('chat.document_outline') : '';
    const query = str('query');
    short = [
      path && basename(path),
      sheetLocation,
      pageLabel,
      partLabel,
      mediaLabel,
      outline,
      query,
    ]
      .filter(Boolean)
      .join(' · ');
    full = [path, sheetLocation, pageLabel, partLabel, mediaLabel, outline, query]
      .filter(Boolean)
      .join(' · ');
  } else if (command === 'prepare_document' || command === 'read_resource') {
    const ref =
      subInput.ref && typeof subInput.ref === 'object'
        ? (subInput.ref as Record<string, unknown>)
        : undefined;
    const id = typeof ref?.id === 'string' ? ref.id : str('path');
    short = id ? basename(id) : '';
    full = id;
  } else if (command === 'release_document') {
    short = str('jobId');
    full = short;
  } else if (
    command === 'site_domain_options' ||
    command === 'site_domain_check' ||
    command === 'site_domain_bind' ||
    command === 'site_domain_status'
  ) {
    const apex = str('apex');
    const subdomain = str('subdomain');
    const siteId = str('siteId');
    short =
      subdomain && apex ? (subdomain === '@' ? apex : `${subdomain}.${apex}`) : apex || siteId;
    full = short;
  } else if (command === 'help') {
    short = str('command') || str('domain');
    full = short;
  } else {
    const shortValue =
      str('name') ||
      (str('path') && basename(str('path'))) ||
      str('query') ||
      str('id') ||
      str('siteId');
    const fullValue = str('name') || str('path') || str('query') || str('id') || str('siteId');
    short = meta ? shortValue : [command, shortValue].filter(Boolean).join(' ');
    full = meta ? fullValue : [command, fullValue].filter(Boolean).join(' ');
  }
  return { verb, icon, target: { short, full } };
}

function stepVerb(result: AgentToolResult) {
  if (programInspect(result))
    return {
      doing: i18nT('chat.reading_tool_description'),
      done: i18nT('chat.read_tool_description'),
      noun: i18nT('chat.times'),
    };
  const info = nisyroInfo(result);
  if (info) return info.verb;
  return verbOf(result.name);
}

const fileTools = new Set(['read', 'write', 'edit', 'delete', 'download_file']);

function stepFilePath(result: AgentToolResult): string | undefined {
  if (!result.input || typeof result.input !== 'object') return undefined;
  const input = result.input as Record<string, unknown>;
  if (fileTools.has(result.name)) {
    return typeof input.path === 'string' && input.path.trim() ? input.path : undefined;
  }
  if (result.name === 'nisyro') {
    const command = typeof input.command === 'string' ? input.command : '';
    const subInput =
      input.input && typeof input.input === 'object'
        ? (input.input as Record<string, unknown>)
        : undefined;
    if (!subInput) return undefined;
    if (command === 'office_render' || command === 'office_read' || command === 'office_check') {
      return typeof subInput.path === 'string' && subInput.path.trim() ? subInput.path : undefined;
    }
    if (command === 'prepare_document' || command === 'read_resource') {
      const ref =
        subInput.ref && typeof subInput.ref === 'object'
          ? (subInput.ref as Record<string, unknown>)
          : undefined;
      const id = typeof ref?.id === 'string' ? ref.id : subInput.path;
      return typeof id === 'string' && id.trim() ? id : undefined;
    }
  }
  return undefined;
}

function stepIcon(result: AgentToolResult) {
  const filePath = stepFilePath(result);
  if (filePath) return <FileIcon className="size-4" path={filePath} />;
  if (programInspect(result)) return icons.find;
  const info = nisyroInfo(result);
  if (info) return info.icon;
  return iconOf(result.name);
}

function stepTarget(result: AgentToolResult): { short: string; full: string } {
  const input = (result.input ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const info = nisyroInfo(result);
  if (info) return info.target;
  switch (result.name) {
    case 'run_code': {
      const inspect = programInspect(result);
      if (inspect) {
        const target = inspect.name || inspect.query || '';
        return { short: target, full: target };
      }
      const calls = programCalls(result);
      const failures = calls.filter((call) => call.status === 'error').length;
      const target =
        [
          text('description') || text('path'),
          calls.length && i18nT('chat.calls', { value0: calls.length }),
          failures && i18nT('chat.failures', { value0: failures }),
        ]
          .filter(Boolean)
          .join(' · ') || 'QuickJS';
      return { short: target, full: target };
    }
    case 'read':
    case 'write':
    case 'edit':
    case 'delete':
    case 'mkdir': {
      const path = text('path');
      return { short: path ? basename(path) : '', full: path };
    }
    case 'ls': {
      const path = text('path');
      return { short: basename(path) || '.', full: path };
    }
    case 'bash':
    case 'command': {
      const command = text('command');
      return { short: command.split('\n')[0]!, full: command };
    }
    case 'grep':
    case 'find':
      return { short: text('pattern'), full: text('pattern') };
    case 'read_skill': {
      const target = [text('name'), text('section')].filter(Boolean).join(' · ');
      return { short: target, full: target };
    }
    case 'tool_search': {
      const target = text('query') || text('name') || text('server');
      return { short: target, full: target };
    }
    case 'recall_output': {
      const target = text('ref') || text('context');
      return { short: target, full: target };
    }
    case 'task':
      return { short: text('description'), full: text('prompt') };
    default: {
      const value =
        [
          text('query'),
          text('url'),
          text('path'),
          text('name'),
          text('sessionId'),
          text('taskId'),
        ].find(Boolean) ?? '';
      return { short: value, full: value };
    }
  }
}

function editStat(result: AgentToolResult): { added: number; deleted: number } | undefined {
  if (result.name !== 'edit') return undefined;
  const edits = toolEdits(result);
  if (!edits.length) return undefined;
  const lines = (value = '') => (value ? value.split('\n').length : 0);
  return edits.reduce(
    (total, edit) => ({
      added: total.added + lines(edit.newText),
      deleted: total.deleted + lines(edit.oldText),
    }),
    { added: 0, deleted: 0 },
  );
}

function describeStep(result: AgentToolResult, catalog: readonly ConnectorApp[]) {
  const step = isConnectorTool(result.name)
    ? connectorStep(result.name, result.input, catalog)
    : undefined;
  return {
    step,
    verb: step ?? stepVerb(result),
    target: step ? { short: step.target, full: step.target } : stepTarget(result),
  };
}

function commandExitCode(result: AgentToolResult): number | undefined {
  if (result.name !== 'bash' && result.name !== 'command') return undefined;
  const details =
    result.output?.details && typeof result.output.details === 'object'
      ? (result.output.details as Record<string, unknown>)
      : undefined;
  if (details) {
    const command =
      details.command && typeof details.command === 'object'
        ? (details.command as Record<string, unknown>)
        : undefined;
    if (typeof command?.exitCode === 'number') return command.exitCode;
    if (typeof details.exitCode === 'number') return details.exitCode;
  }
  const text = result.output?.text;
  if (text) {
    const match = /"exitCode"\s*:\s*(-?\d+)/.exec(text);
    if (match) return Number(match[1]);
  }
  return undefined;
}

function normalizeFilePath(path: string): string {
  return path.trim().replaceAll('\\', '/');
}

function canMergeAdjacentEdit(prev: AgentToolResult, curr: AgentToolResult): boolean {
  if (prev.name !== 'edit' || curr.name !== 'edit') return false;
  if (prev.output?.isError || curr.output?.isError) return false;
  const prevPath = stepFilePath(prev);
  const currPath = stepFilePath(curr);
  if (!prevPath || !currPath) return false;
  return normalizeFilePath(prevPath) === normalizeFilePath(currPath);
}

function mergeAdjacentEdit(prev: AgentToolResult, curr: AgentToolResult): AgentToolResult {
  const edits = [...toolEdits(prev), ...toolEdits(curr)];
  const text = [prev.output?.text, curr.output?.text].filter(Boolean).join('\n');
  const output = text ? { ...curr.output, text } : (curr.output ?? prev.output);
  const startedAt =
    prev.startedAt !== undefined && curr.startedAt !== undefined
      ? Math.min(prev.startedAt, curr.startedAt)
      : (prev.startedAt ?? curr.startedAt);
  const finishedAt =
    prev.finishedAt !== undefined && curr.finishedAt !== undefined
      ? Math.max(prev.finishedAt, curr.finishedAt)
      : undefined;
  return {
    ...curr,
    id: prev.id,
    input: edits.length ? { path: stepFilePath(prev)!, edits } : (curr.input ?? prev.input),
    startedAt,
    finishedAt,
    ...(output ? { output } : {}),
  };
}

function ChatToolStep({ result, live }: { result: AgentToolResult; live: boolean }) {
  const failed = Boolean(result.output?.isError);
  const status: ToolStepStatus =
    live && result.finishedAt === undefined
      ? 'running'
      : failed
        ? 'error'
        : !live && result.finishedAt === undefined
          ? 'interrupted'
          : 'done';
  const catalog = useConnectorCatalog(isConnectorTool(result.name)).data ?? [];
  const { step, verb, target } = describeStep(result, catalog);
  const isCommand = result.name === 'bash' || result.name === 'command';
  const exitCode = commandExitCode(result);
  const failedCommand =
    isCommand && (status === 'error' || (exitCode !== undefined && exitCode !== 0));
  const elapsedMs =
    isCommand &&
    status === 'done' &&
    result.startedAt !== undefined &&
    result.finishedAt !== undefined &&
    result.finishedAt >= result.startedAt
      ? result.finishedAt - result.startedAt
      : undefined;
  const label =
    status === 'running'
      ? verb.doing
      : failedCommand
        ? exitCode !== undefined && exitCode !== 0
          ? i18nT('chat.command_failed_code', { code: exitCode })
          : i18nT('chat.command_failed')
        : isCommand && elapsedMs !== undefined
          ? i18nT('chat.command_ran_in', { duration: formatThinkingDuration(elapsedMs) })
          : status === 'error'
            ? i18nT('chat.step_failed', { verb: verb.done })
            : status === 'interrupted'
              ? i18nT('chat.step_interrupted', { verb: verb.done })
              : verb.done;
  const subagentTool =
    status === 'running' && result.name === 'task'
      ? (result.output?.details as SubagentDetails | undefined)?.tool
      : undefined;
  return (
    <ToolStep
      icon={
        step?.apps.length === 1 ? (
          <img
            alt=""
            className="size-4 rounded-full bg-on-media object-contain p-px"
            loading="lazy"
            src={step.apps[0]!.logo}
          />
        ) : (
          stepIcon(result)
        )
      }
      label={label}
      progress={
        subagentTool
          ? {
              text: `· ${verbOf(subagentTool.name).doing} ${subagentTool.target}`,
              title: subagentTool.target,
            }
          : undefined
      }
      stats={editStat(result)}
      status={status}
      target={{
        text: target.short,
        title: target.full,
      }}
    >
      <ToolBody failed={failed} result={result} />
    </ToolStep>
  );
}

export function TaskNoticeStep({
  task,
  text,
  standalone = false,
}: {
  task: TaskNoticeDetails;
  text: string;
  standalone?: boolean;
}) {
  const { navigate } = useChatTabSource();
  const failed = task.status === 'failed';
  const statusText =
    task.status === 'stopped'
      ? i18nT('chat.stopped')
      : task.status === 'completed'
        ? i18nT('chat.completed')
        : '';
  const label = failed
    ? task.exitCode !== undefined && task.exitCode !== 0
      ? i18nT('chat.background_task_failed_code', { code: task.exitCode })
      : i18nT('chat.background_task_failed')
    : i18nT('chat.background_task', { value0: statusText.toLowerCase() }).trim();
  const meta = formatDuration(task.durationMs);
  return (
    <ToolStep
      icon={iconOf(task.kind === 'bash' ? 'bash' : 'task')}
      label={label}
      status={failed ? 'error' : 'done'}
      target={{ text: task.label, title: task.label }}
      progress={{ keepVisible: standalone, text: meta ? `· ${meta}` : '' }}
    >
      <div className="mb-1 mt-1 min-w-0">
        <ToolCard
          failed={failed}
          footer={
            task.kind === 'subagent' ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void openSubagent(task.taskId, navigate)}
              >
                {i18nT('chat.open_subagent_chat')}
              </Button>
            ) : undefined
          }
          input={task.label}
          title={i18nT('chat.background_task', { value0: '' }).trim()}
        >
          <div className="px-3 py-1.5">
            <ChatMarkdown mode="static">{text}</ChatMarkdown>
          </div>
        </ToolCard>
      </div>
    </ToolStep>
  );
}

const filePathOutputTools = new Set(['write', 'edit', 'delete', 'mkdir']);

function recoverFilePathFromOutput(name: string, preview: string | undefined): string | undefined {
  if (!filePathOutputTools.has(name) || !preview) return undefined;
  const trimmed = preview.trim();
  if (!trimmed || trimmed.includes('\n')) return undefined;
  const match = /^Successfully wrote \d+ bytes to (.+)$/i.exec(trimmed);
  if (match) return match[1]!.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return undefined;
  return trimmed;
}

function unwrapProgramResult(result: AgentToolResult): AgentToolResult[] {
  if (result.name !== 'run_code') return [result];
  const calls = programCalls(result);
  if (!calls.length) return [result];
  const details = result.output?.details as
    | {
        previews?: Record<string, string>;
        callInputs?: Record<string, Record<string, unknown>>;
        editContexts?: Record<string, Record<string, unknown>>;
      }
    | undefined;
  const previews = details?.previews;
  const callInputs = details?.callInputs;
  const editContexts = details?.editContexts;
  const unwrapped = calls.map((call): AgentToolResult => {
    const failed = call.status === 'error';
    const text = failed
      ? [call.error, previews?.[call.id]].filter(Boolean).join('\n')
      : (previews?.[call.id] ?? '');
    const recordedInput = call.arguments ?? callInputs?.[call.id];
    const recoveredPath =
      recordedInput === undefined && !failed
        ? recoverFilePathFromOutput(call.name, previews?.[call.id])
        : undefined;
    const input = recordedInput ?? (recoveredPath ? { path: recoveredPath } : undefined);
    const argumentsOmitted = recordedInput === undefined && call.argumentsBytes !== undefined;
    const editContext = call.name === 'edit' ? editContexts?.[call.id] : undefined;
    const outputDetails =
      argumentsOmitted || editContext
        ? {
            ...(argumentsOmitted && {
              argumentsOmitted: true,
              argumentsBytes: call.argumentsBytes,
            }),
            ...(editContext && { edit: editContext }),
          }
        : undefined;
    const finishedAt =
      call.status === 'unfinished' ? undefined : (result.finishedAt ?? result.startedAt ?? 0);
    const startedAt =
      finishedAt !== undefined && typeof call.durationMs === 'number'
        ? finishedAt - Math.max(0, call.durationMs)
        : result.startedAt;
    return {
      id: call.id,
      name: call.name,
      input,
      startedAt,
      finishedAt,
      ...(text || failed || outputDetails
        ? {
            output: {
              text,
              ...(failed && { isError: true }),
              ...(outputDetails && { details: outputDetails }),
            },
          }
        : {}),
    };
  });
  if (result.output?.isError && !calls.some((call) => call.status === 'error'))
    unwrapped.push({ ...result, id: `${result.id}:error` });
  return unwrapped;
}

const summaryKeys: Record<string, string> = {
  read: 'chat.summary_read',
  write: 'chat.summary_edit',
  edit: 'chat.summary_edit',
  delete: 'chat.summary_delete',
  download_file: 'chat.summary_download',
  mkdir: 'chat.summary_mkdir',
  ls: 'chat.summary_ls',
  bash: 'chat.summary_command',
  command: 'chat.summary_command',
  grep: 'chat.summary_search',
  find: 'chat.summary_search',
  web_search: 'chat.summary_web_search',
  web_fetch: 'chat.summary_web_fetch',
  read_skill: 'chat.summary_read_skill',
  tool_search: 'chat.summary_check_tools',
  recall_output: 'chat.summary_recall_output',
  task: 'chat.summary_subagent',
  task_list: 'chat.summary_background_task',
  task_output: 'chat.summary_background_task',
  task_stop: 'chat.summary_background_task',
  todo_write: 'chat.summary_todo_write',
  todo_read: 'chat.summary_todo_read',
  get_goal: 'chat.summary_goal_read',
  update_goal: 'chat.summary_goal_write',
  session_read: 'chat.summary_session',
  session_search: 'chat.summary_session',
  ask_user: 'chat.summary_ask',
  exit_plan_mode: 'chat.summary_plan',
  run_code: 'chat.summary_program',
  save_run_code_script: 'chat.summary_script',
  nisyro: 'chat.summary_nisyro',
};

const nisyroSummaryKeys: Record<string, string> = {
  office_render: 'chat.summary_render_document',
  office_read: 'chat.summary_read_document',
  office_check: 'chat.summary_check_document',
  prepare_document: 'chat.summary_parse_document',
  release_document: 'chat.summary_nisyro',
  read_resource: 'chat.summary_read_resource',
  help: 'chat.summary_check_tools',
};

function actionSummaryKey(result: AgentToolResult): { key: string; name?: string } {
  if (programInspect(result)) return { key: 'chat.summary_check_tools' };
  if (isConnectorTool(result.name)) return { key: 'chat.summary_connector' };
  if (result.name === 'nisyro' && result.input && typeof result.input === 'object') {
    const command = (result.input as Record<string, unknown>).command;
    if (typeof command === 'string' && Object.hasOwn(nisyroSummaryKeys, command))
      return { key: nisyroSummaryKeys[command]! };
    return { key: 'chat.summary_nisyro' };
  }
  const key = Object.hasOwn(summaryKeys, result.name) ? summaryKeys[result.name] : undefined;
  return key ? { key } : { key: 'chat.summary_call', name: result.name };
}

const summaryPriorities: Record<string, number> = {
  'chat.summary_edit': 10,
  'chat.summary_command': 10,
  'chat.summary_delete': 10,
  'chat.summary_subagent': 8,
  'chat.summary_connector': 8,
  'chat.summary_render_document': 8,
  'chat.summary_parse_document': 8,
  'chat.summary_program': 8,
  'chat.summary_script': 8,
  'chat.summary_plan': 8,
  'chat.summary_ask': 8,
  'chat.summary_nisyro': 8,
  'chat.summary_call': 8,
  'chat.summary_web_search': 5,
  'chat.summary_web_fetch': 5,
  'chat.summary_download': 5,
  'chat.summary_mkdir': 5,
  'chat.summary_check_document': 5,
  'chat.summary_read_document': 5,
  'chat.summary_background_task': 5,
  'chat.summary_todo_write': 5,
  'chat.summary_goal_write': 5,
  'chat.summary_search': 2,
  'chat.summary_read': 2,
  'chat.summary_ls': 2,
  'chat.summary_read_resource': 2,
  'chat.summary_read_skill': 2,
  'chat.summary_session': 2,
  'chat.summary_recall_output': 2,
  'chat.summary_check_tools': 2,
  'chat.summary_todo_read': 2,
  'chat.summary_goal_read': 2,
};

const dedupeFileSummaryKeys = new Set([
  'chat.summary_edit',
  'chat.summary_read',
  'chat.summary_delete',
]);

const maxSummaryClauses = 3;
const highSummaryPriority = 10;

function summarizeActions(results: AgentToolResult[]): string {
  const counts = new Map<
    string,
    {
      key: string;
      name?: string;
      count: number;
      files?: Set<string>;
      order: number;
      priority: number;
    }
  >();
  let order = 0;
  for (const result of results) {
    const { key, name } = actionSummaryKey(result);
    const id = name ? `${key}:${name}` : key;
    let entry = counts.get(id);
    if (!entry) {
      entry = {
        key,
        name,
        count: 0,
        files: dedupeFileSummaryKeys.has(key) ? new Set<string>() : undefined,
        order: order++,
        priority: Object.hasOwn(summaryPriorities, key) ? summaryPriorities[key]! : 8,
      };
      counts.set(id, entry);
    }
    if (entry.files) {
      const filePath = stepFilePath(result);
      entry.files.add(filePath ? filePath.trim().replaceAll('\\', '/') : `id:${result.id}`);
      entry.count = entry.files.size;
    } else {
      entry.count++;
    }
  }
  const sorted = [...counts.values()].sort((a, b) => b.priority - a.priority || a.order - b.order);
  const highCount = sorted.filter((entry) => entry.priority >= highSummaryPriority).length;
  const limit = highCount === 0 ? 1 : highCount === 1 ? 2 : maxSummaryClauses;
  const joined = sorted
    .slice(0, limit)
    .map(({ key, name, count }) => i18nT(key, name ? { name, count } : { count }))
    .join(i18nT('chat.clause_separator'));
  return joined ? `${joined[0]!.toUpperCase()}${joined.slice(1)}` : '';
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return i18nT('chat.seconds', { value0: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return i18nT('chat.minutes_seconds', { value0: minutes, value1: seconds % 60 });
  return i18nT('chat.hours_minutes', {
    value0: Math.floor(minutes / 60),
    value1: minutes % 60,
  });
}

export function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [
    hours && i18nT('chat.time', { value0: hours }),
    (hours || minutes) && i18nT('chat.points', { value0: minutes }),
    i18nT('chat.seconds', { value0: seconds % 60 }),
  ]
    .filter(Boolean)
    .join(' ');
}

export function formatThinkingDuration(ms: number): string {
  const seconds = Math.max(1, Math.ceil(Math.max(0, ms) / 1000));
  if (seconds < 60) return i18nT('chat.seconds', { value0: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = seconds % 60;
    return rest
      ? i18nT('chat.minutes_seconds', { value0: minutes, value1: rest })
      : i18nT('chat.points', { value0: minutes });
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes
    ? i18nT('chat.hours_minutes', { value0: hours, value1: restMinutes })
    : i18nT('chat.time', { value0: hours });
}

function formatReasoningLabel(part: ReasoningPart): string {
  if (part.startedAt !== undefined && part.finishedAt !== undefined)
    return i18nT('chat.thought_for', {
      duration: formatThinkingDuration(part.finishedAt - part.startedAt),
    });
  return i18nT('chat.have_thought');
}

function renderTraceEntry(entry: TraceEntry, live: boolean, showReasoningIcon = true): ReactNode {
  if (entry.type === 'task')
    return <TaskNoticeStep key={entry.key} task={entry.task} text={entry.text} />;
  if (entry.type === 'reasoning')
    return (
      <Reasoning
        key={entry.key}
        label={formatReasoningLabel(entry.part)}
        showIcon={showReasoningIcon}
        streaming={live && entry.part.finishedAt === undefined}
      >
        {traceText(entry.part.text)}
      </Reasoning>
    );
  return <ChatToolStep key={entry.key} live={live} result={entry.result} />;
}

function ActivitySegment({ entries }: { entries: TraceEntry[] }) {
  const tools = entries.flatMap((entry) => (entry.type === 'tool' ? [entry.result] : []));
  let icon: ReactNode = undefined;
  let summary: string;
  if (tools.length > 0) {
    summary = summarizeActions(tools);
  } else if (entries.some((entry) => entry.type === 'task')) {
    let minStart: number | undefined;
    let maxEnd: number | undefined;
    let fallbackMs = 0;
    for (const entry of entries) {
      if (entry.type === 'task') {
        fallbackMs += entry.task.durationMs;
      } else if (entry.type === 'reasoning') {
        if (entry.part.startedAt !== undefined)
          minStart =
            minStart === undefined
              ? entry.part.startedAt
              : Math.min(minStart, entry.part.startedAt);
        if (entry.part.finishedAt !== undefined)
          maxEnd =
            maxEnd === undefined ? entry.part.finishedAt : Math.max(maxEnd, entry.part.finishedAt);
      }
    }
    const durationMs =
      minStart !== undefined && maxEnd !== undefined ? Math.max(0, maxEnd - minStart) : fallbackMs;
    icon = toolIcon;
    summary =
      durationMs > 0
        ? `${i18nT('chat.processed')} ${formatDuration(durationMs)}`
        : i18nT('chat.processed_2');
  } else {
    let totalMs = 0;
    for (const entry of entries) {
      if (
        entry.type === 'reasoning' &&
        entry.part.startedAt !== undefined &&
        entry.part.finishedAt !== undefined
      ) {
        totalMs += Math.max(0, entry.part.finishedAt - entry.part.startedAt);
      }
    }
    summary =
      totalMs > 0
        ? i18nT('chat.thought_for', { duration: formatThinkingDuration(totalMs) })
        : i18nT('chat.have_thought');
  }
  return (
    <ToolGroup icon={icon} summary={summary}>
      {entries.map((entry) => renderTraceEntry(entry, false, true))}
    </ToolGroup>
  );
}

function CurrentStepLabel({ result }: { result: AgentToolResult }) {
  const catalog = useConnectorCatalog(isConnectorTool(result.name)).data ?? [];
  const { verb, target } = describeStep(result, catalog);
  return <>{`${result.finishedAt === undefined ? verb.doing : verb.done} ${target.short}`}</>;
}

const liveSectionLimit = 8;

function traceText(text: string): string {
  return text
    .replace(/`command`|\bcommand\b/g, i18nT('chat.command'))
    .replace(/`run_code`|\brun_code\b/g, i18nT('chat.run_program'));
}

function flattenTraceParts(
  parts: ChatParts,
  options?: { live?: boolean; hideFinishedReasoning?: boolean },
): FlatTraceItem[] {
  const items: FlatTraceItem[] = [];
  const lastNonEmpty = parts.findLastIndex((part) =>
    part.type === 'tools' ? part.results.length > 0 : Boolean(part.text.trim()),
  );
  parts.forEach((part, index) => {
    if (part.type === 'tools' ? part.results.length === 0 : !part.text.trim()) return;
    if (part.type === 'text') {
      items.push({ key: `x:${index}`, type: 'text', text: part.text });
    } else if (part.type === 'reasoning') {
      const activeStreaming =
        Boolean(options?.live) && index === lastNonEmpty && part.finishedAt === undefined;
      if (options?.hideFinishedReasoning && !activeStreaming) return;
      items.push({ key: `r:${index}`, type: 'reasoning', part });
    } else if (part.type === 'task') {
      items.push({ key: `k:${index}`, type: 'task', task: part.task, text: part.text });
    } else {
      for (const result of part.results) {
        for (const step of unwrapProgramResult(result)) {
          const last = items.at(-1);
          if (last?.type === 'tool' && canMergeAdjacentEdit(last.result, step)) {
            items[items.length - 1] = {
              key: last.key,
              type: 'tool',
              result: mergeAdjacentEdit(last.result, step),
            };
          } else {
            items.push({ key: `t:${index}:${step.id}`, type: 'tool', result: step });
          }
        }
      }
    }
  });
  return items;
}

function buildTraceBlocks(items: FlatTraceItem[], segmentEntries: boolean): TraceBlock[] {
  if (!segmentEntries)
    return items.map((item) =>
      item.type === 'text'
        ? { key: item.key, type: 'text', text: item.text }
        : { key: item.key, type: 'entry', entry: item },
    );
  const blocks: TraceBlock[] = [];
  let run: TraceEntry[] = [];
  const flush = () => {
    if (run.length === 1) blocks.push({ key: run[0]!.key, type: 'entry', entry: run[0]! });
    else if (run.length > 1)
      blocks.push({ key: `seg:${run[0]!.key}`, type: 'segment', entries: run });
    run = [];
  };
  for (const item of items) {
    if (item.type === 'text') {
      flush();
      blocks.push({ key: item.key, type: 'text', text: item.text });
    } else {
      run.push(item);
    }
  }
  flush();
  return blocks;
}

export function ReplyTrace({
  parts,
  live,
  continued = false,
  complete = !live,
  startedAt,
  durationMs,
  renderText,
}: {
  parts: ChatParts;
  live: boolean;
  continued?: boolean;
  complete?: boolean;
  startedAt?: number;
  durationMs: number;
  renderText?: (text: string, streaming: boolean, last: boolean) => ReactNode;
}) {
  const hideFinishedReasoning = useChatDisplay((state) => state.hideFinishedReasoning);
  const flat = flattenTraceParts(parts, { live, hideFinishedReasoning });
  const renderReply = (text: string, key: string) => {
    const last = key === flat.at(-1)?.key;
    const reply = last ? text : traceText(text);
    return (
      <div
        data-assistant-body
        className="my-3 min-w-0 text-ui-chat-body leading-6.5 text-ink first:mt-0 [&_p+p]:mt-5"
      >
        {renderText ? (
          renderText(reply, live && last, last)
        ) : (
          <ChatMarkdown animated={false}>{reply}</ChatMarkdown>
        )}
      </div>
    );
  };
  if (!live && !continued) {
    const hasIntermediateText = flat.some(
      (item, index) => item.type === 'text' && (index < flat.length - 1 || !complete),
    );
    return (
      <ReplyTraceSection
        blocks={buildTraceBlocks(flat, hasIntermediateText)}
        complete={complete}
        durationMs={durationMs}
        renderReply={renderReply}
      />
    );
  }

  const sections: ReactNode[] = [];
  let firstItem = 0;
  let sectionStartedAt = startedAt;
  let sectionFinishedAt: number | undefined;
  for (const [index, item] of flat.entries()) {
    if (item.type === 'text') {
      sections.push(
        <ReplyTraceSection
          key={item.key}
          blocks={buildTraceBlocks(flat.slice(firstItem, index + 1), false)}
          durationMs={
            sectionStartedAt !== undefined && sectionFinishedAt !== undefined
              ? Math.max(0, sectionFinishedAt - sectionStartedAt)
              : 0
          }
          renderReply={renderReply}
        />,
      );
      firstItem = index + 1;
      sectionStartedAt = sectionFinishedAt;
      sectionFinishedAt = undefined;
    } else {
      const step =
        item.type === 'tool' ? item.result : item.type === 'reasoning' ? item.part : undefined;
      if (step) {
        if (sectionStartedAt === undefined) sectionStartedAt = step.startedAt;
        if (step.finishedAt !== undefined)
          sectionFinishedAt = Math.max(sectionFinishedAt ?? step.finishedAt, step.finishedAt);
      }
    }
  }
  const remaining = flat.slice(firstItem);
  const finishedAt =
    startedAt !== undefined && durationMs > 0
      ? Math.max(sectionFinishedAt ?? 0, startedAt + durationMs)
      : sectionFinishedAt;
  return (
    <>
      {sections.length > liveSectionLimit && (
        <TraceDisclosure
          head={i18nT('chat.view_older_segment_replies', {
            value0: sections.length - liveSectionLimit,
          })}
        >
          {sections.slice(0, -liveSectionLimit)}
        </TraceDisclosure>
      )}
      {sections.slice(-liveSectionLimit)}
      {(live || remaining.length > 0) && (
        <ReplyTraceSection
          key={`running:${firstItem}`}
          blocks={buildTraceBlocks(remaining, false)}
          live={live}
          foldAll={!live}
          startedAt={sectionStartedAt}
          durationMs={
            sectionStartedAt !== undefined && finishedAt !== undefined
              ? Math.max(0, finishedAt - sectionStartedAt)
              : 0
          }
          renderReply={renderReply}
        />
      )}
    </>
  );
}

function ReplyTraceSection({
  blocks,
  durationMs = 0,
  live = false,
  complete = !live,
  foldAll = false,
  startedAt,
  renderReply,
}: {
  blocks: TraceBlock[];
  durationMs?: number;
  live?: boolean;
  complete?: boolean;
  foldAll?: boolean;
  startedAt?: number;
  renderReply: (text: string, key: string) => ReactNode;
}) {
  const expandTrace = useChatDisplay((state) => state.expandTrace);
  const [mountedAt] = useState(Date.now);
  const lastIndex = blocks.length - 1;
  const current = live ? blocks[lastIndex] : undefined;
  const currentEntry = current?.type === 'entry' ? current.entry : undefined;
  const currentResult = currentEntry?.type === 'tool' ? currentEntry.result : undefined;
  const currentReasoning = currentEntry?.type === 'reasoning' ? currentEntry.part : undefined;
  const reasoningSnippet = useReasoningSnippet(
    live && currentReasoning ? traceText(currentReasoning.text) : undefined,
    currentReasoning?.finishedAt !== undefined,
  );
  const currentLabel = currentResult ? (
    <CurrentStepLabel result={currentResult} />
  ) : reasoningSnippet ? (
    reasoningSnippet
  ) : (
    i18nT('chat.thinking')
  );

  const hasTraceEntries = blocks.some((block) => block.type !== 'text');
  const foldable =
    hasTraceEntries &&
    (foldAll || (complete && blocks.length > 1 && blocks[lastIndex]!.type === 'text'));
  const folded = live ? blocks.length : foldable ? (foldAll ? blocks.length : lastIndex) : 0;
  const hasIntermediateReply =
    !live && blocks.slice(0, folded).some((block) => block.type === 'text');

  const renderBlock = (block: TraceBlock, index: number) => {
    const blockLive = live && index === lastIndex;
    if (block.type === 'text') return renderReply(block.text, block.key);
    if (block.type === 'segment') return <ActivitySegment entries={block.entries} />;
    const nested = index < folded && (live || !hasIntermediateReply);
    return renderTraceEntry(block.entry, blockLive, nested);
  };
  const duration = durationMs > 0 ? formatDuration(durationMs) : null;
  const hasTools = blocks.some((block) =>
    block.type === 'entry'
      ? block.entry.type === 'tool' || block.entry.type === 'task'
      : block.type === 'segment'
        ? block.entries.some((entry) => entry.type === 'tool' || entry.type === 'task')
        : false,
  );
  const foldLabel = duration
    ? `${hasTools ? i18nT('chat.processed') : i18nT('chat.thinking_about_it')} ${duration}`
    : hasTools
      ? i18nT('chat.processed_2')
      : i18nT('chat.have_thought');

  return (
    <Trace
      defaultExpanded={expandTrace}
      blocks={blocks.map((block, index) => ({
        key: block.key,
        node: renderBlock(block, index),
        reply: block.type === 'text',
      }))}
      foldLabel={foldable ? foldLabel : undefined}
      foldAll={foldAll}
      running={
        live
          ? {
              current: currentLabel,
              startedAt: startedAt ?? mountedAt,
              keepLast: false,
              formatElapsed,
            }
          : undefined
      }
    />
  );
}
