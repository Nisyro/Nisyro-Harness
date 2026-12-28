// @vitest-environment jsdom
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { reconcile } from '../../../../../src/modules/document/view/office/reconcile';
import { word } from '../../../../../src/modules/document/view/office/xml';

function docx(paragraphs: string[], extra: Record<string, Uint8Array> = {}) {
  const body = paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${word}"><w:body>${body}</w:body></w:document>`,
    ),
    ...extra,
  });
}

describe('reconcile', () => {
  it('merges independent XML edits in the same part', () => {
    const base = docx(['A', 'B']);
    const mine = docx(['mine', 'B']);
    const disk = docx(['A', 'disk']);
    const merged = reconcile('docx', base, mine, disk);
    expect(merged).toBeDefined();
    const xml = strFromU8(unzipSync(merged!)['word/document.xml']!);
    expect(xml).toContain('<w:t>mine</w:t>');
    expect(xml).toContain('<w:t>disk</w:t>');
  });

  it('returns undefined on conflicting edits to the same element', () => {
    const base = docx(['A', 'B']);
    const mine = docx(['mine', 'B']);
    const disk = docx(['disk', 'B']);
    expect(reconcile('docx', base, mine, disk)).toBeUndefined();
  });

  it('returns undefined when paragraph counts diverge', () => {
    const base = docx(['A', 'B']);
    const mine = docx(['mine', 'B']);
    const disk = docx(['inserted', 'A', 'B']);
    expect(reconcile('docx', base, mine, disk)).toBeUndefined();
  });

  it('propagates one-sided part additions and deletions', () => {
    const base = docx(['A'], { 'word/old.xml': strToU8('<old/>') });
    const mine = docx(['mine'], { 'word/old.xml': strToU8('<old/>') });
    const disk = docx(['A'], { 'word/added.xml': strToU8('<added/>') });
    const merged = reconcile('docx', base, mine, disk);
    expect(merged).toBeDefined();
    const parts = unzipSync(merged!);
    expect(strFromU8(parts['word/document.xml']!)).toContain('<w:t>mine</w:t>');
    expect(parts['word/added.xml']).toBeDefined();
    expect(parts['word/old.xml']).toBeUndefined();
  });

  it('returns undefined when both sides modify the same binary part', () => {
    const base = docx(['A'], { 'word/media/img.bin': new Uint8Array([1, 2, 3]) });
    const mine = docx(['A'], { 'word/media/img.bin': new Uint8Array([4, 2, 3]) });
    const disk = docx(['A'], { 'word/media/img.bin': new Uint8Array([5, 2, 3]) });
    expect(reconcile('docx', base, mine, disk)).toBeUndefined();
  });
});
