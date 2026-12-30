import { mkdtempSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import docx from '../../../../src/modules/document/main/templates/welcome-docx.base64?raw';
import pptx from '../../../../src/modules/document/main/templates/welcome-pptx.base64?raw';
import xlsx from '../../../../src/modules/document/main/templates/welcome-xlsx.base64?raw';

vi.mock('../../../../src/modules/document/main/office/client', () => ({
  processOffice: vi.fn(
    async (job: import('../../../../src/modules/document/main/office/schema').OfficeJob) => {
      const { runOfficeJob } = await import('../../../../src/modules/document/main/office/engine');
      return runOfficeJob(job);
    },
  ),
}));
vi.mock('../../../../src/modules/document/main/office/raster', () => ({
  extractPdfDocument: vi.fn(async () => ({
    markdown: '# Sample PDF\n\n## Page 1\n\n![Page 1](images/page-1.png)\n',
    pages: 1,
    scannedPages: [1],
    images: [{ page: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
    warnings: [],
  })),
}));

import { parseDocumentLocally } from '../../../../src/modules/document/main/local-parse';
import { processOffice } from '../../../../src/modules/document/main/office/client';
import { extractPdfDocument } from '../../../../src/modules/document/main/office/raster';

const root = mkdtempSync(join(tmpdir(), 'nisyro-local-parse-'));
beforeEach(() => {
  vi.mocked(processOffice).mockClear();
  vi.mocked(extractPdfDocument).mockClear();
});
afterAll(() => rm(root, { recursive: true, force: true }));

it('parses extensionless DOCX, PPTX, and XLSX locally without external API', async () => {
  for (const [label, b64, expected] of [
    ['docx', docx, '新文档'],
    ['pptx', pptx, '新演示文稿'],
    ['xlsx', xlsx, '新电子表格'],
  ] as const) {
    const input = join(root, label + '-input');
    const output = join(root, label + '-out');
    await writeFile(input, Buffer.from(b64, 'base64'));
    const result = await parseDocumentLocally(input, output);
    expect(result.engine).toBe('local');
    expect(result.format).toBe(label);
    expect(await readFile(result.content, 'utf8')).toContain(expected);
  }
});

it('extracts embedded images from DOCX into images/ directory', async () => {
  const parts = unzipSync(Buffer.from(docx, 'base64'));
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  parts['word/media/image1.png'] = tinyPng;
  parts['word/_rels/document.xml.rels'] = strToU8(
    new TextDecoder()
      .decode(parts['word/_rels/document.xml.rels']!)
      .replace(
        '</Relationships>',
        '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>',
      ),
  );
  parts['word/document.xml'] = strToU8(
    new TextDecoder()
      .decode(parts['word/document.xml']!)
      .replace(
        '</w:body>',
        '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="914400" cy="914400"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="dot"/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdImg1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body>',
      ),
  );
  const input = join(root, 'with-img.docx');
  const output = join(root, 'with-img-out');
  await writeFile(input, zipSync(parts));
  const result = await parseDocumentLocally(input, output);
  expect(result.images).toHaveLength(1);
  expect(await readFile(result.content, 'utf8')).toContain('images/image1.png');
  expect((await readFile(result.images[0]!)).equals(tinyPng)).toBe(true);
});

it('parses PDF locally and writes rendered scanned page images', async () => {
  const input = join(root, 'scan.pdf');
  const output = join(root, 'scan-out');
  await writeFile(input, '%PDF-1.7\n');
  const result = await parseDocumentLocally(input, output);
  expect(result.engine).toBe('local');
  expect(result.format).toBe('pdf');
  expect(result.scannedPages).toEqual([1]);
  expect(result.images).toHaveLength(1);
  expect(await readFile(result.content, 'utf8')).toContain('Sample PDF');
});

it('saves JPEG rendered PDF pages with .jpg extension and forwards render options', async () => {
  vi.mocked(extractPdfDocument).mockResolvedValueOnce({
    markdown: '# JPEG PDF\n\n## Page 1\n\n![Page 1](images/page-1.jpg)\n',
    pages: 1,
    scannedPages: [],
    images: [{ page: 1, dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' }],
    warnings: [],
  });
  const input = join(root, 'photo.pdf');
  const output = join(root, 'photo-out');
  await writeFile(input, '%PDF-1.7\n');
  const result = await parseDocumentLocally(input, output, {
    renderAllPages: true,
    imageMaxEdge: 2048,
  });
  expect(extractPdfDocument).toHaveBeenCalledWith(
    expect.objectContaining({ renderAllPages: true, maxEdge: 2048 }),
    undefined,
  );
  expect(result.images).toHaveLength(1);
  expect(result.images[0]).toMatch(/page-1\.jpg$/);
  expect(await readFile(result.content, 'utf8')).toContain('images/page-1.jpg');
});

it('rejects legacy binary OLE2 Office files with an actionable conversion message', async () => {
  const input = join(root, 'legacy.doc');
  const output = join(root, 'legacy-out');
  await writeFile(input, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]));
  await expect(parseDocumentLocally(input, output)).rejects.toThrow(
    'Legacy binary Office files (.doc, .ppt, .xls)',
  );
});

it('evaluates uncached XLSX formulas in local Markdown export', async () => {
  const parts = unzipSync(Buffer.from(xlsx, 'base64'));
  const sheetKey = Object.keys(parts).find((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name));
  if (!sheetKey) throw new Error('Worksheet XML missing from template');
  const xml = new TextDecoder().decode(parts[sheetKey]!);
  parts[sheetKey] = strToU8(
    xml.replace(
      /<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/,
      '<sheetData><row r="1"><c r="A1"><f>1+2</f></c></row></sheetData>',
    ),
  );
  const input = join(root, 'uncached.xlsx');
  const output = join(root, 'uncached-out');
  await writeFile(input, zipSync(parts));
  const result = await parseDocumentLocally(input, output);
  const markdown = await readFile(result.content, 'utf8');
  expect(markdown).toContain('| 3 |');
});
