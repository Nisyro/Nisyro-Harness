import { unzipSync, type Unzipped } from 'fflate';
import type { OfficeDocumentFormat } from '../../contract';
import { all, invalid, parse, presentation, sheet, targets, word } from './xml';

const documentPath = 'word/document.xml';
const workbookPath = 'xl/workbook.xml';
const deckPath = 'ppt/presentation.xml';

export interface OfficePackage {
  format: OfficeDocumentFormat;
  parts: Unzipped;
}

export function openPackage(bytes: Uint8Array, format: OfficeDocumentFormat): OfficePackage {
  let size = 0;
  let count = 0;
  const parts = unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      size += originalSize;
      if (
        ++count > 10000 ||
        size > 96 * 1024 * 1024 ||
        name === '__proto__' ||
        name.startsWith('_xmlsignatures/') ||
        name.includes('../')
      )
        invalid();
      return true;
    },
  });
  if (!parts['[Content_Types].xml']) invalid();
  if (format === 'docx') {
    if (parts['word/settings.xml']) {
      const settings = parse(parts, 'word/settings.xml');
      if (
        all(settings, word, 'documentProtection').some(
          (el) => !['0', 'false', 'off'].includes(el.getAttributeNS(word, 'enforcement') ?? ''),
        ) ||
        all(settings, word, 'trackRevisions').length
      )
        invalid();
    }
    const doc = parse(parts, documentPath);
    if (!all(doc, word, 'body').length) invalid();
  } else if (format === 'pptx') {
    const doc = parse(parts, deckPath);
    const resolve = targets(parts, deckPath);
    const slides = all(doc, presentation, 'sldId');
    if (!slides.length) invalid();
    for (const node of slides) parse(parts, resolve(node));
  } else {
    const doc = parse(parts, workbookPath);
    if (all(doc, sheet, 'workbookProtection').some((node) => node.hasAttributes())) invalid();
    const resolve = targets(parts, workbookPath);
    const sheets = all(doc, sheet, 'sheet').filter(
      (el) => !['hidden', 'veryHidden'].includes(el.getAttribute('state') ?? ''),
    );
    if (!sheets.length) invalid();
    for (const node of sheets) parse(parts, resolve(node));
  }
  return { parts, format };
}
