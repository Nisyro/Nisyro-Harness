import {
  type Block,
  type DocxDocument,
  type DocxMeta,
  type OpcPackage,
  type PptxPresentation,
  type SheetProgress,
  type SlideEl,
  type XEl,
  type XlsxWorkbook,
  colIndex,
  colName,
  formatGeneral,
  formatValue,
} from '@p10node/office-engine/core';
import { check, readCoreMetadata, type PackageEntryInfo } from './package';
import { parsePageSpec, type ReadInput } from './schema';

type ChartModel = Extract<SlideEl, { t: 'chart' }>['model'];

export interface PackageFlags {
  hasMacros?: boolean;
  hasDigitalSignature?: boolean;
  mainPart?: string;
}

interface Item {
  id: string;
  text: string;
  formula?: string;
  sharedFormula?: string;
  raw?: string;
  formatted?: string;
  [key: string]: unknown;
}

const renderableExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const imageMimeMap: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.emf': 'image/x-emf',
  '.wmf': 'image/x-wmf',
};

function extOf(path: string): string {
  const index = path.lastIndexOf('.');
  return index >= 0 ? path.slice(index).toLowerCase() : '';
}

export function mediaMimeOf(path: string): string {
  return imageMimeMap[extOf(path)] ?? 'application/octet-stream';
}

export function isRenderableMedia(path: string): boolean {
  return renderableExtensions.has(extOf(path));
}

function buildMatcher(input: Pick<ReadInput, 'query' | 'regex' | 'caseSensitive'>) {
  if (!input.query) return null;
  if (input.regex) {
    try {
      const re = new RegExp(input.query, input.caseSensitive ? '' : 'i');
      return (value: string) => re.test(value);
    } catch (error) {
      throw new Error(
        'Invalid regular expression: ' + (error instanceof Error ? error.message : String(error)),
      );
    }
  }
  const needle = input.caseSensitive ? input.query : input.query.toLowerCase();
  return (value: string) => (input.caseSensitive ? value : value.toLowerCase()).includes(needle);
}

export function collect(
  input: Pick<
    ReadInput,
    'query' | 'regex' | 'caseSensitive' | 'offset' | 'textOffset' | 'limit' | 'maxChars'
  >,
) {
  const found: Item[] = [];
  let total = 0;
  let length = 0;
  let nextTextOffset: number | undefined;
  const matcher = buildMatcher(input);
  const maxChars = input.maxChars ?? 30000;
  const sliceLimit = maxChars > 30000 ? Math.min(100000, Math.floor(maxChars / 2)) : 6000;
  function add(item: Item) {
    if (
      matcher &&
      !matcher(item.text) &&
      !(item.formula && matcher(item.formula)) &&
      !(item.sharedFormula && matcher(item.sharedFormula)) &&
      !(item.raw && matcher(item.raw)) &&
      !(item.formatted && matcher(item.formatted))
    )
      return;
    if (
      total++ < input.offset ||
      found.length >= input.limit ||
      length >= maxChars ||
      nextTextOffset !== undefined
    )
      return;
    const start = found.length ? 0 : input.textOffset;
    check(
      !start || (start < item.text.length && !/[\uDC00-\uDFFF]/.test(item.text[start]!)),
      'Invalid textOffset.',
    );
    let end = Math.min(item.text.length, start + sliceLimit);
    if (end < item.text.length && /[\uDC00-\uDFFF]/.test(item.text[end]!)) end--;
    if (end < item.text.length) nextTextOffset = end;
    const value =
      start || end < item.text.length
        ? {
            ...item,
            text: item.text.slice(start, end),
            textOffset: start,
            totalCharacters: item.text.length,
          }
        : item;
    found.push(value);
    length += JSON.stringify(value).length;
  }
  function result() {
    const end = input.offset + found.length;
    check(input.offset <= total, 'Offset exceeds matching items (' + total + ').');
    return {
      items: found,
      total,
      nextOffset: nextTextOffset !== undefined ? end - 1 : end < total ? end : null,
      ...(nextTextOffset !== undefined && { nextTextOffset }),
    };
  }
  return { add, result };
}

export function markdownTable(rows: string[][]): string {
  if (!rows.length) return '';
  const cols = Math.max(...rows.map((row) => row.length), 1);
  const escape = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' <br> ');
  const pad = (row: string[]) => Array.from({ length: cols }, (_, i) => escape(row[i] ?? ''));
  const header = pad(rows[0]!);
  const sep = Array.from({ length: cols }, () => '---');
  const lines = [
    '| ' + header.join(' | ') + ' |',
    '| ' + sep.join(' | ') + ' |',
    ...rows.slice(1).map((row) => '| ' + pad(row).join(' | ') + ' |'),
  ];
  return lines.join('\n');
}

export interface SummarizedChart {
  title?: string;
  chartTypes: string[];
  series: {
    name: string;
    type: string;
    categories: string[];
    values: (number | null)[];
    format?: string;
  }[];
  text: string;
}

export function summarizeChartModel(chart: ChartModel): SummarizedChart {
  const title = chart.title?.text?.trim() || undefined;
  const chartTypes = [...new Set(chart.groups.map((group) => group.type))];
  const series = chart.groups.flatMap((group) =>
    group.series.map((item) => ({
      name: item.name.trim(),
      type: group.type,
      categories: item.cats,
      values: item.values,
      ...(item.format && { format: item.format }),
    })),
  );
  const seriesNames = series.map((item) => item.name).filter(Boolean);
  const text = [
    ...(title ? [title] : []),
    ...(chartTypes.length ? ['Type: ' + chartTypes.join(', ')] : []),
    ...(seriesNames.length ? ['Series: ' + seriesNames.join(', ')] : []),
  ].join(' — ');
  return { title, chartTypes, series, text };
}

function findDescendants(root: XEl, localName: string, out: XEl[] = []): XEl[] {
  for (const child of root.c) {
    if (child.n === localName) out.push(child);
    findDescendants(child, localName, out);
  }
  return out;
}

function firstDescendant(root: XEl | undefined, localName: string): XEl | undefined {
  if (!root) return undefined;
  for (const child of root.c) {
    if (child.n === localName) return child;
    const nested = firstDescendant(child, localName);
    if (nested) return nested;
  }
  return undefined;
}

function extractFormulaRef(node: XEl | undefined): string | undefined {
  return firstDescendant(node, 'f')?.t?.trim() || undefined;
}

function extractPoints(node: XEl | undefined): string[] {
  if (!node) return [];
  const cache = firstDescendant(node, 'strCache') ?? firstDescendant(node, 'numCache');
  if (cache) {
    const points = cache.c
      .filter((el) => el.n === 'pt')
      .sort((a, b) => Number(a.a.idx ?? 0) - Number(b.a.idx ?? 0));
    return points.map((pt) => pt.c.find((el) => el.n === 'v')?.t ?? '');
  }
  const strLit = firstDescendant(node, 'strLit');
  if (strLit) {
    return strLit.c
      .filter((el) => el.n === 'pt')
      .map((pt) => pt.c.find((el) => el.n === 'v')?.t ?? '');
  }
  const numLit = firstDescendant(node, 'numLit');
  if (numLit) {
    return numLit.c
      .filter((el) => el.n === 'pt')
      .map((pt) => pt.c.find((el) => el.n === 'v')?.t ?? '');
  }
  return [];
}

const xmlChartTypes = [
  'barChart',
  'bar3DChart',
  'lineChart',
  'line3DChart',
  'areaChart',
  'area3DChart',
  'pieChart',
  'pie3DChart',
  'doughnutChart',
  'scatterChart',
  'bubbleChart',
  'radarChart',
  'stockChart',
  'surfaceChart',
  'surface3DChart',
];

export function extractXmlChartSummary(root: XEl | undefined): {
  title?: string;
  chartTypes: string[];
  series: {
    name: string;
    nameRef?: string;
    type: string;
    categories: string[];
    categoriesRef?: string;
    values: string[];
    valuesRef?: string;
  }[];
  text: string;
} | null {
  if (!root) return null;
  const chartNode = root.c.find((el) => el.n === 'chart') ?? root;
  const titleNode = chartNode.c.find((el) => el.n === 'title');
  const title = titleNode
    ? findDescendants(titleNode, 't')
        .map((el) => el.t)
        .join('')
        .trim() || undefined
    : undefined;
  const plotArea = chartNode.c.find((el) => el.n === 'plotArea');
  if (!plotArea) return { title, chartTypes: [], series: [], text: title ?? '' };
  const chartTypes: string[] = [];
  const series: {
    name: string;
    nameRef?: string;
    type: string;
    categories: string[];
    categoriesRef?: string;
    values: string[];
    valuesRef?: string;
  }[] = [];
  for (const child of plotArea.c) {
    if (!xmlChartTypes.includes(child.n)) continue;
    const type = child.n.replace(/3D?Chart$|Chart$/, '');
    if (!chartTypes.includes(type)) chartTypes.push(type);
    for (const seriesNode of child.c.filter((el) => el.n === 'ser')) {
      const tx = seriesNode.c.find((el) => el.n === 'tx');
      const nameValues = extractPoints(tx);
      const literalName = firstDescendant(tx, 'v')?.t ?? '';
      const name = (nameValues[0] ?? literalName).trim();
      const nameRef = extractFormulaRef(tx);
      const cat = seriesNode.c.find((el) => el.n === 'cat' || el.n === 'xVal');
      const categories = extractPoints(cat);
      const categoriesRef = extractFormulaRef(cat);
      const val = seriesNode.c.find((el) => el.n === 'val' || el.n === 'yVal');
      const values = extractPoints(val);
      const valuesRef = extractFormulaRef(val);
      series.push({
        name,
        ...(nameRef && { nameRef }),
        type,
        categories,
        ...(categoriesRef && { categoriesRef }),
        values,
        ...(valuesRef && { valuesRef }),
      });
    }
  }
  const seriesNames = series.map((item) => item.name).filter(Boolean);
  const text = [
    ...(title ? [title] : []),
    ...(chartTypes.length ? ['Type: ' + chartTypes.join(', ')] : []),
    ...(seriesNames.length ? ['Series: ' + seriesNames.join(', ')] : []),
  ].join(' — ');
  return { title, chartTypes, series, text };
}

export function readPackageList(
  pkg: OpcPackage,
  entries: readonly PackageEntryInfo[],
  metaFlags: PackageFlags,
  input: ReadInput,
) {
  const output = collect(input);
  for (const entry of entries) {
    const isXml = /\.(xml|rels)$/i.test(entry.name);
    const isMedia = /(^|\/)media\//i.test(entry.name);
    output.add({
      id: entry.name,
      text: entry.name,
      size: entry.size,
      compressedSize: entry.compressedSize,
      isXml,
      isMedia,
      ...(isMedia && {
        mime: mediaMimeOf(entry.name),
        canRender: isRenderableMedia(entry.name),
      }),
    });
  }
  return {
    scope: 'Internal ZIP entries of the OOXML package.',
    mainPart: metaFlags.mainPart,
    entryCount: entries.length,
    hasMacros: Boolean(metaFlags.hasMacros),
    hasDigitalSignature: Boolean(metaFlags.hasDigitalSignature),
    packagePathsAvailable: pkg.paths().length,
    ...output.result(),
  };
}

export async function readPackagePart(pkg: OpcPackage, partPath: string, input: ReadInput) {
  const normalized = partPath.replace(/^\/+/, '');
  check(pkg.has(normalized), 'Package part not found: ' + normalized);
  const isText = /\.(xml|rels|txt|csv|json|svg|vml|htm|html)$/i.test(normalized);
  if (!isText) {
    const hint = isRenderableMedia(normalized)
      ? ' Use office_render with media: ["' + normalized + '"] to inspect this image.'
      : '';
    throw new Error(
      'Package part is binary and cannot be read as UTF-8 text: ' + normalized + '.' + hint,
    );
  }
  const raw = await pkg.text(normalized);
  const lines = raw.split(/\r?\n/);
  const output = collect(input);
  lines.forEach((text, i) => {
    output.add({ id: normalized + ':' + (i + 1), line: i + 1, text });
  });
  return {
    scope: 'Raw UTF-8 text lines from OOXML part ' + normalized + '.',
    partPath: normalized,
    lineCount: lines.length,
    byteLength: Buffer.byteLength(raw, 'utf8'),
    ...output.result(),
  };
}

export async function readMetadataReport(
  pkg: OpcPackage,
  metaFlags: PackageFlags,
  input: ReadInput,
) {
  const metadata = await readCoreMetadata(pkg);
  const output = collect(input);
  for (const [key, value] of Object.entries(metadata)) {
    output.add({ id: 'meta.' + key, key, text: value });
  }
  return {
    scope: 'Document core and application metadata properties.',
    metadata,
    hasMacros: Boolean(metaFlags.hasMacros),
    hasDigitalSignature: Boolean(metaFlags.hasDigitalSignature),
    ...output.result(),
  };
}

const headerFooterKeys = [
  'header',
  'footer',
  'firstHeader',
  'firstFooter',
  'evenHeader',
  'evenFooter',
] as const;

function blockText(block: Block, includeDeleted: boolean): string {
  if (block.t === 'p') {
    return block.runs
      .filter((run) => includeDeleted || run.tc?.k !== 'del')
      .map((run) => {
        if ('text' in run) return run.text;
        if (run.t === 'box')
          return run.blocks.map((inner) => blockText(inner, includeDeleted)).join(' ');
        return '';
      })
      .join('');
  }
  if (block.t === 'tbl') {
    return block.rows
      .map((row) =>
        row.cells
          .map((cell) =>
            cell.blocks
              .map((inner) => blockText(inner, includeDeleted))
              .join(' ')
              .trim(),
          )
          .join(' | '),
      )
      .join('\n');
  }
  return '';
}

function tableToRows(
  block: Extract<Block, { t: 'tbl' }>,
  includeDeleted: boolean,
): {
  data: string[][];
  cols: number;
  mergedCells: { row: number; col: number; colSpan: number; rowSpan: number }[];
} {
  const mergedCells: { row: number; col: number; colSpan: number; rowSpan: number }[] = [];
  const data = block.rows.map((row, r) =>
    row.cells.map((cell, c) => {
      if (cell.colSpan > 1 || cell.rowSpan > 1) {
        mergedCells.push({
          row: r + 1,
          col: c + 1,
          colSpan: cell.colSpan,
          rowSpan: cell.rowSpan,
        });
      }
      return cell.blocks
        .map((inner) => blockText(inner, includeDeleted))
        .join('\n')
        .trim();
    }),
  );
  const cols = block.cols.length || Math.max(0, ...data.map((row) => row.length));
  return { data, cols, mergedCells };
}

export async function readWord(
  doc: DocxDocument,
  input: ReadInput,
  metaFlags: PackageFlags = {},
  entries: readonly PackageEntryInfo[] = [],
) {
  if (input.partPath) return readPackagePart(doc.pkg, input.partPath, input);
  if (input.part === 'package') return readPackageList(doc.pkg, entries, metaFlags, input);
  if (input.part === 'metadata') return readMetadataReport(doc.pkg, metaFlags, input);

  const partFilter = input.part ?? 'all';
  const includeDeleted = input.includeDeleted || partFilter === 'trackedChanges';
  const output = collect(input);
  let paragraphs = 0;
  let tables = 0;
  let insertions = 0;
  let deletions = 0;
  let meta: DocxMeta | undefined;
  const chartItems: Item[] = [];
  const imageItems: Item[] = [];
  const linkItems: Item[] = [];
  const trackedItems: Item[] = [];
  const seenMedia = new Set<string>();
  const sizeByPath = new Map(entries.map((entry) => [entry.name, entry.size]));

  const wantBody =
    input.outline ||
    partFilter === 'all' ||
    partFilter === 'body' ||
    (partFilter === 'tables' && input.table === undefined) ||
    input.table !== undefined;

  function visit(
    blocks: Block[],
    tableCell?: { table: number; row: number; cell: number },
    prefix?: string,
    extraCounter?: { count: number; tables: number },
    part?: string,
  ) {
    for (const block of blocks) {
      if (block.t === 'tbl') {
        const table = extraCounter ? ++extraCounter.tables : ++tables;
        if (!prefix && (partFilter === 'tables' || input.table === table)) {
          const { data, cols, mergedCells } = tableToRows(block, includeDeleted);
          output.add({
            id: 'table.' + table,
            part: 'table',
            table,
            rows: data.length,
            cols,
            colWidths: block.cols,
            ...(mergedCells.length && { mergedCells }),
            data,
            text: markdownTable(data),
          });
          if (input.table !== undefined || partFilter === 'tables') continue;
        }
        block.rows.forEach((row, r) =>
          row.cells.forEach((cell, c) =>
            visit(cell.blocks, { table, row: r + 1, cell: c + 1 }, prefix, extraCounter, part),
          ),
        );
        continue;
      }
      if (block.t !== 'p') continue;
      const id = prefix ? prefix + '.p' + ++extraCounter!.count : 'p' + ++paragraphs;
      const links: { text: string; href: string }[] = [];
      for (const run of block.runs) {
        if (!prefix) {
          if (run.tc?.k === 'ins') insertions++;
          else if (run.tc?.k === 'del') deletions++;
        }
        if (run.tc && (run.tc.k === 'ins' || run.tc.k === 'del')) {
          trackedItems.push({
            id: 'tc.' + (run.tc.id ?? trackedItems.length + 1),
            part: 'trackedChange',
            paragraphId: id,
            kind: run.tc.k,
            ...(run.tc.author && { author: run.tc.author }),
            ...(run.tc.date && { date: run.tc.date }),
            ...(run.tc.mv && { isMove: true }),
            text: 'text' in run ? run.text : '',
          });
        }
        if (run.t === 'text' && run.href) {
          links.push({ text: run.text, href: run.href });
          linkItems.push({
            id: id + '.link' + links.length,
            part: 'link',
            paragraphId: id,
            href: run.href,
            text: run.text || run.href,
          });
        }
        if (run.t === 'img') {
          seenMedia.add(run.target);
          imageItems.push({
            id: id + '.img' + (imageItems.length + 1),
            part: 'image',
            paragraphId: id,
            target: run.target,
            ...(run.alt && { alt: run.alt }),
            width: run.w,
            height: run.h,
            size: sizeByPath.get(run.target),
            mime: mediaMimeOf(run.target),
            canRender: isRenderableMedia(run.target),
            text: run.alt ? run.alt + ' (' + run.target + ')' : run.target,
          });
        }
        if (run.t === 'shape' && run.chart) {
          const summary = summarizeChartModel(run.chart);
          chartItems.push({
            id: id + '.chart' + (chartItems.length + 1),
            part: 'chart',
            paragraphId: id,
            title: summary.title,
            chartTypes: summary.chartTypes,
            series: summary.series,
            text: summary.text || 'Chart',
          });
        }
      }
      const runs = block.runs.filter((run) => includeDeleted || run.tc?.k !== 'del');
      const isHeading =
        /^heading\s*\d|^title$/i.test(block.sid ?? '') || (block.ps.outline ?? 9) < 9;
      if (
        input.table === undefined &&
        (partFilter === 'all' ||
          partFilter === 'body' ||
          (part === 'footnote' && partFilter === 'footnotes') ||
          (part === 'endnote' && partFilter === 'endnotes') ||
          ((part === 'header' || part === 'firstHeader' || part === 'evenHeader') &&
            partFilter === 'headers') ||
          ((part === 'footer' || part === 'firstFooter' || part === 'evenFooter') &&
            partFilter === 'footers')) &&
        (!input.outline || isHeading)
      ) {
        const text = runs.map((run) => ('text' in run ? run.text : '')).join('');
        output.add({
          id,
          text,
          style: block.sid,
          ...(block.lst && { list: block.lst }),
          ...(block.marker?.text && { marker: block.marker.text }),
          ...(block.bm?.length && { bookmarks: block.bm }),
          ...(links.length && { links }),
          ...(part && { part }),
          tableCell,
        });
      }
      for (const run of runs)
        if (run.t === 'box') visit(run.blocks, tableCell, prefix, extraCounter, part);
    }
  }

  await doc.stream({
    onBlocks: (blocks) => {
      if (
        wantBody ||
        partFilter === 'charts' ||
        partFilter === 'images' ||
        partFilter === 'links' ||
        partFilter === 'trackedChanges'
      ) {
        visit(blocks);
      }
    },
    onMeta: (value) => {
      meta = value;
    },
  });

  const comments = doc.comments.list();
  if (!input.outline && input.table === undefined) {
    if (
      partFilter === 'all' ||
      partFilter === 'headers' ||
      partFilter === 'footers' ||
      partFilter === 'images' ||
      partFilter === 'links' ||
      partFilter === 'charts'
    ) {
      const headers = await doc.headers();
      if (headers) {
        for (const key of headerFooterKeys) {
          const blocks = headers[key];
          if (!blocks?.length) continue;
          const isHeader = key.toLowerCase().includes('header');
          if (partFilter === 'headers' && !isHeader) continue;
          if (partFilter === 'footers' && isHeader) continue;
          visit(blocks, undefined, key, { count: 0, tables: 0 }, key);
        }
      }
    }
    if (partFilter === 'all' || partFilter === 'footnotes') {
      const notes = await doc.notes('foot');
      for (const [noteId, blocks] of notes) {
        if (!blocks.length) continue;
        visit(blocks, undefined, 'footnote.' + noteId, { count: 0, tables: 0 }, 'footnote');
      }
    }
    if (partFilter === 'all' || partFilter === 'endnotes') {
      const notes = await doc.notes('end');
      for (const [noteId, blocks] of notes) {
        if (!blocks.length) continue;
        visit(blocks, undefined, 'endnote.' + noteId, { count: 0, tables: 0 }, 'endnote');
      }
    }
    if (partFilter === 'all' || partFilter === 'comments') {
      for (const comment of comments) {
        output.add({
          id: 'comment.' + comment.id,
          part: 'comment',
          author: comment.author.name,
          ...(comment.parent && { parentId: comment.parent }),
          ...(comment.done && { resolved: true }),
          text: comment.text,
        });
      }
    }
    if (partFilter === 'all' || partFilter === 'charts') {
      for (const item of chartItems) output.add(item);
    }
    if (partFilter === 'trackedChanges') {
      for (const item of trackedItems) output.add(item);
    }
    if (partFilter === 'images') {
      for (const item of imageItems) output.add(item);
      for (const entry of entries) {
        if (!/^word\/media\//i.test(entry.name) || seenMedia.has(entry.name)) continue;
        output.add({
          id: 'media.' + entry.name,
          part: 'image',
          target: entry.name,
          size: entry.size,
          mime: mediaMimeOf(entry.name),
          canRender: isRenderableMedia(entry.name),
          referenced: false,
          text: entry.name,
        });
      }
    }
    if (partFilter === 'links') {
      for (const item of linkItems) output.add(item);
    }
    if (partFilter === 'styles') {
      for (const style of meta?.styles ?? []) {
        output.add({
          id: 'style.' + style.id,
          part: 'style',
          styleId: style.id,
          name: style.name,
          ...(style.canon && { canon: style.canon }),
          ...(style.outline !== undefined && { outline: style.outline }),
          ...(style.preview && { preview: style.preview }),
          text: style.name + (style.id !== style.name ? ' (' + style.id + ')' : ''),
        });
      }
    }
  }

  return {
    scope: input.outline
      ? 'Title, heading styles and outline levels.'
      : input.table !== undefined
        ? 'Structured rows and columns for table ' + input.table + '.'
        : partFilter !== 'all'
          ? 'Filtered DOCX part: ' + partFilter + '.'
          : 'Body paragraphs (including tables), headers, footers, footnotes, endnotes, charts and comments in editor order.' +
            (includeDeleted
              ? ' Includes deleted tracked-change runs.'
              : ' Deleted tracked-change runs excluded.'),
    paragraphs,
    tables,
    commentCount: comments.length,
    chartCount: chartItems.length,
    imageCount:
      entries.filter((entry) => /^word\/media\//i.test(entry.name)).length || imageItems.length,
    trackedChanges: { insertions, deletions },
    ...(metaFlags.hasMacros && { hasMacros: true }),
    ...(metaFlags.hasDigitalSignature && { hasDigitalSignature: true }),
    ...output.result(),
  };
}

function resolveSlideNumbers(
  input: Pick<ReadInput, 'slide' | 'slides' | 'slideRange'>,
  totalSlides: number,
): number[] {
  if (input.slide !== undefined) {
    check(input.slide <= totalSlides, 'Slide number exceeds ' + totalSlides + '.');
    return [input.slide];
  }
  if (input.slides?.length) {
    for (const s of input.slides)
      check(s <= totalSlides, 'Slide number exceeds ' + totalSlides + '.');
    return input.slides;
  }
  if (input.slideRange) return parsePageSpec(input.slideRange, totalSlides, 500);
  return Array.from({ length: totalSlides }, (_, i) => i + 1);
}

export async function readDeck(
  deck: PptxPresentation,
  input: ReadInput,
  metaFlags: PackageFlags = {},
  entries: readonly PackageEntryInfo[] = [],
) {
  if (input.partPath) return readPackagePart(deck.pkg, input.partPath, input);
  if (input.part === 'package') return readPackageList(deck.pkg, entries, metaFlags, input);
  if (input.part === 'metadata') return readMetadataReport(deck.pkg, metaFlags, input);

  const partFilter = input.part ?? 'all';
  const slides = deck.meta.count;
  const targets = resolveSlideNumbers(input, slides);
  const output = collect(input);
  const allComments = deck.comments.list();
  const commentById = new Map(allComments.map((item) => [item.id, item]));
  const sizeByPath = new Map(entries.map((entry) => [entry.name, entry.size]));
  const seenMedia = new Set<string>();
  const rootSlideOf = (comment: (typeof allComments)[number]) => {
    let current: (typeof allComments)[number] | undefined = comment;
    for (let depth = 0; current && depth < 16; depth++) {
      if (current.at && 'slide' in current.at) return current.at.slide;
      current = current.parent ? commentById.get(current.parent) : undefined;
    }
    return undefined;
  };

  for (const slide of targets) {
    const model = await deck.slide(slide - 1);
    if (!input.includeHidden && model.hidden) continue;

    if (input.outline) {
      const lines = model.els
        .flatMap((el) =>
          el.t === 'shape'
            ? [el.text]
            : el.t === 'table'
              ? el.rows.flatMap((row) => row.cells.map((cell) => cell.text))
              : [],
        )
        .flatMap((body) => body?.paras ?? [])
        .map((p) => p.runs.map((run) => (run.br ? '\n' : run.text)).join(''));
      const first = lines.findIndex((line) => line.trim());
      output.add({
        slide,
        id: 'slide' + slide + (first >= 0 ? '.p' + (first + 1) : ''),
        text: lines[first] ?? '',
        ...(model.title && { title: model.title }),
        hidden: !!model.hidden,
        paragraphs: lines.length,
      });
      continue;
    }

    let paraIndex = 0;
    let tableIndex = 0;
    let chartIndex = 0;
    let imageIndex = 0;
    let linkIndex = 0;

    for (const el of model.els) {
      if (el.t === 'shape' && el.text) {
        for (const p of el.text.paras) {
          const text = p.runs.map((run) => (run.br ? '\n' : run.text)).join('');
          paraIndex++;
          if (partFilter === 'all' || partFilter === 'slides') {
            output.add({ id: 'slide' + slide + '.p' + paraIndex, text, slide, notes: false });
          }
          if (partFilter === 'links') {
            for (const run of p.runs) {
              if (run.href || run.jump !== undefined) {
                output.add({
                  id: 'slide' + slide + '.link' + ++linkIndex,
                  slide,
                  kind: 'link',
                  ...(run.href && { href: run.href }),
                  ...(run.jump !== undefined && { targetSlide: run.jump + 1 }),
                  text: run.text || run.href || 'Slide ' + (run.jump! + 1),
                });
              }
            }
          }
        }
      } else if (el.t === 'table') {
        tableIndex++;
        const rows = el.rows.map((row) =>
          row.cells.map((cell) =>
            (cell.text?.paras ?? [])
              .map((p) => p.runs.map((run) => (run.br ? '\n' : run.text)).join(''))
              .join('\n')
              .trim(),
          ),
        );
        if (partFilter === 'tables') {
          output.add({
            id: 'slide' + slide + '.table' + tableIndex,
            slide,
            kind: 'table',
            rows: rows.length,
            cols: el.cols.length || Math.max(0, ...rows.map((row) => row.length)),
            data: rows,
            text: markdownTable(rows),
          });
        } else if (partFilter === 'all' || partFilter === 'slides') {
          el.rows.forEach((row, r) =>
            row.cells.forEach((cell, c) => {
              if (cell.hidden) return;
              for (const p of cell.text?.paras ?? []) {
                const text = p.runs.map((run) => (run.br ? '\n' : run.text)).join('');
                paraIndex++;
                output.add({
                  id: 'slide' + slide + '.p' + paraIndex,
                  text,
                  slide,
                  notes: false,
                  tableCell: {
                    table: tableIndex,
                    row: r + 1,
                    col: c + 1,
                    colSpan: cell.colSpan,
                    rowSpan: cell.rowSpan,
                  },
                });
              }
            }),
          );
        }
      } else if (el.t === 'chart') {
        chartIndex++;
        if (partFilter === 'all' || partFilter === 'charts') {
          const summary = summarizeChartModel(el.model);
          if (summary.text || partFilter === 'charts') {
            output.add({
              id: 'slide' + slide + '.chart' + chartIndex,
              slide,
              kind: 'chart',
              title: summary.title,
              chartTypes: summary.chartTypes,
              series: summary.series,
              text: summary.text || 'Chart',
            });
          }
        }
      } else if (el.t === 'pic' && el.target) {
        seenMedia.add(el.target);
        if (partFilter === 'images') {
          output.add({
            id: 'slide' + slide + '.img' + ++imageIndex,
            slide,
            kind: 'image',
            target: el.target,
            box: el.box,
            size: sizeByPath.get(el.target),
            mime: mediaMimeOf(el.target),
            canRender: isRenderableMedia(el.target),
            text: el.target,
          });
        }
      }
    }

    if (partFilter === 'all' || partFilter === 'notes') {
      model.notes
        ?.split('\n')
        .forEach((text, i) =>
          output.add({ id: 'notes' + slide + '.p' + (i + 1), text, slide, notes: true }),
        );
    }

    if (partFilter === 'all' || partFilter === 'comments') {
      const slidePath = deck.meta.slides[slide - 1]?.path;
      if (slidePath) {
        for (const comment of allComments) {
          if (rootSlideOf(comment) !== slidePath) continue;
          output.add({
            id: 'comment.' + comment.id,
            slide,
            kind: 'comment',
            author: comment.author.name,
            ...(comment.parent && { parentId: comment.parent }),
            ...(comment.done && { resolved: true }),
            text: comment.text,
          });
        }
      }
    }
  }

  if (partFilter === 'images' && input.slide === undefined && !input.slides && !input.slideRange) {
    for (const entry of entries) {
      if (!/^ppt\/media\//i.test(entry.name) || seenMedia.has(entry.name)) continue;
      output.add({
        id: 'media.' + entry.name,
        kind: 'image',
        target: entry.name,
        size: entry.size,
        mime: mediaMimeOf(entry.name),
        canRender: isRenderableMedia(entry.name),
        referenced: false,
        text: entry.name,
      });
    }
  }

  return {
    scope: input.outline
      ? 'First non-empty paragraph per slide in presentation order.'
      : partFilter !== 'all'
        ? 'Filtered PPTX part: ' + partFilter + '.'
        : 'Slide text, tables, chart summaries and data, speaker notes and slide comments including hidden slides.',
    slides,
    commentCount: allComments.length,
    ...(metaFlags.hasMacros && { hasMacros: true }),
    ...(metaFlags.hasDigitalSignature && { hasDigitalSignature: true }),
    ...output.result(),
  };
}

export function cellName(row: number, col: number) {
  check(row >= 1 && row <= 1048576 && col >= 1 && col <= 16384, 'Cell outside Excel limits.');
  return colName(col - 1) + row;
}

function address(input: string) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(input.toUpperCase());
  check(match, 'Invalid A1 address.');
  const col = colIndex(match[1]!) + 1;
  const row = Number(match[2]);
  return { row, col, id: cellName(row, col) };
}

export function rectangle(input: string) {
  const upper = input.toUpperCase();
  const colOnly = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(upper);
  if (colOnly) {
    const startCol = colIndex(colOnly[1]!) + 1;
    const endCol = colIndex(colOnly[2]!) + 1;
    check(
      startCol >= 1 && endCol <= 16384 && startCol <= endCol,
      'Invalid or reversed column range.',
    );
    const start = { row: 1, col: startCol, id: cellName(1, startCol) };
    const end = { row: 1048576, col: endCol, id: cellName(1048576, endCol) };
    return {
      start,
      end,
      isFullColumn: true,
      isFullRow: false,
      contains: ({ row, col }: { row: number; col: number }) =>
        row >= start.row && row <= end.row && col >= start.col && col <= end.col,
    };
  }
  const rowOnly = /^([1-9]\d{0,6}):([1-9]\d{0,6})$/.exec(upper);
  if (rowOnly) {
    const startRow = Number(rowOnly[1]);
    const endRow = Number(rowOnly[2]);
    check(
      startRow >= 1 && endRow <= 1048576 && startRow <= endRow,
      'Invalid or reversed row range.',
    );
    const start = { row: startRow, col: 1, id: cellName(startRow, 1) };
    const end = { row: endRow, col: 16384, id: cellName(endRow, 16384) };
    return {
      start,
      end,
      isFullColumn: false,
      isFullRow: true,
      contains: ({ row, col }: { row: number; col: number }) =>
        row >= start.row && row <= end.row && col >= start.col && col <= end.col,
    };
  }
  const [first, last = first, ...rest] = input.split(':');
  const start = address(first!);
  const end = address(last!);
  check(
    !rest.length && start.row <= end.row && start.col <= end.col,
    'Invalid or reversed A1 range.',
  );
  return {
    start,
    end,
    isFullColumn: false,
    isFullRow: false,
    contains: ({ row, col }: { row: number; col: number }) =>
      row >= start.row && row <= end.row && col >= start.col && col <= end.col,
  };
}

export function richText(node: XEl) {
  return node.c
    .flatMap((el) =>
      el.n === 't'
        ? [el.t]
        : el.n === 'r'
          ? el.c.filter((child) => child.n === 't').map((child) => child.t)
          : [],
    )
    .join('')
    .replace(/_x([\da-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
}

function formatNumericValue(
  raw: string,
  numFmt: string | undefined,
  date1904: boolean,
  mode: ReadInput['valueMode'],
): { text: string; formatted?: string } {
  if (mode === 'raw') return { text: raw };
  const num = Number(raw);
  if (!Number.isFinite(num)) return { text: raw };
  const fmt = numFmt?.trim() || 'General';
  if (fmt === 'General' || fmt === '@') {
    if (mode === 'auto') return { text: raw };
    const formatted = formatGeneral(num);
    return formatted !== raw ? { text: formatted, formatted } : { text: raw };
  }
  const result = formatValue(num, fmt, date1904);
  if (result.invalid || !result.text) return { text: raw };
  return result.text !== raw ? { text: result.text, formatted: result.text } : { text: raw };
}

function readCell(
  cell: XEl,
  strings: string[],
  ref: string,
  sharedMasters: Map<string, { ref: string; formula: string }>,
  book: XlsxWorkbook,
  valueMode: ReadInput['valueMode'],
) {
  const raw = cell.c.find((child) => child.n === 'v')?.t;
  const f = cell.c.find((child) => child.n === 'f');
  const inline = cell.c.find((child) => child.n === 'is');
  if (!f && raw === undefined && !inline) return;
  const type = cell.a.t ?? 'n';
  const styleIndex = cell.a.s !== undefined ? Number(cell.a.s) : undefined;
  const numFmt =
    styleIndex !== undefined && Number.isInteger(styleIndex)
      ? book.styles?.xfs?.[styleIndex]?.numFmt
      : undefined;
  let text = raw ?? '';
  let rawText: string | undefined;
  let formattedText: string | undefined;
  if (type === 's') {
    if (raw !== undefined && /^\d+$/.test(raw) && strings[Number(raw)] !== undefined) {
      text = strings[Number(raw)]!;
    } else {
      check(raw && /^\d+$/.test(raw), 'Invalid shared string index.');
      text = '';
    }
  } else if (type === 'inlineStr') {
    text = inline ? richText(inline) : '';
  } else if (type === 'b') {
    text = raw === '1' || raw === 'true' ? 'TRUE' : 'FALSE';
  } else if (type === 'n' && raw !== undefined) {
    const formatted = formatNumericValue(raw, numFmt, book.date1904, valueMode);
    text = formatted.text;
    if (formatted.formatted !== undefined && formatted.formatted !== raw) {
      rawText = raw;
      formattedText = formatted.formatted;
    }
  }
  const isShared = f?.a.t === 'shared' && Boolean(f.a.si);
  const formula = f?.t ? '=' + f.t : undefined;
  if (isShared && formula) sharedMasters.set(f!.a.si!, { ref, formula });
  const master = isShared && !formula ? sharedMasters.get(f!.a.si!) : undefined;
  return {
    type,
    text,
    ...(rawText !== undefined && { raw: rawText }),
    ...(formattedText !== undefined && { formatted: formattedText }),
    ...(numFmt && numFmt !== 'General' && numFmt !== '@' && { numFmt }),
    style: cell.a.s,
    ...(f && {
      formula,
      formulaType: f.a.t ?? 'normal',
      sharedIndex: f.a.si,
      ...(master && { sharedFormulaMaster: master.ref, sharedFormula: master.formula }),
      cached: raw !== undefined,
    }),
  };
}

export async function readBook(
  book: XlsxWorkbook,
  input: ReadInput,
  metaFlags: PackageFlags = {},
  entries: readonly PackageEntryInfo[] = [],
) {
  if (input.partPath) return readPackagePart(book.pkg, input.partPath, input);
  if (input.part === 'package') return readPackageList(book.pkg, entries, metaFlags, input);
  if (input.part === 'metadata') return readMetadataReport(book.pkg, metaFlags, input);

  const partFilter = input.part ?? 'all';
  const { pkg, mainPath: main } = book;
  const nodes = (await pkg.xml(main))?.c
    .find((node) => node.n === 'sheets')
    ?.c.filter((node) => node.n === 'sheet');
  const sheets = book.sheets.map((sheet) => ({
    ...sheet,
    state: nodes?.[sheet.index]?.a.state ?? (sheet.hidden ? 'hidden' : 'visible'),
  }));
  check(
    sheets.length &&
      new Set(sheets.map((s) => s.name.toLowerCase())).size === sheets.length &&
      new Set(sheets.map((s) => s.path)).size === sheets.length,
    'Missing or duplicate worksheets.',
  );
  const selectedNames = input.sheet ? [input.sheet] : input.sheets;
  let selected = selectedNames
    ? sheets.filter((sheet) => selectedNames.includes(sheet.name))
    : sheets;
  if (!selectedNames && !input.includeHidden) {
    selected = selected.filter((sheet) => sheet.state === 'visible');
  }
  if (selectedNames) {
    for (const name of selectedNames) {
      check(
        sheets.some((sheet) => sheet.name === name),
        'Worksheet not found: ' + name + '. Omit sheet to list names.',
      );
    }
  }
  const output = collect(input);
  if (input.outline) {
    for (const { name, state } of selected) output.add({ id: name, text: name, state });
    return { scope: 'Sheet names and visibility in workbook order.', ...output.result() };
  }

  if (partFilter === 'names') {
    for (const [, defs] of book.names) {
      for (const def of defs) {
        const localSheet = def.local !== undefined ? sheets[def.local]?.name : undefined;
        output.add({
          id: (localSheet ? localSheet + '!' : '') + def.name,
          name: def.name,
          formula: '=' + def.text,
          ...(localSheet && { sheet: localSheet }),
          text: def.name + ' = ' + def.text,
        });
      }
    }
    return {
      scope: 'Workbook defined names.',
      sheetCount: sheets.length,
      ...output.result(),
    };
  }

  if (partFilter === 'tables') {
    for (const table of book.tables) {
      if (selectedNames && !selectedNames.includes(table.sheet)) continue;
      output.add({
        id: table.name,
        name: table.name,
        sheet: table.sheet,
        range: cellName(table.r0 + 1, table.c0 + 1) + ':' + cellName(table.r1 + 1, table.c1 + 1),
        columns: table.columns,
        text: table.name + ' (' + table.sheet + '): ' + table.columns.join(', '),
      });
    }
    return {
      scope: 'Workbook Excel tables (structured references).',
      sheetCount: sheets.length,
      ...output.result(),
    };
  }

  if (partFilter === 'comments') {
    for (const comment of book.comments.list()) {
      output.add({
        id: 'comment.' + comment.id,
        part: 'comment',
        author: comment.author.name,
        ...(comment.parent && { parentId: comment.parent }),
        ...(comment.done && { resolved: true }),
        ...(comment.at && { anchor: comment.at }),
        text: comment.text,
      });
    }
    return {
      scope: 'Workbook comments.',
      sheetCount: sheets.length,
      ...output.result(),
    };
  }

  if (partFilter === 'charts') {
    for (const entry of entries) {
      if (!/^xl\/charts\/chart\d+\.xml$/i.test(entry.name)) continue;
      const root = await pkg.xml(entry.name, false);
      const summary = extractXmlChartSummary(root);
      if (!summary) continue;
      output.add({
        id: entry.name,
        kind: 'chart',
        title: summary.title,
        chartTypes: summary.chartTypes,
        series: summary.series,
        text: summary.text || entry.name,
      });
    }
    return {
      scope: 'Workbook chart XML summaries and cached series.',
      sheetCount: sheets.length,
      ...output.result(),
    };
  }

  if (partFilter === 'images') {
    for (const entry of entries) {
      if (!/^xl\/media\//i.test(entry.name)) continue;
      output.add({
        id: 'media.' + entry.name,
        kind: 'image',
        target: entry.name,
        size: entry.size,
        mime: mediaMimeOf(entry.name),
        canRender: isRenderableMedia(entry.name),
        text: entry.name,
      });
    }
    return {
      scope: 'Embedded media parts in the workbook.',
      sheetCount: sheets.length,
      ...output.result(),
    };
  }

  if (partFilter === 'validations' || partFilter === 'merges' || partFilter === 'links') {
    for (const sheet of selected) {
      const root = await pkg.xml(sheet.path, false);
      if (!root) continue;
      if (partFilter === 'merges') {
        const mergeNode = root.c.find((el) => el.n === 'mergeCells');
        for (const merge of mergeNode?.c.filter((el) => el.n === 'mergeCell') ?? []) {
          const ref = merge.a.ref ?? '';
          if (!ref) continue;
          output.add({ id: sheet.name + '!' + ref, sheet: sheet.name, range: ref, text: ref });
        }
      } else if (partFilter === 'validations') {
        const dvNode = root.c.find((el) => el.n === 'dataValidations');
        for (const dv of dvNode?.c.filter((el) => el.n === 'dataValidation') ?? []) {
          const sqref = dv.a.sqref ?? '';
          const formula1 = dv.c.find((el) => el.n === 'formula1')?.t;
          const formula2 = dv.c.find((el) => el.n === 'formula2')?.t;
          output.add({
            id: sheet.name + '!' + sqref,
            sheet: sheet.name,
            range: sqref,
            type: dv.a.type ?? 'any',
            ...(dv.a.operator && { operator: dv.a.operator }),
            ...(formula1 && { formula1 }),
            ...(formula2 && { formula2 }),
            text: (dv.a.type ?? 'any') + ' on ' + sqref + (formula1 ? ': ' + formula1 : ''),
          });
        }
      } else {
        const sheetRels = await pkg.rels(sheet.path);
        const linkNode = root.c.find((el) => el.n === 'hyperlinks');
        for (const link of linkNode?.c.filter((el) => el.n === 'hyperlink') ?? []) {
          const ref = link.a.ref ?? '';
          const rid = link.a['r:id'] ?? link.a.id;
          const target = rid ? sheetRels.get(rid)?.target : undefined;
          const location = link.a.location;
          output.add({
            id: sheet.name + '!' + ref,
            sheet: sheet.name,
            ref,
            ...(target && { href: target }),
            ...(location && { location }),
            text: target ?? location ?? ref,
          });
        }
      }
    }
    return {
      scope: 'Worksheet ' + partFilter + '.',
      sheetCount: sheets.length,
      ...output.result(),
    };
  }

  const range = input.range ? rectangle(input.range) : undefined;
  check(!range || selectedNames?.length === 1, 'Specify sheet for an A1 range.');

  if (input.valueMode === 'evaluated') {
    for (const sheet of selected) {
      let info: SheetProgress | undefined;
      await book.loadSheet(sheet.index, (progress) => {
        if (progress.error) throw new Error(progress.error);
        if (progress.done) info = progress;
      });
      await book.settled();
      const maxRow = Math.min(info?.rows ?? 0, range ? range.end.row : (info?.rows ?? 0));
      const startRow = range ? range.start.row : 1;
      const maxCol = Math.min(info?.cols ?? 0, range ? range.end.col : (info?.cols ?? 0));
      const startCol = range ? range.start.col : 1;
      for (let r = startRow; r <= maxRow; r++) {
        const rowCells: Record<string, string> = {};
        const rowFormulas: Record<string, string> = {};
        for (let c = startCol; c <= maxCol; c++) {
          const cell = await book.cell(sheet.index, r - 1, c - 1);
          if (!cell) continue;
          if (partFilter === 'formulas' && !cell.formula) continue;
          const id = cellName(r, c);
          if (input.layout === 'rows') {
            rowCells[colName(c - 1)] = cell.value;
            if (cell.formula) rowFormulas[colName(c - 1)] = cell.formula;
          } else {
            output.add({
              sheet: sheet.name,
              id,
              type: cell.type,
              text: cell.value,
              ...(cell.formula && { formula: cell.formula, cached: true }),
            });
          }
        }
        if (input.layout === 'rows' && Object.keys(rowCells).length > 0) {
          output.add({
            id: sheet.name + '!row' + r,
            sheet: sheet.name,
            row: r,
            cells: rowCells,
            ...(Object.keys(rowFormulas).length > 0 && { formulas: rowFormulas }),
            text: Object.values(rowCells).join('\t'),
          });
        }
      }
    }
    return {
      scope:
        'Engine-evaluated cells in row order. Formula values may differ from Excel. No caches are written.',
      sheets: sheets.map(({ name, state }) => ({ name, state })),
      sheetCount: sheets.length,
      date1904: book.date1904,
      valueMode: input.valueMode,
      ...output.result(),
    };
  }

  const shared = [...book.rels.values()].find(
    (link) => link.type.endsWith('/sharedStrings') && !link.external,
  );
  const strings = shared
    ? (await pkg.xml(shared.target, false))?.c.filter((el) => el.n === 'si').map(richText)
    : [];
  check(strings, 'Missing shared strings.');
  for (const sheet of selected) {
    const root = await pkg.xml(sheet.path, false);
    const data = root?.c.find((el) => el.n === 'sheetData');
    check(root?.n === 'worksheet' && data, 'Missing worksheet data.');
    const sharedMasters = new Map<string, { ref: string; formula: string }>();
    let row = 0;
    for (const item of data.c) {
      if (item.n !== 'row') continue;
      const next = item.a.r !== undefined ? Number(item.a.r) : row + 1;
      check(Number.isInteger(next) && next >= 1 && next <= 1048576, 'Invalid row number.');
      row = next;
      const rowHidden = item.a.hidden === '1' || item.a.hidden === 'true';
      if (!input.includeHidden && rowHidden) continue;
      const rowCells: Record<string, string> = {};
      const rowFormulas: Record<string, string> = {};
      let col = 0;
      for (const cell of item.c) {
        if (cell.n !== 'c') continue;
        const key = address(cell.a.r ?? cellName(row, col + 1));
        col = key.col;
        const value = readCell(cell, strings, key.id, sharedMasters, book, input.valueMode);
        if (range && !range.contains(key)) continue;
        if (!value) continue;
        if (partFilter === 'formulas' && !value.formula && !value.sharedFormula) continue;
        if (input.layout === 'rows') {
          rowCells[colName(key.col - 1)] = value.text;
          if (value.formula) rowFormulas[colName(key.col - 1)] = value.formula;
          else if (value.sharedFormula) rowFormulas[colName(key.col - 1)] = value.sharedFormula;
        } else {
          output.add({
            sheet: sheet.name,
            id: key.id,
            ...(rowHidden && { hidden: true }),
            ...value,
          });
        }
      }
      if (input.layout === 'rows' && Object.keys(rowCells).length > 0) {
        output.add({
          id: sheet.name + '!row' + row,
          sheet: sheet.name,
          row,
          ...(rowHidden && { hidden: true }),
          cells: rowCells,
          ...(Object.keys(rowFormulas).length > 0 && { formulas: rowFormulas }),
          text: Object.values(rowCells).join('\t'),
        });
      }
    }
  }
  return {
    scope:
      partFilter === 'formulas'
        ? 'Formula cells (including shared formula dependents) in row order.'
        : 'Non-empty cells in row order. valueMode=' +
          input.valueMode +
          '. Formula results are unverified caches. Shared slave formulas report their master reference and formula.',
    sheets: sheets.map(({ name, state }) => ({ name, state })),
    sheetCount: sheets.length,
    date1904: book.date1904,
    valueMode: input.valueMode,
    ...output.result(),
  };
}
