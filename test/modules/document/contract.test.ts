import { expect, it } from 'vitest';
import { documentContract } from '../../../src/modules/document/contract';

const input = documentContract.procedures.exportOfficePdf.input;

it('contract 只接受工作区条目的资源引用', () => {
  expect(input.safeParse({ type: 'workspace', id: crypto.randomUUID() }).success).toBe(true);
  expect(input.safeParse({ type: 'workspace', id: '/home/me/slides.pptx' }).success).toBe(true);
  expect(input.safeParse({ type: 'source', id: 'file:1' }).success).toBe(false);
  expect(input.safeParse({ type: 'workspace', id: 'relative.pptx' }).success).toBe(false);
  expect(input.safeParse({}).success).toBe(false);
  expect(input.safeParse({ type: 'workspace', id: crypto.randomUUID(), extra: true }).success).toBe(
    false,
  );
});

it('restricts shared Office snapshots to plain Office filenames and bounded file bytes', () => {
  const input = documentContract.procedures.shareOffice.input;
  const source = { name: 'report.docx', bytes: new Uint8Array([80, 75]) };
  expect(input.safeParse({ action: 'drag', source }).success).toBe(true);
  expect(input.safeParse({ action: 'copy', source: { id: crypto.randomUUID() } }).success).toBe(
    true,
  );
  for (const name of ['../report.docx', 'D:\\report.docx', 'note.exe', 'file.docx:other.docx'])
    expect(input.safeParse({ action: 'copy', source: { ...source, name } }).success).toBe(false);
  expect(
    input.safeParse({ action: 'drag', source: { ...source, bytes: new Uint8Array() } }).success,
  ).toBe(false);
});
