import { dialog, BrowserWindow } from 'electron';
import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { z } from 'zod';
import { t } from '../../../core/protocol/i18n';
import { hostPorts } from '../../../core/ports';
import { page } from './automation';
import type { Tab } from './tab';

const formats: Record<string, string> = {
  '.txt': 'text/plain',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.md': 'text/markdown',
};
export async function selectedFiles(paths: string[], check: () => void) {
  if (!paths.length || paths.length > 10) throw new Error('Select between one and ten files.');
  const files = [];
  let remaining = 8 * 1024 * 1024;
  for (const path of paths) {
    check();
    const handle = await open(path, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > remaining)
        throw new Error('Select ordinary files up to 8 MiB in total.');
      const data = Buffer.alloc(info.size);
      let position = 0;
      while (position < data.length) {
        check();
        const { bytesRead } = await handle.read(data, position, data.length - position, position);
        if (!bytesRead) throw new Error('Selected file changed during reading.');
        position += bytesRead;
      }
      remaining -= info.size;
      files.push({
        name: basename(path),
        type: formats[extname(path).toLowerCase()] ?? 'application/octet-stream',
        data: data.toString('base64'),
      });
    } finally {
      await handle.close();
    }
  }
  return files;
}
export async function chooseUpload(tab: Tab, ref: string, check: () => void) {
  if (tab.source) throw new Error('File attachments require a web page.');
  const owner = hostPorts().workspaceClient();
  const parent = owner && BrowserWindow.fromWebContents(owner as Electron.WebContents);
  if (!parent) throw new Error('Open the browser window before choosing files.');
  const origin = new URL(tab.contents.getURL()).origin;
  const { multiple } = z
    .object({ multiple: z.boolean() })
    .parse(await page(tab, { action: 'uploadInfo', ref }));
  check();
  const result = await dialog.showOpenDialog(parent, {
    title: t('browser.upload_to', { value0: origin }),
    buttonLabel: t('browser.attach'),
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  if (result.canceled) return { cancelled: true as const };
  check();
  const files = await selectedFiles(result.filePaths, check);
  check();
  if (new URL(tab.contents.getURL()).origin !== origin)
    throw new Error('Destination changed. Choose files again.');
  const { count } = z
    .object({ count: z.int() })
    .parse(await page(tab, { action: 'upload', ref, files }));
  return { cancelled: false as const, count, origin };
}
