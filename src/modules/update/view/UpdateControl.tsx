import { t as i18nT } from '../../../core/protocol/i18n';
import { Button } from '../../../ui/Button';
import { SettingRow } from '../../../ui/SettingRow';
import {
  checkForUpdatesManually,
  hasAvailableUpdate,
  openDownloadDialog,
  useUpdateState,
} from './update';

export function UpdateControl() {
  const state = useUpdateState((snapshot) => snapshot.snapshot);

  if (!state) return null;
  const updateAvailable = hasAvailableUpdate(state);

  return (
    <SettingRow
      description={
        updateAvailable && state.version
          ? i18nT('update.update_to_version', { value0: state.version })
          : state.currentVersion
      }
      settingId="check-update"
      title={i18nT('update.application_version')}
    >
      {updateAvailable ? (
        <Button onClick={openDownloadDialog} size="sm" variant="accent">
          {i18nT('update.update_now_short')}
        </Button>
      ) : (
        <Button
          disabled={state.phase === 'checking'}
          onClick={() => void checkForUpdatesManually()}
          size="sm"
          variant="secondary"
        >
          {i18nT('update.check_for_updates')}
        </Button>
      )}
    </SettingRow>
  );
}
