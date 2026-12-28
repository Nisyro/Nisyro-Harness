import { add, all, child, fieldKey, invalid, sheet, type Changes, type Section } from './xml';

export function column(index: number): string {
  let label = '';
  while (index > 0) {
    index--;
    label = String.fromCharCode(65 + (index % 26)) + label;
    index = Math.floor(index / 26);
  }
  return label;
}
export function address(ref: string) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref);
  if (!match) return;
  const col = Array.from(match[1]!).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const row = Number(match[2]);
  if (row <= 1048576 && col <= 16384) return { row, col };
}
function strings(el: Element) {
  return all(el, sheet, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent)
    .join('');
}

export function sharedStrings(xml: XMLDocument) {
  return all(xml, sheet, 'si').map(strings);
}
export function readSheet(
  doc: XMLDocument,
  path: string,
  label: string,
  shared: string[],
): Section {
  const fields: Changes = new Map();
  if (all(doc, sheet, 'sheetProtection').length || !all(doc, sheet, 'sheetData').length) invalid();
  for (const c of all(doc, sheet, 'c')) {
    const ref = c.getAttribute('r') ?? invalid();
    if (!address(ref)) invalid();
    const type = c.getAttribute('t');
    const f = child(c, 'f');
    const raw = child(c, 'v')?.textContent ?? '';
    const text = f
      ? '=' + (f.textContent ?? '')
      : type === 's'
        ? (shared[Number(raw)] ?? invalid())
        : type === 'inlineStr'
          ? strings(c)
          : type === 'b'
            ? raw === '1'
              ? 'TRUE'
              : 'FALSE'
            : raw;
    fields.set(fieldKey(path, ref), {
      text,
      locked: !!f?.getAttribute('t') && f.getAttribute('t') !== 'normal',
    });
  }
  for (const range of [
    ...all(doc, sheet, 'mergeCell'),
    ...all(doc, sheet, 'f').filter((f) => f.getAttribute('t') === 'array'),
  ]) {
    const [from, to] = range.getAttribute('ref')?.split(':') ?? [];
    const start = address(from ?? '');
    const end = address(to ?? '');
    if (!start || !end) continue;
    if ((end.row - start.row + 1) * (end.col - start.col + 1) > 100000) invalid();
    for (let r = start.row; r <= end.row; r++)
      for (let c = start.col; c <= end.col; c++) {
        if (r === start.row && c === start.col) continue;
        const key = fieldKey(path, column(c) + r);
        fields.set(key, { text: fields.get(key)?.text ?? '', locked: true });
      }
  }
  return { path, label, fields };
}
function writeCell(c: Element, text: string) {
  for (const name of ['v', 'is', 'f']) child(c, name)?.remove();
  c.removeAttribute('t');
  const ext = child(c, 'extLst') ?? null;
  if (!text) return;
  if (text.startsWith('=') && text.length > 1) {
    add(c, 'f', ext).textContent = text.slice(1);
  } else if (
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) &&
    Number.isFinite(Number(text)) &&
    text.replace(/\D/g, '').length <= 15
  ) {
    add(c, 'v', ext).textContent = text;
  } else if (['TRUE', 'FALSE'].includes(text)) {
    c.setAttribute('t', 'b');
    add(c, 'v', ext).textContent = text === 'TRUE' ? '1' : '0';
  } else {
    c.setAttribute('t', 'inlineStr');
    const node = add(add(c, 'is', ext), 't');
    node.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    node.textContent = text.replace(/^'/, '');
  }
}

export function applyCells(doc: XMLDocument, section: Section, changes: Changes) {
  const data = all(doc, sheet, 'sheetData')[0] ?? invalid();
  const rows = new Map(all(data, sheet, 'row').map((row) => [Number(row.getAttribute('r')), row]));
  const cells = new Map(all(data, sheet, 'c').map((cell) => [cell.getAttribute('r'), cell]));
  const dimension = all(doc, sheet, 'dimension')[0];
  let top = 1048576,
    bottom = 1,
    left = 16384,
    right = 1;
  function expand(ref: string) {
    const { row, col } = address(ref) ?? invalid();
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
    left = Math.min(left, col);
    right = Math.max(right, col);
  }
  for (const ref of dimension?.getAttribute('ref')?.split(':') ?? []) expand(ref);
  for (const [key, field] of changes) {
    const ref = key.slice(section.path.length + 1);
    const pos = address(ref) ?? invalid();
    if (section.fields.get(key)?.locked || field.text.length > 32767) invalid();
    let row = rows.get(pos.row);
    if (!row) {
      const next = Array.from(data.children).find(
        (item) => Number(item.getAttribute('r')) > pos.row,
      );
      row = add(data, 'row', next ?? null);
      row.setAttribute('r', String(pos.row));
      rows.set(pos.row, row);
    }
    let cell = cells.get(ref);
    if (!cell) {
      const next = Array.from(row.children).find(
        (item) =>
          item.localName === 'extLst' ||
          (address(item.getAttribute('r') ?? '')?.col ?? 0) > pos.col,
      );
      cell = add(row, 'c', next ?? null);
      cell.setAttribute('r', ref);
      row.removeAttribute('spans');
    }
    writeCell(cell, field.text);
    expand(ref);
  }
  dimension?.setAttribute('ref', column(left) + top + ':' + column(right) + bottom);
}
export function recalculate(workbook: XMLDocument) {
  const root = workbook.documentElement;
  const before = Array.from(root.children).find((el) =>
    [
      'oleSize',
      'customWorkbookViews',
      'pivotCaches',
      'smartTagPr',
      'webPublishing',
      'extLst',
    ].includes(el.localName),
  );
  const calc = child(root, 'calcPr') ?? add(root, 'calcPr', before ?? null);
  calc.setAttribute('fullCalcOnLoad', '1');
  calc.setAttribute('forceFullCalc', '1');
}
