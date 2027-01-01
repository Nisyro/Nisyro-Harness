import { useState } from 'react';
import { useMutation, useIsMutating } from '@tanstack/react-query';
import { create } from 'zustand';
import { CheckIcon, ChevronDownIcon, CloudArrowUpIcon } from '@heroicons/react/24/outline';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import { Button } from '../../../../ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
} as const;
type Kind = keyof typeof actions;
type Request = {
  kind: Kind;
  input: Parameters<typeof reviewClient.commitProject>[0];
  staged: string[];
  remote: string;
  target: string;
};

export function CommitControls({
  control,
  paths,
  toolbar = false,
}: {
  control: SourceControl;
  paths: string[];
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
      showToast({ variant: 'success', title: t('review.completed', { value0: t(actions[kind]) }) });
    },
    onError: (cause) =>
      showToast({
        variant: 'error',
        title: t('review.failed', { value0: t('review.commit') }),
        description: errorMessage(cause),
      }),
    onSettled: refresh,
  });
  const branch = graph?.branch ?? 'HEAD';
  const remote = graph?.upstream?.remote ?? graph?.remoteNames[0];
  const canPush = Boolean(graph?.branch && remote && graph.remoteNames.includes(remote));
  const send = graph?.upstream ? 'push' : 'publish';
  const ready = Boolean(index && graph && !index.blocked && !busy && !control.error);
  const dirty = Boolean(index?.paths.length || paths.length);
  const canCommit = ready && dirty;
  const start = (kind: Kind) => {
    if (!index || !graph || !ready) return;
    const request: Request = {
      kind,
      remote: remote ?? '',
      target: graph.upstream?.branch ?? branch,
      staged: index.paths,
      input: {
        projectId,
        branch: graph.branch,
        head: graph.head,
        version: index.version,
        amend: kind === 'amend',
        paths: index.paths.length ? [] : paths,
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
  const submit = () => {
    if (!pending || busy || !pending.input.message.trim()) return;
    setMessage(pending.input.message);
    commit.mutate(pending);
    setPending(null);
  };
  const placeholder = t('review.commit_hint', { value0: branch });
  const issue = control.error
    ? errorMessage(control.error)
    : index?.blocked
      ? t('review.index_blocked')
      : null;
  const syncPrimary =
    graph && !dirty && canPush && graph.head && (!graph.upstream || graph.upstream.ahead > 0);
  const label = t(actions[canPush ? send : 'commit']);
  return (
    <>
      {toolbar ? (
        <IconButton
          aria-label={label}
          title={issue ?? label}
          disabled={!canCommit}
          onClick={() => start(canPush ? send : 'commit')}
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
              <DropdownMenuContent align="end" onCloseAutoFocus={afterMenu.onCloseAutoFocus}>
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
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPending(null);
          }}
        >
          <DialogContent compact>
            <DialogTitle>{t(actions[pending.kind])}</DialogTitle>
            <DialogDescription className="mb-2 wrap-anywhere">
              {pending.input.branch ?? 'HEAD'}{' '}
              {pending.remote &&
                pending.kind !== 'commit' &&
                pending.kind !== 'amend' &&
                `→ ${pending.remote}/${pending.target}`}
              {pending.kind === 'amend' && (
                <span className="block">
                  {t('review.amend_confirm', { value0: pending.input.head?.slice(0, 8) ?? '' })}
                </span>
              )}
              {pending.kind === 'sync' && <span className="block">{t('review.sync_confirm')}</span>}
              {(pending.staged.length > 0 || pending.input.paths.length > 0) && (
                <span className="block">
                  {pending.staged.length
                    ? t('review.staged_confirm', { count: pending.staged.length })
                    : t('review.all_confirm', { count: pending.input.paths.length })}
                </span>
              )}
            </DialogDescription>
            {pending.kind === 'publish' && graph && graph.remoteNames.length > 1 && (
              <Select
                value={pending.remote}
                onValueChange={(remote) => setPending({ ...pending, remote })}
              >
                <SelectTrigger aria-label={t('review.remote_warehouse')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {graph.remoteNames.map((name) => (
                    <SelectItem value={name} key={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <ul className="mb-3 max-h-40 overflow-auto text-ui-callout text-ink-2">
              {(pending.staged.length ? pending.staged : pending.input.paths).map((path) => (
                <li key={path} className="wrap-anywhere">
                  {path}
                </li>
              ))}
            </ul>
            <Textarea
              aria-label={t('review.commit_message')}
              placeholder={t('review.commit_message')}
              value={pending.input.message}
              onChange={(e) =>
                setPending({ ...pending, input: { ...pending.input, message: e.target.value } })
              }
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  e.stopPropagation();
                  submit();
                }
              }}
            />
            <DialogFooter>
              <Button variant="secondary" onClick={() => setPending(null)}>
                {t('review.cancel')}
              </Button>
              <Button
                variant="accent"
                onClick={submit}
                disabled={busy || !pending.input.message.trim()}
              >
                {t(actions[pending.kind])}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
