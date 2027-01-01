import { useState } from 'react';
import { useMutation, useIsMutating } from '@tanstack/react-query';
import { create } from 'zustand';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloudArrowUpIcon,
} from '@heroicons/react/24/outline';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import { BranchIcon } from '../../../../ui/BranchIcon';
import { Checkbox } from '../../../../ui/Checkbox';
import { cn } from '../../../../ui/cn';
import { changeStats, Stats, type ChangeFile } from './ChangeList';
import { Button } from '../../../../ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogClose,
  DialogHeader,
  DialogTitle,
} from '../../../../ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useAfterMenuClose,
} from '../../../../ui/DropdownMenu';
import { IconButton } from '../../../../ui/IconButton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../ui/Select';
import { Textarea } from '../../../../ui/Textarea';
import { showToast } from '../../../../ui/Toast';
import { reviewClient } from '../client';
import { GraphSyncActions } from './GraphSyncActions';
import type { SourceControl } from './use-source-control';

const useMessages = create<Record<string, string>>(() => ({}));
const actions = {
  commit: 'review.commit',
  amend: 'review.amend',
  push: 'review.push_commit',
  publish: 'review.publish_commit',
  sync: 'review.sync_commit',
  pushOnly: 'review.push',
  publishOnly: 'review.release_branch',
} as const;
type Kind = keyof typeof actions;
type Request = {
  kind: Kind;
  input: Parameters<typeof reviewClient.commitProject>[0];
  staged: string[];
  stagedStat: { added: number; deleted: number };
  files: ChangeFile[];
  include: boolean;
  remotes: string[];
  send: 'push' | 'publish';
  remote: string;
  target: string;
};

export function CommitControls({
  control,
  files,
  toolbar = false,
}: {
  control: SourceControl;
  files: ChangeFile[];
  toolbar?: boolean;
}) {
  const { projectId, graph, index, refresh } = control;
  const [pending, setPending] = useState<Request | null>(null);
  const message = useMessages((s) => s[projectId] ?? '');
  const setMessage = (text: string) => useMessages.setState({ [projectId]: text });
  const afterMenu = useAfterMenuClose();
  const mutationKey = ['review', 'commit', projectId];
  const busy = useIsMutating({ mutationKey }) > 0 || control.update.isPending;
  const commit = useMutation({
    mutationKey,
    mutationFn: async ({ kind, input, remote, target }: Request) => {
      if (kind === 'pushOnly' || kind === 'publishOnly') {
        if (!input.branch) throw new Error(t('review.head_detached'));
        await reviewClient.syncGitBranch({
          projectId,
          action: {
            kind: kind === 'pushOnly' ? 'push' : 'publish',
            branch: input.branch,
            remote,
            target,
          },
        });
      } else {
        await reviewClient.commitProject(input);
        if (useMessages.getState()[projectId] === input.message) setMessage('');
        if (input.branch && (kind === 'push' || kind === 'sync' || kind === 'publish')) {
          const destination = { remote, branch: input.branch, target };
          try {
            if (kind === 'sync')
              await reviewClient.syncGitBranch({
                projectId,
                action: { kind: 'pull', ...destination },
              });
            await reviewClient.syncGitBranch({
              projectId,
              action: { kind: kind === 'publish' ? 'publish' : 'push', ...destination },
            });
          } catch (cause) {
            showToast({
              variant: 'error',
              title: t('review.push_failed'),
              description: errorMessage(cause),
            });
            return;
          }
        }
      }
      showToast({ variant: 'success', title: t('review.completed', { value0: t(actions[kind]) }) });
    },
    onError: (cause, { kind }) =>
      showToast({
        variant: 'error',
        title: t('review.failed', { value0: t(actions[kind]) }),
        description: errorMessage(cause),
      }),
    onSettled: refresh,
  });
  const branch = graph?.branch ?? 'HEAD';
  const remote = graph?.upstream?.remote ?? graph?.remoteNames[0];
  const canPush = Boolean(graph?.branch && remote && graph.remoteNames.includes(remote));
  const send = graph?.upstream ? 'push' : 'publish';
  const ready = Boolean(index && graph && !index.blocked && !busy && !control.error);
  const dirty = Boolean(index?.paths.length || files.length);
  const canCommit = ready && dirty;
  const start = (kind: Kind) => {
    if (!index || !graph || !ready) return;
    const request: Request = {
      kind,
      remote: remote ?? '',
      target: graph.upstream?.branch ?? branch,
      staged: index.paths,
      stagedStat: index.stat,
      files,
      include: !index.paths.length && !!files.length,
      remotes: canPush ? graph.remoteNames : [],
      send,
      input: {
        projectId,
        branch: graph.branch,
        head: graph.head,
        version: index.version,
        amend: kind === 'amend',
        paths: [],
        message:
          kind === 'amend' && !message.trim()
            ? (graph.commits.find((c) => c.current)?.message ?? '')
            : message,
      },
    };
    if (!toolbar && kind === 'commit' && index.paths.length && message.trim())
      commit.mutate(request);
    else setPending(request);
  };
  const placeholder = t('review.commit_hint', { value0: branch });
  const issue = control.error
    ? errorMessage(control.error)
    : index?.blocked
      ? t('review.index_blocked')
      : null;
  const syncPrimary =
    graph && !dirty && canPush && graph.head && (!graph.upstream || graph.upstream.ahead > 0);
  const label = t(canPush ? 'review.commit_or_push' : 'review.commit');
  return (
    <>
      {toolbar ? (
        <IconButton
          aria-label={label}
          title={issue ?? label}
          disabled={!canCommit && !(ready && canPush && graph?.head)}
          onClick={() => start(canCommit ? 'commit' : send === 'push' ? 'pushOnly' : 'publishOnly')}
        >
          {canPush ? <CloudArrowUpIcon /> : <CheckIcon />}
        </IconButton>
      ) : (
        <div className="mx-2 mb-1 flex shrink-0 flex-col gap-2">
          <Textarea
            aria-label={t('review.commit_message')}
            rows={1}
            className="field-sizing-content max-h-32 min-h-control-sm resize-none"
            placeholder={placeholder}
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.stopPropagation();
                if (canCommit && message.trim()) start('commit');
              }
            }}
          />
          <div className="flex">
            {syncPrimary ? (
              <GraphSyncActions primary projectId={projectId} graph={graph} onRefresh={refresh} />
            ) : (
              <Button
                variant="accent"
                className="min-w-0 flex-1 rounded-r-none"
                disabled={!canCommit}
                onClick={() => start('commit')}
              >
                <CheckIcon />
                {t('review.commit')}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="accent"
                  size="icon"
                  className="rounded-l-none border-l border-line"
                  aria-label={t('review.commit_options')}
                  disabled={!ready}
                >
                  <ChevronDownIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-56"
                onCloseAutoFocus={afterMenu.onCloseAutoFocus}
              >
                <DropdownMenuItem
                  disabled={!canCommit}
                  onSelect={() => afterMenu.defer(() => start('commit'))}
                >
                  {t(actions.commit)}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!graph?.head}
                  onSelect={() => afterMenu.defer(() => start('amend'))}
                >
                  {t(actions.amend)}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!canCommit || !canPush}
                  onSelect={() => afterMenu.defer(() => start(send))}
                >
                  {t(actions[send])}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canCommit || !canPush || !graph?.upstream || graph.upstream.gone}
                  onSelect={() => afterMenu.defer(() => start('sync'))}
                >
                  {t(actions.sync)}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {issue && (
            <p role="alert" className="text-ui-body wrap-anywhere text-danger">
              {issue}
            </p>
          )}
        </div>
      )}
      {pending && (
        <CommitDialog
          initial={pending}
          busy={busy}
          close={() => setPending(null)}
          confirm={(request) => {
            setMessage(request.input.message);
            commit.mutate(request);
            setPending(null);
          }}
        />
      )}
    </>
  );
}

function CommitDialog({
  initial,
  busy,
  close,
  confirm,
}: {
  initial: Request;
  busy: boolean;
  close: () => void;
  confirm: (request: Request) => void;
}) {
  const [kind, setKind] = useState(initial.kind);
  const [message, setMessage] = useState(initial.input.message);
  const [remote, setRemote] = useState(initial.remote);
  const [showFiles, setShowFiles] = useState(false);
  const [include, setInclude] = useState(initial.include);
  const { files, staged, stagedStat, remotes, send, input, target } = initial;
  const standalone = kind === 'pushOnly' || kind === 'publishOnly';
  const special = kind === 'amend' || kind === 'sync';
  const choices: Kind[] = special ? [kind] : ['commit'];
  if (!special && remotes.length) {
    choices.push(send);
    if (input.head) choices.push(send === 'push' ? 'pushOnly' : 'publishOnly');
  }
  const branch = input.branch ?? 'HEAD';
  const paths = include ? files.map((f) => f.path) : [];
  const selected = new Set([...staged, ...paths]);
  const canCommit = selected.size > 0 || kind === 'amend';
  const enabled = !busy && (standalone || (canCommit && !!message.trim()));
  const submit = () => {
    if (!enabled) return;
    confirm({
      ...initial,
      kind,
      remote,
      input: {
        ...input,
        message,
        paths,
        ...(include && staged.length ? { includeUnstaged: true } : {}),
      },
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          const field =
            event.currentTarget instanceof HTMLElement
              ? event.currentTarget.querySelector('textarea')
              : null;
          if (field) {
            event.preventDefault();
            field.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t(special || !remotes.length ? actions[kind] : 'review.commit_or_push')}
          </DialogTitle>
          <DialogClose />
        </DialogHeader>
        <DialogDescription className="mt-3 mb-4 flex items-center gap-2 text-ui-body">
          <BranchIcon className="size-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate" title={branch}>
            {branch}
          </span>
          {!standalone && <Stats stat={include ? changeStats(files) : stagedStat} />}
        </DialogDescription>
        {special && (
          <p className="mb-3 text-ui-callout text-ink-2">
            {kind === 'amend'
              ? t('review.amend_confirm', { value0: input.head?.slice(0, 8) ?? '' })
              : t('review.sync_confirm')}
          </p>
        )}
        {!standalone && (
          <>
            <Textarea
              aria-label={t('review.commit_message')}
              placeholder={t('review.commit_message')}
              className="h-28 resize-none bg-transparent p-3 focus-visible:shadow-hairline-strong"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  e.stopPropagation();
                  submit();
                }
              }}
            />
            <div className="flex min-h-12 items-center gap-3 px-2 text-ui-body text-ink-2">
              {!!files.length && (
                <label className="flex min-w-0 cursor-pointer items-center gap-2 py-2">
                  <Checkbox
                    checked={include}
                    onChange={(e) => setInclude(e.currentTarget.checked)}
                  />
                  <span className="truncate" title={t('review.include_unstaged')}>
                    {t('review.include_unstaged')}
                  </span>
                </label>
              )}
              {!!selected.size && (
                <button
                  type="button"
                  aria-expanded={showFiles}
                  onClick={() => setShowFiles(!showFiles)}
                  className="ml-auto flex min-h-8 shrink-0 items-center gap-1 rounded-control px-1 hover:bg-hover hover:text-ink"
                >
                  <ChevronRightIcon
                    className={cn('size-4 transition-transform', showFiles && 'rotate-90')}
                  />
                  {t('review.file_count', { count: selected.size })}
                </button>
              )}
            </div>
            {showFiles && !!selected.size && (
              <ul
                aria-label={t('review.submitting_files')}
                className="mb-3 max-h-36 overflow-y-auto overscroll-contain px-2 text-ui-callout text-ink-2"
              >
                {Array.from(selected, (path) => (
                  <li key={path} title={path} className="flex min-h-7 items-center gap-2">
                    <span className="truncate">{path}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {kind !== 'commit' && kind !== 'amend' && (
          <div className="mb-3 flex min-w-0 items-center gap-2 text-ui-callout text-ink-2">
            {send === 'publish' && remotes.length > 1 ? (
              <Select value={remote} onValueChange={setRemote}>
                <SelectTrigger aria-label={t('review.remote_warehouse')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {remotes.map((name) => (
                    <SelectItem value={name} key={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="truncate" title={`${remote}/${target}`}>
                {t('review.push_to_2', { value0: remote, value1: target })}
              </span>
            )}
          </div>
        )}
        <div className="flex flex-col gap-1 border-t border-line pt-3">
          {choices.map((choice) => {
            const active = choice === kind;
            const Icon =
              choice === 'commit' || choice === 'amend'
                ? CheckIcon
                : choice === 'pushOnly'
                  ? ArrowUpIcon
                  : CloudArrowUpIcon;
            return (
              <div
                key={choice}
                className={cn(
                  'flex min-h-10 items-center gap-2 rounded-control px-2',
                  active ? 'bg-field' : 'hover:bg-hover',
                )}
              >
                <button
                  type="button"
                  aria-pressed={active}
                  disabled={
                    !files.length &&
                    !staged.length &&
                    (choice === 'commit' || choice === 'push' || choice === 'publish')
                  }
                  className="flex min-h-10 min-w-0 flex-1 items-center gap-2 px-1 text-left text-ui-body text-ink disabled:opacity-50"
                  onClick={() => setKind(choice)}
                >
                  <Icon className="size-5 shrink-0" />
                  {t(actions[choice])}
                </button>
                {active && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="rounded-control bg-surface"
                    onClick={submit}
                    disabled={!enabled}
                  >
                    {t('core.continue')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
