import { t as i18nT } from '../../../core/protocol/i18n';
import { ErrorText } from '../../../ui/Alert';
import { Button } from '../../../ui/Button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/Dialog';
import { formatBytes } from '../../../ui/format-bytes';
import { Spinner } from '../../../ui/Spinner';
import type { UpdateSnapshot } from '../contract';
import {
  checkForUpdatesManually,
  closeCheckDialog,
  closeDownloadDialog,
  dismissUpdateReminder,
  hasAvailableUpdate,
  openDownloadDialog,
  runUpdateAction,
  updateErrorMessage,
  useUpdateState,
} from './update';

function DownloadDialog({
  state,
  preparing,
}: {
  state: UpdateSnapshot | null;
  preparing: boolean;
}) {
  const installing = state?.phase === 'installing';
  const busy = preparing || installing;
  const ready = state?.phase === 'ready';
  const isError = state?.phase === 'error';
  const title = state?.version
    ? i18nT('update.update_to_version', { value0: state.version })
    : i18nT('update.update_now_short');

  const ratio = ready
    ? 1
    : state && state.total && state.total > 0
      ? Math.min(1, Math.max(0, state.transferred / state.total))
      : Math.min(1, Math.max(0, state?.progress ?? 0));
  const percent = ready ? 100 : Math.floor(ratio * 100);
  const progressLabel = ready
    ? i18nT('update.download_complete')
    : state && (state.transferred > 0 || state.total !== null)
      ? `${formatBytes(state.transferred) ?? '0 B'} / ${state.total === null ? '—' : (formatBytes(state.total) ?? '—')}`
      : i18nT('update.preparing_download');

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!busy && !open) closeDownloadDialog();
      }}
      open
    >
      <DialogContent
        width="narrow"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {!busy && <DialogClose />}
        </DialogHeader>
        {busy ? (
          <>
            <DialogDescription className="sr-only">
              {preparing
                ? i18nT('update.saving_workspace')
                : i18nT('update.running_updater_and_restarting')}
            </DialogDescription>
            <div className="mt-3 flex items-center gap-2 text-ui-callout text-ink-2">
              <Spinner size="sm" />
              <span>
                {preparing
                  ? i18nT('update.saving_workspace')
                  : i18nT('update.running_updater_and_restarting')}
              </span>
            </div>
          </>
        ) : isError && state ? (
          <>
            <DialogDescription className="sr-only">{updateErrorMessage(state)}</DialogDescription>
            <ErrorText className="mt-2">{updateErrorMessage(state)}</ErrorText>
            <DialogFooter>
              <Button onClick={closeDownloadDialog} variant="secondary">
                {i18nT('ui.close')}
              </Button>
              <Button
                autoFocus
                onClick={() =>
                  void runUpdateAction(state.failedAt === 'install' ? 'install' : 'download')
                }
                variant="accent"
              >
                {state.failedAt === 'install'
                  ? i18nT('update.retry')
                  : i18nT('update.retry_download')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogDescription>
              {ready
                ? i18nT('update.ready_to_update_hint')
                : state?.phase === 'downloading' && state.progress >= 1
                  ? i18nT('update.the_download_has_been')
                  : i18nT('update.downloading_update_hint')}
            </DialogDescription>
            <div className="mt-4 grid gap-2">
              <div className="flex items-center justify-between text-ui-subhead tabular-nums text-ink-2">
                <span>{progressLabel}</span>
                <span>{percent}%</span>
              </div>
              <div
                aria-label={i18nT('update.update_download_progress')}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={percent}
                className="h-1.5 w-full overflow-hidden rounded-full bg-line"
                role="progressbar"
              >
                <div
                  className="h-full w-full origin-left rounded-full bg-accent-fill transition-transform duration-fast ease-out-strong"
                  style={{ transform: `scaleX(${ratio})` }}
                />
              </div>
            </div>
            <DialogFooter>
              <Button onClick={closeDownloadDialog} variant="secondary">
                {ready ? i18nT('update.later') : i18nT('update.hide_to_background')}
              </Button>
              <Button
                autoFocus={ready}
                disabled={!ready}
                onClick={() => void runUpdateAction('install')}
                variant="accent"
              >
                {i18nT('update.update_now_short')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CheckResultDialog({
  state,
  checkError,
}: {
  state: UpdateSnapshot | null;
  checkError: string | null;
}) {
  const checking = !checkError && (!state || state.phase === 'checking' || state.phase === 'idle');
  const failed = Boolean(checkError) || state?.phase === 'error';
  const unsupported = !checkError && state?.phase === 'unsupported';
  const upToDate = !checkError && state?.phase === 'up-to-date';
  if (!checking && !failed && !unsupported && !upToDate) return null;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeCheckDialog();
      }}
      open
    >
      <DialogContent width="narrow">
        <DialogHeader>
          <DialogTitle>
            {checking
              ? i18nT('update.check_for_updates')
              : failed
                ? i18nT('update.check_failed')
                : unsupported
                  ? i18nT('update.updates_unavailable')
                  : i18nT('update.already_the_latest_version')}
          </DialogTitle>
          <DialogClose />
        </DialogHeader>
        {checking ? (
          <>
            <DialogDescription className="sr-only">
              {i18nT('update.checking_for_updates')}
            </DialogDescription>
            <div className="mt-3 flex items-center gap-2 text-ui-callout text-ink-2">
              <Spinner size="sm" />
              <span>{i18nT('update.checking_for_updates')}</span>
            </div>
          </>
        ) : failed ? (
          <>
            <DialogDescription>{checkError ?? updateErrorMessage(state!)}</DialogDescription>
            <DialogFooter>
              <Button onClick={closeCheckDialog} variant="secondary">
                {i18nT('ui.close')}
              </Button>
              <Button autoFocus onClick={() => void checkForUpdatesManually()} variant="accent">
                {i18nT('update.retry')}
              </Button>
            </DialogFooter>
          </>
        ) : unsupported && state ? (
          <>
            <DialogDescription>{updateErrorMessage(state)}</DialogDescription>
            <DialogFooter>
              <Button autoFocus onClick={closeCheckDialog}>
                {i18nT('update.got_it')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogDescription className="tabular-nums">
              Nisyro {state?.currentVersion}
            </DialogDescription>
            <DialogFooter>
              <Button autoFocus onClick={closeCheckDialog}>
                {i18nT('update.got_it')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function UpdateReminderDialog({ state }: { state: UpdateSnapshot }) {
  const version = state.version!;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) dismissUpdateReminder();
      }}
      open
    >
      <DialogContent width="narrow">
        <DialogHeader>
          <DialogTitle>{i18nT('update.new_version_available', { value0: version })}</DialogTitle>
          <DialogClose />
        </DialogHeader>
        <DialogDescription>
          {i18nT('update.new_version_reminder_description', {
            current: state.currentVersion,
            next: version,
          })}
        </DialogDescription>
        <DialogFooter>
          <Button onClick={dismissUpdateReminder} variant="secondary">
            {i18nT('update.later')}
          </Button>
          <Button autoFocus onClick={openDownloadDialog} variant="accent">
            {i18nT('update.update_now')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UpdatePrompt() {
  const state = useUpdateState((snapshot) => snapshot.snapshot);
  const preparing = useUpdateState((snapshot) => snapshot.preparingInstall);
  const checkDialogOpen = useUpdateState((snapshot) => snapshot.checkDialogOpen);
  const checkError = useUpdateState((snapshot) => snapshot.checkError);
  const downloadDialogOpen = useUpdateState((snapshot) => snapshot.downloadDialogOpen);
  const dismissedReminderVersion = useUpdateState((snapshot) => snapshot.dismissedReminderVersion);

  const busy = preparing || state?.phase === 'installing';
  if (busy || (downloadDialogOpen && state !== null && hasAvailableUpdate(state))) {
    return <DownloadDialog preparing={preparing} state={state} />;
  }
  if (checkDialogOpen) {
    return <CheckResultDialog checkError={checkError} state={state} />;
  }
  if (
    state !== null &&
    state.phase === 'available' &&
    state.version !== null &&
    dismissedReminderVersion !== state.version
  ) {
    return <UpdateReminderDialog state={state} />;
  }
  return null;
}
