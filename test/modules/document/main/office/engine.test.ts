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
  const { drawings, report } = await render('docx', { pages: [2, 1] }, bytes);
  expect(report.totalPages).toBe(2);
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
  expect(report.totalPages).toBe(1);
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
  { page: 1, pageRange: '1-2' },
  { pages: [1], pageRange: '1-2' },
  { pages: [1, 1] },
  { pages: [] },
  { pages: Array.from({ length: 17 }, (_, i) => i + 1) },
  { pages: [1.2] },
  { maxEdge: 4097 },
  { maxEdge: 255 },
  { media: ['word/media/a.png'], page: 1 },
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
  const { drawings, report } = await render('xlsx', { pages: [2, 1] }, bytes);
  expect(report.totalPages).toBe(2);
  expect(drawings?.[0]).toContain('Second');
  expect(drawings?.[1]).toContain('新电子表格');
  const named = await render('xlsx', { sheet: 'New', page: 1 }, bytes);
  expect(named.report.totalPages).toBe(1);
  expect(named.drawings?.[0]).toContain('Second');
});

it('reads DOCX headers, footers, footnotes, comments and tracked change counts', async () => {
  const parts = unzipSync(fixture('docx'));
  parts['word/header1.xml'] = strToU8(
    '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>TopHeader</w:t></w:r></w:p></w:hdr>',
  );
  parts['word/footer1.xml'] = strToU8(
    '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>BottomFooter</w:t></w:r></w:p></w:ftr>',
  );
  parts['word/footnotes.xml'] = strToU8(
    '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>NoteBody</w:t></w:r></w:p></w:footnote></w:footnotes>',
  );
  parts['word/comments.xml'] = strToU8(
    '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="Alice"><w:p><w:r><w:t>Check this</w:t></w:r></w:p></w:comment></w:comments>',
  );
  parts['[Content_Types].xml'] = strToU8(
    strFromU8(parts['[Content_Types].xml']!).replace(
      '</Types>',
      '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
        '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>' +
        '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>',
    ),
  );
  const relsKey = 'word/_rels/document.xml.rels';
  parts[relsKey] = strToU8(
    strFromU8(parts[relsKey]!).replace(
      '</Relationships>',
      '<Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
        '<Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
        '<Relationship Id="rIdFN1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>' +
        '<Relationship Id="rIdCM1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>',
    ),
  );
  const docKey = 'word/document.xml';
  parts[docKey] = strToU8(
    strFromU8(parts[docKey]!)
      .replace(
        /<w:body>[\s\S]*?<w:sectPr/,
        '<w:body><w:p><w:r><w:t>Keep</w:t></w:r><w:ins w:id="1" w:author="Bob"><w:r><w:t>Added</w:t></w:r></w:ins><w:del w:id="2" w:author="Bob"><w:r><w:delText>Gone</w:delText></w:r></w:del><w:r><w:footnoteReference w:id="1"/></w:r></w:p><w:sectPr',
      )
      .replace(
        /<w:sectPr([^>]*)>/,
        '<w:sectPr$1><w:headerReference w:type="default" r:id="rIdH1"/><w:footerReference w:type="default" r:id="rIdF1"/>',
      ),
  );
  const bytes = zipSync(parts);
  const report = await read('docx', {}, bytes);
  expect(report).toMatchObject({
    paragraphs: 1,
    tables: 0,
    commentCount: 1,
    trackedChanges: { insertions: 1, deletions: 1 },
  });
  const items = report.items as { id: string; text: string; part?: string }[];
  expect(items.some((item) => item.part === 'header' && item.text.includes('TopHeader'))).toBe(
    true,
  );
  expect(items.some((item) => item.part === 'footer' && item.text.includes('BottomFooter'))).toBe(
    true,
  );
  expect(items.some((item) => item.part === 'footnote' && item.text.includes('NoteBody'))).toBe(
    true,
  );
  expect(items.some((item) => item.part === 'comment' && item.text.includes('Check this'))).toBe(
    true,
  );
  expect(items[0]?.text).toBe('KeepAdded1');
  const diag = await runOfficeJob({
    format: 'docx',
    bytes,
    operation: { action: 'check', input: checkSchema.parse({ path: 'doc.docx' }) },
  });
  expect(diag.report).toMatchObject({
    opened: true,
    paragraphs: 1,
    tables: 0,
    commentCount: 1,
    trackedChanges: { insertions: 1, deletions: 1 },
  });
});

it('scans all PPTX slides for out-of-bounds objects when slide is omitted', async () => {
  const bytes = twoPages('pptx');
  const parts = unzipSync(bytes);
  const slide2 = strFromU8(parts['ppt/slides/slide2.xml']!);
  parts['ppt/slides/slide2.xml'] = strToU8(
    slide2.replace(
      '<p:spPr/>',
      '<p:spPr><a:xfrm><a:off x="-500000" y="0"/><a:ext cx="1000000" cy="500000"/></a:xfrm></p:spPr>',
    ),
  );
  const diag = await runOfficeJob({
    format: 'pptx',
    bytes: zipSync(parts),
    operation: { action: 'check', input: checkSchema.parse({ path: 'deck.pptx' }) },
  });
  expect(diag.report).toMatchObject({
    opened: true,
    count: 2,
    totalOutsideSlides: 1,
    slidesWithOutsideObjects: [2],
  });
  const objects = diag.report.objects as { text?: string }[];
  expect(objects.some((item) => item.text?.includes('新演示文稿'))).toBe(true);
});

it('resolves shared formula masters in office_read and scans workbook errors in office_check', async () => {
  const parts = unzipSync(fixture('xlsx'));
  parts['xl/worksheets/sheet1.xml'] = strToU8(
    strFromU8(parts['xl/worksheets/sheet1.xml']!).replace(
      /<sheetData>[\s\S]*?<\/sheetData>/,
      '<sheetData>' +
        '<row r="1"><c r="A1"><v>10</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1*2</f><v>20</v></c></row>' +
        '<row r="2"><c r="A2"><v>0</v></c><c r="B2"><f t="shared" si="0"/><v>0</v></c></row>' +
        '<row r="3"><c r="C3"><f>1/0</f><v>#DIV/0!</v></c></row>' +
        '</sheetData>',
    ),
  );
  const bytes = zipSync(parts);
  const found = await read('xlsx', { query: 'A1*2' }, bytes);
  expect(found.items).toMatchObject([
    { id: 'B1', formula: '=A1*2' },
    { id: 'B2', sharedFormulaMaster: 'B1', sharedFormula: '=A1*2' },
  ]);
  const workbookCheck = await runOfficeJob({
    format: 'xlsx',
    bytes,
    operation: { action: 'check', input: checkSchema.parse({ path: 'book.xlsx' }) },
  });
  expect(workbookCheck.report).toMatchObject({
    opened: true,
    sheetCount: 1,
    totalFormulas: 3,
    totalErrors: 1,
    errorCells: [{ sheet: '工作表', id: 'C3', value: '#DIV/0!' }],
  });
  const sheetCheck = await runOfficeJob({
    format: 'xlsx',
    bytes,
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'book.xlsx', sheet: '工作表' }),
    },
  });
  expect(sheetCheck.report).toMatchObject({
    opened: true,
    sheet: '工作表',
    formulaCount: 3,
    errorCount: 1,
  });
  const rangeCheck = await runOfficeJob({
    format: 'xlsx',
    bytes,
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'book.xlsx', sheet: '工作表', range: 'C3' }),
    },
  });
  expect(rangeCheck.report).toMatchObject({
    opened: true,
    errorCount: 1,
    cells: [{ id: 'C3', formula: true, formulaText: '=1/0', value: '#DIV/0!' }],
  });
});

it('supports extended OOXML formats, allows macros only for macro extensions, and reads non-default main part', async () => {
  const parts = unzipSync(fixture('xlsx'));
  parts['xl/vbaProject.bin'] = strToU8('fake-vba');
  const xlsmBytes = zipSync(parts);
  await expect(
    runOfficeJob({
      format: 'xlsx',
      extension: 'xlsx',
      bytes: xlsmBytes,
      operation: { action: 'check', input: checkSchema.parse({ path: 'book.xlsx' }) },
    }),
  ).rejects.toThrow(/macro/i);
  const macroCheck = await runOfficeJob({
    format: 'xlsx',
    extension: 'xlsm',
    bytes: xlsmBytes,
    operation: { action: 'check', input: checkSchema.parse({ path: 'book.xlsm' }) },
  });
  expect(macroCheck.report).toMatchObject({ opened: true, hasMacros: true });

  const signedParts = unzipSync(fixture('docx'));
  signedParts['_xmlsignatures/sig1.xml'] = strToU8(
    '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/>',
  );
  const signedCheck = await runOfficeJob({
    format: 'docx',
    extension: 'docx',
    bytes: zipSync(signedParts),
    operation: { action: 'check', input: checkSchema.parse({ path: 'signed.docx' }) },
  });
  expect(signedCheck.report).toMatchObject({ opened: true, hasDigitalSignature: true });

  const altDocParts = unzipSync(fixture('docx'));
  altDocParts['word/document2.xml'] = altDocParts['word/document.xml']!;
  delete altDocParts['word/document.xml'];
  altDocParts['_rels/.rels'] = strToU8(
    strFromU8(altDocParts['_rels/.rels']!).replace('word/document.xml', 'word/document2.xml'),
  );
  altDocParts['[Content_Types].xml'] = strToU8(
    strFromU8(altDocParts['[Content_Types].xml']!).replace(
      '/word/document.xml',
      '/word/document2.xml',
    ),
  );
  altDocParts['word/_rels/document2.xml.rels'] = altDocParts['word/_rels/document.xml.rels']!;
  delete altDocParts['word/_rels/document.xml.rels'];
  const altRead = await read('docx', { part: 'package' }, zipSync(altDocParts));
  expect(altRead).toMatchObject({ mainPart: 'word/document2.xml' });
});

it('supports regex, caseSensitive, partPath, part=tables/trackedChanges/metadata, and checkLayout on DOCX', async () => {
  const bytes = wordFile(
    '<w:p><w:r><w:t>Alpha 123</w:t></w:r><w:del w:id="9" w:author="Eva"><w:r><w:delText>OldWord</w:delText></w:r></w:del></w:p>' +
      '<w:tbl><w:tblGrid><w:gridCol w:w="2100"/><w:gridCol w:w="2100"/></w:tblGrid>' +
      '<w:tr><w:tc><w:p><w:r><w:t>ColA</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ColB</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>Val1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Val2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
  );
  const regexHit = await read(
    'docx',
    { query: 'Alpha\\s+\\d+', regex: true, caseSensitive: true },
    bytes,
  );
  expect(regexHit.items).toHaveLength(1);
  const regexMiss = await read(
    'docx',
    { query: 'alpha\\s+\\d+', regex: true, caseSensitive: true },
    bytes,
  );
  expect(regexMiss.items).toHaveLength(0);

  const tables = await read('docx', { part: 'tables' }, bytes);
  expect(tables.items).toMatchObject([
    {
      id: 'table.1',
      rows: 2,
      cols: 2,
      data: [
        ['ColA', 'ColB'],
        ['Val1', 'Val2'],
      ],
    },
  ]);
  const tracked = await read('docx', { part: 'trackedChanges' }, bytes);
  expect(tracked.items).toMatchObject([{ kind: 'del', author: 'Eva', text: 'OldWord' }]);

  const xmlPart = await read('docx', { partPath: 'word/document.xml', query: 'ColA' }, bytes);
  expect(xmlPart.total).toBeGreaterThan(0);

  const layoutCheck = await runOfficeJob({
    format: 'docx',
    bytes,
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'doc.docx', checkLayout: true }),
    },
  });
  expect(layoutCheck.report).toMatchObject({
    opened: true,
    layoutVerified: true,
    totalPages: 1,
    tableSummaries: [{ table: 1, rows: 2, cols: 2, hasMergedCells: false }],
  });
});

it('detects PPTX overlaps, small fonts, placeholders, chart issues, and renders speaker notes pages', async () => {
  const parts = unzipSync(fixture('pptx'));
  const slide1 = strFromU8(parts['ppt/slides/slide1.xml']!);
  parts['ppt/slides/slide1.xml'] = strToU8(
    slide1.replace(
      '</p:spTree>',
      '<p:sp><p:nvSpPr><p:cNvPr id="90" name="A"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
        '<p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="2743200" cy="914400"/></a:xfrm></p:spPr>' +
        '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="800"/><a:t>TODO lorem text</a:t></a:r></a:p></p:txBody></p:sp>' +
        '<p:sp><p:nvSpPr><p:cNvPr id="91" name="B"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
        '<p:spPr><a:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="2743200" cy="914400"/></a:xfrm></p:spPr>' +
        '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1400"/><a:t>Overlap</a:t></a:r></a:p></p:txBody></p:sp>' +
        '</p:spTree>',
    ),
  );
  parts['ppt/charts/chart1.xml'] = strToU8(
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
      '<c:chart><c:plotArea><c:barChart><c:grouping val="stacked"/><c:dLbls><c:dLblPos val="outEnd"/></c:dLbls><c:axId val="1"/><c:axId val="2"/></c:barChart>' +
      '<c:catAx><c:axId val="1"/></c:catAx><c:valAx><c:axId val="2"/></c:valAx></c:plotArea></c:chart></c:chartSpace>',
  );
  const bytes = zipSync(parts);
  const diag = await runOfficeJob({
    format: 'pptx',
    bytes,
    operation: { action: 'check', input: checkSchema.parse({ path: 'deck.pptx', minFontPt: 10 }) },
  });
  expect(diag.report.overlapCount as number).toBeGreaterThan(0);
  expect(diag.report.smallFontCount as number).toBeGreaterThan(0);
  expect((diag.report.placeholderLeftovers as unknown[]).length).toBeGreaterThan(0);
  expect((diag.report.chartIssues as string[]).some((msg) => msg.includes('outEnd'))).toBe(true);

  const renderedWithNotes = await render('pptx', { page: 1, includeNotes: true }, bytes);
  expect(renderedWithNotes.drawings).toHaveLength(2);
  expect(renderedWithNotes.report.labels).toEqual(['Slide 1', 'Slide 1 (Notes)']);
});

it('scans more than 200 hash-containing cells for XLSX errors and supports A:D, rows layout, and formatted values', async () => {
  const parts = unzipSync(fixture('xlsx'));
  const rows: string[] = [];
  for (let r = 1; r <= 210; r++) {
    rows.push(
      '<row r="' +
        r +
        '"><c r="A' +
        r +
        '" t="inlineStr"><is><t>item #' +
        r +
        '</t></is></c></row>',
    );
  }
  rows.push('<row r="211"><c r="A211" t="e"><f>1/0</f><v>#DIV/0!</v></c></row>');
  rows.push('<row r="212"><c r="B212"><v>42</v></c></row>');
  parts['xl/worksheets/sheet1.xml'] = strToU8(
    strFromU8(parts['xl/worksheets/sheet1.xml']!).replace(
      /<sheetData>[\s\S]*?<\/sheetData>/,
      '<sheetData>' + rows.join('') + '</sheetData>',
    ),
  );
  const bytes = zipSync(parts);
  const checkRes = await runOfficeJob({
    format: 'xlsx',
    bytes,
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'many.xlsx', sheet: '工作表' }),
    },
  });
  expect(checkRes.report).toMatchObject({
    errorCount: 1,
    errorCells: [{ id: 'A211', value: '#DIV/0!' }],
  });
  const colRange = await read('xlsx', { sheet: '工作表', range: 'B:B', layout: 'rows' }, bytes);
  expect(colRange.items).toMatchObject([{ row: 212, cells: { B: '42' } }]);

  const rangeCheck = await runOfficeJob({
    format: 'xlsx',
    bytes,
    operation: {
      action: 'check',
      input: checkSchema.parse({ path: 'many.xlsx', sheet: '工作表', range: 'B210:B212' }),
    },
  });
  expect(rangeCheck.report).toMatchObject({ stats: { numericCount: 1, sum: 42 } });
});

it('extracts embedded media for office_render(media) and exports Markdown for DOCX/PPTX/XLSX', async () => {
  const parts = unzipSync(fixture('docx'));
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  parts['word/media/pixel.png'] = tinyPng;
  const docxBytes = zipSync(parts);
  const mediaRes = await render('docx', { media: ['word/media/pixel.png'] }, docxBytes);
  expect(mediaRes.media).toHaveLength(1);
  expect(mediaRes.media?.[0]).toMatchObject({ path: 'word/media/pixel.png', mime: 'image/png' });

  const docxMd = await runOfficeJob({
    format: 'docx',
    bytes: docxBytes,
    operation: {
      action: 'exportMarkdown',
      input: { includeHidden: true, includeTrackedChanges: false, includeImages: true },
    },
  });
  expect(docxMd.markdown).toContain('新文档');

  const pptxMd = await runOfficeJob({
    format: 'pptx',
    bytes: fixture('pptx'),
    operation: {
      action: 'exportMarkdown',
      input: { includeHidden: true, includeTrackedChanges: false, includeImages: true },
    },
  });
  expect(pptxMd.markdown).toContain('## Slide 1');
  expect(pptxMd.markdown).toContain('新演示文稿');

  const xlsxMd = await runOfficeJob({
    format: 'xlsx',
    bytes: fixture('xlsx'),
    operation: {
      action: 'exportMarkdown',
      input: { includeHidden: true, includeTrackedChanges: false, includeImages: true },
    },
  });
  expect(xlsxMd.markdown).toContain('## 工作表');
  expect(xlsxMd.markdown).toContain('新电子表格');
});

it('validates normalized and point-based region crop coordinates and cross-format guards', async () => {
  expect(
    renderSchema.parse({ path: 'file.pdf', region: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } })
      .region,
  ).toEqual({ x: 0.1, y: 0.2, width: 0.5, height: 0.4, units: 'normalized' });
  expect(
    renderSchema.safeParse({ path: 'file.pdf', region: { x: 0.8, y: 0, width: 0.5, height: 0.5 } })
      .success,
  ).toBe(false);
  expect(
    renderSchema.safeParse({
      path: 'file.pdf',
      region: { x: 100, y: 120, width: 200, height: 150 },
    }).success,
  ).toBe(false);
  expect(
    renderSchema.safeParse({
      path: 'file.pdf',
      region: { x: 100, y: 120, width: 200, height: 150, units: 'points' },
    }).success,
  ).toBe(true);

  await expect(read('docx', { pages: [1] })).rejects.toThrow(/PDF/i);
  await expect(read('docx', { slides: [1] })).rejects.toThrow(/PPTX/i);
  await expect(read('docx', { sheets: ['Sheet1'] })).rejects.toThrow(/XLSX/i);
  await expect(read('pptx', { table: 1 })).rejects.toThrow(/DOCX/i);
  await expect(read('pptx', { includeDeleted: true })).rejects.toThrow(/DOCX/i);
  await expect(
    runOfficeJob({
      format: 'xlsx',
      bytes: fixture('xlsx'),
      operation: {
        action: 'check',
        input: checkSchema.parse({ path: 'a.xlsx', checkLayout: true }),
      },
    }),
  ).rejects.toThrow(/DOCX/i);
  await expect(
    runOfficeJob({
      format: 'docx',
      bytes: fixture('docx'),
      operation: {
        action: 'check',
        input: checkSchema.parse({ path: 'a.docx', slideRange: '1-2' }),
      },
    }),
  ).rejects.toThrow(/PPTX/i);
  await expect(
    runOfficeJob({
      format: 'pptx',
      bytes: fixture('pptx'),
      operation: { action: 'check', input: checkSchema.parse({ path: 'a.pptx', sheets: ['S1'] }) },
    }),
  ).rejects.toThrow(/XLSX/i);
});
