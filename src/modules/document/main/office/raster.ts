import { randomUUID } from 'node:crypto';
import { app, BrowserWindow, session } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { toolError } from '../../../../core/capabilities/domain-tools';
import type { OfficeMediaAsset, ReadInput, RegionInput } from './schema';

const resultSchema = z.strictObject({
  totalPages: z.int().positive().optional(),
  images: z
    .array(
      z.strictObject({
        page: z.int().positive(),
        label: z.string().optional(),
        width: z.int().min(8).max(4096),
        height: z.int().min(8).max(4096),
        dataUrl: z
          .string()
          .max(8_000_000)
          .regex(/^data:image\/(?:png|jpeg|webp|gif);base64,[\w+/]+=*$/),
      }),
    )
    .min(1)
    .max(16),
});

const pdfReadSchema = z.strictObject({
  scope: z.string(),
  pages: z.int().nonnegative(),
  items: z.array(z.record(z.string(), z.unknown())),
  total: z.int().nonnegative(),
  nextOffset: z.int().nonnegative().nullable(),
  nextTextOffset: z.int().nonnegative().optional(),
  metadata: z.record(z.string(), z.string()).optional(),
});

const pdfCheckSchema = z.strictObject({
  opened: z.literal(true),
  pages: z.int().nonnegative(),
  hasTextLayer: z.boolean(),
  sampledPages: z.int().nonnegative(),
  sampledTextCharacters: z.int().nonnegative(),
  pagesWithTextCount: z.int().nonnegative().optional(),
  pagesWithoutText: z.array(z.int().positive()).optional(),
  pageSizes: z
    .array(z.strictObject({ page: z.int().positive(), width: z.number(), height: z.number() }))
    .optional(),
  outlineCount: z.int().nonnegative(),
  fillableFieldCount: z.int().nonnegative(),
  fillableFields: z.array(z.record(z.string(), z.unknown())).optional(),
  annotationCount: z.int().nonnegative().optional(),
  metadata: z.record(z.string(), z.string()),
  warnings: z.array(z.string()),
});

const pdfExtractSchema = z.strictObject({
  markdown: z.string(),
  pages: z.int().nonnegative(),
  scannedPages: z.array(z.int().positive()),
  images: z.array(
    z.strictObject({
      page: z.int().positive(),
      dataUrl: z.string().regex(/^data:image\/(?:png|jpeg);base64,[\w+/]+=*$/),
    }),
  ),
  warnings: z.array(z.string()),
});

export type PdfReadReport = z.output<typeof pdfReadSchema>;
export type PdfCheckReport = z.output<typeof pdfCheckSchema>;
export type PdfExtractReport = z.output<typeof pdfExtractSchema>;

type RenderRequest = {
  pages: number[];
  labels?: string[];
  maxEdge: number;
  imageFormat?: 'auto' | 'png' | 'jpeg';
  region?: RegionInput;
  password?: string;
} & (
  | { drawings: string[]; payloadUrl?: undefined }
  | { pdf: string; payloadUrl?: undefined }
  | { kind: 'drawings' | 'pdf'; payloadUrl: string }
);

const payloads = new Map<string, { body: Uint8Array; contentType: string }>();
let protocolRegistered = false;
let running = 0;

function ensureRenderPartition() {
  const partition = session.fromPartition('office-render');
  if (!protocolRegistered) {
    protocolRegistered = true;
    partition.protocol.handle('nisyro-resource', (request) => {
      const url = new URL(request.url);
      if (url.hostname !== 'office-render') return new Response(null, { status: 404 });
      const token = url.pathname.slice(1);
      const entry = payloads.get(token);
      if (!entry) return new Response(null, { status: 404 });
      const bytes = Uint8Array.from(entry.body);
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': entry.contentType,
          'cache-control': 'no-store',
          'access-control-allow-origin': '*',
          'cross-origin-resource-policy': 'cross-origin',
        },
      });
    });
  }
  return partition;
}

function stagePayload(body: Uint8Array, contentType: string) {
  const token = randomUUID();
  payloads.set(token, { body, contentType });
  return {
    token,
    url: 'nisyro-resource://office-render/' + token,
  };
}

async function withRenderWindow<T>(call: string, schema: z.ZodType<T>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (running >= 4)
    throw toolError('RATE_LIMITED', 'Page renderers are busy. Retry after the current render.');
  const dev = !app.isPackaged && process.env.NISYRO_DEV_URL;
  const base = dev ? 'http://127.0.0.1:5173/' : pathToFileURL(join(__dirname, '../renderer/')).href;
  const partition = ensureRenderPartition();
  partition.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  partition.webRequest.onBeforeRequest((details, respond) => {
    const url = details.url;
    respond({
      cancel: !(
        url.startsWith(base) ||
        url.startsWith('blob:') ||
        url.startsWith('data:') ||
        url.startsWith('nisyro-resource://office-render/')
      ),
    });
  });
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      session: partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  running++;
  const destroy = () => {
    if (!window.isDestroyed()) window.destroy();
  };
  const limit = AbortSignal.timeout(120_000);
  const stop = signal ? AbortSignal.any([signal, limit]) : limit;
  const interrupted = new Promise<never>((_, reject) => {
    window.once('closed', () => reject(new Error('Rendering window closed.')));
    window.webContents.once('render-process-gone', () =>
      reject(new Error('Rendering process exited.')),
    );
  });
  stop.addEventListener('abort', destroy, { once: true });
  try {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    await Promise.race([interrupted, window.loadURL(new URL('office-render.html', base).href)]);
    stop.throwIfAborted();
    const result: unknown = await Promise.race([
      interrupted,
      window.webContents.executeJavaScript(call),
    ]);
    stop.throwIfAborted();
    return schema.parse(result);
  } catch (error) {
    signal?.throwIfAborted();
    if (limit.aborted)
      throw toolError('OPERATION_FAILED', 'Rendering timed out. Try fewer pages at a time.');
    throw toolError(
      'OPERATION_FAILED',
      error instanceof Error ? error.message : 'Page rendering failed.',
    );
  } finally {
    stop.removeEventListener('abort', destroy);
    running--;
    destroy();
  }
}

export async function rasterize(
  request: {
    pages: number[];
    labels?: string[];
    maxEdge: number;
    imageFormat?: 'auto' | 'png' | 'jpeg';
    region?: RegionInput;
    password?: string;
    drawings?: string[];
    pdf?: Uint8Array | string;
    pageRange?: string;
  },
  signal?: AbortSignal,
) {
  const stagedTokens: string[] = [];
  try {
    let payload: RenderRequest & { pageRange?: string };
    if (request.pdf !== undefined) {
      const pdfBytes =
        typeof request.pdf === 'string' ? Buffer.from(request.pdf, 'base64') : request.pdf;
      const staged = stagePayload(pdfBytes, 'application/pdf');
      stagedTokens.push(staged.token);
      payload = {
        kind: 'pdf',
        payloadUrl: staged.url,
        pages: request.pages,
        ...(request.pageRange && { pageRange: request.pageRange }),
        ...(request.labels && { labels: request.labels }),
        maxEdge: request.maxEdge,
        ...(request.imageFormat && { imageFormat: request.imageFormat }),
        ...(request.region && { region: request.region }),
        ...(request.password && { password: request.password }),
      };
    } else {
      const drawings = request.drawings ?? [];
      const encoded = Buffer.from(JSON.stringify(drawings), 'utf8');
      const staged = stagePayload(encoded, 'application/json');
      stagedTokens.push(staged.token);
      payload = {
        kind: 'drawings',
        payloadUrl: staged.url,
        pages: request.pages,
        ...(request.labels && { labels: request.labels }),
        maxEdge: request.maxEdge,
        ...(request.imageFormat && { imageFormat: request.imageFormat }),
        ...(request.region && { region: request.region }),
      };
    }
    const output = await withRenderWindow(
      'window.renderPages(' + JSON.stringify(payload) + ')',
      resultSchema,
      signal,
    );
    if (!request.pageRange) {
      if (
        output.images.length !== request.pages.length ||
        output.images.some((image, i) => image.page !== request.pages[i])
      )
        throw toolError('OPERATION_FAILED', 'Missing or out-of-order page images.');
    }
    return output;
  } finally {
    for (const token of stagedTokens) payloads.delete(token);
  }
}

export async function rasterizeMedia(
  request: {
    media: OfficeMediaAsset[];
    maxEdge: number;
    imageFormat?: 'auto' | 'png' | 'jpeg';
  },
  signal?: AbortSignal,
) {
  const stagedTokens: string[] = [];
  try {
    const items = request.media.map((asset) => {
      const staged = stagePayload(asset.bytes, asset.mime);
      stagedTokens.push(staged.token);
      return {
        path: asset.path,
        mime: asset.mime,
        url: staged.url,
      };
    });
    return await withRenderWindow(
      'window.renderMedia(' +
        JSON.stringify({
          items,
          maxEdge: request.maxEdge,
          imageFormat: request.imageFormat ?? 'auto',
        }) +
        ')',
      resultSchema,
      signal,
    );
  } finally {
    for (const token of stagedTokens) payloads.delete(token);
  }
}

export async function readPdfDocument(
  request: {
    pdf: Uint8Array | string;
    input: Pick<
      ReadInput,
      | 'outline'
      | 'part'
      | 'page'
      | 'pages'
      | 'pageRange'
      | 'query'
      | 'regex'
      | 'caseSensitive'
      | 'offset'
      | 'textOffset'
      | 'limit'
      | 'maxChars'
      | 'password'
    >;
  },
  signal?: AbortSignal,
) {
  const pdfBytes =
    typeof request.pdf === 'string' ? Buffer.from(request.pdf, 'base64') : request.pdf;
  const staged = stagePayload(pdfBytes, 'application/pdf');
  try {
    return await withRenderWindow(
      'window.readPdf(' + JSON.stringify({ payloadUrl: staged.url, input: request.input }) + ')',
      pdfReadSchema,
      signal,
    );
  } finally {
    payloads.delete(staged.token);
  }
}

export async function checkPdfDocument(
  request: {
    pdf: Uint8Array | string;
    samplePages?: number;
    password?: string;
  },
  signal?: AbortSignal,
) {
  const pdfBytes =
    typeof request.pdf === 'string' ? Buffer.from(request.pdf, 'base64') : request.pdf;
  const staged = stagePayload(pdfBytes, 'application/pdf');
  try {
    return await withRenderWindow(
      'window.checkPdf(' +
        JSON.stringify({
          payloadUrl: staged.url,
          samplePages: request.samplePages ?? 200,
          ...(request.password && { password: request.password }),
        }) +
        ')',
      pdfCheckSchema,
      signal,
    );
  } finally {
    payloads.delete(staged.token);
  }
}

export async function extractPdfDocument(
  request: {
    pdf: Uint8Array;
    pageRange?: string;
    password?: string;
    renderScannedPages?: boolean;
    renderAllPages?: boolean;
    maxRenderedPages?: number;
    maxEdge?: number;
  },
  signal?: AbortSignal,
) {
  const staged = stagePayload(request.pdf, 'application/pdf');
  try {
    return await withRenderWindow(
      'window.extractPdf(' +
        JSON.stringify({
          payloadUrl: staged.url,
          ...(request.pageRange && { pageRange: request.pageRange }),
          ...(request.password && { password: request.password }),
          renderScannedPages: request.renderScannedPages ?? true,
          renderAllPages: request.renderAllPages ?? false,
          maxRenderedPages: request.maxRenderedPages ?? 20,
          maxEdge: request.maxEdge ?? 1440,
        }) +
        ')',
      pdfExtractSchema,
      signal,
    );
  } finally {
    payloads.delete(staged.token);
  }
}
