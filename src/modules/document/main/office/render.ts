import { open } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DocxDocument,
  FontBook,
  PptxPresentation,
  XlsxWorkbook,
  docxPages,
  notesPage,
  pageToSvg,
  readDocx,
  slidePage,
  slideShare,
  workbookPages,
  type FontSource,
  type OpcPackage,
  type Page,
} from '@p10node/office-engine/core';
import { check } from './package';
import { isRenderableMedia, mediaMimeOf } from './read';
import {
  parsePageSpec,
  requestedPages,
  type Format,
  type OfficeMediaAsset,
  type OfficeResult,
  type RenderInput,
} from './schema';

export async function loadFonts() {
  const paths =
    process.platform === 'win32'
      ? ['msyh.ttc', 'simsun.ttc'].map((name) =>
          join(process.env.SystemRoot ?? 'C:\\Windows', 'Fonts', name),
        )
      : process.platform === 'darwin'
        ? ['/System/Library/Fonts/PingFang.ttc', '/System/Library/Fonts/STHeiti Medium.ttc']
        : [
            '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
            '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
          ];
  for (const path of paths) {
    try {
      await using font = await open(path, 'r');
      const file = await font.stat();
      if (!file.isFile() || file.size > 100 * 1024 * 1024) continue;
      const src = await font.readFile();
      const sources: FontSource[] = ['sans-serif', 'serif'].map((family) => ({
        family,
        src,
        unicodeRange: 'U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF',
      }));
      return { fonts: new FontBook(sources), hasCjkFont: true };
    } catch {
      continue;
    }
  }
  return { fonts: new FontBook([]), hasCjkFont: false };
}

export async function drawPages(
  pkg: OpcPackage,
  main: string,
  format: Format,
  input: RenderInput,
): Promise<OfficeResult> {
  if (input.media?.length) {
    const media: OfficeMediaAsset[] = [];
    for (const rawPath of input.media) {
      const normalized = rawPath.replace(/^\/+/, '');
      check(pkg.has(normalized), 'Media part not found: ' + normalized);
      check(
        isRenderableMedia(normalized),
        'Media format cannot be rendered directly: ' + normalized,
      );
      const bytes = new Uint8Array(await (await pkg.blob(normalized)).arrayBuffer());
      media.push({ path: normalized, mime: mediaMimeOf(normalized), bytes });
    }
    return {
      media,
      report: {
        scope: 'Embedded media parts extracted from the OOXML package.',
        mediaCount: media.length,
        mediaPaths: media.map((item) => item.path),
        warnings: [],
      },
    };
  }

  check(!input.sheet || format === 'xlsx', 'sheet requires an XLSX file.');
  check(!input.includeNotes || format === 'pptx', 'includeNotes requires a PPTX file.');
  const warnings: string[] = [];
  const onWarning = (text: string) => {
    if (warnings.length < 20) warnings.push(text.slice(0, 400));
  };
  const part = async (name: string) =>
    pkg.has(name) ? new Uint8Array(await (await pkg.blob(name)).arrayBuffer()) : null;
  const { fonts, hasCjkFont } = await loadFonts();

  let selected: Page[] = [];
  let selectedPages: number[] = [];
  let labels: string[] | undefined;
  let totalPages: number;
  let sheetName: string | undefined;

  if (format === 'docx') {
    const doc = await DocxDocument.open(pkg, main);
    const flow = await readDocx(doc);
    const allPages = await docxPages(flow, { fonts, part, onWarning });
    totalPages = allPages.length;
    selectedPages = requestedPages(input, totalPages);
    for (const page of selectedPages) {
      check(
        page <= totalPages,
        'Page ' + page + ' exceeds document page count (' + totalPages + ').',
      );
    }
    selected = selectedPages.map((page) => allPages[page - 1]!);
  } else if (format === 'pptx') {
    const deck = await PptxPresentation.open(pkg, main);
    totalPages = deck.meta.count;
    selectedPages = requestedPages(input, totalPages);
    for (const page of selectedPages) {
      check(
        page <= totalPages,
        'Slide ' + page + ' is outside this presentation (' + totalPages + ' slides).',
      );
    }
    const share = slideShare();
    const outPages: number[] = [];
    const outLabels: string[] = [];
    for (const page of selectedPages) {
      const model = await deck.slide(page - 1);
      const slide = await slidePage(model, { fonts, part, onWarning, share });
      selected.push(slide);
      outPages.push(page);
      outLabels.push('Slide ' + page);
      if (input.includeNotes && selected.length < 16) {
        const note = await notesPage(slide, model.notes, { fonts, onWarning });
        selected.push(note);
        outPages.push(page);
        outLabels.push('Slide ' + page + ' (Notes)');
      }
    }
    selectedPages = outPages;
    if (input.includeNotes) labels = outLabels;
  } else {
    const book = await XlsxWorkbook.open(pkg, main);
    const target = input.sheet ? book.sheets.find((item) => item.name === input.sheet) : undefined;
    check(
      !input.sheet || target,
      'Worksheet not found. Use office_read with outline=true to list worksheets.',
    );
    sheetName = target?.name;
    const sheetIndices = target
      ? [target.index]
      : input.includeHidden
        ? book.sheets.map((item) => item.index)
        : book.sheets.filter((item) => !item.hidden).map((item) => item.index);
    check(
      sheetIndices.length,
      'All worksheets are hidden. Specify sheet or set includeHidden=true to render.',
    );
    let pages: number[];
    if (input.pageRange && /\bend\b/i.test(input.pageRange)) {
      const { count } = await workbookPages(
        book,
        sheetIndices,
        { fonts, part, onWarning },
        () => false,
      );
      totalPages = count;
      check(totalPages > 0, 'The selected worksheet has nothing to print (0 pages).');
      pages = parsePageSpec(input.pageRange, totalPages, 16);
    } else {
      pages = requestedPages(input);
    }
    const sorted = pages.slice().sort((a, b) => a - b);
    const requestedSet = new Set(pages.map((page) => page - 1));
    const { pages: rendered, count } = await workbookPages(
      book,
      sheetIndices,
      { fonts, part, onWarning },
      (index) => requestedSet.has(index),
    );
    totalPages = count;
    check(totalPages > 0, 'The selected worksheet has nothing to print (0 pages).');
    for (const page of sorted) {
      check(
        page <= totalPages,
        'Page ' + page + ' exceeds printable page count (' + totalPages + ').',
      );
    }
    check(rendered.length === pages.length, 'The editor did not return every requested page.');
    selected = pages.map((page) => rendered[sorted.indexOf(page)]!);
    selectedPages = pages;
  }

  let bytesRendered = 0;
  const drawings = selected.map((page) => {
    const svg = pageToSvg(page);
    bytesRendered += Buffer.byteLength(svg);
    check(
      bytesRendered <= 128 * 1024 * 1024,
      'Selected pages are too complex. Request fewer pages.',
    );
    return svg;
  });
  if (!hasCjkFont && drawings.some((svg) => /[\u3000-\u9fff]/u.test(svg)))
    warnings.push('No local CJK metrics available. Check text spacing in the editor.');
  const scope =
    format === 'pptx'
      ? input.includeNotes
        ? 'Slides and speaker notes pages (including hidden slides).'
        : 'Slide numbers include hidden slides.'
      : format === 'xlsx'
        ? sheetName
          ? 'Printed pages of the named sheet.'
          : input.includeHidden
            ? 'Printed pages across all worksheets (including hidden).'
            : 'Printed pages across visible worksheets.'
        : 'Word print layout. Pagination depends on available fonts.';
  return {
    drawings,
    report: {
      scope,
      totalPages,
      renderedPages: selectedPages,
      ...(labels && { labels }),
      sheet: sheetName,
      warnings,
    },
  };
}
