import { unzipSync, zipSync, type Unzipped } from 'fflate';
import type { OfficeDocumentFormat } from '../../contract';
import { applyCells, readSheet, recalculate, sharedStrings, address } from './cells';
import { applyParagraphs, readParagraphs } from './paragraphs';
import {
  all,
  child,
  drawing,
  encode,
  invalid,
  parse,
  presentation,
  sheet,
  targets,
  word,
  type Changes,
  type Field,
  type Section,
} from './xml';

const documentPath = 'word/document.xml';
const workbook = 'xl/workbook.xml';
const deck = 'ppt/presentation.xml';
export const orderKey = 'order';
export interface OfficePackage {
  format: OfficeDocumentFormat;
  parts: Unzipped;
  sections: Section[];
}
export function openPackage(bytes: Uint8Array, format: OfficeDocumentFormat): OfficePackage {
  let size = 0,
    count = 0;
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
  let sections: Section[];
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
    sections = [readParagraphs(doc, word, documentPath, '')];
  } else if (format === 'pptx') {
    const doc = parse(parts, deck);
    const resolve = targets(parts, deck);
    sections = all(doc, presentation, 'sldId').map((node, i) => {
      const path = resolve(node);
      return readParagraphs(parse(parts, path), drawing, path, String(i + 1));
    });
  } else {
    const doc = parse(parts, workbook);
    if (all(doc, sheet, 'workbookProtection').some((node) => node.hasAttributes())) invalid();
    const resolve = targets(parts, workbook);
    const strings = parts['xl/sharedStrings.xml']
      ? sharedStrings(parse(parts, 'xl/sharedStrings.xml'))
      : [];
    sections = all(doc, sheet, 'sheet')
      .filter((el) => !['hidden', 'veryHidden'].includes(el.getAttribute('state') ?? ''))
      .map((node) => {
        const path = resolve(node);
        return readSheet(parse(parts, path), path, node.getAttribute('name') ?? invalid(), strings);
      });
  }
  if (!sections.length) invalid();
  return { parts, format, sections };
}
export function lookup(file: OfficePackage, key: string): Field | undefined {
  if (key === orderKey && file.format === 'pptx')
    return { text: file.sections.map((s) => s.path).join('\n') };
  const [path, ref] = key.split('#');
  const section = file.sections.find((item) => item.path === path);
  return (
    section?.fields.get(key) ??
    (file.format === 'xlsx' && section && ref && address(ref) ? { text: '' } : undefined)
  );
}
export function ordered(file: OfficePackage, changes: Changes) {
  const order = changes.get(orderKey);
  return order
    ? order.text.split('\n').map((path) => file.sections.find((s) => s.path === path) ?? invalid())
    : file.sections;
}
function reorder(file: OfficePackage, changes: Changes) {
  const doc = parse(file.parts, deck);
  const list = all(doc, presentation, 'sldIdLst')[0] ?? invalid();
  const ids = all(list, presentation, 'sldId');
  const sections = ordered(file, changes);
  if (new Set(sections).size !== ids.length || sections.length !== ids.length) invalid();
  for (const section of sections) list.append(ids[file.sections.indexOf(section)] ?? invalid());
  return encode(doc);
}
function resetCalculation(parts: Unzipped) {
  const book = parse(parts, workbook);
  recalculate(book);
  parts[workbook] = encode(book);
  if (parts['xl/calcChain.xml']) {
    delete parts['xl/calcChain.xml'];
    for (const path of ['xl/_rels/workbook.xml.rels', '[Content_Types].xml']) {
      const doc = parse(parts, path);
      for (const el of Array.from(doc.documentElement.children)) {
        if (
          el.getAttribute('Type')?.endsWith('/calcChain') ||
          el.getAttribute('PartName') === '/xl/calcChain.xml'
        )
          el.remove();
      }
      parts[path] = encode(doc);
    }
  }
}
export function buildPackage(file: OfficePackage, changes: Changes) {
  const parts = { ...file.parts };
  if (changes.has(orderKey)) parts[deck] = reorder(file, changes);
  if (file.format === 'xlsx' && changes.size) resetCalculation(parts);
  for (const section of file.sections) {
    const { path } = section;
    const fields = new Map(Array.from(changes).filter(([key]) => key.startsWith(path + '#')));
    if (!fields.size && !(file.format === 'xlsx' && changes.size)) continue;
    const doc = parse(parts, path);
    if (file.format === 'xlsx') {
      if (fields.size) applyCells(doc, section, fields);
      let stale = false;
      for (const f of all(doc, sheet, 'f')) {
        const cached = child(f.parentElement ?? undefined, 'v');
        if (cached) {
          cached.remove();
          stale = true;
        }
      }
      if (!fields.size && !stale) continue;
    } else applyParagraphs(doc, file.format === 'docx' ? word : drawing, section, fields);
    parts[path] = encode(doc);
  }
  return zipSync(parts, { level: 4 });
}
