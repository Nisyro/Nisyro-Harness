import type { PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

declare const __PDF_ASSET_DIR__: string;

type Region = {
  x: number;
  y: number;
  width: number;
  height: number;
  units?: 'normalized' | 'points';
};

function resolveCropRect(region: Region, fullW: number, fullH: number) {
  const normalized = region.units !== 'points';
  const rx = normalized ? region.x * fullW : region.x;
  const ry = normalized ? region.y * fullH : region.y;
  const rw = normalized ? region.width * fullW : region.width;
  const rh = normalized ? region.height * fullH : region.height;
  const cx = Math.min(rx, Math.max(0, fullW - 1));
  const cy = Math.min(ry, Math.max(0, fullH - 1));
  const cw = Math.min(rw, fullW - cx);
  const ch = Math.min(rh, fullH - cy);
  if (!(cw > 0 && ch > 0)) throw new Error('Crop region is outside page bounds.');
  return { cx, cy, cw, ch };
}
type RenderRequest = {
  pages: number[];
  pageRange?: string;
  labels?: string[];
  maxEdge: number;
  imageFormat?: 'auto' | 'png' | 'jpeg';
  region?: Region;
  password?: string;
  kind?: 'drawings' | 'pdf';
  payloadUrl?: string;
  drawings?: string[];
  pdf?: string;
};
type MediaRequest = {
  items: { path: string; mime: string; url: string }[];
  maxEdge: number;
  imageFormat?: 'auto' | 'png' | 'jpeg';
};
type PdfReadInput = {
  outline: boolean;
  part?: string;
  page?: number;
  pages?: number[];
  pageRange?: string;
  query?: string;
  regex?: boolean;
  caseSensitive?: boolean;
  offset: number;
  textOffset: number;
  limit: number;
  maxChars?: number;
  password?: string;
};
type PdfReadRequest = { payloadUrl?: string; pdf?: string; input: PdfReadInput };
type PdfCheckRequest = {
  payloadUrl?: string;
  pdf?: string;
  samplePages?: number;
  password?: string;
};
type PdfExtractRequest = {
  payloadUrl?: string;
  pdf?: string;
  pageRange?: string;
  password?: string;
  renderScannedPages?: boolean;
  renderAllPages?: boolean;
  maxRenderedPages?: number;
  maxEdge?: number;
};
type PdfOutlineItem = { title?: string; items?: PdfOutlineItem[] | null };
type PdfItem = { id: string; text: string; page?: number; level?: number; [key: string]: unknown };

const MAX_ENCODED_URL = 6_000_000;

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

function encode(
  canvas: HTMLCanvasElement,
  page: number,
  imageFormat: 'auto' | 'png' | 'jpeg' = 'auto',
  label?: string,
) {
  let dataUrl =
    imageFormat === 'jpeg' ? canvas.toDataURL('image/jpeg', 0.9) : canvas.toDataURL('image/png');
  if (imageFormat !== 'png') {
    for (const quality of [0.92, 0.84, 0.72, 0.56]) {
      if (dataUrl.length <= MAX_ENCODED_URL) break;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
  }
  if (dataUrl.length > MAX_ENCODED_URL || dataUrl === 'data:,')
    throw new Error('Page image too large. Reduce maxEdge or use imageFormat="jpeg".');
  return {
    page,
    ...(label && { label }),
    width: canvas.width,
    height: canvas.height,
    dataUrl,
  };
}

function parsePageSpec(spec: string, total: number, maxCount?: number): number[] {
  const pages: number[] = [];
  const seen = new Set<number>();
  const add = (value: number) => {
    if (!Number.isInteger(value) || value < 1 || value > total)
      throw new Error('Page ' + value + ' exceeds PDF page count (' + total + ').');
    if (seen.has(value)) return;
    seen.add(value);
    pages.push(value);
    if (maxCount !== undefined && pages.length > maxCount)
      throw new Error('Range selects more than ' + maxCount + ' pages.');
  };
  for (const part of spec.trim().split(',')) {
    const token = part.trim();
    if (!token) throw new Error('Invalid page range: ' + spec);
    const match = /^([1-9]\d*)(?:\s*-\s*([1-9]\d*|end))?$/i.exec(token);
    if (!match) throw new Error('Invalid page range segment: ' + token);
    const start = Number(match[1]);
    if (!match[2]) {
      add(start);
      continue;
    }
    const end = match[2].toLowerCase() === 'end' ? total : Number(match[2]);
    if (end < start) throw new Error('Reversed page range: ' + token);
    for (let current = start; current <= end; current++) add(current);
  }
  if (!pages.length) throw new Error('Page range selected no pages.');
  return pages;
}

async function fetchPdfBytes(request: { payloadUrl?: string; pdf?: string }): Promise<Uint8Array> {
  if (request.payloadUrl) {
    const response = await fetch(request.payloadUrl);
    if (!response.ok) throw new Error('Failed to load PDF payload.');
    return new Uint8Array(await response.arrayBuffer());
  }
  const binary = atob(request.pdf ?? '');
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  return data;
}

async function fetchDrawings(request: RenderRequest): Promise<string[]> {
  if (request.payloadUrl) {
    const response = await fetch(request.payloadUrl);
    if (!response.ok) throw new Error('Failed to load drawing payload.');
    return (await response.json()) as string[];
  }
  return request.drawings ?? [];
}

async function renderDrawing(
  svg: string,
  page: number,
  maxEdge: number,
  imageFormat: 'auto' | 'png' | 'jpeg' = 'auto',
  region?: Region,
  label?: string,
) {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg' || parsed.querySelector('parsererror'))
    throw new Error('Invalid page drawing.');
  const fullW = Number(root.getAttribute('width'));
  const fullH = Number(root.getAttribute('height'));
  if (region) {
    const { cx, cy, cw, ch } = resolveCropRect(region, fullW, fullH);
    root.setAttribute('viewBox', `${cx} ${cy} ${cw} ${ch}`);
    const { canvas, context } = surface(cw, ch, maxEdge);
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
      return encode(canvas, page, imageFormat, label);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const { canvas, context } = surface(fullW, fullH, maxEdge);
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
    return encode(canvas, page, imageFormat, label);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function openPdfDocument(request: { payloadUrl?: string; pdf?: string }, password?: string) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  GlobalWorkerOptions.workerSrc = workerUrl;
  const base = new URL(
    import.meta.env.DEV ? '/@fs/' + __PDF_ASSET_DIR__ + '/' : './pdfjs/',
    document.baseURI,
  ).href;
  const data = await fetchPdfBytes(request);
  const task = getDocument({
    data,
    ...(password !== undefined && { password }),
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    maxImageSize: 64_000_000,
    canvasMaxAreaInBytes: 128_000_000,
  });
  const doc = await task.promise;
  return { task, doc };
}

function buildMatcher(input: PdfReadInput) {
  if (!input.query) return null;
  if (input.regex) {
    const re = new RegExp(input.query, input.caseSensitive ? '' : 'i');
    return (value: string) => re.test(value);
  }
  const needle = input.caseSensitive ? input.query : input.query.toLowerCase();
  return (value: string) => (input.caseSensitive ? value : value.toLowerCase()).includes(needle);
}

function collector(input: PdfReadInput, initialTotal = 0) {
  const found: (PdfItem & { textOffset?: number; totalCharacters?: number })[] = [];
  let total = initialTotal;
  let length = 0;
  let nextTextOffset: number | undefined;
  const matcher = buildMatcher(input);
  const maxChars = input.maxChars ?? 30000;
  const sliceLimit = maxChars > 30000 ? Math.min(100000, Math.floor(maxChars / 2)) : 6000;
  function add(item: PdfItem) {
    if (matcher && !matcher(item.text)) return;
    if (
      total++ < input.offset ||
      found.length >= input.limit ||
      length >= maxChars ||
      nextTextOffset !== undefined
    )
      return;
    const start = found.length ? 0 : input.textOffset;
    if (start && (start >= item.text.length || /[\uDC00-\uDFFF]/.test(item.text[start]!)))
      throw new Error('Invalid textOffset.');
    let end = Math.min(item.text.length, start + sliceLimit);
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
    return found.length >= input.limit || length >= maxChars || nextTextOffset !== undefined;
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

function extractLayoutLines(items: readonly unknown[], pageHeight: number) {
  type Span = { x: number; y: number; width: number; height: number; text: string };
  const spans: Span[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || !('str' in item) || typeof item.str !== 'string')
      continue;
    const text = item.str;
    if (!text.trim()) continue;
    const transform =
      'transform' in item && Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const x = Number(transform[4] ?? 0);
    const bottomY = Number(transform[5] ?? 0);
    const height =
      'height' in item && typeof item.height === 'number' ? Math.max(1, item.height) : 10;
    const width = 'width' in item && typeof item.width === 'number' ? Math.max(0, item.width) : 0;
    const y = Math.max(0, pageHeight - bottomY - height);
    spans.push({ x, y, width, height, text });
  }
  spans.sort((a, b) => (Math.abs(a.y - b.y) > 3 ? a.y - b.y : a.x - b.x));
  const lines: { x: number; y: number; width: number; height: number; text: string }[] = [];
  for (const span of spans) {
    const last = lines.at(-1);
    if (
      last &&
      Math.abs(last.y - span.y) <= Math.max(3, Math.min(last.height, span.height) * 0.6)
    ) {
      const right = Math.max(last.x + last.width, span.x + span.width);
      last.width = right - last.x;
      last.height = Math.max(last.height, span.height);
      last.text = last.text + ' ' + span.text;
    } else {
      lines.push({ ...span });
    }
  }
  return lines;
}

async function renderPdfPageCanvas(source: PDFPageProxy, maxEdge: number, region?: Region) {
  const size = source.getViewport({ scale: 1 });
  if (region) {
    const { cx, cy, cw, ch } = resolveCropRect(region, size.width, size.height);
    const { canvas, scale } = surface(cw, ch, maxEdge);
    const viewport = source.getViewport({ scale, offsetX: -cx * scale, offsetY: -cy * scale });
    await source.render({ canvas, viewport }).promise;
    return canvas;
  }
  const { canvas, scale } = surface(size.width, size.height, maxEdge);
  await source.render({ canvas, viewport: source.getViewport({ scale }) }).promise;
  return canvas;
}

async function renderPdf(request: RenderRequest) {
  const { task, doc } = await openPdfDocument(request, request.password);
  try {
    const pages = request.pageRange
      ? parsePageSpec(request.pageRange, doc.numPages, 16)
      : request.pages;
    const images = [];
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i]!;
      if (page > doc.numPages)
        throw new Error('Page ' + page + ' exceeds PDF page count ' + doc.numPages + '.');
      const source = await doc.getPage(page);
      const canvas = await renderPdfPageCanvas(source, request.maxEdge, request.region);
      images.push(encode(canvas, page, request.imageFormat ?? 'auto', request.labels?.[i]));
      source.cleanup();
    }
    return { totalPages: doc.numPages, images };
  } finally {
    await task.destroy();
  }
}

async function readMetadataMap(doc: { getMetadata: () => Promise<{ info?: unknown } | null> }) {
  const metadataRaw = await doc.getMetadata().catch(() => null);
  const info =
    metadataRaw && typeof metadataRaw.info === 'object' && metadataRaw.info
      ? Object.entries(metadataRaw.info)
      : [];
  const metadata: Record<string, string> = {};
  for (const [key, value] of info) {
    if (typeof value === 'string' && value.trim()) metadata[key] = value.trim().slice(0, 1000);
  }
  return metadata;
}

async function readPdf(request: PdfReadRequest) {
  const { input } = request;
  const { task, doc } = await openPdfDocument(request, input.password);
  try {
    const output = collector(input);
    const partFilter = input.part ?? 'all';
    if (input.outline) {
      const outline = flattenOutline(await doc.getOutline());
      for (const item of outline) output.add(item);
      return {
        scope: 'PDF bookmarks (outline) in document order.',
        pages: doc.numPages,
        ...output.result(),
      };
    }
    if (partFilter === 'metadata') {
      const metadata = await readMetadataMap(doc);
      for (const [key, value] of Object.entries(metadata)) {
        output.add({ id: 'meta.' + key, key, text: value });
      }
      return {
        scope: 'PDF document metadata properties.',
        pages: doc.numPages,
        metadata,
        ...output.result(),
      };
    }
    const targetPages = input.page
      ? [input.page]
      : input.pages?.length
        ? input.pages
        : input.pageRange
          ? parsePageSpec(input.pageRange, doc.numPages, 500)
          : null;
    if (targetPages) {
      for (const p of targetPages) {
        if (p > doc.numPages)
          throw new Error('Page ' + p + ' exceeds PDF page count (' + doc.numPages + ').');
      }
    }
    const pagesToScan = targetPages ?? Array.from({ length: doc.numPages }, (_, i) => i + 1);

    if (partFilter === 'fields' || partFilter === 'annotations' || partFilter === 'links') {
      for (const page of pagesToScan) {
        const source = await doc.getPage(page);
        try {
          const annots = await source.getAnnotations();
          annots.forEach((annot: Record<string, unknown>, idx: number) => {
            const subtype = typeof annot.subtype === 'string' ? annot.subtype : '';
            if (partFilter === 'fields' && subtype !== 'Widget') return;
            if (partFilter === 'links' && subtype !== 'Link') return;
            const fieldName = typeof annot.fieldName === 'string' ? annot.fieldName : '';
            const fieldType = typeof annot.fieldType === 'string' ? annot.fieldType : '';
            const contents =
              typeof annot.contentsObj === 'object' &&
              annot.contentsObj &&
              'str' in annot.contentsObj &&
              typeof annot.contentsObj.str === 'string'
                ? annot.contentsObj.str
                : typeof annot.contents === 'string'
                  ? annot.contents
                  : '';
            const url = typeof annot.url === 'string' ? annot.url : '';
            const fieldValue = annot.fieldValue;
            const formatScalar = (value: unknown): string => {
              if (typeof value === 'string') return value;
              if (typeof value === 'number' || typeof value === 'boolean') return String(value);
              return '';
            };
            const text =
              partFilter === 'fields'
                ? [fieldName, fieldType, formatScalar(fieldValue)].filter(Boolean).join(': ')
                : partFilter === 'links'
                  ? url || contents || 'Link'
                  : [subtype, fieldName, contents, url].filter(Boolean).join(': ');
            output.add({
              id: 'page' + page + '.' + partFilter + '.' + (idx + 1),
              page,
              subtype,
              ...(fieldName && { name: fieldName }),
              ...(fieldType && { fieldType }),
              ...(fieldValue !== undefined && { value: fieldValue }),
              ...(url && { url }),
              ...(Array.isArray(annot.rect) && { rect: annot.rect }),
              ...(annot.readOnly === true && { readOnly: true }),
              ...(annot.required === true && { required: true }),
              text,
            });
          });
        } finally {
          source.cleanup();
        }
      }
      return {
        scope: 'PDF ' + partFilter + ' extracted from page annotations.',
        pages: doc.numPages,
        ...output.result(),
      };
    }

    if (partFilter === 'layout') {
      for (const page of pagesToScan) {
        const source = await doc.getPage(page);
        try {
          const viewport = source.getViewport({ scale: 1 });
          const content = await source.getTextContent();
          const lines = extractLayoutLines(content.items, viewport.height);
          lines.forEach((line, idx) => {
            output.add({
              id: 'page' + page + '.line' + (idx + 1),
              page,
              x: Math.round(line.x * 10) / 10,
              y: Math.round(line.y * 10) / 10,
              width: Math.round(line.width * 10) / 10,
              height: Math.round(line.height * 10) / 10,
              text: line.text,
            });
          });
        } finally {
          source.cleanup();
        }
      }
      return {
        scope: 'PDF text lines with top-down bounding coordinates.',
        pages: doc.numPages,
        ...output.result(),
      };
    }

    if (input.page) {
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

    if (!input.query && !targetPages) {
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

    for (const page of pagesToScan) {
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
      scope: input.query
        ? 'PDF pages whose extracted text layer matches query. Scanned pages may be empty.'
        : 'Extracted PDF text layer for selected pages. Scanned pages may be empty.',
      pages: doc.numPages,
      ...output.result(),
    };
  } finally {
    await task.destroy();
  }
}

async function checkPdf(request: PdfCheckRequest) {
  const { task, doc } = await openPdfDocument(request, request.password);
  try {
    const pages = doc.numPages;
    const outline = flattenOutline(await doc.getOutline());
    const fields = await doc.getFieldObjects();
    const fieldEntries = fields ? Object.entries(fields) : [];
    const fillableFieldCount = fieldEntries.length;
    const fillableFields = fieldEntries.slice(0, 200).map(([name, defs]) => {
      const first = Array.isArray(defs)
        ? (defs[0] as Record<string, unknown> | undefined)
        : undefined;
      return {
        name,
        ...(first && typeof first.type === 'string' && { type: first.type }),
        ...(first && first.value !== undefined && { value: first.value }),
      };
    });
    const metadata = await readMetadataMap(doc);
    const sampledPages = Math.min(pages, request.samplePages ?? 200);
    let sampledTextCharacters = 0;
    let pagesWithTextCount = 0;
    let annotationCount = 0;
    const pagesWithoutText: number[] = [];
    const pageSizes: { page: number; width: number; height: number }[] = [];
    for (let page = 1; page <= sampledPages; page++) {
      const source = await doc.getPage(page);
      try {
        const vp = source.getViewport({ scale: 1 });
        if (pageSizes.length < 200) {
          pageSizes.push({
            page,
            width: Math.round(vp.width * 10) / 10,
            height: Math.round(vp.height * 10) / 10,
          });
        }
        const content = await source.getTextContent();
        const chars = extractPageText(content.items).length;
        sampledTextCharacters += chars;
        if (chars > 0) pagesWithTextCount++;
        else pagesWithoutText.push(page);
        const annots = await source.getAnnotations();
        annotationCount += annots.length;
      } finally {
        source.cleanup();
      }
    }
    const hasTextLayer = sampledTextCharacters > 0;
    const warnings: string[] = [];
    if (!hasTextLayer) {
      warnings.push(
        'No text layer detected in the sampled pages. Use office_render or prepare_document for visual reading.',
      );
    } else if (pagesWithoutText.length > 0) {
      warnings.push(
        pagesWithoutText.length + ' sampled page(s) have no text layer (possible scanned pages).',
      );
    }
    return {
      opened: true,
      pages,
      hasTextLayer,
      sampledPages,
      sampledTextCharacters,
      pagesWithTextCount,
      pagesWithoutText: pagesWithoutText.slice(0, 200),
      pageSizes,
      outlineCount: outline.length,
      fillableFieldCount,
      fillableFields,
      annotationCount,
      metadata,
      warnings,
    };
  } finally {
    await task.destroy();
  }
}

function escapeMdCell(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' <br> ');
}

async function extractPdf(request: PdfExtractRequest) {
  const { task, doc } = await openPdfDocument(request, request.password);
  try {
    const pages = doc.numPages;
    const targetPages = request.pageRange
      ? parsePageSpec(request.pageRange, pages)
      : Array.from({ length: pages }, (_, i) => i + 1);
    const metadata = await readMetadataMap(doc);
    const outline = flattenOutline(await doc.getOutline());
    const fields = await doc.getFieldObjects();
    const lines: string[] = [];
    const warnings: string[] = [];
    const scannedPages: number[] = [];
    const images: { page: number; dataUrl: string }[] = [];

    if (metadata.Title) lines.push('# ' + metadata.Title, '');
    const metaFields = Object.entries(metadata)
      .filter(([key]) => key !== 'Title')
      .slice(0, 12)
      .map(([key, value]) => '- **' + key + '**: ' + value);
    if (metaFields.length) lines.push(...metaFields, '');
    if (outline.length) {
      lines.push('## Bookmarks', '');
      for (const item of outline) {
        lines.push('  '.repeat(Math.max(0, (item.level ?? 1) - 1)) + '- ' + item.text);
      }
      lines.push('');
    }
    if (fields && Object.keys(fields).length) {
      lines.push('## Fillable Form Fields', '');
      lines.push('| Field | Type | Value |', '| --- | --- | --- |');
      for (const [name, defs] of Object.entries(fields)) {
        const first = Array.isArray(defs)
          ? (defs[0] as Record<string, unknown> | undefined)
          : undefined;
        const firstType = first && typeof first.type === 'string' ? first.type : '';
        const firstValue =
          first &&
          (typeof first.value === 'string' ||
            typeof first.value === 'number' ||
            typeof first.value === 'boolean')
            ? String(first.value)
            : '';
        lines.push(
          '| ' +
            escapeMdCell(name) +
            ' | ' +
            escapeMdCell(firstType) +
            ' | ' +
            escapeMdCell(firstValue) +
            ' |',
        );
      }
      lines.push('');
    }

    const renderScanned = request.renderScannedPages ?? true;
    const renderAll = request.renderAllPages ?? false;
    const maxRendered = request.maxRenderedPages ?? 20;
    const maxEdge = request.maxEdge ?? 1440;

    for (const page of targetPages) {
      const source = await doc.getPage(page);
      try {
        const content = await source.getTextContent();
        const text = extractPageText(content.items);
        const lowText = text.replace(/\s+/g, '').length < 20;
        if (lowText) scannedPages.push(page);
        lines.push('## Page ' + page, '');
        if ((renderAll || (renderScanned && lowText)) && images.length < maxRendered) {
          const canvas = await renderPdfPageCanvas(source, maxEdge);
          const encoded = encode(canvas, page, 'auto');
          const ext = encoded.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png';
          images.push({ page, dataUrl: encoded.dataUrl });
          lines.push('![Page ' + page + '](images/page-' + page + '.' + ext + ')', '');
        }
        if (text) lines.push(text, '');
        else if (lowText) lines.push('_No embedded text layer on this page._', '');

        const annots = await source.getAnnotations();
        const pageLinks: string[] = [];
        const pageNotes: string[] = [];
        for (const annot of annots as Record<string, unknown>[]) {
          const subtype = typeof annot.subtype === 'string' ? annot.subtype : '';
          if (subtype === 'Link' && typeof annot.url === 'string' && annot.url) {
            if (!pageLinks.includes(annot.url)) pageLinks.push(annot.url);
          }
          const contents =
            typeof annot.contentsObj === 'object' &&
            annot.contentsObj &&
            'str' in annot.contentsObj &&
            typeof annot.contentsObj.str === 'string'
              ? annot.contentsObj.str.trim()
              : typeof annot.contents === 'string'
                ? annot.contents.trim()
                : '';
          if (contents && subtype !== 'Widget') {
            pageNotes.push((subtype ? '[' + subtype + '] ' : '') + contents);
          }
        }
        if (pageLinks.length) {
          lines.push('**Links:**', ...pageLinks.map((url) => '- ' + url), '');
        }
        if (pageNotes.length) {
          lines.push('**Annotations:**', ...pageNotes.map((note) => '- ' + note), '');
        }
      } finally {
        source.cleanup();
      }
    }

    if (renderAll && targetPages.length > maxRendered) {
      warnings.push(
        'Rendered first ' +
          maxRendered +
          ' of ' +
          targetPages.length +
          ' selected pages. Use office_render or pageRange to inspect remaining pages.',
      );
    } else if (!renderAll && scannedPages.length > maxRendered && renderScanned) {
      warnings.push(
        'Rendered first ' +
          maxRendered +
          ' of ' +
          scannedPages.length +
          ' low-text pages. Use office_render to inspect remaining pages.',
      );
    }

    return {
      markdown:
        lines
          .join('\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim() + '\n',
      pages,
      scannedPages,
      images,
      warnings,
    };
  } finally {
    await task.destroy();
  }
}

async function renderMedia(request: MediaRequest) {
  const images = [];
  for (let i = 0; i < request.items.length; i++) {
    const item = request.items[i]!;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = item.url;
    await image.decode();
    const w = image.naturalWidth || 1024;
    const h = image.naturalHeight || 1024;
    const maxDim = Math.max(w, h);
    const scale = maxDim > request.maxEdge ? request.maxEdge / maxDim : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(8, Math.round(w * scale));
    canvas.height = Math.max(8, Math.round(h * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas rendering is unavailable.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    images.push(encode(canvas, i + 1, request.imageFormat ?? 'auto', item.path));
  }
  return { totalPages: request.items.length, images };
}

async function renderPages(request: RenderRequest) {
  if (request.kind === 'pdf' || 'pdf' in request) return renderPdf(request);
  const drawings = await fetchDrawings(request);
  const images = [];
  for (const [i, page] of request.pages.entries()) {
    images.push(
      await renderDrawing(
        drawings[i]!,
        page,
        request.maxEdge,
        request.imageFormat ?? 'auto',
        request.region,
        request.labels?.[i],
      ),
    );
  }
  return { images };
}

Object.assign(window, { renderPages, renderMedia, readPdf, checkPdf, extractPdf });
