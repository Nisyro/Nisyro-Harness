import {
  type Block,
  type DocxDocument,
  type DocxMeta,
  type OpcPackage,
  type PptxPresentation,
  type SheetProgress,
  type XlsxWorkbook,
  colName,
  formatGeneral,
  formatValue,
} from '@p10node/office-engine/core';
import { readCoreMetadata, type PackageEntryInfo } from './package';
import {
  cellName,
  extractXmlChartSummary,
  isRenderableMedia,
  markdownTable,
  mediaMimeOf,
  richText,
  summarizeChartModel,
} from './read';
import { parsePageSpec, type ExportMarkdownInput, type OfficeMediaAsset } from './schema';

function safeImageFilename(partPath: string, used: Set<string>): string {
  const base = partPath.split('/').pop() ?? 'image.png';
  const clean = base.replace(/[^A-Za-z0-9._-]/g, '_') || 'image.png';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  const dot = clean.lastIndexOf('.');
  const stem = dot >= 0 ? clean.slice(0, dot) : clean;
  const ext = dot >= 0 ? clean.slice(dot) : '';
  for (let i = 2; ; i++) {
    const candidate = stem + '-' + i + ext;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

async function createMediaCollector(pkg: OpcPackage, includeImages: boolean) {
  const assets: OfficeMediaAsset[] = [];
  const mapping = new Map<string, string>();
  const usedNames = new Set<string>();
  const totalBytesLimit = 128 * 1024 * 1024;
  let totalBytes = 0;

  async function register(target: string): Promise<string | null> {
    if (!includeImages || !isRenderableMedia(target)) return null;
    if (mapping.has(target)) return mapping.get(target)!;
    if (!pkg.has(target)) return null;
    const blob = await pkg.blob(target);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (totalBytes + bytes.length > totalBytesLimit) return null;
    totalBytes += bytes.length;
    const filename = safeImageFilename(target, usedNames);
    mapping.set(target, filename);
    assets.push({ path: filename, mime: mediaMimeOf(target), bytes });
    return filename;
  }

  return { register, assets };
}

function chartToMarkdown(chart: ReturnType<typeof summarizeChartModel>): string {
  const parts: string[] = [];
  const heading = chart.title ? '**Chart: ' + chart.title + '**' : '**Chart**';
  parts.push(heading + (chart.chartTypes.length ? ' (' + chart.chartTypes.join(', ') + ')' : ''));
  for (const s of chart.series) {
    if (!s.values.length) continue;
    const rows: string[][] = [['Category', s.name || 'Value']];
    for (let i = 0; i < s.values.length; i++) {
      rows.push([
        s.categories[i] ?? String(i + 1),
        s.values[i] === null ? '' : String(s.values[i]),
      ]);
    }
    parts.push(markdownTable(rows));
  }
  return parts.join('\n\n');
}

function metadataHeader(metadata: Record<string, string>): string[] {
  const lines: string[] = [];
  if (metadata.title) lines.push('# ' + metadata.title, '');
  const fields: string[] = [];
  for (const [label, key] of [
    ['Author', 'author'],
    ['Subject', 'subject'],
    ['Modified', 'modified'],
    ['Company', 'company'],
  ] as const) {
    if (metadata[key]) fields.push(label + ': ' + metadata[key]);
  }
  if (fields.length) lines.push(fields.join(' · '), '');
  return lines;
}

export async function exportWordMarkdown(
  doc: DocxDocument,
  input: ExportMarkdownInput,
): Promise<{ markdown: string; media: OfficeMediaAsset[]; report: Record<string, unknown> }> {
  const metadata = await readCoreMetadata(doc.pkg);
  const collector = await createMediaCollector(doc.pkg, input.includeImages);
  const lines: string[] = [...metadataHeader(metadata)];
  let meta: DocxMeta | undefined;
  let paragraphs = 0;
  let tables = 0;

  async function renderTableCellBlocks(blocks: Block[]): Promise<string> {
    const parts: string[] = [];
    for (const inner of blocks) {
      if (inner.t === 'p') {
        const text = await renderParagraphRuns(inner, input.includeTrackedChanges);
        if (text.trim()) parts.push(text.trim());
      } else if (inner.t === 'tbl') {
        const nestedRows: string[] = [];
        for (const row of inner.rows) {
          const cells: string[] = [];
          for (const cell of row.cells) {
            cells.push(await renderTableCellBlocks(cell.blocks));
          }
          nestedRows.push(cells.join(' | '));
        }
        if (nestedRows.length) parts.push(nestedRows.join('; '));
      }
    }
    return parts.join(' ').trim();
  }

  async function renderBlocks(blocks: Block[], out: string[]) {
    for (const block of blocks) {
      if (block.t === 'tbl') {
        tables++;
        const rows: string[][] = [];
        for (const row of block.rows) {
          const cells: string[] = [];
          for (const cell of row.cells) {
            cells.push(await renderTableCellBlocks(cell.blocks));
          }
          rows.push(cells);
        }
        const md = markdownTable(rows);
        if (md) out.push(md, '');
        continue;
      }
      if (block.t !== 'p') continue;
      paragraphs++;
      const text = await renderParagraphRuns(block, input.includeTrackedChanges);
      if (!text.trim()) continue;
      const headingMatch = /^heading\s*(\d+)/i.exec(block.sid ?? '');
      if (headingMatch) {
        const level = Math.min(6, Math.max(1, Number(headingMatch[1])));
        out.push('#'.repeat(level) + ' ' + text.trim(), '');
      } else if (/^title$/i.test(block.sid ?? '')) {
        out.push('# ' + text.trim(), '');
      } else if (block.lst === 'bullet') {
        out.push('- ' + text.trim());
      } else if (block.lst === 'number') {
        out.push((block.marker?.text ? block.marker.text + ' ' : '1. ') + text.trim());
      } else {
        out.push(text.trim(), '');
      }
    }
  }

  async function renderParagraphRuns(
    block: Extract<Block, { t: 'p' }>,
    includeDeleted: boolean,
  ): Promise<string> {
    const pieces: string[] = [];
    for (const run of block.runs) {
      if (!includeDeleted && run.tc?.k === 'del') continue;
      if (run.t === 'text') {
        let value = run.text;
        if (run.tc?.k === 'del') value = '~~' + value + '~~';
        else if (includeDeleted && run.tc?.k === 'ins') value = '++' + value + '++';
        if (run.href) value = '[' + value + '](' + run.href + ')';
        pieces.push(value);
      } else if (run.t === 'img') {
        const saved = await collector.register(run.target);
        if (saved) pieces.push('![' + (run.alt ?? '') + '](images/' + saved + ')');
        else if (run.alt) pieces.push('[Image: ' + run.alt + ']');
      } else if (run.t === 'shape' && run.chart) {
        pieces.push('\n\n' + chartToMarkdown(summarizeChartModel(run.chart)) + '\n\n');
      } else if (run.t === 'box') {
        const nested: string[] = [];
        await renderBlocks(run.blocks, nested);
        if (nested.length) pieces.push(nested.join('\n'));
      } else if ('text' in run) {
        pieces.push(run.text);
      }
    }
    return pieces.join('');
  }

  const bodyBlocks: Block[] = [];
  await doc.stream({
    onBlocks: (blocks) => bodyBlocks.push(...blocks),
    onMeta: (value) => {
      meta = value;
    },
  });
  await renderBlocks(bodyBlocks, lines);

  const headers = await doc.headers();
  if (headers) {
    const hfLines: string[] = [];
    for (const key of [
      'header',
      'firstHeader',
      'evenHeader',
      'footer',
      'firstFooter',
      'evenFooter',
    ] as const) {
      const blocks = headers[key];
      if (!blocks?.length) continue;
      const rendered: string[] = [];
      await renderBlocks(blocks, rendered);
      if (rendered.some((line) => line.trim())) {
        hfLines.push('### ' + key, '', ...rendered);
      }
    }
    if (hfLines.length) lines.push('', '## Headers and Footers', '', ...hfLines);
  }

  for (const [kind, heading] of [
    ['foot', 'Footnotes'],
    ['end', 'Endnotes'],
  ] as const) {
    const notes = await doc.notes(kind);
    const noteLines: string[] = [];
    for (const [noteId, blocks] of notes) {
      const rendered: string[] = [];
      await renderBlocks(blocks, rendered);
      const body = rendered.join(' ').trim();
      if (body) noteLines.push('- [^' + noteId + ']: ' + body);
    }
    if (noteLines.length) lines.push('', '## ' + heading, '', ...noteLines);
  }

  const comments = doc.comments.list();
  if (comments.length) {
    lines.push('', '## Comments', '');
    for (const comment of comments) {
      lines.push(
        '- **' +
          comment.author.name +
          '**' +
          (comment.done ? ' (resolved)' : '') +
          ': ' +
          comment.text,
      );
    }
  }

  const markdown =
    lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n';
  return {
    markdown,
    media: collector.assets,
    report: {
      paragraphs,
      tables,
      comments: comments.length,
      images: collector.assets.length,
      hasHeaderFooter: Boolean(meta?.header?.length || meta?.footer?.length),
    },
  };
}

export async function exportDeckMarkdown(
  deck: PptxPresentation,
  input: ExportMarkdownInput,
): Promise<{ markdown: string; media: OfficeMediaAsset[]; report: Record<string, unknown> }> {
  const metadata = await readCoreMetadata(deck.pkg);
  const collector = await createMediaCollector(deck.pkg, input.includeImages);
  const lines: string[] = [...metadataHeader(metadata)];
  const totalSlides = deck.meta.count;
  const targets = input.pageRange
    ? parsePageSpec(input.pageRange, totalSlides)
    : Array.from({ length: totalSlides }, (_, i) => i + 1);
  const allComments = deck.comments.list();
  const commentById = new Map(allComments.map((item) => [item.id, item]));
  const rootSlideOf = (comment: (typeof allComments)[number]) => {
    let current: (typeof allComments)[number] | undefined = comment;
    for (let depth = 0; current && depth < 16; depth++) {
      if (current.at && 'slide' in current.at) return current.at.slide;
      current = current.parent ? commentById.get(current.parent) : undefined;
    }
    return undefined;
  };
  let renderedSlides = 0;

  for (const slideNum of targets) {
    const model = await deck.slide(slideNum - 1);
    if (!input.includeHidden && model.hidden) continue;
    renderedSlides++;
    const heading =
      '## Slide ' +
      slideNum +
      (model.title ? ': ' + model.title.trim() : '') +
      (model.hidden ? ' (hidden)' : '');
    lines.push(heading, '');

    for (const el of model.els) {
      if (el.t === 'shape' && el.text) {
        for (const p of el.text.paras) {
          const text = p.runs
            .map((run) => {
              if (run.br) return '\n';
              if (run.href) return '[' + run.text + '](' + run.href + ')';
              return run.text;
            })
            .join('')
            .trim();
          if (!text) continue;
          const indent = '  '.repeat(Math.min(4, p.lvl ?? 0));
          if (p.buKind === 'bullet' || p.bullet) lines.push(indent + '- ' + text);
          else if (p.buKind === 'number') lines.push(indent + '1. ' + text);
          else lines.push(text, '');
        }
      } else if (el.t === 'table') {
        const rows = el.rows.map((row) =>
          row.cells.map((cell) =>
            (cell.text?.paras ?? [])
              .map((p) => p.runs.map((run) => (run.br ? ' ' : run.text)).join(''))
              .join(' ')
              .trim(),
          ),
        );
        const md = markdownTable(rows);
        if (md) lines.push('', md, '');
      } else if (el.t === 'chart') {
        lines.push('', chartToMarkdown(summarizeChartModel(el.model)), '');
      } else if (el.t === 'pic' && el.target) {
        const saved = await collector.register(el.target);
        if (saved) lines.push('', '![](images/' + saved + ')', '');
      }
    }

    if (model.notes?.trim()) {
      lines.push('', '**Speaker Notes:**', '', model.notes.trim(), '');
    }

    const slidePath = deck.meta.slides[slideNum - 1]?.path;
    if (slidePath) {
      const slideComments = allComments.filter((comment) => rootSlideOf(comment) === slidePath);
      if (slideComments.length) {
        lines.push('', '**Comments:**');
        for (const comment of slideComments) {
          lines.push(
            '- **' +
              comment.author.name +
              '**' +
              (comment.done ? ' (resolved)' : '') +
              ': ' +
              comment.text,
          );
        }
        lines.push('');
      }
    }
  }

  const markdown =
    lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n';
  return {
    markdown,
    media: collector.assets,
    report: {
      slides: totalSlides,
      renderedSlides,
      comments: allComments.length,
      images: collector.assets.length,
    },
  };
}

export async function exportBookMarkdown(
  book: XlsxWorkbook,
  input: ExportMarkdownInput,
  entries: readonly PackageEntryInfo[] = [],
): Promise<{ markdown: string; media: OfficeMediaAsset[]; report: Record<string, unknown> }> {
  const metadata = await readCoreMetadata(book.pkg);
  const collector = await createMediaCollector(book.pkg, input.includeImages);
  const lines: string[] = [...metadataHeader(metadata)];
  const targets = input.includeHidden ? book.sheets : book.sheets.filter((sheet) => !sheet.hidden);

  lines.push('## Workbook Overview', '');
  lines.push(
    '- Sheets: ' + targets.map((s) => s.name + (s.hidden ? ' (hidden)' : '')).join(', '),
    '',
  );

  if (book.names.size > 0) {
    lines.push('### Defined Names', '');
    for (const [, defs] of book.names) {
      for (const def of defs) {
        lines.push('- `' + def.name + '` = `' + def.text + '`');
      }
    }
    lines.push('');
  }

  const shared = [...book.rels.values()].find(
    (link) => link.type.endsWith('/sharedStrings') && !link.external,
  );
  const strings = shared
    ? ((await book.pkg.xml(shared.target, false))?.c.filter((el) => el.n === 'si').map(richText) ??
      [])
    : [];

  let totalCells = 0;
  for (const sheet of targets) {
    lines.push('## ' + sheet.name + (sheet.hidden ? ' (hidden)' : ''), '');
    let info: SheetProgress | undefined;
    await book.loadSheet(sheet.index, (progress) => {
      if (progress.error) throw new Error(progress.error);
      if (progress.done) info = progress;
    });
    await book.settled();
    const sheetModel = book.sheetsData.get(sheet.index);
    const root = await book.pkg.xml(sheet.path, false);
    const data = root?.c.find((el) => el.n === 'sheetData');
    const maxRow = Math.min(info?.rows ?? 0, 5000);
    const maxCol = Math.min(info?.cols ?? 0, 100);
    const rows: string[][] = [];
    const formulaNotes: string[] = [];

    if (data) {
      const sharedMasters = new Map<string, string>();
      let rowNum = 0;
      for (const item of data.c) {
        if (item.n !== 'row') continue;
        rowNum = item.a.r !== undefined ? Number(item.a.r) : rowNum + 1;
        if (rowNum > maxRow) break;
        const rowValues: string[] = [];
        let colNum = 0;
        for (const cell of item.c) {
          if (cell.n !== 'c') continue;
          const refMatch = cell.a.r ? /^([A-Z]{1,3})(\d+)$/i.exec(cell.a.r) : null;
          if (refMatch) {
            let idx = 0;
            for (const ch of refMatch[1]!.toUpperCase()) idx = idx * 26 + (ch.charCodeAt(0) - 64);
            colNum = idx;
          } else {
            colNum++;
          }
          if (colNum > maxCol) continue;
          const raw = cell.c.find((el) => el.n === 'v')?.t;
          const f = cell.c.find((el) => el.n === 'f');
          const inline = cell.c.find((el) => el.n === 'is');
          if (!f && raw === undefined && !inline) continue;
          totalCells++;
          const type = cell.a.t ?? 'n';
          let value = raw ?? '';
          if (type === 's' && raw !== undefined && strings[Number(raw)] !== undefined) {
            value = strings[Number(raw)]!;
          } else if (type === 'inlineStr') {
            value = inline ? richText(inline) : '';
          } else if (type === 'b') {
            value = raw === '1' || raw === 'true' ? 'TRUE' : 'FALSE';
          } else if (type === 'n' && raw !== undefined) {
            const styleIdx = cell.a.s !== undefined ? Number(cell.a.s) : undefined;
            const numFmt =
              styleIdx !== undefined && Number.isInteger(styleIdx)
                ? book.styles?.xfs?.[styleIdx]?.numFmt
                : undefined;
            const num = Number(raw);
            if (Number.isFinite(num)) {
              const fmt = numFmt?.trim() || 'General';
              if (fmt === 'General' || fmt === '@') value = formatGeneral(num);
              else {
                const formatted = formatValue(num, fmt, book.date1904);
                if (!formatted.invalid && formatted.text) value = formatted.text;
              }
            }
          } else if (f && raw === undefined && sheetModel) {
            const modelRow = sheetModel.rows[rowNum - 1];
            if (modelRow) {
              for (let at = 0; at < modelRow.length; at += 4) {
                if (modelRow[at] !== colNum - 1) continue;
                const evalType = Number(modelRow[at + 1]);
                const evalVal = modelRow[at + 2];
                const evalStyle = Number(modelRow[at + 3]);
                if (evalType === 0 || evalType === 5) {
                  const num = Number(evalVal);
                  if (Number.isFinite(num)) {
                    const numFmt = Number.isInteger(evalStyle)
                      ? book.styles?.xfs?.[evalStyle]?.numFmt
                      : undefined;
                    const fmt = numFmt?.trim() || 'General';
                    if (fmt === 'General' || fmt === '@') value = formatGeneral(num);
                    else {
                      const formatted = formatValue(num, fmt, book.date1904);
                      value = !formatted.invalid && formatted.text ? formatted.text : String(num);
                    }
                  }
                } else if (evalType === 1 && typeof evalVal === 'number') {
                  value = book.sst[evalVal] ?? strings[evalVal] ?? '';
                } else if (evalType === 3) {
                  value = evalVal ? 'TRUE' : 'FALSE';
                } else if (
                  typeof evalVal === 'string' ||
                  typeof evalVal === 'number' ||
                  typeof evalVal === 'boolean'
                ) {
                  value = String(evalVal);
                }
                break;
              }
            }
          }
          if (f?.t) {
            const ref = cellName(rowNum, colNum);
            if (f.a.t === 'shared' && f.a.si) sharedMasters.set(f.a.si, '=' + f.t);
            if (formulaNotes.length < 500) formulaNotes.push('- `' + ref + '`: `=' + f.t + '`');
          } else if (f?.a.t === 'shared' && f.a.si && sharedMasters.has(f.a.si)) {
            const ref = cellName(rowNum, colNum);
            if (formulaNotes.length < 500)
              formulaNotes.push('- `' + ref + '` (shared): `' + sharedMasters.get(f.a.si) + '`');
          }
          while (rowValues.length < colNum - 1) rowValues.push('');
          rowValues[colNum - 1] = value;
        }
        if (rowValues.some((cell) => cell !== '')) rows.push(rowValues);
      }
    }

    if (rows.length) {
      lines.push(markdownTable(rows), '');
      if ((info?.rows ?? 0) > 5000 || (info?.cols ?? 0) > 100) {
        lines.push(
          '_Sheet truncated to first 5000 rows × 100 columns in Markdown export. Use office_read with sheet/range for full data._',
          '',
        );
      }
    } else {
      lines.push('_Empty worksheet._', '');
    }

    if (formulaNotes.length) {
      lines.push('### Formulas', '', ...formulaNotes, '');
    }
    book.unload(sheet.index);
  }

  for (const entry of entries) {
    if (/^xl\/charts\/chart\d+\.xml$/i.test(entry.name)) {
      const summary = extractXmlChartSummary(await book.pkg.xml(entry.name, false));
      if (!summary) continue;
      lines.push('### Chart: ' + (summary.title ?? entry.name), '');
      for (const s of summary.series) {
        if (!s.values.length) continue;
        const rows: string[][] = [['Category', s.name || 'Value']];
        for (let i = 0; i < s.values.length; i++) {
          rows.push([s.categories[i] ?? String(i + 1), s.values[i] ?? '']);
        }
        lines.push(markdownTable(rows), '');
      }
    } else if (/^xl\/media\//i.test(entry.name)) {
      const saved = await collector.register(entry.name);
      if (saved) lines.push('![](images/' + saved + ')', '');
    }
  }

  const comments = book.comments.list();
  if (comments.length) {
    lines.push('## Comments', '');
    for (const comment of comments) {
      lines.push('- **' + comment.author.name + '**: ' + comment.text);
    }
  }

  const markdown =
    lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n';
  return {
    markdown,
    media: collector.assets,
    report: {
      sheets: book.sheets.length,
      exportedSheets: targets.length,
      cells: totalCells,
      comments: comments.length,
      images: collector.assets.length,
      columnsSampledMax: colName(99),
    },
  };
}
