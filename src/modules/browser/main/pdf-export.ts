import { dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { t } from '../../../core/protocol/i18n';
import type { Tab } from './tab';

const pending = new WeakSet<Tab>();
export function pdfName(title: string) {
  const cleaned = Array.from(title)
    .filter((char) => char.charCodeAt(0) >= 32 && !'/\\:*?"<>|'.includes(char))
    .join('')
    .replace(/[\u202a-\u202e\u2066-\u2069]/gu, '')
    .trim()
    .replace(/\.(?:html?|pdf)$/i, '')
    .replace(/^[. ]+|[. ]+$/g, '');
  const stem = Array.from(cleaned).slice(0, 60).join('');
  return (
    (!stem || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? 'Nisyro' : stem) + '.pdf'
  );
}
export async function exportPagePdf(tab: Tab, check: () => void) {
  const revision = tab.revision;
  const verify = () => {
    check();
    if (
      tab.contents.isDestroyed() ||
      tab.revision !== revision ||
      tab.dialogs?.current ||
      tab.state.loading ||
      tab.state.error ||
      (!tab.state.url && !tab.source)
    )
      throw new Error(t('browser.export_unavailable'));
  };
  verify();
  if (pending.has(tab)) throw new Error(t('browser.export_pending'));
  pending.add(tab);
  try {
    const selection = await dialog.showSaveDialog({
      title: t('browser.export_pdf'),
      defaultPath: pdfName(tab.state.title),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      properties: ['showOverwriteConfirmation', 'createDirectory'],
    });
    if (selection.canceled || !selection.filePath) return { saved: false, cancelled: true };
    verify();
    const path = selection.filePath;
    if (extname(path).toLowerCase() !== '.pdf') throw new Error(t('browser.export_extension'));
    const bytes = await tab.contents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      generateTaggedPDF: true,
    });
    verify();
    if (bytes.subarray(0, 5).toString() !== '%PDF-')
      throw new Error(t('browser.export_unavailable'));
    const temporary = join(dirname(path), '.nisyro-' + randomUUID() + '.tmp');
    let created = false;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      created = true;
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
      verify();
      await rename(temporary, path);
      created = false;
    } finally {
      if (created) await unlink(temporary).catch(() => {});
    }
    return { saved: true, cancelled: false, bytes: bytes.length };
  } finally {
    pending.delete(tab);
  }
}
