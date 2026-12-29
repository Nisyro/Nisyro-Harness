import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

declare const __PDF_ASSET_DIR__: string;
type Request = { pages: number[]; maxEdge: number } & ({ drawings: string[] } | { pdf: string });
type PdfReadInput = {
  outline: boolean;
  page?: number;
  query?: string;
  offset: number;
  textOffset: number;
  limit: number;
};
type PdfReadRequest = { pdf: string; input: PdfReadInput };
type PdfCheckRequest = { pdf: string };
type PdfOutlineItem = { title?: string; items?: PdfOutlineItem[] | null };
type PdfItem = { id: string; text: string; page?: number; level?: number };

function surface(width: number, height: number, maxEdge: number) {
  if (!(width > 0 && height > 0) || Math.max(width, height) > 200 * Math.min(width, height))
    throw new Error('Unsupported page dimensions.');
  const scale = maxEdge / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  if (!Number.isFinite(scale) || scale <= 0 || Math.min(canvas.width, canvas.height) < 8)
    throw new Error('Unsupported page dimensions.');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas rendering is unavailable.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context, scale };
}

function encode(canvas: HTMLCanvasElement, page: number) {
  let dataUrl = canvas.toDataURL('image/png');
  for (const quality of [0.93, 0.83, 0.68, 0.5]) {
    if (dataUrl.length <= 2400000) break;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  if (dataUrl.length > 2400000 || dataUrl === 'data:,')
    throw new Error('Page image too large. Reduce maxEdge.');
  return { page, width: canvas.width, height: canvas.height, dataUrl };
}

async function renderDrawing(svg: string, page: number, maxEdge: number) {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg' || parsed.querySelector('parsererror'))
    throw new Error('Invalid page drawing.');
  const { canvas, context } = surface(
    Number(root.getAttribute('width')),
    Number(root.getAttribute('height')),
    maxEdge,
  );
  root.setAttribute('width', String(canvas.width));
  root.setAttribute('height', String(canvas.height));
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    context.drawImage(image, 0, 0);
    return encode(canvas, page);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function openPdfDocument(pdf: string) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  GlobalWorkerOptions.workerSrc = workerUrl;
  const base = new URL(
    import.meta.env.DEV ? '/@fs/' + __PDF_ASSET_DIR__ + '/' : './pdfjs/',
    document.baseURI,
  ).href;
  const binary = atob(pdf);
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  const task = getDocument({
    data,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    maxImageSize: 32000000,
    canvasMaxAreaInBytes: 64000000,
  });
  const doc = await task.promise;
  return { task, doc };
}

function collector(input: PdfReadInput, initialTotal = 0) {
  const found: (PdfItem & { textOffset?: number; totalCharacters?: number })[] = [];
  let total = initialTotal;
  let length = 0;
  let nextTextOffset: number | undefined;
  const query = input.query?.toLowerCase();
  function add(item: PdfItem) {
    if (query && !item.text.toLowerCase().includes(query)) return;
    if (
      total++ < input.offset ||
      found.length >= input.limit ||
      length >= 12000 ||
      nextTextOffset !== undefined
    )
      return;
    const start = found.length ? 0 : input.textOffset;
    if (start && (start >= item.text.length || /[\uDC00-\uDFFF]/.test(item.text[start]!)))
      throw new Error('Invalid textOffset.');
    let end = Math.min(item.text.length, start + 6000);
    if (end < item.text.length && /[\uDC00-\uDFFF]/.test(item.text[end]!)) end--;
    if (end < item.text.length) nextTextOffset = end;
    const value =
      start || end < item.text.length
        ? {
            ...item,
            text: item.text.slice(start, end),
            textOffset: start,
            totalCharacters: item.text.length,
          }
        : item;
    found.push(value);
    length += JSON.stringify(value).length;
  }
  function canStop() {
    return found.length >= input.limit || length >= 12000 || nextTextOffset !== undefined;
  }
  function result(overrideTotal?: number) {
    const count = overrideTotal ?? total;
    if (input.offset > count) throw new Error('Offset exceeds matching items (' + count + ').');
    const end = input.offset + found.length;
    return {
      items: found,
      total: count,
      nextOffset: nextTextOffset !== undefined ? end - 1 : end < count ? end : null,
      ...(nextTextOffset !== undefined && { nextTextOffset }),
    };
  }
  return { add, canStop, result };
}

function flattenOutline(
  nodes: PdfOutlineItem[] | null | undefined,
  level = 1,
  out: PdfItem[] = [],
) {
  if (!nodes) return out;
  for (const node of nodes) {
    const title = typeof node.title === 'string' ? node.title.trim() : '';
    if (title) out.push({ id: 'outline' + (out.length + 1), level, text: title });
    if (node.items?.length) flattenOutline(node.items, level + 1, out);
  }
  return out;
}

function extractPageText(items: readonly unknown[]) {
  const parts: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || !('str' in item) || typeof item.str !== 'string')
      continue;
    parts.push(item.str);
    parts.push('hasEOL' in item && item.hasEOL ? '\n' : ' ');
  }
  return parts
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

async function renderPdf(pdf: string, pages: number[], maxEdge: number) {
  const { task, doc } = await openPdfDocument(pdf);
  try {
    const images = [];
    for (const page of pages) {
      if (page > doc.numPages)
        throw new Error('Page ' + page + ' exceeds PDF page count ' + doc.numPages + '.');
      const source = await doc.getPage(page);
      const size = source.getViewport({ scale: 1 });
      const { canvas, scale } = surface(size.width, size.height, maxEdge);
      await source.render({ canvas, viewport: source.getViewport({ scale }) }).promise;
      images.push(encode(canvas, page));
      source.cleanup();
    }
    return { totalPages: doc.numPages, images };
  } finally {
    await task.destroy();
  }
}

async function readPdf(request: PdfReadRequest) {
  const { input } = request;
  const { task, doc } = await openPdfDocument(request.pdf);
  try {
    const output = collector(input);
    if (input.outline) {
      const outline = flattenOutline(await doc.getOutline());
      for (const item of outline) output.add(item);
      return {
        scope: 'PDF bookmarks (outline) in document order.',
        pages: doc.numPages,
        ...output.result(),
      };
    }
    if (input.page) {
      if (input.page > doc.numPages)
        throw new Error('Page ' + input.page + ' exceeds PDF page count (' + doc.numPages + ').');
      const source = await doc.getPage(input.page);
      try {
        const content = await source.getTextContent();
        output.add({
          id: 'page' + input.page,
          page: input.page,
          text: extractPageText(content.items),
        });
      } finally {
        source.cleanup();
      }
      return {
        scope: 'Extracted text layer for the requested PDF page. Scanned pages may be empty.',
        pages: doc.numPages,
        ...output.result(),
      };
    }
    if (!input.query) {
      if (input.offset > doc.numPages)
        throw new Error('Offset exceeds matching items (' + doc.numPages + ').');
      const pagedOutput = collector(input, input.offset);
      const startPage = input.offset + 1;
      for (let page = startPage; page <= doc.numPages; page++) {
        if (pagedOutput.canStop()) break;
        const source = await doc.getPage(page);
        try {
          const content = await source.getTextContent();
          pagedOutput.add({
            id: 'page' + page,
            page,
            text: extractPageText(content.items),
          });
        } finally {
          source.cleanup();
        }
      }
      return {
        scope: 'Extracted PDF text layer by page. Scanned pages may be empty.',
        pages: doc.numPages,
        ...pagedOutput.result(doc.numPages),
      };
    }
    for (let page = 1; page <= doc.numPages; page++) {
      const source = await doc.getPage(page);
      try {
        const content = await source.getTextContent();
        output.add({
          id: 'page' + page,
          page,
          text: extractPageText(content.items),
        });
      } finally {
        source.cleanup();
      }
    }
    return {
      scope: 'PDF pages whose extracted text layer matches query. Scanned pages may be empty.',
      pages: doc.numPages,
      ...output.result(),
    };
  } finally {
    await task.destroy();
  }
}

async function checkPdf(request: PdfCheckRequest) {
  const { task, doc } = await openPdfDocument(request.pdf);
  try {
    const pages = doc.numPages;
    const outline = flattenOutline(await doc.getOutline());
    const fields = await doc.getFieldObjects();
    const fillableFieldCount = fields ? Object.keys(fields).length : 0;
    const metadataRaw = await doc.getMetadata().catch(() => null);
    const info =
      metadataRaw && typeof metadataRaw.info === 'object' && metadataRaw.info
        ? Object.entries(metadataRaw.info)
        : [];
    const metadata: Record<string, string> = {};
    for (const [key, value] of info) {
      if (typeof value === 'string' && value.trim()) metadata[key] = value.trim().slice(0, 400);
    }
    const sampledPages = Math.min(pages, 3);
    let sampledTextCharacters = 0;
    for (let page = 1; page <= sampledPages; page++) {
      const source = await doc.getPage(page);
      try {
        const content = await source.getTextContent();
        sampledTextCharacters += extractPageText(content.items).length;
      } finally {
        source.cleanup();
      }
    }
    const hasTextLayer = sampledTextCharacters > 0;
    const warnings: string[] = [];
    if (!hasTextLayer)
      warnings.push(
        'No text layer detected in the sampled pages. Use office_render for visual reading or MinerU with user consent.',
      );
    return {
      opened: true,
      pages,
      hasTextLayer,
      sampledPages,
      sampledTextCharacters,
      outlineCount: outline.length,
      fillableFieldCount,
      metadata,
      warnings,
    };
  } finally {
    await task.destroy();
  }
}

async function renderPages(request: Request) {
  if ('pdf' in request) return renderPdf(request.pdf, request.pages, request.maxEdge);
  const images = [];
  for (const [i, page] of request.pages.entries())
    images.push(await renderDrawing(request.drawings[i]!, page, request.maxEdge));
  return { images };
}

Object.assign(window, { renderPages, readPdf, checkPdf });
