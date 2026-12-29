import { expect, it } from 'vitest';
import { zipSync, unzipSync, strFromU8, strToU8 } from 'fflate';
import docx from '../../../../../src/modules/document/main/templates/welcome-docx.base64?raw';
import pptx from '../../../../../src/modules/document/main/templates/welcome-pptx.base64?raw';
import xlsx from '../../../../../src/modules/document/main/templates/welcome-xlsx.base64?raw';
import { runOfficeJob } from '../../../../../src/modules/document/main/office/engine';
import {
  readSchema,
  renderSchema,
  checkSchema,
  type Format,
} from '../../../../../src/modules/document/main/office/schema';

const fixture = (format: Format) => Buffer.from({ docx, pptx, xlsx }[format], 'base64');
const read = async (format: Format, options: object = {}, bytes: Uint8Array = fixture(format)) =>
  (
    await runOfficeJob({
      format,
      bytes,
      operation: { action: 'read', input: readSchema.parse({ path: format, ...options }) },
    })
  ).report;
const render = (format: Format, options: object = {}, bytes: Uint8Array = fixture(format)) =>
  runOfficeJob({
    format,
    bytes,
    operation: { action: 'render', input: renderSchema.parse({ path: format, ...options }) },
  });
function wordFile(body: string) {
  const parts = unzipSync(fixture('docx'));
  const key = 'word/document.xml';
  parts[key] = strToU8(
    strFromU8(parts[key]!).replace(/<w:body>[\s\S]*?<w:sectPr/, '<w:body>' + body + '<w:sectPr'),
  );
  return zipSync(parts);
}

it('selects print pages independently in the requested order', async () => {
  const bytes = wordFile(
    '<w:p><w:r><w:t>First</w:t></w:r></w:p><w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>Second</w:t></w:r></w:p>',
  );
  const { drawings } = await render('docx', { pages: [2, 1] }, bytes);
  expect(drawings).toHaveLength(2);
  expect(drawings?.[0]).toContain('Second');
  expect(drawings?.[0]).not.toContain('First');
  expect(drawings?.[1]).toContain('First');
  await expect(render('docx', { page: 3 }, bytes)).rejects.toThrow(/page 3/i);
});

it('renders and diagnoses a slide using the editor engine', async () => {
  const { drawings, report } = await render('pptx');
  expect(report.totalPages).toBe(1);
  expect(drawings?.[0]).toContain('新演示文稿');
  expect(await read('pptx', { outline: true })).toMatchObject({
    items: [{ slide: 1, text: '新演示文稿' }],
  });
  const result = await runOfficeJob({
    format: 'pptx',
    bytes: fixture('pptx'),
    operation: { action: 'check', input: checkSchema.parse({ path: 'test.pptx' }) },
  });
  expect(result.report).toMatchObject({ opened: true, count: 1, slide: 1, objectCount: 2 });
  await expect(render('pptx', { page: 2 })).rejects.toThrow('outside');
  await expect(render('pptx', { sheet: '工作表' })).rejects.toThrow('XLSX');
});

it('uses sheet names, print selection and targeted cell diagnostics', async () => {
  const sheet = '工作表';
  const { drawings, report } = await render('xlsx', { sheet });
  expect(report.sheet).toBe(sheet);
  expect(drawings?.[0]).toContain('新电子表格');
  expect(await read('xlsx', { sheet, range: 'A1' })).toMatchObject({
    items: [{ id: 'A1', text: '新电子表格' }],
  });
  const result = await runOfficeJob({
    format: 'xlsx',
    bytes: fixture('xlsx'),
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'test.xlsx', sheet, range: 'A1' }),
    },
  });
  expect(result.report).toMatchObject({
    opened: true,
    sheet,
    cells: [{ id: 'A1', value: '新电子表格' }],
  });
  await expect(render('xlsx', { sheet: 'unknown' })).rejects.toThrow('Worksheet');
  await expect(read('xlsx', { range: 'B2' })).rejects.toThrow('sheet');
});

it('keeps a formula distinct from its unverified cached value', async () => {
  const parts = unzipSync(fixture('xlsx'));
  const key = 'xl/worksheets/sheet1.xml';
  parts[key] = strToU8(
    strFromU8(parts[key]!).replace(
      /<sheetData>[\s\S]*?<\/sheetData>/,
      '<sheetData><row r="1"><c r="A1"><f>SUM(B1:C1)</f><v>7</v></c></row></sheetData>',
    ),
  );
  const bytes = zipSync(parts);
  expect(await read('xlsx', { query: 'sum(' }, bytes)).toMatchObject({
    items: [{ id: 'A1', text: '7', formula: '=SUM(B1:C1)', cached: true }],
  });
  const { report } = await runOfficeJob({
    format: 'xlsx',
    bytes,
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'book.xlsx', sheet: '工作表', range: 'A1' }),
    },
  });
  expect(report).toMatchObject({
    recalculationObserved: true,
    cells: [{ id: 'A1', formula: true, value: '0' }],
  });
});

it('reads headings, text runs and table coordinates in editor order', async () => {
  const bytes = wordFile(
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>' +
      '<w:tbl><w:tblGrid><w:gridCol w:w="2100"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>One</w:t></w:r><w:r><w:tab/><w:t>Two</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
  );
  expect(await read('docx', { outline: true }, bytes)).toMatchObject({
    items: [{ id: 'p1', text: 'Title' }],
  });
  expect(await read('docx', { query: 'one' }, bytes)).toMatchObject({
    tables: 1,
    items: [{ id: 'p2', text: 'One\tTwo', tableCell: { table: 1, row: 1, cell: 1 } }],
  });
});

it('reads the notes body and skips the page number placeholder', async () => {
  const parts = unzipSync(fixture('pptx'));
  const links = 'ppt/slides/_rels/slide1.xml.rels';
  parts[links] = strToU8(
    strFromU8(parts[links]!).replace(
      '</Relationships>',
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
    ),
  );
  const note = (type: string, text: string) =>
    '<p:sp><p:nvSpPr><p:nvPr><p:ph type="' +
    type +
    '"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>' +
    text +
    '</a:t></a:r></a:p></p:txBody></p:sp>';
  parts['ppt/notesSlides/notesSlide1.xml'] = strToU8(
    '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>' +
      note('sldNum', 'Speaker 1') +
      note('body', 'Speaker note') +
      '</p:spTree></p:cSld></p:notes>',
  );
  expect(await read('pptx', { query: 'speaker' }, zipSync(parts))).toMatchObject({
    items: [{ notes: true, slide: 1, text: 'Speaker note' }],
  });
});

it('resumes long paragraphs without splitting a Unicode character', async () => {
  const bytes = wordFile('<w:p><w:r><w:t>' + 'a'.repeat(5999) + '🌟End</w:t></w:r></w:p>');
  expect(await read('docx', {}, bytes)).toMatchObject({ nextOffset: 0, nextTextOffset: 5999 });
  expect(await read('docx', { textOffset: 5999 }, bytes)).toMatchObject({
    items: [{ text: '🌟End' }],
    nextOffset: null,
  });
  await expect(read('docx', { textOffset: 6000 }, bytes)).rejects.toThrow('textOffset');
});

it.each([
  { page: 0 },
  { page: 2, pages: [1] },
  { pages: [1, 1] },
  { pages: [] },
  { pages: [1, 2, 3, 4, 5] },
  { pages: [1.2] },
  { maxEdge: 2049 },
  { output: 'file.png' },
])('rejects invalid render options %j', (options) => {
  expect(renderSchema.safeParse({ path: 'file.docx', ...options }).success).toBe(false);
});

it('rejects duplicate parts, macros, incorrect formats and unsafe XML before rendering', async () => {
  const source = unzipSync(fixture('docx'));
  const withPart = (name: string) =>
    render('docx', {}, zipSync({ ...source, [name]: strToU8('x') }));
  await expect(withPart('Word/document.xml')).rejects.toThrow(/two files named|duplicate/i);
  await expect(withPart('word/vbaProject.bin')).rejects.toThrow(/macro/);
  await expect(render('docx', {}, fixture('xlsx'))).rejects.toThrow();
  const xml = strFromU8(source['word/document.xml']!);
  const withDtd = xml.replace('<w:document ', '<!DOCTYPE w:document><w:document ');
  await expect(
    render('docx', {}, zipSync({ ...source, 'word/document.xml': strToU8(withDtd) })),
  ).rejects.toThrow('DTD');
  await expect(read('docx', {}, wordFile('<w:p></w:r>'))).rejects.toThrow(/close tag/i);
  const damaged = Buffer.from(zipSync(source, { level: 0 }));
  const position = damaged.indexOf('新文档');
  expect(position).toBeGreaterThan(0);
  damaged.write('旧文档', position);
  await expect(render('docx', {}, damaged)).rejects.toThrow('Damaged ZIP');
});
function twoPages(f: 'pptx' | 'xlsx') {
  const parts = unzipSync(fixture(f));
  const mod = (path: string, modify: (s: string) => string) =>
    (parts[path] = strToU8(modify(strFromU8(parts[path]!))));
  if (f === 'pptx') {
    mod('ppt/presentation.xml', (s) =>
      s.replace('</p:sldIdLst>', '<p:sldId id="277" r:id="rId88"/></p:sldIdLst>'),
    );
    mod('ppt/_rels/presentation.xml.rels', (s) =>
      s.replace(
        '</Relationships>',
        '<Relationship Id="rId88" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>',
      ),
    );
    mod('[Content_Types].xml', (s) =>
      s.replace(
        '</Types>',
        '<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>',
      ),
    );
    parts['ppt/slides/_rels/slide2.xml.rels'] = parts['ppt/slides/_rels/slide1.xml.rels']!;
    parts['ppt/slides/slide2.xml'] = strToU8(
      strFromU8(parts['ppt/slides/slide1.xml']!)
        .replace('<p:sld ', '<p:sld show="0" ')
        .replace(/<a:t>[^<]+/, '<a:t>Second'),
    );
  }
  if (f === 'xlsx') {
    mod('xl/workbook.xml', (s) =>
      s.replace(
        '</sheets>',
        '<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="New" sheetId="2" r:id="rId88"/></sheets>',
      ),
    );
    mod('xl/_rels/workbook.xml.rels', (s) =>
      s.replace(
        '</Relationships>',
        '<Relationship Id="rId88" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
      ),
    );
    mod('[Content_Types].xml', (s) =>
      s.replace(
        '</Types>',
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
    );
    parts['xl/worksheets/sheet2.xml'] = strToU8(
      strFromU8(parts['xl/worksheets/sheet1.xml']!).replace(/<t>[^<]+/, '<t>Second'),
    );
  }

  return zipSync(parts);
}
it('counts a hidden slide and returns it at its original slide number', async () => {
  const bytes = twoPages('pptx');
  const { drawings } = await render('pptx', { pages: [2, 1] }, bytes);
  expect(drawings?.[0]).toContain('Second');
  expect(drawings?.[1]).toContain('新演示文稿');
  expect(await read('pptx', { outline: true, slide: 2 }, bytes)).toMatchObject({
    items: [{ slide: 2, hidden: true, text: 'Second' }],
  });
});
it('restores requested order across worksheets and restarts numbering for a named sheet', async () => {
  const bytes = twoPages('xlsx');
  const { drawings } = await render('xlsx', { pages: [2, 1] }, bytes);
  expect(drawings?.[0]).toContain('Second');
  expect(drawings?.[1]).toContain('新电子表格');
  expect((await render('xlsx', { sheet: 'New', page: 1 }, bytes)).drawings?.[0]).toContain(
    'Second',
  );
});
