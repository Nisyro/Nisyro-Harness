import { defineView } from '../../../app/module';
import { startUpdateMirror } from './update';
export { onUpdateEvent, updateClient } from './client';
export { ReleaseNotesDialog } from './ReleaseNotesDialog';
export { UpdateBadge } from './UpdateBadge';
export { UpdateControl } from './UpdateControl';
export { UpdatePrompt } from './UpdatePrompt';
export {
  checkForUpdatesManually,
  closeCheckDialog,
  closeDownloadDialog,
  deferInstall,
  dismissUpdateReminder,
  hasAvailableUpdate,
  openDownloadDialog,
  runUpdateAction,
  useUpdateState,
} from './update';

export const updateView = defineView({ pages: {}, start: startUpdateMirror });
