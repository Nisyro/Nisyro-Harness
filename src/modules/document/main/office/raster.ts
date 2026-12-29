import { app, BrowserWindow, session } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { toolError } from '../../../../core/capabilities/domain-tools';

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
type Request = { pages: number[]; maxEdge: number } & ({ drawings: string[] } | { pdf: string });
let running = 0;

export async function rasterize(request: Request, signal?: AbortSignal) {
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
      window.webContents.executeJavaScript('window.renderPages(' + JSON.stringify(request) + ')'),
    ]);
    stop.throwIfAborted();
    const output = resultSchema.parse(result);
    if (
      output.images.length !== request.pages.length ||
      output.images.some((image, i) => image.page !== request.pages[i])
    )
      throw new Error('Missing or out-of-order page images.');
    return output;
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
