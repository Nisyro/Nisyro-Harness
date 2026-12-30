import { t as i18nT } from '../../core/protocol/i18n';
import { defineModule } from '../../app/module';
import { registerBuiltinSkill, registerCommandDomain } from '../../core/capabilities/commands';
import {
  DOCUMENT_SKILL,
  cleanupLegacyDocumentArtifacts,
  documentBuiltinSkills,
} from './main/document-skills';
export { DOCUMENT_SKILL, DOCUMENT_SKILLS } from './main/document-skills';
import { registerDocumentReader } from '../../core/capabilities/documents';
import { emit } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import {
  readWorkspaceEntry,
  readWorkspaceOffice,
  saveWorkspaceOffice,
  readHtmlAsset,
  saveNoteImage,
  saveWorkspaceNote,
  openResourceFile,
} from '../workspace';
import { prepareDocumentFile } from './main/resource-job';
import { documentContract } from './contract';
import { exportDocument } from './main/export';
import { exportOfficePdf } from './main/office-export';
import { documentDomain } from './main/reader-agent';
import { officeDomain } from './main/office/commands';
import { createOfficeDocument } from './main/create-office';
import { stageChatMedia } from '../../core/agent/files/media';

export { exportOfficePdf } from './main/office-export';
export { prepareDocumentFile, releaseDocumentResource } from './main/resource-job';
export { classifyOfficeFile } from './main/office-parse';

export const documentModule = defineModule({
  id: 'document',
  ipc: implement(documentContract, {
    stageRegionImage: (bytes) =>
      stageChatMedia(i18nT('document.document_selection_png'), Buffer.from(bytes)),
    createOffice: createOfficeDocument,
    read: readWorkspaceEntry,
    readOffice: ({ id, format }) => readWorkspaceOffice(id, format),
    saveOffice: ({ id, format, revision, bytes }) =>
      saveWorkspaceOffice(id, format, revision, bytes),
    readHtmlAsset: ({ documentId, path }) => readHtmlAsset(documentId, path),
    saveNote: ({ id, text, revision, undoRedo }) => saveWorkspaceNote(id, text, revision, undoRedo),
    saveNoteImage: ({ id, name, bytes }) => saveNoteImage(id, name, bytes),
    openResourceFile,
    exportDocument,
    exportOfficePdf: (ref) =>
      exportOfficePdf(ref, (progress) =>
        emit(documentContract, 'officeExportProgress', { ...progress, ref }),
      ),
  }),
  register() {
    cleanupLegacyDocumentArtifacts();
    for (const skill of documentBuiltinSkills()) registerBuiltinSkill(skill);
    registerCommandDomain(documentDomain);
    registerCommandDomain(officeDomain);
    registerDocumentReader({
      skill: DOCUMENT_SKILL,
      prepare: prepareDocumentFile,
    });
  },
});
