// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { appendSection } from '../../../../../src/modules/document/view/office/append';
import { it, expect } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  buildPackage,
  openPackage,
  lookup,
  orderKey,
} from '../../../../../src/modules/document/view/office/package';
import {
  fieldKey,
  parse,
  word,
  all,
  type Changes,
} from '../../../../../src/modules/document/view/office/xml';
import { address, column } from '../../../../../src/modules/document/view/office/cells';

function template(format: 'docx' | 'pptx' | 'xlsx') {
  const raw = readFileSync(
    'src/modules/document/main/templates/welcome-' + format + '.base64',
    'utf8',
  );
  return openPackage(new Uint8Array(Buffer.from(raw, 'base64')), format);
}
it.each(['xlsx', 'pptx'] as const)(
  'appends editable %s parts with independent relationships',
  (format) => {
    const file = template(format);
    const original = file.sections[0]!;
    const result = appendSection(file, original.path);
    const added = result.sections.at(-1)!;
    const key = fieldKey(added.path, format === 'pptx' ? 0 : 'C4');
    const changes: Changes = new Map([[key, { text: 'New content' }]]);
    if (format === 'pptx')
      changes.set(orderKey, {
        text: result.sections
          .map((s) => s.path)
          .reverse()
          .join('\n'),
      });
    const reopened = openPackage(buildPackage(result, changes), format);
    expect(reopened.sections).toHaveLength(file.sections.length + 1);
    expect(lookup(reopened, key)?.text).toBe('New content');
    expect(reopened.parts[original.path]).toEqual(file.parts[original.path]);
    if (format === 'pptx') expect(reopened.sections[0]?.path).toBe(added.path);
  },
);
it.each(['docx', 'pptx'] as const)(
  'round trips %s rich text, inserted paragraphs and new blocks without touching assets',
  (format) => {
    const base = template(format);
    const section = base.sections[0]!;
    const key = Array.from(section.fields.keys()).find(
      (k) => !section.fields.get(k)?.locked && !k.endsWith('#new'),
    )!;
    const patch: Changes = new Map([
      [
        key,
        { ...lookup(base, key), text: '标题 <&>\nLine two', bold: true, size: 24, align: 'center' },
      ],
      [fieldKey(section.path, 'new'), { text: 'Append' }],
    ]);
    const result = openPackage(buildPackage(base, patch), format);
    expect(lookup(result, key)).toMatchObject({
      text: '标题 <&>',
      bold: true,
      size: 24,
      align: 'center',
    });
    const text = Array.from(result.sections[0]!.fields.values()).map((f) => f.text);
    expect(text).toContain('Line two');
    expect(text).toContain('Append');
    for (const path of Object.keys(base.parts))
      if (path !== section.path) expect(result.parts[path]).toEqual(base.parts[path]);
  },
);
it('retains run formatting outside the modified range and protects complex fields', () => {
  const doc =
    '<w:document xmlns:w="' +
    word +
    '"><w:body><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t> world</w:t></w:r></w:p><w:p><w:r><w:fldChar/></w:r></w:p></w:body></w:document>';
  const file = openPackage(
    zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8(doc) }),
    'docx',
  );
  const changed = openPackage(
    buildPackage(file, new Map([['word/document.xml#0', { text: 'Hi world' }]])),
    'docx',
  );
  const xml = parse(changed.parts, 'word/document.xml');
  expect(all(xml, word, 't').map((t) => t.textContent)).toEqual(['Hi', ' world']);
  expect(all(xml, word, 'b')).toHaveLength(1);
  expect(() => buildPackage(file, new Map([['word/document.xml#1', { text: 'bad' }]]))).toThrow();
});
it('uses presentation relationships and slide order', () => {
  const base = template('pptx');
  const first = base.sections[0]!;
  const path = 'ppt/slides/slide999.xml';
  base.parts[path] = base.parts[first.path]!;
  const relPath = 'ppt/_rels/presentation.xml.rels';
  const rel = parse(base.parts, relPath);
  const node = rel.documentElement.firstElementChild!.cloneNode() as Element;
  node.setAttribute('Id', 'new');
  node.setAttribute('Target', 'slides/slide999.xml');
  rel.documentElement.append(node);
  base.parts[relPath] = strToU8(new XMLSerializer().serializeToString(rel));
  const deck = parse(base.parts, 'ppt/presentation.xml');
  const slide = deck.getElementsByTagNameNS('*', 'sldId')[0]!;
  const other = slide.cloneNode() as Element;
  other.setAttributeNS(
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'r:id',
    'new',
  );
  slide.parentElement!.append(other);
  base.parts['ppt/presentation.xml'] = strToU8(new XMLSerializer().serializeToString(deck));
  const file = openPackage(zipSync(base.parts), 'pptx');
  const paths = file.sections.map((s) => s.path).reverse();
  const changed = openPackage(
    buildPackage(file, new Map([[orderKey, { text: paths.join('\n') }]])),
    'pptx',
  );
  expect(changed.sections.map((s) => s.path)).toEqual(paths);
});
it('expands the sheet, preserves style parts and stores numbers, strings, booleans and formulas', () => {
  const file = template('xlsx');
  const path = file.sections[0]!.path;
  const patch: Changes = new Map(
    ['001', '3.5', 'TRUE', '=B101*2', ' 中文 & '].map((text, i) => [
      fieldKey(path, column(i + 1) + '101'),
      { text },
    ]),
  );
  const changed = openPackage(buildPackage(file, patch), 'xlsx');
  for (const [key, value] of patch) expect(lookup(changed, key)?.text).toBe(value.text);
  expect(changed.parts['xl/styles.xml']).toEqual(file.parts['xl/styles.xml']);
  expect(column(16384)).toBe('XFD');
  expect(address('XFD1048576')).toEqual({ col: 16384, row: 1048576 });
  expect(address('XFE1')).toBeUndefined();
  expect(address('A0')).toBeUndefined();
});
