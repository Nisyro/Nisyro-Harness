import {
  DocxDocument,
  PptxPresentation,
  XlsxWorkbook,
  type Block,
  type DocxMeta,
  type SheetProgress,
  type SlideEl,
} from '@p10node/office-engine/core';
import { cellName, rectangle, readBook, readDeck, readWord } from './read';
import type { OfficeJob, OfficeResult } from './schema';
import { check, openPackage } from './package';
import { drawPages } from './render';

const excelErrorPattern = /^#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!|CALC!|SPILL!)$/;

function isExcelError(type: string, value: string) {
  return type === 'err' || type === 'e' || excelErrorPattern.test(value);
}

async function inspectWord(doc: DocxDocument) {
  let blocks = 0;
  let paragraphs = 0;
  let tables = 0;
  let insertions = 0;
  let deletions = 0;
  let meta: DocxMeta | undefined;
  function countBlocks(items: Block[]) {
    for (const block of items) {
      if (block.t === 'tbl') {
        tables++;
        for (const row of block.rows) for (const cell of row.cells) countBlocks(cell.blocks);
      } else if (block.t === 'p') {
        paragraphs++;
        for (const run of block.runs) {
          if (run.tc?.k === 'ins') insertions++;
          else if (run.tc?.k === 'del') deletions++;
          else if (run.t === 'box') countBlocks(run.blocks);
        }
      }
    }
  }
  await doc.stream({
    onBlocks: (items) => {
      blocks += items.length;
      countBlocks(items);
    },
    onMeta: (value) => {
      meta = value;
    },
  });
  check(meta, 'The editor returned no page setup.');
  const commentCount = doc.comments.list().length;
  const warnings: string[] = [];
  if (insertions + deletions > 0)
    warnings.push(
      `Document contains tracked changes (${insertions} insertion runs, ${deletions} deletion runs).`,
    );
  if (doc.cutFields)
    warnings.push('Document contains unclosed Word fields; layout may differ from Word.');
  return {
    blocks,
    paragraphs,
    tables,
    pagePoints: meta.page,
    headerBlocks: meta.header?.length ?? 0,
    footerBlocks: meta.footer?.length ?? 0,
    hasFirstPageHeaderFooter: Boolean(meta.titlePg),
    hasEvenOddHeaders: Boolean(meta.evenOdd),
    commentCount,
    trackedChanges: { insertions, deletions },
    layoutVerified: false,
    warnings,
  };
}

function elementPreview(element: SlideEl): string | undefined {
  const bodies =
    element.t === 'shape'
      ? [element.text]
      : element.t === 'table'
        ? element.rows.flatMap((row) => row.cells.map((cell) => cell.text))
        : [];
  const raw = bodies
    .flatMap((body) => body?.paras ?? [])
    .map((p) => p.runs.map((run) => (run.br ? ' ' : run.text)).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return raw ? raw.slice(0, 60) : undefined;
}

async function inspectSlide(deck: PptxPresentation, slide: number, scanAll: boolean) {
  const count = deck.meta.count;
  check(count && slide <= count, 'Slide number outside the presentation.');
  const { els, w, h, hidden } = await deck.slide(slide - 1);
  const objects = els.map((element, i) => {
    const { x, y, w: width, h: height } = element.box;
    const outside = x < -1 || y < -1 || x + width > w + 1 || y + height > h + 1;
    const text = elementPreview(element);
    return {
      object: i + 1,
      type: element.t,
      box: element.box,
      outside,
      ...(text && { text }),
    };
  });
  const outside = objects.filter((item) => item.outside);
  const commentCount = deck.comments.list().length;
  const slidesWithOutsideObjects: number[] = [];
  if (scanAll && count > 1) {
    if (outside.length) slidesWithOutsideObjects.push(slide);
    for (let idx = 1; idx <= count; idx++) {
      if (idx === slide) continue;
      const other = await deck.slide(idx - 1);
      const hasOutside = other.els.some((element) => {
        const { x, y, w: width, h: height } = element.box;
        return x < -1 || y < -1 || x + width > other.w + 1 || y + height > other.h + 1;
      });
      if (hasOutside) slidesWithOutsideObjects.push(idx);
    }
    slidesWithOutsideObjects.sort((a, b) => a - b);
  }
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
    commentCount,
    ...(scanAll &&
      count > 1 && {
        totalOutsideSlides: slidesWithOutsideObjects.length,
        slidesWithOutsideObjects: slidesWithOutsideObjects.slice(0, 60),
      }),
    scope:
      'Axis-aligned object boxes in pixels. Rotation, clipping, text overflow and intentional bleed need visual review.',
  };
}

async function scanSheetErrors(
  book: XlsxWorkbook,
  sheetIndex: number,
  sheetName: string,
  limit = 100,
) {
  const matches = await book.find(sheetIndex, '#', undefined, 200);
  const errors: { sheet: string; id: string; value: string; formula?: string }[] = [];
  for (const match of matches) {
    const cell = await book.cell(sheetIndex, match.r, match.c);
    if (!cell || !isExcelError(cell.type, cell.value)) continue;
    errors.push({
      sheet: sheetName,
      id: cellName(match.r + 1, match.c + 1),
      value: cell.value,
      ...(cell.formula && { formula: cell.formula }),
    });
    if (errors.length >= limit) break;
  }
  return errors;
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
  book.onValues = (progress) => {
    if (progress.recalc) updated = true;
  };
  await book.loadSheet(index, (progress) => {
    if (progress.error) throw new Error(progress.error);
    if (progress.done) info = progress;
    if (progress.recalc) updated = true;
  });
  await book.settled();
  check(info, 'The editor returned no worksheet data.');
  const cells = [];
  const errorCells: { id: string; value: string; formula?: string }[] = [];
  let remaining = 12000;
  for (let r = start.row; r <= end.row; r++) {
    for (let c = start.col; c <= end.col; c++) {
      const cell = await book.cell(index, r - 1, c - 1);
      if (!cell) continue;
      const id = cellName(r, c);
      const value = cell.value.slice(0, Math.max(0, remaining));
      remaining -= value.length;
      if (isExcelError(cell.type, cell.value))
        errorCells.push({
          id,
          value: cell.value,
          ...(cell.formula && { formula: cell.formula }),
        });
      cells.push({
        id,
        type: cell.type,
        value,
        truncated: value.length !== cell.value.length,
        formula: !!cell.formula,
        ...(cell.formula && { formulaText: cell.formula }),
      });
    }
  }
  const warnings = errorCells.length
    ? [`Found ${errorCells.length} formula error cell(s) in ${sheet}!${range}.`]
    : [];
  return {
    sheet,
    range,
    rows: info.rows,
    columns: info.cols,
    cells,
    errorCount: errorCells.length,
    errorCells,
    recalculationObserved: updated,
    warnings,
    scope:
      'Editor values for this sheet only. Formula values may be cached, depend on unloaded sheets, or differ from Excel. No caches are written.',
  };
}

async function inspectSheet(book: XlsxWorkbook, sheet: string) {
  const target = book.sheets.find((s) => s.name === sheet);
  check(target, 'Worksheet not found.');
  let info: SheetProgress | undefined;
  let updated = false;
  book.onValues = (progress) => {
    if (progress.recalc) updated = true;
  };
  await book.loadSheet(target.index, (progress) => {
    if (progress.error) throw new Error(progress.error);
    if (progress.done) info = progress;
    if (progress.recalc) updated = true;
  });
  await book.settled();
  check(info, 'The editor returned no worksheet data.');
  const data = book.sheetsData.get(target.index);
  const formulaCount = data?.formulas.size ?? 0;
  const mergedCells = data?.merges.length ?? 0;
  const errorCells = await scanSheetErrors(book, target.index, sheet, 100);
  const commentCount = book.comments.list().length;
  const warnings: string[] = [];
  if (errorCells.length)
    warnings.push(`Found ${errorCells.length} formula error cell(s) in ${sheet}.`);
  if (formulaCount > 0) warnings.push('No formula caches are written to disk by office_check.');
  return {
    sheet,
    hidden: target.hidden,
    rows: info.rows,
    columns: info.cols,
    formulaCount,
    mergedCells,
    errorCount: errorCells.length,
    errorCells,
    commentCount,
    recalculationObserved: updated,
    warnings,
    scope:
      'Editor diagnostics for the named worksheet. Formula values may differ from Excel. No caches are written.',
  };
}

async function inspectWorkbook(book: XlsxWorkbook) {
  let updated = false;
  book.onValues = (progress) => {
    if (progress.recalc) updated = true;
  };
  const targetSheets = book.sheets.slice(0, 100);
  const summaries = [];
  const errorCells: { sheet: string; id: string; value: string; formula?: string }[] = [];
  let totalFormulas = 0;
  let totalErrors = 0;
  for (const sheet of targetSheets) {
    let info: SheetProgress | undefined;
    await book.loadSheet(sheet.index, (progress) => {
      if (progress.error) throw new Error(progress.error);
      if (progress.done) info = progress;
      if (progress.recalc) updated = true;
    });
    await book.settled();
    const data = book.sheetsData.get(sheet.index);
    const formulaCount = data?.formulas.size ?? 0;
    const mergedCells = data?.merges.length ?? 0;
    const sheetErrors = await scanSheetErrors(book, sheet.index, sheet.name, 100);
    totalFormulas += formulaCount;
    totalErrors += sheetErrors.length;
    for (const item of sheetErrors) {
      if (errorCells.length < 100) errorCells.push(item);
    }
    summaries.push({
      name: sheet.name,
      hidden: sheet.hidden,
      rows: info?.rows ?? 0,
      cols: info?.cols ?? 0,
      formulaCount,
      mergedCells,
      errorCount: sheetErrors.length,
    });
  }
  const commentCount = book.comments.list().length;
  const warnings: string[] = [];
  if (totalErrors > 0)
    warnings.push(`Found ${totalErrors} formula error cell(s) across the workbook.`);
  if (totalFormulas > 0) warnings.push('No formula caches are written to disk by office_check.');
  if (book.sheets.length > 100)
    warnings.push(`Scanned the first 100 of ${book.sheets.length} worksheets.`);
  return {
    sheetCount: book.sheets.length,
    sheets: summaries,
    totalFormulas,
    totalErrors,
    errorCells,
    commentCount,
    recalculationObserved: updated,
    warnings,
    scope:
      'Workbook-wide editor diagnostics (up to 100 sheets, up to 100 error cells). Formula values may differ from Excel. No caches are written.',
  };
}

export async function runOfficeJob({ operation, format, bytes }: OfficeJob): Promise<OfficeResult> {
  const { pkg, main } = await openPackage(bytes, format);
  if (operation.action === 'render') return drawPages(pkg, main, format, operation.input);
  if (operation.action === 'read') check(!operation.input.page, 'page requires a PDF file.');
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
      : diagnostics(
          await inspectSlide(deck, operation.input.slide ?? 1, operation.input.slide === undefined),
        );
  }
  const book = await XlsxWorkbook.open(pkg, main);
  if (operation.action === 'read') return { report: await readBook(book, operation.input) };
  const { sheet, range } = operation.input;
  check(!range || sheet, 'Specify sheet with range.');
  if (sheet && range) return diagnostics(await inspectRange(book, sheet, range));
  if (sheet) return diagnostics(await inspectSheet(book, sheet));
  return diagnostics(await inspectWorkbook(book));
}
