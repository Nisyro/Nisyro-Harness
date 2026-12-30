import {
  DocxDocument,
  PptxPresentation,
  XlsxWorkbook,
  docxPages,
  readDocx,
  type Block,
  type DocxMeta,
  type SheetProgress,
  type SlideEl,
} from '@p10node/office-engine/core';
import { exportBookMarkdown, exportDeckMarkdown, exportWordMarkdown } from './markdown';
import {
  checkPackageIntegrity,
  check,
  openPackage,
  readCoreMetadata,
  type PackageEntryInfo,
} from './package';
import { cellName, collect, rectangle, readBook, readDeck, readWord } from './read';
import { drawPages, loadFonts } from './render';
import {
  macroExtensions,
  parsePageSpec,
  type CheckInput,
  type OfficeJob,
  type OfficeResult,
} from './schema';

const excelErrorPattern = /^#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!|CALC!|SPILL!)$/;
const placeholderPattern = /\b(?:lorem|ipsum|todo|xxx)\b|\[insert|click to add/i;
const T_ERR = 4;

function isExcelError(type: string, value: string) {
  return type === 'err' || type === 'e' || excelErrorPattern.test(value);
}

async function inspectWord(
  doc: DocxDocument,
  input: CheckInput,
  metaFlags: { hasMacros: boolean; hasDigitalSignature: boolean },
  entries: readonly PackageEntryInfo[],
) {
  let blocks = 0;
  let paragraphs = 0;
  let tables = 0;
  let sections = 1;
  let insertions = 0;
  let deletions = 0;
  let imageCount = 0;
  let imagesMissingAlt = 0;
  let chartCount = 0;
  let hyperlinkCount = 0;
  let bookmarkCount = 0;
  const fonts = new Set<string>();
  const authors = new Set<string>();
  const tableSummaries: { table: number; rows: number; cols: number; hasMergedCells: boolean }[] =
    [];
  let meta: DocxMeta | undefined;

  function countBlocks(items: Block[]) {
    for (const block of items) {
      if (block.t === 'sect') {
        sections++;
      } else if (block.t === 'tbl') {
        tables++;
        let hasMergedCells = false;
        for (const row of block.rows) {
          for (const cell of row.cells) {
            if (cell.colSpan > 1 || cell.rowSpan > 1) hasMergedCells = true;
            countBlocks(cell.blocks);
          }
        }
        tableSummaries.push({
          table: tables,
          rows: block.rows.length,
          cols: block.cols.length || Math.max(0, ...block.rows.map((r) => r.cells.length)),
          hasMergedCells,
        });
      } else if (block.t === 'p') {
        paragraphs++;
        if (block.bm?.length) bookmarkCount += block.bm.length;
        for (const run of block.runs) {
          if (run.tc?.k === 'ins') {
            insertions++;
            if (run.tc.author) authors.add(run.tc.author);
          } else if (run.tc?.k === 'del') {
            deletions++;
            if (run.tc.author) authors.add(run.tc.author);
          }
          if (run.t === 'text') {
            if (run.href) hyperlinkCount++;
            if (run.s.font) fonts.add(run.s.font);
          } else if (run.t === 'img') {
            imageCount++;
            if (!run.alt?.trim()) imagesMissingAlt++;
          } else if (run.t === 'shape' && run.chart) {
            chartCount++;
          } else if (run.t === 'box') {
            countBlocks(run.blocks);
          }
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
      if (value.font) fonts.add(value.font);
    },
  });
  check(meta, 'The editor returned no page setup.');
  const comments = doc.comments.list();
  const unresolvedCommentCount = comments.filter((c) => !c.done).length;
  const footnoteCount = (await doc.notes('foot')).size;
  const endnoteCount = (await doc.notes('end')).size;
  const metadata = await readCoreMetadata(doc.pkg);
  const integrity = await checkPackageIntegrity(doc.pkg, entries);
  const warnings: string[] = [];
  if (insertions + deletions > 0)
    warnings.push(
      `Document contains tracked changes (${insertions} insertion runs, ${deletions} deletion runs).`,
    );
  if (doc.cutFields)
    warnings.push('Document contains unclosed Word fields; layout may differ from Word.');
  if (integrity.brokenRefs.length > 0)
    warnings.push(
      `Package contains ${integrity.brokenRefs.length} broken internal relationship(s).`,
    );
  if (imagesMissingAlt > 0) warnings.push(`${imagesMissingAlt} image(s) are missing alt text.`);

  let totalPages: number | undefined;
  let layoutVerified = false;
  if (input.checkLayout) {
    const part = async (name: string) =>
      doc.pkg.has(name) ? new Uint8Array(await (await doc.pkg.blob(name)).arrayBuffer()) : null;
    const { fonts: fontBook } = await loadFonts();
    const layoutWarnings: string[] = [];
    const flow = await readDocx(doc);
    const pages = await docxPages(flow, {
      fonts: fontBook,
      part,
      onWarning: (text) => {
        if (layoutWarnings.length < 20) layoutWarnings.push(text.slice(0, 400));
      },
    });
    totalPages = pages.length;
    layoutVerified = true;
    warnings.push(...layoutWarnings);
  }

  return {
    blocks,
    paragraphs,
    tables,
    tableSummaries: tableSummaries.slice(0, input.limit),
    sectionCount: sections,
    pagePoints: meta.page,
    ...(totalPages !== undefined && { totalPages }),
    headerBlocks: meta.header?.length ?? 0,
    footerBlocks: meta.footer?.length ?? 0,
    footnoteCount,
    endnoteCount,
    hasFirstPageHeaderFooter: Boolean(meta.titlePg),
    hasEvenOddHeaders: Boolean(meta.evenOdd),
    commentCount: comments.length,
    unresolvedCommentCount,
    trackedChanges: { insertions, deletions, authors: [...authors] },
    imageCount,
    imagesMissingAlt,
    chartCount,
    hyperlinkCount,
    bookmarkCount,
    fonts: [...fonts].slice(0, 100),
    metadata,
    hasMacros: metaFlags.hasMacros,
    hasDigitalSignature: metaFlags.hasDigitalSignature,
    brokenRefs: integrity.brokenRefs.slice(0, input.limit),
    orphanParts: integrity.orphanParts.slice(0, input.limit),
    layoutVerified,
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
  return raw ? raw.slice(0, 120) : undefined;
}

function boxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ox <= 8 || oy <= 8) return false;
  const minArea = Math.min(Math.max(1, a.w * a.h), Math.max(1, b.w * b.h));
  return (ox * oy) / minArea > 0.15;
}

function collectChartXmlIssues(chartXml: string, path: string): string[] {
  const issues: string[] = [];
  if (
    /<c:(?:bar|bar3D)Chart\b[\s\S]*?<c:grouping\s+val="(?:stacked|percentStacked)"[\s\S]*?<c:dLblPos\s+val="outEnd"/i.test(
      chartXml,
    )
  ) {
    issues.push(
      path + ': stacked bar/column chart uses dLblPos="outEnd" (can corrupt PowerPoint).',
    );
  }
  const declaredAxes = new Set(
    [...chartXml.matchAll(/<c:(?:cat|val|date|ser)Ax\b[^>]*>[\s\S]*?<c:axId\s+val="(\d+)"/gi)].map(
      (match) => match[1]!,
    ),
  );
  if (declaredAxes.size > 0) {
    for (const ref of chartXml.matchAll(
      /<c:(?:bar|bar3D|line|line3D|area|area3D|scatter|bubble|radar|stock|surface)Chart\b([\s\S]*?)<\/c:(?:bar|bar3D|line|line3D|area|area3D|scatter|bubble|radar|stock|surface)Chart>/gi,
    )) {
      for (const axRef of ref[1]!.matchAll(/<c:axId\s+val="(\d+)"/gi)) {
        if (!declaredAxes.has(axRef[1]!)) {
          issues.push(path + ': chart references undeclared axis ID ' + axRef[1] + '.');
        }
      }
    }
  }
  return issues;
}

async function inspectSlide(
  deck: PptxPresentation,
  input: CheckInput,
  metaFlags: { hasMacros: boolean; hasDigitalSignature: boolean },
  entries: readonly PackageEntryInfo[],
) {
  const count = deck.meta.count;
  const targets =
    input.slide !== undefined
      ? [input.slide]
      : input.slides?.length
        ? input.slides
        : input.slideRange
          ? parsePageSpec(input.slideRange, count, 500)
          : [1];
  const scanAll = input.slide === undefined && !input.slides?.length && !input.slideRange;
  const slide = targets[0] ?? 1;
  check(count && slide <= count, 'Slide number outside the presentation.');
  for (const num of targets) check(num <= count, 'Slide number outside the presentation.');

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
  const allComments = deck.comments.list();
  const unresolvedCommentCount = allComments.filter((c) => !c.done).length;
  const scanIndices = scanAll ? Array.from({ length: count }, (_, i) => i + 1) : targets;

  const slidesWithOutsideObjects: number[] = [];
  const overlaps: { slide: number; a: number; b: number }[] = [];
  const smallFonts: { slide: number; object: number; fontPt: number; text: string }[] = [];
  const placeholderLeftovers: { slide: number; text: string }[] = [];
  const hiddenSlides: number[] = [];
  const slidesWithAnimations: number[] = [];
  const fonts = new Set<string>();
  let notesCount = 0;

  for (const idx of scanIndices) {
    const model = await deck.slide(idx - 1);
    if (model.hidden) hiddenSlides.push(idx);
    if (model.notes?.trim()) notesCount++;
    const slidePath = deck.meta.slides[idx - 1]?.path;
    if (slidePath && deck.pkg.has(slidePath)) {
      const xml = await deck.pkg.text(slidePath);
      if (/<p:timing\b/i.test(xml)) slidesWithAnimations.push(idx);
    }
    let hasOutside = false;
    const foreground: { index: number; box: { x: number; y: number; w: number; h: number } }[] = [];
    model.els.forEach((element, i) => {
      const { x, y, w: width, h: height } = element.box;
      if (x < -1 || y < -1 || x + width > model.w + 1 || y + height > model.h + 1) {
        hasOutside = true;
      }
      const isForeground =
        (element.t === 'shape' && Boolean(element.text)) ||
        element.t === 'table' ||
        element.t === 'chart';
      if (isForeground && width < model.w * 0.9 && height < model.h * 0.9) {
        foreground.push({ index: i + 1, box: element.box });
      }
      const bodies =
        element.t === 'shape'
          ? [element.text]
          : element.t === 'table'
            ? element.rows.flatMap((row) => row.cells.map((cell) => cell.text))
            : [];
      for (const body of bodies) {
        for (const p of body?.paras ?? []) {
          for (const run of p.runs) {
            if (run.font) fonts.add(run.font);
            if (run.sz > 0 && run.sz < input.minFontPt && run.text.trim()) {
              smallFonts.push({
                slide: idx,
                object: i + 1,
                fontPt: run.sz,
                text: run.text.trim().slice(0, 80),
              });
            }
          }
          const line = p.runs.map((run) => (run.br ? ' ' : run.text)).join('');
          if (placeholderPattern.test(line)) {
            placeholderLeftovers.push({ slide: idx, text: line.trim().slice(0, 120) });
          }
        }
      }
    });
    if (hasOutside) slidesWithOutsideObjects.push(idx);
    for (let i = 0; i < foreground.length; i++) {
      for (let j = i + 1; j < foreground.length; j++) {
        if (boxesOverlap(foreground[i]!.box, foreground[j]!.box)) {
          overlaps.push({ slide: idx, a: foreground[i]!.index, b: foreground[j]!.index });
        }
      }
    }
  }

  const chartIssues: string[] = [];
  for (const entry of entries) {
    if (!/^ppt\/charts\/chart\d+\.xml$/i.test(entry.name)) continue;
    const xml = await deck.pkg.text(entry.name);
    chartIssues.push(...collectChartXmlIssues(xml, entry.name));
  }

  const metadata = await readCoreMetadata(deck.pkg);
  const integrity = await checkPackageIntegrity(deck.pkg, entries);
  const warnings: string[] = [];
  if (slidesWithOutsideObjects.length > 0)
    warnings.push(`${slidesWithOutsideObjects.length} slide(s) have objects outside bounds.`);
  if (overlaps.length > 0) warnings.push(`Detected ${overlaps.length} overlapping object pair(s).`);
  if (chartIssues.length > 0) warnings.push(...chartIssues.slice(0, 20));
  if (placeholderLeftovers.length > 0)
    warnings.push(`Detected ${placeholderLeftovers.length} possible placeholder text leftover(s).`);
  if (integrity.brokenRefs.length > 0)
    warnings.push(
      `Package contains ${integrity.brokenRefs.length} broken internal relationship(s).`,
    );

  return {
    slide,
    count,
    checkedSlides: scanIndices.length,
    hidden: !!hidden,
    hiddenSlides,
    width: w,
    height: h,
    objectCount: objects.length,
    objects: objects.slice(input.offset, input.offset + input.limit),
    outsideCount: outside.length,
    outside: outside.slice(0, input.limit).map((item) => item.object),
    overlapCount: overlaps.length,
    overlaps: overlaps.slice(0, input.limit),
    smallFontCount: smallFonts.length,
    smallFonts: smallFonts.slice(0, input.limit),
    placeholderLeftovers: placeholderLeftovers.slice(0, input.limit),
    chartIssues: chartIssues.slice(0, input.limit),
    slidesWithAnimations,
    notesCoverage: { withNotes: notesCount, checked: scanIndices.length },
    fonts: [...fonts].slice(0, 100),
    commentCount: allComments.length,
    unresolvedCommentCount,
    metadata,
    hasMacros: metaFlags.hasMacros,
    hasDigitalSignature: metaFlags.hasDigitalSignature,
    brokenRefs: integrity.brokenRefs.slice(0, input.limit),
    orphanParts: integrity.orphanParts.slice(0, input.limit),
    ...(scanAll &&
      count > 1 && {
        totalOutsideSlides: slidesWithOutsideObjects.length,
        slidesWithOutsideObjects: slidesWithOutsideObjects.slice(0, input.limit),
      }),
    warnings,
    scope:
      'Axis-aligned object boxes in pixels with overlap, small-font, placeholder, animation, and chart XML checks. Rotation, clipping, and visual balance need office_render review.',
  };
}

async function scanSheetErrors(
  book: XlsxWorkbook,
  sheetIndex: number,
  sheetName: string,
  limit: number,
) {
  const data = book.sheetsData.get(sheetIndex);
  const errors: { sheet: string; id: string; value: string; formula?: string }[] = [];
  if (!data) return { errors, totalErrors: 0 };
  let totalErrors = 0;
  for (let r = 0; r < data.rows.length; r++) {
    const row = data.rows[r];
    if (!row) continue;
    for (let i = 0; i < row.length; i += 4) {
      const col = Number(row[i]);
      const type = Number(row[i + 1]);
      const value = row[i + 2];
      const text =
        typeof value === 'string'
          ? value
          : typeof value === 'number' || typeof value === 'boolean'
            ? String(value)
            : '';
      if (type !== T_ERR && !excelErrorPattern.test(text)) continue;
      totalErrors++;
      if (errors.length < limit) {
        const detail = await book.cell(sheetIndex, r, col);
        errors.push({
          sheet: sheetName,
          id: cellName(r + 1, col + 1),
          value: detail?.value ?? text,
          ...(detail?.formula && { formula: detail.formula }),
        });
      }
    }
  }
  return { errors, totalErrors };
}

async function inspectRange(book: XlsxWorkbook, sheet: string, range: string, input: CheckInput) {
  const rect = rectangle(range);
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
  const r0 = Math.max(1, rect.start.row);
  const c0 = Math.max(1, rect.start.col);
  const r1 = rect.isFullColumn
    ? Math.max(r0, info.rows)
    : Math.min(rect.end.row, Math.max(r0, info.rows));
  const c1 = rect.isFullRow
    ? Math.max(c0, info.cols)
    : Math.min(rect.end.col, Math.max(c0, info.cols));
  const area = (r1 - r0 + 1) * (c1 - c0 + 1);
  check(area <= 10_000, 'Choose a range of up to 10,000 cells.');

  const stats = await book.stats(index, {
    r0: r0 - 1,
    c0: c0 - 1,
    r1: r1 - 1,
    c1: c1 - 1,
  });
  const output = collect({
    regex: false,
    caseSensitive: false,
    offset: input.offset,
    textOffset: 0,
    limit: input.limit,
    maxChars: input.maxChars,
  });
  const errorCells: { id: string; value: string; formula?: string }[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cell = await book.cell(index, r - 1, c - 1);
      if (!cell) continue;
      const id = cellName(r, c);
      if (isExcelError(cell.type, cell.value)) {
        if (errorCells.length < input.maxErrors) {
          errorCells.push({
            id,
            value: cell.value,
            ...(cell.formula && { formula: cell.formula }),
          });
        }
      }
      output.add({
        id,
        text: cell.value,
        type: cell.type,
        value: cell.value,
        isFormula: !!cell.formula,
        ...(cell.formula && { formulaText: cell.formula }),
      });
    }
  }
  const paged = output.result();
  const warnings = errorCells.length
    ? [`Found ${errorCells.length} formula error cell(s) in ${sheet}!${range}.`]
    : [];
  return {
    sheet,
    range,
    effectiveRange: cellName(r0, c0) + ':' + cellName(r1, c1),
    rows: info.rows,
    columns: info.cols,
    stats,
    cells: paged.items.map(
      ({ id, type, isFormula, formulaText, text, textOffset, totalCharacters }) => ({
        id,
        type,
        value: text,
        truncated: totalCharacters !== undefined && (text as string).length !== totalCharacters,
        ...(textOffset !== undefined && { textOffset, totalCharacters }),
        formula: Boolean(isFormula),
        ...(formulaText ? { formulaText } : {}),
      }),
    ),
    totalCells: paged.total,
    nextOffset: paged.nextOffset,
    errorCount: errorCells.length,
    errorCells,
    recalculationObserved: updated,
    warnings,
    scope:
      'Editor values for this sheet (up to 10,000 cells per check). Formula values may differ from Excel. No caches are written.',
  };
}

async function inspectSheet(
  book: XlsxWorkbook,
  sheet: string,
  input: CheckInput,
  metaFlags: { hasMacros: boolean; hasDigitalSignature: boolean },
) {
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
  const uncachedFormulaCount = data?.uncached.length ?? 0;
  const mergedCells = data?.merges.length ?? 0;
  const { errors: errorCells, totalErrors } = await scanSheetErrors(
    book,
    target.index,
    sheet,
    input.maxErrors,
  );
  const commentCount = book.comments.list().length;
  const sheetTables = book.tables.filter((t) => t.sheet === sheet);
  const warnings: string[] = [];
  if (totalErrors > 0) warnings.push(`Found ${totalErrors} formula error cell(s) in ${sheet}.`);
  if (formulaCount > 0) warnings.push('No formula caches are written to disk by office_check.');
  return {
    sheet,
    hidden: target.hidden,
    rows: info.rows,
    columns: info.cols,
    formulaCount,
    uncachedFormulaCount,
    mergedCells,
    merges: (data?.merges ?? [])
      .slice(0, input.limit)
      .map((m) => cellName(m.r0 + 1, m.c0 + 1) + ':' + cellName(m.r1 + 1, m.c1 + 1)),
    tables: sheetTables.map((t) => ({ name: t.name, columns: t.columns })),
    validationsCount: data?.validations.length ?? 0,
    linksCount: data?.links.length ?? 0,
    hasFilter: Boolean(data?.filter),
    frozen: data?.frozen ?? { rows: 0, cols: 0 },
    protected: Boolean(data?.protection),
    errorCount: totalErrors,
    errorCells,
    commentCount,
    hasMacros: metaFlags.hasMacros,
    hasDigitalSignature: metaFlags.hasDigitalSignature,
    recalculationObserved: updated,
    warnings,
    scope:
      'Editor diagnostics for the named worksheet. Formula values may differ from Excel. No caches are written.',
  };
}

async function inspectWorkbook(
  book: XlsxWorkbook,
  input: CheckInput,
  metaFlags: { hasMacros: boolean; hasDigitalSignature: boolean },
  entries: readonly PackageEntryInfo[],
) {
  let updated = false;
  book.onValues = (progress) => {
    if (progress.recalc) updated = true;
  };
  const targetSheets = input.sheets?.length
    ? book.sheets.filter((s) => input.sheets!.includes(s.name))
    : book.sheets;
  if (input.sheets?.length) {
    for (const name of input.sheets) {
      check(
        book.sheets.some((s) => s.name === name),
        'Worksheet not found: ' + name + '.',
      );
    }
  }
  const summaries = [];
  const errorCells: { sheet: string; id: string; value: string; formula?: string }[] = [];
  let totalFormulas = 0;
  let totalUncachedFormulas = 0;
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
    const uncachedFormulaCount = data?.uncached.length ?? 0;
    const mergedCells = data?.merges.length ?? 0;
    const { errors: sheetErrors, totalErrors: sheetTotalErrors } = await scanSheetErrors(
      book,
      sheet.index,
      sheet.name,
      input.maxErrors,
    );
    totalFormulas += formulaCount;
    totalUncachedFormulas += uncachedFormulaCount;
    totalErrors += sheetTotalErrors;
    for (const item of sheetErrors) {
      if (errorCells.length < input.maxErrors) errorCells.push(item);
    }
    summaries.push({
      name: sheet.name,
      hidden: sheet.hidden,
      rows: info?.rows ?? 0,
      cols: info?.cols ?? 0,
      formulaCount,
      uncachedFormulaCount,
      mergedCells,
      validationsCount: data?.validations.length ?? 0,
      linksCount: data?.links.length ?? 0,
      protected: Boolean(data?.protection),
      errorCount: sheetTotalErrors,
    });
  }
  const chartCount = entries.filter((e) => /^xl\/charts\/chart\d+\.xml$/i.test(e.name)).length;
  const commentCount = book.comments.list().length;
  const metadata = await readCoreMetadata(book.pkg);
  const integrity = await checkPackageIntegrity(book.pkg, entries);
  const warnings: string[] = [];
  if (totalErrors > 0)
    warnings.push(`Found ${totalErrors} formula error cell(s) across the workbook.`);
  if (totalFormulas > 0) warnings.push('No formula caches are written to disk by office_check.');
  if (integrity.brokenRefs.length > 0)
    warnings.push(
      `Package contains ${integrity.brokenRefs.length} broken internal relationship(s).`,
    );
  return {
    sheetCount: book.sheets.length,
    sheets: summaries,
    totalFormulas,
    totalUncachedFormulas,
    totalErrors,
    errorCells,
    definedNamesCount: book.names.size,
    tableCount: book.tables.length,
    pivotCount: book.pivots.length,
    chartCount,
    date1904: book.date1904,
    fullCalcOnLoad: book.fullCalc,
    lockStructure: book.lockStructure,
    commentCount,
    metadata,
    hasMacros: metaFlags.hasMacros,
    hasDigitalSignature: metaFlags.hasDigitalSignature,
    brokenRefs: integrity.brokenRefs.slice(0, input.limit),
    orphanParts: integrity.orphanParts.slice(0, input.limit),
    recalculationObserved: updated,
    warnings,
    scope:
      'Workbook-wide editor diagnostics. Formula values may differ from Excel. No caches are written.',
  };
}

export async function runOfficeJob({
  operation,
  format,
  extension,
  bytes,
}: OfficeJob): Promise<OfficeResult> {
  const macroAllowed = extension ? macroExtensions.has(extension.toLowerCase()) : false;
  const { pkg, main, hasMacros, hasDigitalSignature, entries } = await openPackage(bytes, format, {
    macroAllowed,
  });
  const metaFlags = { hasMacros, hasDigitalSignature, mainPart: main };

  if (operation.action === 'render') return drawPages(pkg, main, format, operation.input);
  if (operation.action === 'exportMarkdown') {
    if (format === 'docx') {
      const doc = await DocxDocument.open(pkg, main);
      return exportWordMarkdown(doc, operation.input);
    }
    if (format === 'pptx') {
      const deck = await PptxPresentation.open(pkg, main);
      return exportDeckMarkdown(deck, operation.input);
    }
    const book = await XlsxWorkbook.open(pkg, main);
    return exportBookMarkdown(book, operation.input, entries);
  }
  if (operation.action === 'read') {
    check(
      !(operation.input.page || operation.input.pages?.length || operation.input.pageRange),
      'page, pages, and pageRange require a PDF file.',
    );
    check(
      !(operation.input.table !== undefined || operation.input.includeDeleted) || format === 'docx',
      'table and includeDeleted require a DOCX file.',
    );
    check(!operation.input.outline || !operation.input.range, 'Omit range to read an outline.');
  }
  if (operation.action === 'check') {
    check(!operation.input.checkLayout || format === 'docx', 'checkLayout requires a DOCX file.');
  }
  check(
    !(operation.input.slide || operation.input.slides?.length || operation.input.slideRange) ||
      format === 'pptx',
    'slide, slides, and slideRange require a PPTX file.',
  );
  check(
    !(operation.input.range || operation.input.sheet || operation.input.sheets?.length) ||
      format === 'xlsx',
    'sheet, sheets, and range require an XLSX file.',
  );
  const diagnostics = (result: object) => ({ report: { opened: true, warnings: [], ...result } });
  if (format === 'docx') {
    const doc = await DocxDocument.open(pkg, main);
    return operation.action === 'read'
      ? { report: await readWord(doc, operation.input, metaFlags, entries) }
      : diagnostics(await inspectWord(doc, operation.input, metaFlags, entries));
  }
  if (format === 'pptx') {
    const deck = await PptxPresentation.open(pkg, main);
    return operation.action === 'read'
      ? { report: await readDeck(deck, operation.input, metaFlags, entries) }
      : diagnostics(await inspectSlide(deck, operation.input, metaFlags, entries));
  }
  const book = await XlsxWorkbook.open(pkg, main);
  if (operation.action === 'read') {
    return { report: await readBook(book, operation.input, metaFlags, entries) };
  }
  const { sheet, range } = operation.input;
  check(!range || sheet, 'Specify sheet with range.');
  if (sheet && range) return diagnostics(await inspectRange(book, sheet, range, operation.input));
  if (sheet) return diagnostics(await inspectSheet(book, sheet, operation.input, metaFlags));
  return diagnostics(await inspectWorkbook(book, operation.input, metaFlags, entries));
}
