// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { openPackage } from '../../../../../src/modules/document/view/office/package';
import {
  presentation,
  rel,
  sheet,
  word,
} from '../../../../../src/modules/document/view/office/xml';

function template(name: string) {
  const raw = readFileSync(`src/modules/document/main/templates/${name}.base64`, 'utf8');
  return new Uint8Array(Buffer.from(raw, 'base64'));
}

function docx(body: string, extra: Record<string, Uint8Array> = {}) {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${word}"><w:body>${body}</w:body></w:document>`,
    ),
    ...extra,
  });
}

describe('openPackage', () => {
  it.each([
    ['welcome-docx', 'docx'],
    ['welcome-xlsx', 'xlsx'],
    ['welcome-pptx', 'pptx'],
  ] as const)('accepts valid %s template', (name, format) => {
    const pkg = openPackage(template(name), format);
    expect(pkg.format).toBe(format);
    expect(pkg.parts['[Content_Types].xml']).toBeDefined();
  });

  it('rejects missing content types, signatures, traversal and doctypes', () => {
    expect(() =>
      openPackage(zipSync({ 'word/document.xml': strToU8('<w:document/>') }), 'docx'),
    ).toThrow();
    expect(() =>
      openPackage(docx('', { '_xmlsignatures/sig.xml': strToU8('<sig/>') }), 'docx'),
    ).toThrow();
    expect(() => openPackage(docx('', { '../escape.xml': strToU8('<x/>') }), 'docx')).toThrow();
    expect(() =>
      openPackage(
        zipSync({
          '[Content_Types].xml': strToU8('<Types/>'),
          'word/document.xml': strToU8(
            `<!DOCTYPE x><w:document xmlns:w="${word}"><w:body/></w:document>`,
          ),
        }),
        'docx',
      ),
    ).toThrow();
  });

  it('rejects protected or tracked-revision docx files', () => {
    expect(() =>
      openPackage(
        docx('', {
          'word/settings.xml': strToU8(
            `<w:settings xmlns:w="${word}"><w:documentProtection w:enforcement="1"/></w:settings>`,
          ),
        }),
        'docx',
      ),
    ).toThrow();
    expect(() =>
      openPackage(
        docx('', {
          'word/settings.xml': strToU8(
            `<w:settings xmlns:w="${word}"><w:trackRevisions/></w:settings>`,
          ),
        }),
        'docx',
      ),
    ).toThrow();
    expect(() =>
      openPackage(
        docx('', {
          'word/settings.xml': strToU8(
            `<w:settings xmlns:w="${word}"><w:documentProtection w:enforcement="0"/></w:settings>`,
          ),
        }),
        'docx',
      ),
    ).not.toThrow();
  });

  it('rejects protected workbooks and hidden-only workbooks', () => {
    const rels = `<Relationships xmlns="${rel}"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`;
    expect(() =>
      openPackage(
        zipSync({
          '[Content_Types].xml': strToU8('<Types/>'),
          'xl/workbook.xml': strToU8(
            `<workbook xmlns="${sheet}" xmlns:r="${rel}"><workbookProtection lockStructure="1"/><sheets><sheet name="S1" r:id="rId1"/></sheets></workbook>`,
          ),
          'xl/_rels/workbook.xml.rels': strToU8(rels),
          'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${sheet}"/>`),
        }),
        'xlsx',
      ),
    ).toThrow();
    expect(() =>
      openPackage(
        zipSync({
          '[Content_Types].xml': strToU8('<Types/>'),
          'xl/workbook.xml': strToU8(
            `<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="S1" state="hidden" r:id="rId1"/></sheets></workbook>`,
          ),
          'xl/_rels/workbook.xml.rels': strToU8(rels),
          'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${sheet}"/>`),
        }),
        'xlsx',
      ),
    ).toThrow();
  });

  it('rejects presentations without slides', () => {
    expect(() =>
      openPackage(
        zipSync({
          '[Content_Types].xml': strToU8('<Types/>'),
          'ppt/presentation.xml': strToU8(
            `<p:presentation xmlns:p="${presentation}"><p:sldIdLst/></p:presentation>`,
          ),
          'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships xmlns="${rel}"/>`),
        }),
        'pptx',
      ),
    ).toThrow();
  });
});
