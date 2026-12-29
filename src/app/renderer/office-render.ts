import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

declare const __PDF_ASSET_DIR__: string;
type Request = { pages: number[]; maxEdge: number } & ({ drawings: string[] } | { pdf: string });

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

async function renderPdf(pdf: string, pages: number[], maxEdge: number) {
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
  try {
    const doc = await task.promise;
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

async function renderPages(request: Request) {
  if ('pdf' in request) return renderPdf(request.pdf, request.pages, request.maxEdge);
  const images = [];
  for (const [i, page] of request.pages.entries())
    images.push(await renderDrawing(request.drawings[i]!, page, request.maxEdge));
  return { images };
}

Object.assign(window, { renderPages });
