import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { BufferSource, OpcPackage, ZipArchive } from '@p10node/office-engine/core';
import { processOffice } from './office/client';
import { exportMarkdownSchema, fileLimit, resolveOfficeFormat, type Format } from './office/schema';

export interface LocalParseOptions {
  pageRange?: string;
  password?: string;
  renderScannedPages?: boolean;
  maxRenderedPages?: number;
  includeTrackedChanges?: boolean;
  includeImages?: boolean;
}

export interface LocalParseResult {
  content: string;
  characters: number;
  images: string[];
  engine: 'local';
  format: Format | 'pdf';
  pages?: number;
  scannedPages?: number[];
  warnings?: string[];
}

async function detectFormat(
  inputPath: string,
  bytes: Uint8Array,
): Promise<{ format: Format | 'pdf'; extension: string }> {
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { format: 'pdf', extension: 'pdf' };
  }
  const fromExt = resolveOfficeFormat(extname(inputPath).slice(1));
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = await ZipArchive.open(new BufferSource(bytes));
    const pkg = new OpcPackage(zip);
    const { kind } = await pkg.mainPart();
    const hasMacros = zip.list().some((entry) => /(^|\/)vbaProject\.bin$/i.test(entry.name));
    const extension =
      fromExt && fromExt.format === kind
        ? fromExt.extension
        : hasMacros
          ? kind === 'docx'
            ? 'docm'
            : kind === 'pptx'
              ? 'pptm'
              : 'xlsm'
          : kind;
    return { format: kind, extension };
  }
  if (fromExt?.format === 'pdf') return { format: 'pdf', extension: 'pdf' };
  throw new Error('Expected a PDF, Word, PowerPoint, or Excel file.');
}

function decodeImageDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:image\/(?:png|jpeg);base64,(.*)$/s.exec(dataUrl);
  return match ? Buffer.from(match[1]!, 'base64') : null;
}

export async function parseDocumentLocally(
  inputPath: string,
  outputDir: string,
  options: LocalParseOptions = {},
  signal?: AbortSignal,
): Promise<LocalParseResult> {
  signal?.throwIfAborted();
  await using file = await open(inputPath, 'r');
  const info = await file.stat();
  if (info.size > fileLimit) throw new Error('Local document parser accepts files up to 512 MiB.');
  const bytes = new Uint8Array(await file.readFile({ signal }));
  signal?.throwIfAborted();
  const { format, extension } = await detectFormat(inputPath, bytes);
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(join(outputDir, 'images'), { recursive: true });

  if (format === 'pdf') {
    const { extractPdfDocument } = await import('./office/raster');
    const extracted = await extractPdfDocument(
      {
        pdf: bytes,
        pageRange: options.pageRange,
        password: options.password,
        renderScannedPages: options.renderScannedPages ?? true,
        maxRenderedPages: options.maxRenderedPages ?? 20,
      },
      signal,
    );
    signal?.throwIfAborted();
    const images: string[] = [];
    for (const img of extracted.images) {
      const buffer = decodeImageDataUrl(img.dataUrl);
      if (!buffer) continue;
      const imagePath = join(outputDir, 'images', 'page-' + img.page + '.png');
      await writeFile(imagePath, buffer);
      images.push(imagePath);
    }
    const content = join(outputDir, 'content.md');
    await writeFile(content, extracted.markdown, 'utf8');
    return {
      content,
      characters: extracted.markdown.length,
      images,
      engine: 'local',
      format: 'pdf',
      pages: extracted.pages,
      scannedPages: extracted.scannedPages,
      ...(extracted.warnings.length && { warnings: extracted.warnings }),
    };
  }

  const parsedInput = exportMarkdownSchema.parse({
    ...(options.pageRange && { pageRange: options.pageRange }),
    includeHidden: true,
    includeTrackedChanges: options.includeTrackedChanges ?? false,
    includeImages: options.includeImages ?? true,
  });
  const result = await processOffice(
    {
      format,
      extension,
      operation: { action: 'exportMarkdown', input: parsedInput },
      bytes,
    },
    signal,
  );
  signal?.throwIfAborted();
  const markdown = result.markdown ?? '';
  const images: string[] = [];
  for (const asset of result.media ?? []) {
    const imagePath = join(outputDir, 'images', asset.path);
    await writeFile(imagePath, asset.bytes);
    images.push(imagePath);
  }
  const content = join(outputDir, 'content.md');
  await writeFile(content, markdown, 'utf8');
  return {
    content,
    characters: markdown.length,
    images,
    engine: 'local',
    format,
  };
}
