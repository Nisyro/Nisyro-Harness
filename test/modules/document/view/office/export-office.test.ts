import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { documentClient } from '../../../../../src/modules/document/view/client';
import { exportOffice } from '../../../../../src/modules/document/view/office/export-office';

vi.mock('../../../../../src/modules/document/view/client', () => ({
  documentClient: { exportDocument: vi.fn() },
}));

it('exports every page of a multi-page Word document in order', async () => {
  const source = readFileSync('src/modules/document/main/templates/welcome-docx.base64', 'utf8');
  const files = unzipSync(Buffer.from(source, 'base64'));
  const path = 'word/document.xml';
  const breaks = [1, 2, 3]
    .map((i) => `<w:p><w:r><w:t>Sheet ${i}</w:t><w:br w:type="page"/></w:r></w:p>`)
    .join('');
  files[path] = strToU8(strFromU8(files[path]!).replace('<w:body>', '<w:body>' + breaks));
  await exportOffice('book.docx', zipSync(files), 'pdf');
  const result = vi.mocked(documentClient.exportDocument).mock.calls[0]![0];
  if (result.format !== 'pdf') throw new Error('Expected a PDF');
  const pages = Array.from(result.html.matchAll(/charset=utf-8,([^"]+)"/g), (m) =>
    decodeURIComponent(m[1]!),
  );
  expect(pages).toHaveLength(4);
  for (const i of [1, 2, 3]) expect(pages[i - 1]).toContain(`Sheet ${i}`);
});
