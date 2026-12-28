import { strToU8, type Unzipped } from 'fflate';
import { t } from '../../../../core/protocol/i18n';
import type { OfficePackage } from './package';
import { readParagraphs } from './paragraphs';
import {
  add,
  all,
  drawing,
  encode,
  invalid,
  parse,
  presentation,
  rel,
  sheet,
  type Section,
} from './xml';

const types = '[Content_Types].xml';
function register(parts: Unzipped, path: string, index: string, kind: 'slide' | 'worksheet') {
  const descriptions = parse(parts, types);
  const override = add(descriptions.documentElement, 'Override');
  override.setAttribute('PartName', '/' + path);
  const family = kind === 'slide' ? 'presentationml' : 'spreadsheetml';
  override.setAttribute(
    'ContentType',
    'application/vnd.openxmlformats-officedocument.' + family + '.' + kind + '+xml',
  );
  parts[types] = encode(descriptions);
  const links = parse(parts, index);
  const existing = new Set(
    Array.from(links.documentElement.children, (el) => el.getAttribute('Id')),
  );
  let n = 1;
  while (existing.has('rId' + n)) n++;
  const id = 'rId' + n;
  const link = add(links.documentElement, 'Relationship');
  link.setAttribute('Id', id);
  link.setAttribute('Type', rel + '/' + kind);
  link.setAttribute('Target', path.slice(path.indexOf('/') + 1));
  parts[index] = encode(links);
  return id;
}
function nextId(nodes: Element[], attr: string, min: number) {
  return nodes.reduce((max, el) => Math.max(max, Number(el.getAttribute(attr))), min) + 1;
}
function appendSheet(parts: Unzipped): Section {
  const book = 'xl/workbook.xml';
  const doc = parse(parts, book);
  const sheets = all(doc, sheet, 'sheet');
  const names = new Set(sheets.map((el) => el.getAttribute('name')?.toLowerCase()));
  let n = sheets.length + 1;
  const name = () => t('document.office_sheet_name', { value0: n });
  while (parts['xl/worksheets/sheet' + n + '.xml'] || names.has(name().toLowerCase())) n++;
  const path = 'xl/worksheets/sheet' + n + '.xml';
  const label = name();
  const id = register(parts, path, 'xl/_rels/workbook.xml.rels', 'worksheet');
  const node = add(all(doc, sheet, 'sheets')[0] ?? invalid(), 'sheet');
  node.setAttribute('name', label);
  node.setAttribute('sheetId', String(nextId(sheets, 'sheetId', 0)));
  node.setAttributeNS(rel, 'r:id', id);
  parts[book] = encode(doc);
  parts[path] = strToU8(
    '<worksheet xmlns="' + sheet + '"><dimension ref="A1"/><sheetData/></worksheet>',
  );
  return { path, label, fields: new Map() };
}

function appendSlide(parts: Unzipped, source: string): Section {
  const deck = 'ppt/presentation.xml';
  const doc = parse(parts, deck);
  const ids = all(doc, presentation, 'sldId');
  let n = ids.length + 1;
  while (parts['ppt/slides/slide' + n + '.xml']) n++;
  const path = 'ppt/slides/slide' + n + '.xml';
  const id = register(parts, path, 'ppt/_rels/presentation.xml.rels', 'slide');
  const node = add(all(doc, presentation, 'sldIdLst')[0] ?? invalid(), 'sldId');
  node.setAttribute('id', String(nextId(ids, 'id', 255)));
  node.setAttributeNS(rel, 'r:id', id);
  const links = parse(parts, 'ppt/slides/_rels/' + source.split('/').at(-1) + '.rels');
  for (const el of Array.from(links.documentElement.children)) {
    if (!el.getAttribute('Type')?.endsWith('/slideLayout')) el.remove();
  }
  if (!links.documentElement.childElementCount) invalid();
  parts['ppt/slides/_rels/slide' + n + '.xml.rels'] = encode(links);
  parts[deck] = encode(doc);
  const size = all(doc, presentation, 'sldSz')[0];
  const width = Number(size?.getAttribute('cx')) || 9144000;
  const height = Number(size?.getAttribute('cy')) || 6858000;
  const box = (id: number, top: number, h: number, pt: number) => `<p:sp>
 <p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
 <p:spPr><a:xfrm><a:off x="${Math.round(width * 0.07)}" y="${Math.round(height * top)}"/><a:ext cx="${Math.round(width * 0.86)}" cy="${Math.round(height * h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
 <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="${pt * 100}"/><a:t/></a:r></a:p></p:txBody>
 </p:sp>`;
  parts[path] = strToU8(`<p:sld xmlns:p="${presentation}" xmlns:a="${drawing}"><p:cSld><p:spTree>
 <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
 ${box(2, 0.09, 0.17, 32)}${box(3, 0.31, 0.6, 20)}
 </p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
  return readParagraphs(parse(parts, path), drawing, path, String(ids.length + 1));
}
export function appendSection(file: OfficePackage, source: string): OfficePackage {
  const parts = { ...file.parts };
  const section =
    file.format === 'xlsx'
      ? appendSheet(parts)
      : file.format === 'pptx'
        ? appendSlide(parts, source)
        : invalid();
  return { ...file, parts, sections: [...file.sections, section] };
}
