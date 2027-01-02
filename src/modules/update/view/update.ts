import { t as i18nT } from '../../../core/protocol/i18n';
import { create } from 'zustand';
import { errorMessage } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/Toast';
import type { UpdateReason, UpdateSnapshot, UpdateStep } from '../contract';
import { onUpdateEvent, updateClient } from './client';

export type UpdateAction = UpdateStep;

const REASON_STATUS: Record<UpdateReason, string> = {
  'not-packaged': 'update.development_runs_do_not',
  'platform-unsupported': 'update.the_current_platform_does',
  'feed-not-configured': 'update.automatic_updates_are_not',
  'feed-unavailable': 'update.unable_to_obtain_update',
  'invalid-update': 'update.update_file_verification_failed',
  cancelled: 'update.canceled',
  failed: 'update.update_failed',
};

export function hasAvailableUpdate(state: UpdateSnapshot): boolean {
  if (!state.version) return false;
  return (
    state.phase === 'available' ||
    state.phase === 'downloading' ||
    state.phase === 'ready' ||
    state.phase === 'installing' ||
    (state.phase === 'error' && (state.failedAt === 'download' || state.failedAt === 'install'))
  );
}

export function updateErrorMessage(state: UpdateSnapshot): string {
  if (state.failedAt === 'install') return i18nT('update.the_installation_wizard_cannot');
  return i18nT(REASON_STATUS[state.reason ?? 'failed']);
}

interface UpdateState {
  snapshot: UpdateSnapshot | null;
  preparingInstall: boolean;
  checkDialogOpen: boolean;
  checkError: string | null;
  downloadDialogOpen: boolean;
  dismissedReminderVersion: string | null;
  beforeInstall: (() => Promise<void>) | null;
}

export const useUpdateState = create<UpdateState>(() => ({
  snapshot: null,
  preparingInstall: false,
  checkDialogOpen: false,
  checkError: null,
  downloadDialogOpen: false,
  dismissedReminderVersion: null,
  beforeInstall: null,
}));

export function startUpdateMirror() {
  if (!window.nisyro) return;
  const receive = (snapshot: UpdateSnapshot) => {
    const { snapshot: previous } = useUpdateState.getState();
    const openReady =
      snapshot.phase === 'ready' && (previous === null || previous.phase === 'downloading');
    useUpdateState.setState(openReady ? { snapshot, downloadDialogOpen: true } : { snapshot });
    if (
      snapshot.phase === 'error' &&
      snapshot.failedAt === 'install' &&
      (previous?.phase !== 'error' || previous.failedAt !== 'install')
    ) {
      showToast({
        variant: 'error',
        title: i18nT('update.unable_to_start_installation'),
        description:
          updateErrorMessage(snapshot) || i18nT('update.please_download_the_installation'),
      });
    }
  };
  let receivedPush = false;
  onUpdateEvent('state', (snapshot) => {
    receivedPush = true;
    receive(snapshot);
  });
  void updateClient.state().then(
    (snapshot) => {
      if (!receivedPush) receive(snapshot);
    },
    () => {},
  );
}

export async function checkForUpdatesManually(): Promise<void> {
  if (!window.nisyro) return;
  useUpdateState.setState({ checkDialogOpen: true, checkError: null });
  try {
    const result = await updateClient.check();
    if (result.phase === 'available') {
      useUpdateState.setState({
        snapshot: result,
        checkDialogOpen: false,
        checkError: null,
        dismissedReminderVersion: null,
      });
      return;
    }
    useUpdateState.setState({ snapshot: result, checkError: null });
  } catch (error) {
    console.error('Update check failed', error);
    useUpdateState.setState({ checkError: errorMessage(error) });
  }
}

export function closeCheckDialog(): void {
  useUpdateState.setState({ checkDialogOpen: false, checkError: null });
}

export function dismissUpdateReminder(): void {
  useUpdateState.setState({
    dismissedReminderVersion: useUpdateState.getState().snapshot?.version ?? null,
  });
}

export function openDownloadDialog(): void {
  const { snapshot } = useUpdateState.getState();
  if (!snapshot || !hasAvailableUpdate(snapshot)) return;
  useUpdateState.setState({
    downloadDialogOpen: true,
    checkDialogOpen: false,
    dismissedReminderVersion: snapshot.version,
  });
  if (
    snapshot.phase === 'available' ||
    (snapshot.phase === 'error' && snapshot.failedAt === 'download')
  ) {
    void runUpdateAction('download');
  }
}

export function closeDownloadDialog(): void {
  const { snapshot, preparingInstall } = useUpdateState.getState();
  if (preparingInstall || snapshot?.phase === 'installing') return;
  useUpdateState.setState({ downloadDialogOpen: false });
  if (snapshot?.phase === 'ready') void deferInstall();
}

export async function runUpdateAction(action: UpdateAction): Promise<boolean> {
  if (!window.nisyro) return false;
  if (action === 'install') {
    if (useUpdateState.getState().preparingInstall) return false;
    useUpdateState.setState({ preparingInstall: true });
    try {
      await useUpdateState.getState().beforeInstall?.();
    } catch (error) {
      useUpdateState.setState({ preparingInstall: false });
      showToast({
        variant: 'error',
        title: i18nT('update.temporarily_unable_to_install'),
        description:
          error instanceof Error ? error.message : i18nT('update.failed_to_save_workspace'),
      });
      return false;
    }
  }
  try {
    const result = await updateClient[action]();
    const current = useUpdateState.getState().snapshot;
    if (
      action === 'download' &&
      result.phase === 'ready' &&
      current?.phase === 'downloading' &&
      current.version === result.version
    ) {
      useUpdateState.setState({ snapshot: result, downloadDialogOpen: true });
    }
    if (result.phase === 'error' || result.phase === 'unsupported') {
      return false;
    }
    return true;
  } catch (error) {
    console.error('Update action failed', error);
    showToast({
      variant: 'error',
      title: i18nT('update.update_operation_failed'),
      description: errorMessage(error),
    });
    return false;
  } finally {
    if (action === 'install') useUpdateState.setState({ preparingInstall: false });
  }
}

export async function deferInstall(): Promise<boolean> {
  try {
    if (!window.nisyro) return false;
    await updateClient.deferInstall();
    return true;
  } catch (error) {
    console.error('Defer update install failed', error);
    showToast({
      variant: 'error',
      title: i18nT('update.failed_to_set_reminder'),
      description: errorMessage(error),
    });
    return false;
  }
}
