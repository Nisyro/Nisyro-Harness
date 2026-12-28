import {
  useDocumentDrafts,
  hasPendingOffice,
  saveOfficeDrafts,
} from '../../../modules/document/view';
import { saveChatDrafts, runBadge, useRuns } from '../../../modules/chat/view';
import { saveWorkbenchLayout } from '../workbench/layout-store';
import { t } from '../../../core/protocol/i18n';

export async function saveWorkspace(): Promise<void> {
  if (
    Object.values(useRuns.getState().bySession).some((run) => runBadge(run.status) === 'running')
  ) {
    throw new Error(t('shell.agent_tasks_are_still'));
  }
  saveChatDrafts();
  if (!(await saveOfficeDrafts())) throw new Error(t('document.office_pending'));
  for (const key of Object.keys(useDocumentDrafts.getState().drafts)) {
    if (!(await useDocumentDrafts.getState().save(key)))
      throw new Error(t('shell.some_notes_couldn_t'));
  }
  if (!(await saveWorkbenchLayout())) throw new Error(t('shell.the_workbench_layout_couldn'));
  if (
    hasPendingOffice() ||
    Object.values(useDocumentDrafts.getState().drafts).some(
      (draft) => draft.saving || draft.text !== draft.saved,
    )
  ) {
    throw new Error(t('shell.note_content_changed_while'));
  }
  saveChatDrafts();
}
