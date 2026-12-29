import {
  type DocxDocument,
  type PptxPresentation,
  type XlsxWorkbook,
  colIndex,
  colName,
  type Block,
  type XEl,
} from '@p10node/office-engine/core';
import type { ReadInput } from './schema';
import { check } from './package';

interface Item {
  id: string;
  text: string;
  formula?: string;
  sharedFormula?: string;
  [key: string]: unknown;
}

function collect(input: ReadInput) {
  const found: Item[] = [];
  let total = 0;
  let length = 0;
  let nextTextOffset: number | undefined;
  const query = input.query?.toLowerCase();
  function add(item: Item) {
    if (
      query &&
      !item.text.toLowerCase().includes(query) &&
      !item.formula?.toLowerCase().includes(query) &&
      !item.sharedFormula?.toLowerCase().includes(query)
    )
      return;
    if (
      total++ < input.offset ||
      found.length >= input.limit ||
      length >= 12000 ||
      nextTextOffset !== undefined
    )
      return;
    const start = found.length ? 0 : input.textOffset;
    check(
      !start || (start < item.text.length && !/[\uDC00-\uDFFF]/.test(item.text[start]!)),
      'Invalid textOffset.',
    );
    let end = Math.min(item.text.length, start + 6000);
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
      nextTextOffset,
    };
  }

  return { add, result };
}

const headerFooterKeys = [
  'header',
  'footer',
  'firstHeader',
  'firstFooter',
  'evenHeader',
  'evenFooter',
] as const;

export async function readWord(doc: DocxDocument, input: ReadInput) {
  const output = collect(input);
  let paragraphs = 0;
  let tables = 0;
  let insertions = 0;
  let deletions = 0;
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
        block.rows.forEach((row, r) =>
          row.cells.forEach((cell, c) =>
            visit(cell.blocks, { table, row: r + 1, cell: c + 1 }, prefix, extraCounter, part),
          ),
        );
      }
      if (block.t !== 'p') continue;
      const id = prefix ? prefix + '.p' + ++extraCounter!.count : 'p' + ++paragraphs;
      if (!prefix) {
        for (const run of block.runs) {
          if (run.tc?.k === 'ins') insertions++;
          else if (run.tc?.k === 'del') deletions++;
        }
      }
      const runs = block.runs.filter((run) => run.tc?.k !== 'del');
      if (
        !input.outline ||
        /^heading\s*\d|^title$/i.test(block.sid ?? '') ||
        (block.ps.outline ?? 9) < 9
      ) {
        const text = runs.map((run) => ('text' in run ? run.text : '')).join('');
        output.add({
          id,
          text,
          style: block.sid,
          ...(block.lst && { list: block.lst }),
          ...(block.marker?.text && { marker: block.marker.text }),
          ...(part && { part }),
          tableCell,
        });
      }
      for (const run of runs)
        if (run.t === 'box') visit(run.blocks, tableCell, prefix, extraCounter, part);
    }
  }
  await doc.stream({ onBlocks: (blocks) => visit(blocks), onMeta: () => undefined });
  const comments = doc.comments.list();
  if (!input.outline) {
    const headers = await doc.headers();
    if (headers) {
      for (const key of headerFooterKeys) {
        const blocks = headers[key];
        if (!blocks?.length) continue;
        visit(blocks, undefined, key, { count: 0, tables: 0 }, key);
      }
    }
    for (const [kind, partName] of [
      ['foot', 'footnote'],
      ['end', 'endnote'],
    ] as const) {
      const notes = await doc.notes(kind);
      for (const [noteId, blocks] of notes) {
        if (!blocks.length) continue;
        visit(blocks, undefined, partName + '.' + noteId, { count: 0, tables: 0 }, partName);
      }
    }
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
  return {
    scope: input.outline
      ? 'Title, heading styles and outline levels.'
      : 'Body paragraphs (including tables), headers, footers, footnotes, endnotes and comments in editor order. Deleted tracked-change runs excluded.',
    paragraphs,
    tables,
    commentCount: comments.length,
    trackedChanges: { insertions, deletions },
    ...output.result(),
  };
}

export async function readDeck(deck: PptxPresentation, input: ReadInput) {
  const slides = deck.meta.count;
  check(!input.slide || input.slide <= slides, 'Slide number exceeds ' + slides + '.');
  const output = collect(input);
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
  for (let slide = input.slide ?? 1; slide <= (input.slide ?? slides); slide++) {
    const model = await deck.slide(slide - 1);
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
    if (input.outline) {
      const first = lines.findIndex((line) => line.trim());
      output.add({
        slide,
        id: 'slide' + slide + (first >= 0 ? '.p' + (first + 1) : ''),
        text: lines[first] ?? '',
        hidden: !!model.hidden,
        paragraphs: lines.length,
      });
      continue;
    }
    lines.forEach((text, i) =>
      output.add({ id: 'slide' + slide + '.p' + (i + 1), text, slide, notes: false }),
    );
    let chartIndex = 0;
    for (const el of model.els) {
      if (el.t !== 'chart') continue;
      const chart = el.model;
      const title = chart.title?.text?.trim();
      const series = chart.groups
        .flatMap((group) => group.series.map((item) => item.name.trim()))
        .filter(Boolean);
      const summary = [
        ...(title ? [title] : []),
        ...(series.length ? ['Series: ' + series.join(', ')] : []),
      ].join(' — ');
      if (!summary) continue;
      output.add({
        id: 'slide' + slide + '.chart' + ++chartIndex,
        slide,
        kind: 'chart',
        text: summary,
      });
    }
    model.notes
      ?.split('\n')
      .forEach((text, i) =>
        output.add({ id: 'notes' + slide + '.p' + (i + 1), text, slide, notes: true }),
      );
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
  return {
    scope: input.outline
      ? 'First non-empty paragraph per slide in presentation order.'
      : 'Slide text, chart summaries, speaker notes and slide comments including hidden slides. Excludes images.',
    slides,
    commentCount: allComments.length,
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
    contains: ({ row, col }: { row: number; col: number }) =>
      row >= start.row && row <= end.row && col >= start.col && col <= end.col,
  };
}

function richText(node: XEl) {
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

function readCell(
  cell: XEl,
  strings: string[],
  ref: string,
  sharedMasters: Map<string, { ref: string; formula: string }>,
) {
  const raw = cell.c.find((child) => child.n === 'v')?.t;
  const f = cell.c.find((child) => child.n === 'f');
  const inline = cell.c.find((child) => child.n === 'is');
  if (!f && raw === undefined && !inline) return;
  const type = cell.a.t ?? 'n';
  let text = raw ?? '';
  if (type === 's') {
    check(
      raw && /^\d+$/.test(raw) && strings[Number(raw)] !== undefined,
      'Invalid shared string index.',
    );
    text = strings[Number(raw)]!;
  } else if (type === 'inlineStr') {
    check(inline, 'Missing inline text.');
    text = richText(inline);
  } else if (type === 'b') text = raw === '1' || raw === 'true' ? 'TRUE' : 'FALSE';
  const isShared = f?.a.t === 'shared' && Boolean(f.a.si);
  const formula = f?.t ? '=' + f.t : undefined;
  if (isShared && formula) sharedMasters.set(f!.a.si!, { ref, formula });
  const master = isShared && !formula ? sharedMasters.get(f!.a.si!) : undefined;
  return {
    type,
    text,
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

export async function readBook(book: XlsxWorkbook, input: ReadInput) {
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
  const selected = input.sheet ? sheets.filter((sheet) => sheet.name === input.sheet) : sheets;
  check(selected.length, 'Worksheet not found. Omit sheet to list names.');
  const output = collect(input);
  if (input.outline) {
    for (const { name, state } of selected) output.add({ id: name, text: name, state });
    return { scope: 'Sheet names and visibility in workbook order.', ...output.result() };
  }
  const range = input.range ? rectangle(input.range) : undefined;
  check(!range || input.sheet, 'Specify sheet for an A1 range.');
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
      const next = Number(item.a.r ?? row + 1);
      check(
        Number.isInteger(next) && next > row && next <= 1048576,
        'Invalid or unordered row number.',
      );
      row = next;
      let col = 0;
      for (const cell of item.c) {
        if (cell.n !== 'c') continue;
        const key = address(cell.a.r ?? cellName(row, col + 1));
        check(key.row === row && key.col > col, 'Invalid or unordered cell reference.');
        col = key.col;
        const value = readCell(cell, strings, key.id, sharedMasters);
        if (range && !range.contains(key)) continue;
        if (value) output.add({ sheet: sheet.name, id: key.id, ...value });
      }
    }
  }
  return {
    scope:
      'Non-empty cells in row order. Raw numbers include Excel date serials. Formula results are unverified caches. Shared slave formulas report their master reference and formula. Hidden rows and sheets included.',
    sheets: sheets.slice(0, 100).map(({ name, state }) => ({ name, state })),
    sheetCount: sheets.length,
    date1904: book.date1904,
    ...output.result(),
  };
}
