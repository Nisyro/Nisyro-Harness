import { app, BrowserWindow, session } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { toolError } from '../../../../core/capabilities/domain-tools';
import type { ReadInput } from './schema';

const resultSchema = z.strictObject({
  totalPages: z.int().positive().optional(),
  images: z
    .array(
      z.strictObject({
        page: z.int().positive(),
        width: z.int().min(8).max(2048),
        height: z.int().min(8).max(2048),
        dataUrl: z
          .string()
          .max(2400000)
          .regex(/^data:image\/(?:png|jpeg);base64,[\w+/]+=*$/),
      }),
    )
    .min(1)
    .max(4),
});

const pdfReadSchema = z.strictObject({
  scope: z.string(),
  pages: z.int().nonnegative(),
  items: z.array(
    z.strictObject({
      id: z.string(),
      text: z.string(),
      page: z.int().positive().optional(),
      level: z.int().positive().optional(),
      textOffset: z.int().nonnegative().optional(),
      totalCharacters: z.int().nonnegative().optional(),
    }),
  ),
  total: z.int().nonnegative(),
  nextOffset: z.int().nonnegative().nullable(),
  nextTextOffset: z.int().nonnegative().optional(),
});

const pdfCheckSchema = z.strictObject({
  opened: z.literal(true),
  pages: z.int().nonnegative(),
  hasTextLayer: z.boolean(),
  sampledPages: z.int().nonnegative(),
  sampledTextCharacters: z.int().nonnegative(),
  outlineCount: z.int().nonnegative(),
  fillableFieldCount: z.int().nonnegative(),
  metadata: z.record(z.string(), z.string()),
  warnings: z.array(z.string()),
});

export type PdfReadReport = z.output<typeof pdfReadSchema>;
export type PdfCheckReport = z.output<typeof pdfCheckSchema>;

type Request = { pages: number[]; maxEdge: number } & ({ drawings: string[] } | { pdf: string });
let running = 0;

async function withRenderWindow<T>(call: string, schema: z.ZodType<T>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (running >= 2)
    throw toolError('RATE_LIMITED', 'Page renderers are busy. Retry after the current render.');
  const dev = !app.isPackaged && process.env.NISYRO_DEV_URL;
  const base = dev ? 'http://127.0.0.1:5173/' : pathToFileURL(join(__dirname, '../renderer/')).href;
  const partition = session.fromPartition('office-render');
  partition.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  partition.webRequest.onBeforeRequest((details, respond) => {
    const url = details.url;
    respond({
      cancel: !(url.startsWith(base) || url.startsWith('blob:') || url.startsWith('data:')),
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
  const limit = AbortSignal.timeout(30000);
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
      throw toolError('OPERATION_FAILED', 'Rendering timed out. Try one page at a time.');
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

export async function rasterize(request: Request, signal?: AbortSignal) {
  const output = await withRenderWindow(
    'window.renderPages(' + JSON.stringify(request) + ')',
    resultSchema,
    signal,
  );
  if (
    output.images.length !== request.pages.length ||
    output.images.some((image, i) => image.page !== request.pages[i])
  )
    throw toolError('OPERATION_FAILED', 'Missing or out-of-order page images.');
  return output;
}

export async function readPdfDocument(
  request: {
    pdf: string;
    input: Pick<ReadInput, 'outline' | 'page' | 'query' | 'offset' | 'textOffset' | 'limit'>;
  },
  signal?: AbortSignal,
) {
  return withRenderWindow('window.readPdf(' + JSON.stringify(request) + ')', pdfReadSchema, signal);
}

export async function checkPdfDocument(request: { pdf: string }, signal?: AbortSignal) {
  return withRenderWindow(
    'window.checkPdf(' + JSON.stringify(request) + ')',
    pdfCheckSchema,
    signal,
  );
}
