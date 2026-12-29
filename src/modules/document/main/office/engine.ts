import {
  DocxDocument,
  PptxPresentation,
  XlsxWorkbook,
  type DocxMeta,
  type SheetProgress,
} from '@p10node/office-engine/core';
import { cellName, rectangle, readBook, readDeck, readWord } from './read';
import type { OfficeJob, OfficeResult } from './schema';
import { check, openPackage } from './package';
import { drawPages } from './render';

async function inspectWord(doc: DocxDocument) {
  let blocks = 0;
  let meta: DocxMeta | undefined;
  await doc.stream({
    onBlocks: (items) => {
      blocks += items.length;
    },
    onMeta: (value) => {
      meta = value;
    },
  });
  check(meta, 'The editor returned no page setup.');
  return {
    blocks,
    pagePoints: meta.page,
    headerBlocks: meta.header?.length ?? 0,
    footerBlocks: meta.footer?.length ?? 0,
    layoutVerified: false,
  };
}

async function inspectSlide(deck: PptxPresentation, slide: number) {
  const count = deck.meta.count;
  check(count && slide <= count, 'Slide number outside the presentation.');
  const { els, w, h, hidden } = await deck.slide(slide - 1);
  const objects = els.map((element, i) => {
    const { x, y, w: width, h: height } = element.box;
    const outside = x < -1 || y < -1 || x + width > w + 1 || y + height > h + 1;
    return { object: i + 1, type: element.t, box: element.box, outside };
  });
  const outside = objects.filter((item) => item.outside);
  return {
    slide,
    count,
    hidden: !!hidden,
    width: w,
    height: h,
    objectCount: objects.length,
    objects: objects.slice(0, 60),
    outsideCount: outside.length,
    outside: outside.slice(0, 60).map((item) => item.object),
    scope:
      'Axis-aligned object boxes in pixels. Rotation, clipping, text overflow and intentional bleed need visual review.',
  };
}

async function inspectRange(book: XlsxWorkbook, sheet: string, range: string) {
  const { start, end } = rectangle(range);
  check(
    (end.row - start.row + 1) * (end.col - start.col + 1) <= 200,
    'Choose a range of up to 200 cells.',
  );
  const index = book.sheets.find((s) => s.name === sheet)?.index;
  check(index !== undefined, 'Worksheet not found.');
  let info: SheetProgress | undefined;
  let updated = false;
  await book.loadSheet(index, (progress) => {
    if (progress.error) throw new Error(progress.error);
    if (progress.done) info = progress;
    if (progress.recalc) updated = true;
  });
  await book.settled();
  check(info, 'The editor returned no worksheet data.');
  const cells = [];
  let remaining = 12000;
  for (let r = start.row; r <= end.row; r++) {
    for (let c = start.col; c <= end.col; c++) {
      const cell = await book.cell(index, r - 1, c - 1);
      if (!cell) continue;
      const value = cell.value.slice(0, Math.max(0, remaining));
      remaining -= value.length;
      cells.push({
        id: cellName(r, c),
        type: cell.type,
        value,
        truncated: value.length !== cell.value.length,
        formula: !!cell.formula,
      });
    }
  }

  return {
    sheet,
    range,
    rows: info.rows,
    columns: info.cols,
    cells,
    recalculationObserved: updated,
    scope:
      'Editor values for this sheet only. Formula values may be cached, depend on unloaded sheets, or differ from Excel. No caches are written.',
  };
}

export async function runOfficeJob({ operation, format, bytes }: OfficeJob): Promise<OfficeResult> {
  const { pkg, main } = await openPackage(bytes, format);
  if (operation.action === 'render') return drawPages(bytes, format, operation.input);
  check(!operation.input.slide || format === 'pptx', 'slide requires a PPTX file.');
  check(
    !(operation.input.range || operation.input.sheet) || format === 'xlsx',
    'sheet and range require an XLSX file.',
  );
  if (operation.action === 'read')
    check(!operation.input.outline || !operation.input.range, 'Omit range to read an outline.');
  const diagnostics = (result: object) => ({ report: { opened: true, warnings: [], ...result } });
  if (format === 'docx') {
    const doc = await DocxDocument.open(pkg, main);
    return operation.action === 'read'
      ? { report: await readWord(doc, operation.input) }
      : diagnostics(await inspectWord(doc));
  }
  if (format === 'pptx') {
    const deck = await PptxPresentation.open(pkg, main);
    return operation.action === 'read'
      ? { report: await readDeck(deck, operation.input) }
      : diagnostics(await inspectSlide(deck, operation.input.slide ?? 1));
  }
  const book = await XlsxWorkbook.open(pkg, main);
  if (operation.action === 'read') return { report: await readBook(book, operation.input) };
  const { sheet, range } = operation.input;
  check(sheet && range, 'Specify sheet and range for checking a workbook.');
  return diagnostics(await inspectRange(book, sheet, range));
}
