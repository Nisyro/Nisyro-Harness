import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync,
  closeSync,
  constants,
  fsyncSync,
  openSync,
  lstatSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  realpathSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { unzipSync } from 'fflate';
import { hostPorts } from '../../../core/ports';
import { t } from '../../../core/protocol/i18n';
import { formatByName, type OfficeZipKind } from '../../../core/protocol/files';
import { isChatUploadPath } from '../contract';
import { workspacePreviewPath } from './documents';
import { userFileWrite } from './user-write';

const roots = { docx: 'word/document.xml', pptx: 'ppt/presentation.xml', xlsx: 'xl/workbook.xml' };
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function inspect(path: string, format: OfficeZipKind) {
  const stats = lstatSync(path);
  const storage = hostPorts().paths.storage();
  if (
    !stats.isFile() ||
    stats.nlink !== 1 ||
    formatByName(path) !== format ||
    isChatUploadPath(storage, path) ||
    isChatUploadPath(storage, realpathSync(path))
  )
    throw new Error(t('document.office_readonly'));
  if (stats.size > 32 * 1024 * 1024) throw new Error(t('document.office_limit'));
  accessSync(path, constants.W_OK);
  return stats;
}

export function readWorkspaceOffice(id: string, format: OfficeZipKind) {
  const path = workspacePreviewPath(id);
  inspect(path, format);
  const bytes = readFileSync(path);
  return { bytes: new Uint8Array(bytes), revision: digest(bytes) };
}

export function saveWorkspaceOffice(
  id: string,
  format: OfficeZipKind,
  revision: string,
  bytes: Uint8Array,
) {
  const path = workspacePreviewPath(id);
  const { mode } = inspect(path, format);
  const parts = new Set<string>();
  unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      if (originalSize) parts.add(name);
      return false;
    },
  });
  if (!parts.has('[Content_Types].xml') || !parts.has(roots[format]))
    throw new Error(t('document.office_invalid'));
  const next = digest(bytes);
  const temporary = join(dirname(path), '.nisyro-' + randomUUID() + '.tmp');
  const result = userFileWrite([path], () => {
    let staged = false;
    try {
      const fd = openSync(temporary, 'wx', mode);
      staged = true;
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      inspect(path, format);
      if (digest(readFileSync(path)) !== revision) return null;
      renameSync(temporary, path);
      staged = false;
      return next;
    } finally {
      if (staged) unlinkSync(temporary);
    }
  });
  if (result && !isAbsolute(id))
    hostPorts()
      .database()
      .prepare('UPDATE workspace_entries SET updated_at=? WHERE id=?')
      .run(new Date().toISOString(), id);
  return result;
}
