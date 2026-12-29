import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentClient, fromPortable, pageToSvg } from '@p10node/office-engine/core';
import { requestedPages, type Format, type RenderInput, type OfficeResult } from './schema';
import { check } from './package';

async function configureFonts(client: DocumentClient) {
  const paths =
    process.platform === 'win32'
      ? ['msyh.ttc', 'simsun.ttc'].map((name) =>
          join(process.env.SystemRoot ?? 'C:\\Windows', 'Fonts', name),
        )
      : process.platform === 'darwin'
        ? ['/System/Library/Fonts/PingFang.ttc', '/System/Library/Fonts/STHeiti Medium.ttc']
        : [
            '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
            '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
          ];
  for (const path of paths) {
    try {
      const file = statSync(path, { throwIfNoEntry: false });
      if (!file?.isFile() || file.size > 100 * 1024 * 1024) continue;
      const src = readFileSync(path);
      await client.call(
        'fonts.set',
        ['sans-serif', 'serif'].map((family) => ({
          family,
          src,
          unicodeRange: 'U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF',
        })),
      );
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

export async function drawPages(
  bytes: Uint8Array,
  format: Format,
  input: RenderInput,
): Promise<OfficeResult> {
  check(!input.sheet || format === 'xlsx', 'sheet requires an XLSX file.');
  const pages = requestedPages(input);
  const client = await DocumentClient.open(new Uint8Array(bytes), { worker: false });
  try {
    check(client.kind === format, 'Editor format mismatch.');
    const warnings: string[] = [];
    client.on('warning', (warning) => {
      if (warnings.length < 10) warnings.push(warning.text.slice(0, 400));
    });
    const hasCjkFont = await configureFonts(client);
    const sheet = input.sheet
      ? client.info.xlsx?.sheets.find((item) => item.name === input.sheet)
      : undefined;
    check(
      !input.sheet || sheet,
      'Worksheet not found. Use office_read with outline=true to list worksheets.',
    );
    const totalPages = client.info.pptx?.count;
    const sorted = pages.slice().sort((a, b) => a - b);
    const last = sorted.at(-1)!;
    if (totalPages !== undefined)
      check(
        last <= totalPages,
        'Slide ' + last + ' is outside this presentation (' + totalPages + ' slides).',
      );
    const indices = sorted.map((page) => page - 1);
    const options =
      format === 'pptx'
        ? { slides: indices, hidden: true }
        : { pages: indices, ...(sheet && { sheets: [sheet.index], hidden: true }) };
    const batch = await fromPortable(await client.call('pages', options));
    check(batch.length === pages.length, 'The editor did not return every requested page.');
    let bytesRendered = 0;
    const drawings = pages.map((page) => {
      const svg = pageToSvg(batch[sorted.indexOf(page)]!);
      bytesRendered += Buffer.byteLength(svg);
      check(
        bytesRendered <= 32 * 1024 * 1024,
        'Selected pages are too complex. Request fewer pages.',
      );
      return svg;
    });
    if (!hasCjkFont && drawings.some((svg) => /[\u3000-\u9fff]/u.test(svg)))
      warnings.push('No local CJK metrics available. Check text spacing in the editor.');
    const scope =
      format === 'pptx'
        ? 'Slide numbers include hidden slides.'
        : format === 'xlsx'
          ? sheet
            ? 'Printed pages of the named sheet.'
            : 'Printed pages across visible worksheets.'
          : 'Word print layout. Pagination depends on available fonts.';
    return { drawings, report: { scope, totalPages, sheet: sheet?.name, warnings } };
  } finally {
    client.destroy();
  }
}
