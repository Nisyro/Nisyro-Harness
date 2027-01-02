import { t as i18nT } from '../../../core/protocol/i18n';
import { Button } from '../../../ui/Button';
import { hasAvailableUpdate, openDownloadDialog, useUpdateState } from './update';

export function UpdateBadge() {
  const snapshot = useUpdateState((state) => state.snapshot);
  if (!snapshot || !hasAvailableUpdate(snapshot)) return null;

  const label = snapshot.version
    ? i18nT('update.update_to_version', { value0: snapshot.version })
    : i18nT('update.there_are_updates_available');

  return (
    <Button
      aria-label={label}
      className="app-update-button h-badge shrink-0 px-1.5 text-ui-caption"
      onClick={openDownloadDialog}
      size={null}
      title={label}
      variant="accent"
    >
      {i18nT('update.update_now_short')}
    </Button>
  );
}
